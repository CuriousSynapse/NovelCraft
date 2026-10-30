import React, { useState, useRef } from 'react';
import {
  BackgroundAsset,
  CharacterAsset,
  ImportedStoryRecord,
  ImportedMessage,
  CharacterFact,
  StoryContinuationPoint,
  MessageClassification,
} from '../../types/vn';
import {
  StoryImporterService,
  ParseTranscriptResult,
  ParseStoryBibleResult,
} from '../../services/storyImporter';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  createDemoDeepSeekStoryRecord,
  ensureHospitalWingBackgroundExists,
} from '../../services/seedData';
import {
  BookOpen,
  FileText,
  MessageSquare,
  Upload,
  Trash2,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  Eye,
  Sliders,
  Users,
  Film,
  Sparkles,
  ChevronRight,
  ShieldCheck,
  Edit3,
} from 'lucide-react';

interface StoryImportModalProps {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  onImportComplete: (story: ImportedStoryRecord) => void;
  onClose: () => void;
}

export const StoryImportModal: React.FC<StoryImportModalProps> = ({
  backgrounds,
  characters,
  onImportComplete,
  onClose,
}) => {
  // File A: Conversation Transcript (Required)
  const [transcriptFile, setTranscriptFile] = useState<File | null>(null);
  const [transcriptRawJson, setTranscriptRawJson] = useState<string>('');
  const [transcriptData, setTranscriptData] = useState<ParseTranscriptResult | null>(null);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);

  // File B: Story Bible (Optional)
  const [storyBibleFile, setStoryBibleFile] = useState<File | null>(null);
  const [storyBibleRawText, setStoryBibleRawText] = useState<string>('');
  const [storyBibleData, setStoryBibleData] = useState<ParseStoryBibleResult | null>(null);
  const [storyBibleError, setStoryBibleError] = useState<string | null>(null);

  // Editable Preview State
  const [storyTitle, setStoryTitle] = useState('Imported Harry Potter Story');
  const [editableSummary, setEditableSummary] = useState('');
  const [continuationPoint, setContinuationPoint] = useState<StoryContinuationPoint>({
    lastSpeaker: 'Draco',
    lastDialogue: '...',
    backgroundId: backgrounds[0]?.id || 'bedroom_night',
    characters: [],
  });

  // Conflicts list
  const [conflicts, setConflicts] = useState<string[]>([]);

  // Navigation within modal
  const [activePreviewTab, setActivePreviewTab] = useState<
    'transcript' | 'bible' | 'summary' | 'continuation' | 'conflicts'
  >('transcript');

  const [transcriptFilter, setTranscriptFilter] = useState<'all' | 'user' | 'assistant' | 'instruction'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const handleUpdateMessageSpeaker = (index: number, newSpeaker: string) => {
    if (!transcriptData) return;
    const updated = [...transcriptData.messages];
    if (!updated[index]) return;
    updated[index] = {
      ...updated[index],
      speaker: newSpeaker,
    };
    setTranscriptData({
      ...transcriptData,
      messages: updated,
    });
    if (index === updated.length - 1) {
      setContinuationPoint((cp) => ({
        ...cp,
        lastSpeaker: newSpeaker,
      }));
    }
  };

  const handleUpdateMessageClassification = (index: number, newClassification: MessageClassification) => {
    if (!transcriptData) return;
    const updated = [...transcriptData.messages];
    if (!updated[index]) return;
    updated[index] = {
      ...updated[index],
      classification: newClassification,
    };
    setTranscriptData({
      ...transcriptData,
      messages: updated,
    });
  };

  const [isProcessing, setIsProcessing] = useState(false);
  const [generalError, setGeneralError] = useState<string | null>(null);

  const transcriptInputRef = useRef<HTMLInputElement>(null);
  const storyBibleInputRef = useRef<HTMLInputElement>(null);

  // Handle Transcript File Selection
  const handleTranscriptFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setTranscriptError(null);
    setGeneralError(null);

    if (!file.name.toLowerCase().endsWith('.json')) {
      setTranscriptError(`Transcript must be a JSON file (.json). Provided: ${file.name}`);
      return;
    }

    try {
      const text = await file.text();
      setTranscriptFile(file);
      setTranscriptRawJson(text);

      const parsed = StoryImporterService.parseConversationTranscript(
        text,
        file.name,
        backgrounds,
        characters
      );

      setTranscriptData(parsed);
      setEditableSummary(parsed.summary);
      setContinuationPoint(parsed.continuationPoint);

      // Auto-set title from filename
      const cleanTitle = file.name
        .replace(/\.json$/i, '')
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
      setStoryTitle(cleanTitle || 'Imported DeepSeek Conversation');

      // Check conflicts if story bible is already present
      if (storyBibleRawText) {
        const detected = StoryImporterService.detectConflicts(
          parsed.messages,
          storyBibleRawText,
          storyBibleData?.continuityRules || []
        );
        setConflicts(detected);
      }
    } catch (err: any) {
      setTranscriptError(err.message || 'Failed to parse conversation transcript JSON.');
      setTranscriptFile(null);
      setTranscriptData(null);
    }
  };

  // Handle Story Bible File Selection (.txt, .md, .json)
  const handleStoryBibleFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setStoryBibleError(null);
    setGeneralError(null);

    const validExtensions = ['.txt', '.md', '.json'];
    const hasValidExt = validExtensions.some((ext) => file.name.toLowerCase().endsWith(ext));

    if (!hasValidExt) {
      setStoryBibleError(
        `Story Bible must be a .txt, .md, or .json file. Provided: ${file.name}`
      );
      return;
    }

    try {
      // Read actual file contents as text
      const text = await file.text();
      if (!text.trim()) {
        throw new Error('The selected Story Bible file is empty.');
      }

      setStoryBibleFile(file);
      setStoryBibleRawText(text);

      const parsed = StoryImporterService.parseStoryBible(text, file.name);
      setStoryBibleData(parsed);

      // Check conflicts if transcript is already parsed
      if (transcriptData) {
        const detected = StoryImporterService.detectConflicts(
          transcriptData.messages,
          text,
          parsed.continuityRules
        );
        setConflicts(detected);
      }
    } catch (err: any) {
      setStoryBibleError(err.message || 'Failed to read Story Bible file.');
      setStoryBibleFile(null);
      setStoryBibleData(null);
      setStoryBibleRawText('');
    }
  };

  // Remove Transcript
  const handleRemoveTranscript = () => {
    setTranscriptFile(null);
    setTranscriptRawJson('');
    setTranscriptData(null);
    setTranscriptError(null);
    setConflicts([]);
  };

  // Remove Story Bible
  const handleRemoveStoryBible = () => {
    setStoryBibleFile(null);
    setStoryBibleRawText('');
    setStoryBibleData(null);
    setStoryBibleError(null);
    setConflicts([]);
  };

  // Final Import Handler
  const handlePerformImport = async () => {
    if (!transcriptData || !transcriptFile) {
      setGeneralError('Please upload a valid Conversation Transcript (.json) before importing.');
      return;
    }

    setIsProcessing(true);
    setGeneralError(null);

    try {
      const storyId = `story_${Date.now()}`;
      const record: ImportedStoryRecord = {
        id: storyId,
        title: storyTitle.trim() || 'Imported Story',
        createdAt: Date.now(),
        updatedAt: Date.now(),

        // Transcript
        transcriptFileName: transcriptFile.name,
        originalTranscriptJson: transcriptRawJson,
        parsedMessages: transcriptData.messages,

        // Story Bible
        hasStoryBible: Boolean(storyBibleFile && storyBibleRawText),
        storyBibleFileName: storyBibleFile?.name,
        originalStoryBibleText: storyBibleRawText,
        editedStoryBibleText: storyBibleRawText,

        // Summary & Rules
        editableSummary: editableSummary.trim(),
        extractedContinuityRules: storyBibleData?.continuityRules || [],
        extractedCharacterProfiles: storyBibleData?.characters || [],
        detectedCharacters: transcriptData.detectedCharacters,
        potentialConflicts: conflicts,

        // Continuation Point
        continuationPoint,
      };

      // Save to IndexedDB
      await assetRepository.saveImportedStory(record);
      await assetRepository.setActiveStoryId(storyId);

      onImportComplete(record);
      onClose();
    } catch (err: any) {
      setGeneralError(err.message || 'Failed to import story into persistent storage.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl space-y-6 my-auto">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-amber-400" />
              <h2 className="text-lg font-serif font-bold text-slate-100">
                Import Existing Story &amp; Story Bible
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Import your DeepSeek role-playing conversation alongside an authoritative Story Bible (.txt, .md, or .json).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await ensureHospitalWingBackgroundExists();
                const demo = createDemoDeepSeekStoryRecord();
                await assetRepository.saveImportedStory(demo);
                await assetRepository.setActiveStoryId(demo.id);
                onImportComplete(demo);
                onClose();
              }}
              className="px-3 py-1.5 bg-cyan-950/60 hover:bg-cyan-900/80 text-cyan-300 rounded-lg border border-cyan-700/60 flex items-center gap-1.5 text-xs font-medium cursor-pointer"
              title="Instantly test with the Hospital Wing demo"
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              Load Hospital Wing Demo
            </button>
            <button
              onClick={onClose}
              className="text-slate-400 hover:text-slate-200 text-xl leading-none p-1 cursor-pointer"
            >
              &times;
            </button>
          </div>
        </div>

        {generalError && (
          <div className="p-3 bg-red-950/60 border border-red-800/80 rounded-xl text-red-200 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{generalError}</span>
          </div>
        )}

        {/* Section 1: Two Separate Upload Areas */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* File A: Conversation Transcript (Required) */}
          <div
            className={`p-4 rounded-xl border flex flex-col justify-between transition-all ${
              transcriptData
                ? 'border-emerald-500/60 bg-emerald-950/15'
                : 'border-slate-800 bg-slate-950/60'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-cyan-400" />
                  A. Conversation Transcript
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 uppercase">
                  Required
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mb-3">
                JSON exported from your DeepSeek Harry Potter role-play.
              </p>

              {transcriptFile && transcriptData ? (
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-700/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-medium text-slate-200 truncate max-w-[200px]">
                      {transcriptFile.name}
                    </span>
                    <span className="text-[10px] text-emerald-400 flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" />
                      Parsed
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 space-y-0.5">
                    <p>{transcriptData.messages.length} messages preserved in original order</p>
                    <p>Detected: {transcriptData.detectedCharacters.slice(0, 3).join(', ') || 'Characters'}</p>
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => transcriptInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-800 hover:border-slate-700 rounded-xl p-5 text-center cursor-pointer bg-slate-900/40 transition-colors"
                >
                  <Upload className="w-5 h-5 mx-auto text-slate-400 mb-1" />
                  <p className="text-xs font-medium text-slate-300">Select DeepSeek Conversation (.json)</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">Click or drag &amp; drop file here</p>
                </div>
              )}

              {transcriptError && (
                <p className="text-xs text-red-400 mt-2 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  {transcriptError}
                </p>
              )}
            </div>

            <div className="mt-3 pt-2 border-t border-slate-800/80 flex items-center justify-between">
              <input
                ref={transcriptInputRef}
                type="file"
                accept=".json"
                onChange={(e) => handleTranscriptFile(e.target.files)}
                className="hidden"
              />
              {transcriptFile ? (
                <>
                  <button
                    type="button"
                    onClick={() => transcriptInputRef.current?.click()}
                    className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Replace JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveTranscript}
                    className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    Remove
                  </button>
                </>
              ) : (
                <span className="text-[11px] text-slate-500">Supports array &amp; chat object formats</span>
              )}
            </div>
          </div>

          {/* File B: Previous Story Bible (Optional) */}
          <div
            className={`p-4 rounded-xl border flex flex-col justify-between transition-all ${
              storyBibleData
                ? 'border-amber-500/60 bg-amber-950/15'
                : 'border-slate-800 bg-slate-950/60'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-amber-400" />
                  B. Previous Story Bible
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase">
                  Optional
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mb-3">
                Upload your previous Story Bible (.txt, .md, or .json).
              </p>

              {storyBibleFile && storyBibleData ? (
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-700/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-medium text-slate-200 truncate max-w-[200px]">
                      {storyBibleFile.name}
                    </span>
                    <span className="text-[10px] text-amber-400 flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" />
                      Authoritative Canon
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 space-y-0.5">
                    <p>{storyBibleRawText.length} characters of canon text</p>
                    <p>
                      {storyBibleData.characters.length} character profiles ·{' '}
                      {storyBibleData.continuityRules.length} continuity rules
                    </p>
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => storyBibleInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-800 hover:border-slate-700 rounded-xl p-5 text-center cursor-pointer bg-slate-900/40 transition-colors"
                >
                  <Upload className="w-5 h-5 mx-auto text-slate-400 mb-1" />
                  <p className="text-xs font-medium text-slate-300">Select Story Bible (.txt, .md, .json)</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">Reads headings, rules, and worldbuilding</p>
                </div>
              )}

              {storyBibleError && (
                <p className="text-xs text-red-400 mt-2 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  {storyBibleError}
                </p>
              )}
            </div>

            <div className="mt-3 pt-2 border-t border-slate-800/80 flex items-center justify-between">
              <input
                ref={storyBibleInputRef}
                type="file"
                accept=".txt,.md,.json"
                onChange={(e) => handleStoryBibleFile(e.target.files)}
                className="hidden"
              />
              {storyBibleFile ? (
                <>
                  <button
                    type="button"
                    onClick={() => storyBibleInputRef.current?.click()}
                    className="text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Replace Bible
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveStoryBible}
                    className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    Remove
                  </button>
                </>
              ) : (
                <span className="text-[11px] text-slate-500">Treats TXT as pure plain text</span>
              )}
            </div>
          </div>
        </div>

        {/* Section 2: Combined Preview & Validation Tabs */}
        {transcriptData && (
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-4">
            {/* Tolerant Import Recovery Badge & Notice */}
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/50 rounded-xl text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-emerald-200">
                <span className="flex items-center gap-1.5 font-bold">
                  <CheckCircle className="w-4 h-4 text-emerald-400" />
                  Conversation Recovered Successfully
                </span>
                <div className="flex items-center gap-3 text-[11px] text-emerald-300/90 font-mono">
                  <span>Player: {transcriptData.userMessageCount}</span>
                  <span>•</span>
                  <span>Narrator/Cast: {transcriptData.assistantMessageCount}</span>
                  <span>•</span>
                  <span>Total: {transcriptData.messages.length}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-300/80">
                <span>
                  All internal reasoning (THINK / REASONING), model metadata, and escaped characters have been cleanly unwrapped into story dialogue.
                </span>
                {transcriptData.skippedReasoningCount > 0 && (
                  <span className="px-2 py-0.5 rounded bg-emerald-900/60 border border-emerald-700/50 text-emerald-200 font-medium">
                    {transcriptData.skippedReasoningCount} internal reasoning block{transcriptData.skippedReasoningCount > 1 ? 's' : ''} filtered
                  </span>
                )}
              </div>
            </div>

            {/* Non-blocking warnings for skipped items */}
            {transcriptData.warnings && transcriptData.warnings.length > 0 && (
              <div className="p-2.5 bg-amber-950/30 border border-amber-800/40 rounded-lg text-[11px] text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-amber-300">
                    {transcriptData.warnings.length} non-narrative turn{transcriptData.warnings.length > 1 ? 's' : ''} skipped:
                  </span>{' '}
                  <span className="text-amber-200/90">
                    Usable dialogue and choices were successfully recovered. You can safely proceed with import.
                  </span>
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-0.5">Story Title</label>
                <input
                  type="text"
                  value={storyTitle}
                  onChange={(e) => setStoryTitle(e.target.value)}
                  className="px-2.5 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-100 font-semibold"
                />
              </div>

              {/* Subtabs for Combined Preview */}
              <div className="flex flex-wrap items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setActivePreviewTab('transcript')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    activePreviewTab === 'transcript'
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Transcript ({transcriptData.messages.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActivePreviewTab('bible')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors flex items-center gap-1 ${
                    activePreviewTab === 'bible'
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Story Bible {storyBibleData ? '✓' : '(None)'}
                </button>
                <button
                  type="button"
                  onClick={() => setActivePreviewTab('summary')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    activePreviewTab === 'summary'
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Summary
                </button>
                <button
                  type="button"
                  onClick={() => setActivePreviewTab('continuation')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    activePreviewTab === 'continuation'
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Continuation Point
                </button>
                {conflicts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActivePreviewTab('conflicts')}
                    className={`px-2.5 py-1 text-xs rounded transition-colors flex items-center gap-1 ${
                      activePreviewTab === 'conflicts'
                        ? 'bg-red-500 text-white font-bold'
                        : 'text-red-400 hover:text-red-300'
                    }`}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    Conflicts ({conflicts.length})
                  </button>
                )}
              </div>
            </div>

            {/* Tab 1: Transcript Messages View & Speaker Correction Inspector */}
            {activePreviewTab === 'transcript' && (() => {
              const messagesWithOrigIndex = transcriptData.messages.map((m, idx) => ({ m, idx }));

              const instructionCount = transcriptData.messages.filter(
                (m) =>
                  m.classification === 'story_bible' ||
                  m.classification === 'system_instruction' ||
                  m.classification === 'prompt_context'
              ).length;

              const filtered = messagesWithOrigIndex.filter(({ m }) => {
                if (transcriptFilter === 'user') return m.role === 'user';
                if (transcriptFilter === 'assistant') return m.role === 'assistant';
                if (transcriptFilter === 'instruction') {
                  return (
                    m.classification === 'story_bible' ||
                    m.classification === 'system_instruction' ||
                    m.classification === 'prompt_context'
                  );
                }
                return true;
              });

              return (
                <div className="space-y-3">
                  {/* Speaker Separation & Attribution Explainer */}
                  <div className="p-3 bg-slate-900/90 border border-slate-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                    <div>
                      <span className="font-bold text-amber-300">
                        Speaker Attribution &amp; Role Separation:
                      </span>
                      <p className="text-slate-400 text-[11px] mt-0.5">
                        Conversation roles (<span className="text-indigo-400 font-mono">user</span> / <span className="text-amber-400 font-mono">assistant</span>) are preserved separately from fictional character speakers. You can reassign any turn before importing without altering the story text.
                      </p>
                    </div>

                    {/* Filter buttons */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setTranscriptFilter('all')}
                        className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                          transcriptFilter === 'all'
                            ? 'bg-amber-500 text-slate-950 font-bold'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        All ({transcriptData.messages.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTranscriptFilter('user')}
                        className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                          transcriptFilter === 'user'
                            ? 'bg-indigo-600 text-white font-bold'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        User ({transcriptData.userMessageCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTranscriptFilter('assistant')}
                        className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                          transcriptFilter === 'assistant'
                            ? 'bg-amber-600 text-white font-bold'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        Assistant ({transcriptData.assistantMessageCount})
                      </button>
                      {instructionCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setTranscriptFilter('instruction')}
                          className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                            transcriptFilter === 'instruction'
                              ? 'bg-cyan-600 text-white font-bold'
                              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          Context/Setup ({instructionCount})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Messages Scrollable List */}
                  <div className="max-h-80 overflow-y-auto space-y-3 pr-2">
                    {filtered.map(({ m, idx: origIndex }) => {
                      const isStandardSpeaker = [
                        'Narrator',
                        'Draco',
                        'Hermione',
                        'Ron',
                        'Player',
                        'Unspecified',
                        'Assistant',
                      ].includes(m.speaker);

                      const extraCharacters = (transcriptData.detectedCharacters || []).filter(
                        (c) => !['Draco', 'Hermione', 'Ron', 'Player', 'Narrator', 'Assistant', 'Unspecified'].includes(c)
                      );

                      return (
                        <div
                          key={m.id || origIndex}
                          className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2 text-xs transition-all hover:border-slate-700"
                        >
                          {/* Turn Header with Role Tag, Speaker Dropdown & Classification */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-[11px] font-bold text-slate-400">
                                #{origIndex + 1}
                              </span>

                              {/* Separate Role Badge */}
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase font-mono ${
                                  m.role === 'user'
                                    ? 'bg-indigo-950 text-indigo-300 border border-indigo-700/60'
                                    : 'bg-amber-950 text-amber-300 border border-amber-700/60'
                                }`}
                              >
                                Role: {m.role}
                              </span>

                              {/* Speaker Selector */}
                              <div className="flex items-center gap-1.5">
                                <label className="text-[11px] text-slate-400 font-medium">
                                  Speaker:
                                </label>
                                <select
                                  value={isStandardSpeaker || extraCharacters.includes(m.speaker) ? m.speaker : 'Other'}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (val !== 'Other') {
                                      handleUpdateMessageSpeaker(origIndex, val);
                                    } else {
                                      handleUpdateMessageSpeaker(origIndex, 'Other');
                                    }
                                  }}
                                  className="px-2 py-1 bg-slate-950 border border-slate-700 rounded text-xs text-amber-300 font-semibold focus:outline-none focus:border-amber-400 cursor-pointer"
                                >
                                  <option value="Narrator">Narrator (Story Prose)</option>
                                  <option value="Draco">Draco</option>
                                  <option value="Hermione">Hermione</option>
                                  <option value="Ron">Ron</option>
                                  <option value="Player">Player</option>
                                  <option value="Unspecified">Unspecified</option>
                                  <option value="Assistant">Assistant</option>
                                  {extraCharacters.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                  <option value="Other">Other (Custom Name)...</option>
                                </select>

                                {(!isStandardSpeaker && !extraCharacters.includes(m.speaker)) || m.speaker === 'Other' ? (
                                  <input
                                    type="text"
                                    value={m.speaker === 'Other' ? '' : m.speaker}
                                    placeholder="Enter character name..."
                                    onChange={(e) =>
                                      handleUpdateMessageSpeaker(origIndex, e.target.value || 'Other')
                                    }
                                    className="px-2 py-1 bg-slate-950 border border-amber-600/70 rounded text-xs text-amber-200 w-32 focus:outline-none focus:border-amber-400"
                                  />
                                ) : null}
                              </div>
                            </div>

                            {/* Classification Selector */}
                            <div className="flex items-center gap-1.5 ml-auto">
                              <label className="text-[11px] text-slate-400 font-medium">
                                Type:
                              </label>
                              <select
                                value={
                                  m.classification ||
                                  (m.role === 'user' ? 'action' : 'narration')
                                }
                                onChange={(e) =>
                                  handleUpdateMessageClassification(
                                    origIndex,
                                    e.target.value as MessageClassification
                                  )
                                }
                                className="px-2 py-1 bg-slate-950 border border-slate-700 rounded text-xs text-slate-300 focus:outline-none cursor-pointer"
                              >
                                <option value="action">Player Action / Dialogue</option>
                                <option value="dialogue">Character Dialogue</option>
                                <option value="narration">Story Narration / Prose</option>
                                <option value="story_bible">Story Bible Text</option>
                                <option value="system_instruction">System / AI Instruction</option>
                                <option value="prompt_context">Imported Context / Setup</option>
                              </select>
                            </div>
                          </div>

                          {/* Original Story Prose (Untouched, preserved verbatim) */}
                          <div className="p-3 bg-slate-950/70 rounded-lg border border-slate-800/80 text-xs text-slate-200 leading-relaxed font-serif whitespace-pre-wrap max-h-40 overflow-y-auto selection:bg-amber-500/30">
                            {m.content}
                          </div>
                        </div>
                      );
                    })}

                    {filtered.length === 0 && (
                      <div className="p-6 text-center text-xs text-slate-400">
                        No messages match the selected filter.
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Tab 2: Story Bible Authoritative Canon View */}
            {activePreviewTab === 'bible' && (
              <div className="space-y-3">
                {storyBibleData ? (
                  <>
                    <div className="p-3 bg-amber-950/30 border border-amber-800/40 rounded-lg text-amber-200 text-xs flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>
                        <strong>Authoritative Canon Guarantee:</strong> This Story Bible will be given highest priority in model prompts, preserving your established world rules and character facts.
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                        <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                          <Users className="w-3.5 h-3.5 text-amber-400" />
                          Character Profiles ({storyBibleData.characters.length})
                        </span>
                        {storyBibleData.characters.length > 0 ? (
                          <div className="space-y-1.5 max-h-40 overflow-y-auto">
                            {storyBibleData.characters.map((c, i) => (
                              <div key={i} className="p-1.5 bg-slate-950/60 rounded border border-slate-800">
                                <p className="font-bold text-slate-200">{c.name}</p>
                                {c.facts.slice(0, 2).map((f, j) => (
                                  <p key={j} className="text-[10px] text-slate-400 truncate">
                                    • {f}
                                  </p>
                                ))}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-500">Profiles embedded in narrative text</p>
                        )}
                      </div>

                      <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                        <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                          <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                          Continuity Rules ({storyBibleData.continuityRules.length})
                        </span>
                        {storyBibleData.continuityRules.length > 0 ? (
                          <div className="space-y-1 max-h-40 overflow-y-auto">
                            {storyBibleData.continuityRules.map((r, i) => (
                              <p key={i} className="text-[11px] text-slate-300 bg-slate-950/60 p-1.5 rounded border border-slate-800">
                                ⚖ {r}
                              </p>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-500">General continuity guidelines</p>
                        )}
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] text-slate-400 mb-1">Raw Extracted Story Bible Text:</span>
                      <pre className="p-3 bg-slate-900 border border-slate-800 rounded-lg text-[11px] font-mono text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                        {storyBibleRawText}
                      </pre>
                    </div>
                  </>
                ) : (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No Story Bible uploaded. You can continue with the transcript alone, or upload a .txt / .md Story Bible above.
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Editable Story Summary */}
            {activePreviewTab === 'summary' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                    Editable Narrative Summary (&quot;Story So Far&quot;)
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditableSummary(transcriptData.summary)}
                    className="text-[11px] text-amber-400 hover:text-amber-300"
                  >
                    Reset to Auto-Generated
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={editableSummary}
                  onChange={(e) => setEditableSummary(e.target.value)}
                  placeholder="Summarize the background and key events..."
                  className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-100 resize-none leading-relaxed"
                />
                <p className="text-[10px] text-slate-500">
                  This summary will be supplied under [STORY SO FAR] for future continuation prompts without modifying the original transcript.
                </p>
              </div>
            )}

            {/* Tab 4: Continuation Point */}
            {activePreviewTab === 'continuation' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-300">
                  Adjust where the visual novel should resume playing:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Last Active Speaker</label>
                    <input
                      type="text"
                      value={continuationPoint.lastSpeaker}
                      onChange={(e) =>
                        setContinuationPoint({ ...continuationPoint, lastSpeaker: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded text-xs text-slate-100 font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Active Background Location</label>
                    <select
                      value={continuationPoint.backgroundId}
                      onChange={(e) =>
                        setContinuationPoint({ ...continuationPoint, backgroundId: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded text-xs text-slate-200"
                    >
                      {backgrounds.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.id})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Last Spoken Dialogue / Prompt</label>
                  <textarea
                    rows={2}
                    value={continuationPoint.lastDialogue}
                    onChange={(e) =>
                      setContinuationPoint({ ...continuationPoint, lastDialogue: e.target.value })
                    }
                    className="w-full p-2 bg-slate-900 border border-slate-700 rounded text-xs text-slate-100 resize-none"
                  />
                </div>

                {continuationPoint.narration !== undefined && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Atmospheric Narration</label>
                    <input
                      type="text"
                      value={continuationPoint.narration || ''}
                      onChange={(e) =>
                        setContinuationPoint({ ...continuationPoint, narration: e.target.value })
                      }
                      className="w-full px-2.5 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-100"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Tab 5: Conflicts */}
            {activePreviewTab === 'conflicts' && conflicts.length > 0 && (
              <div className="space-y-2">
                <div className="p-3 bg-red-950/40 border border-red-800/50 rounded-lg text-red-200 text-xs">
                  <p className="font-semibold mb-1">Review Flagged Canon &amp; Rule Discrepancies:</p>
                  <p className="text-[11px] text-red-300/90 mb-2">
                    In accordance with rule hierarchy, the Story Bible canon will take precedence over transcript contradictions unless modified.
                  </p>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {conflicts.map((c, i) => (
                      <div key={i} className="p-2 bg-black/40 rounded border border-red-900/60 text-[11px] text-red-200">
                        {c}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handlePerformImport}
            disabled={!transcriptData || isProcessing}
            className="px-6 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-xl transition-all flex items-center gap-2 shadow-lg cursor-pointer"
          >
            {isProcessing ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Importing Story...
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4" />
                Import Story &amp; Launch Continuation
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
