import React, { useState } from 'react';
import {
  AiProviderConfig,
  BackgroundAsset,
  CharacterAsset,
  ImportedStoryRecord,
} from '../../types/vn';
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
} from 'lucide-react';

interface AiSettingsModalProps {
  config: AiProviderConfig;
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  activeStory?: ImportedStoryRecord | null;
  onSave: (config: AiProviderConfig) => Promise<void>;
  onClose: () => void;
}

export const AiSettingsModal: React.FC<AiSettingsModalProps> = ({
  config,
  backgrounds,
  characters,
  activeStory,
  onSave,
  onClose,
}) => {
  const [provider, setProvider] = useState<'gemini' | 'deepseek'>(config.provider || 'gemini');
  const [deepseekApiKey, setDeepseekApiKey] = useState(config.deepseekApiKey || '');
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState(
    config.deepseekBaseUrl || 'https://api.deepseek.com'
  );
  const [deepseekModel, setDeepseekModel] = useState(config.deepseekModel || 'deepseek-chat');
  const [storyPremise, setStoryPremise] = useState(
    config.storyPremise || 'An interactive Hogwarts fantasy drama with romance and mystery.'
  );

  const [activeTab, setActiveTab] = useState<'config' | 'schema' | 'context'>('config');
  const [copied, setCopied] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Generate the exact live schema JSON sent to DeepSeek/AI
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
    choices: [
      { text: 'Choice text', promptHint: 'Next prompt hint' },
    ],
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await onSave({
        provider,
        deepseekApiKey: deepseekApiKey.trim(),
        deepseekBaseUrl: deepseekBaseUrl.trim(),
        deepseekModel: deepseekModel.trim(),
        storyPremise: storyPremise.trim(),
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const copySchemaToClipboard = () => {
    navigator.clipboard.writeText(JSON.stringify(samplePayloadSchema, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-amber-400" />
            <h3 className="text-base font-semibold text-slate-100">
              AI Story Engine &amp; DeepSeek Integration
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
          >
            &times;
          </button>
        </div>

        {/* Subtabs */}
        <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 mb-4 self-start">
          <button
            onClick={() => setActiveTab('config')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'config'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Engine Configuration
          </button>
          <button
            onClick={() => setActiveTab('schema')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'schema'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Registered Asset Contract Schema
          </button>
          <button
            onClick={() => setActiveTab('context')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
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
            {/* Provider Selection */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Active Story Generation Model
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setProvider('gemini')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    provider === 'gemini'
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      Gemini 2.5 Flash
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
                  className={`p-3 rounded-xl border text-left transition-all ${
                    provider === 'deepseek'
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                      DeepSeek API
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-medium">
                      v3 / R1
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Connect directly to DeepSeek via custom API key and endpoints.
                  </p>
                </button>
              </div>
            </div>

            {/* DeepSeek Specific Settings (shown when DeepSeek is chosen) */}
            {provider === 'deepseek' && (
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                  <Key className="w-4 h-4" />
                  DeepSeek Credentials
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
                    <label className="block text-[11px] text-slate-400 mb-1">Model</label>
                    <input
                      type="text"
                      value={deepseekModel}
                      onChange={(e) => setDeepseekModel(e.target.value)}
                      placeholder="deepseek-chat"
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Overarching Story Premise */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Story Premise &amp; World Lore
              </label>
              <textarea
                rows={3}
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
                <strong>Asset Restriction Enforced:</strong> Both models are systematically constrained to choose ONLY from registered background IDs ({backgrounds.length}) and character sprite expressions ({characters.length} characters).
              </span>
            </div>

            {/* Actions */}
            <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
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
                This strict contract is automatically synthesized from your uploaded asset library and supplied in the system prompt.
              </p>
              <button
                onClick={copySchemaToClipboard}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded flex items-center gap-1.5 border border-slate-700 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
            </div>

            <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono text-amber-300 overflow-x-auto max-h-[360px] leading-relaxed">
              {JSON.stringify(samplePayloadSchema, null, 2)}
            </pre>
          </div>
        ) : (
          /* Active Story Context Diagnostic View */
          <div className="space-y-4 overflow-y-auto pr-1 text-xs">
            {!activeStory ? (
              <div className="p-6 text-center text-slate-400 space-y-2">
                <AlertCircle className="w-8 h-8 text-slate-500 mx-auto" />
                <p>No active imported story is currently loaded into the session.</p>
                <p className="text-[11px] text-slate-500">
                  Import a story transcript + Story Bible to view live context diagnostics.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Story Overview Card */}
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-amber-300 flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-amber-400" />
                      {activeStory.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                      ID: {activeStory.id}
                    </span>
                  </div>

                  {/* Badges Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <p className="text-slate-400 text-[10px]">Transcript Status</p>
                      <p className="font-semibold text-emerald-400 mt-0.5">
                        {activeStory.parsedMessages?.length || 0} messages loaded
                      </p>
                    </div>

                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <p className="text-slate-400 text-[10px]">Story Bible</p>
                      <p className={`font-semibold mt-0.5 ${activeStory.hasStoryBible ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {activeStory.hasStoryBible
                          ? `${(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText || '').length} chars`
                          : 'Not Attached'}
                      </p>
                    </div>

                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <p className="text-slate-400 text-[10px]">Canon Rules</p>
                      <p className="font-semibold text-slate-200 mt-0.5">
                        {activeStory.extractedContinuityRules?.length || 0} rules
                      </p>
                    </div>

                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <p className="text-slate-400 text-[10px]">IndexedDB Status</p>
                      <p className="font-semibold text-cyan-400 mt-0.5">
                        Active &amp; Persisted
                      </p>
                    </div>
                  </div>
                </div>

                {/* Continuation Point & Player Action */}
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span>Active Continuation Point</span>
                    <span className="text-[11px] text-amber-400 font-mono">
                      Location: {activeStory.continuationPoint.backgroundId || 'Default'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
                    <p className="text-[11px] font-bold text-amber-300">
                      {activeStory.continuationPoint.lastSpeaker || 'Narrator'}:
                    </p>
                    <p className="text-xs text-slate-300 line-clamp-3">
                      {activeStory.continuationPoint.lastDialogue || '...'}
                    </p>
                  </div>

                  <div className="pt-1">
                    <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                      Latest Player Action in Context:
                    </span>
                    <p className="mt-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 font-mono text-xs text-cyan-300">
                      {activeStory.lastPlayerAction || 'No player action recorded yet (beginning of session)'}
                    </p>
                  </div>
                </div>

                {/* Last AI Request Prompt Diagnostic */}
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-200 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-cyan-400" />
                      Last AI Request Context Payload
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Provider: <strong className="text-amber-300">{provider.toUpperCase()}</strong> ({provider === 'deepseek' ? (config.deepseekModel || 'deepseek-chat') : 'gemini-2.5-flash'})
                    </span>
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
                          Recent Turns: {activeStory.lastAiRequestDiagnostics.includedRecentTurnsCount}
                        </span>
                        <span className="px-2 py-0.5 rounded border bg-slate-900 border-slate-800 text-slate-300">
                          Profiles: {activeStory.lastAiRequestDiagnostics.includedCharacterProfilesCount}
                        </span>
                      </div>

                      <pre className="p-3 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[10px] text-slate-300 max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                        {activeStory.lastAiRequestDiagnostics.promptPreview}
                      </pre>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 italic">
                      Context is ready. Diagnostics will record automatically on your next story turn or choice.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
