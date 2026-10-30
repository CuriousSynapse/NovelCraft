import React, { useState } from 'react';
import { ImportedStoryRecord } from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  BookOpen,
  FileText,
  Save,
  Check,
  History,
  ShieldCheck,
  Users,
  Sliders,
  AlertCircle,
} from 'lucide-react';

interface StoryBibleModalProps {
  story: ImportedStoryRecord;
  onUpdateStory: (updatedStory: ImportedStoryRecord) => void;
  onClose: () => void;
}

export const StoryBibleModal: React.FC<StoryBibleModalProps> = ({
  story,
  onUpdateStory,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'editor' | 'original' | 'rules'>('editor');
  const [editedText, setEditedText] = useState(story.editedStoryBibleText || story.originalStoryBibleText || '');
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const updated: ImportedStoryRecord = {
        ...story,
        editedStoryBibleText: editedText,
        updatedAt: Date.now(),
      };
      await assetRepository.saveImportedStory(updated);
      onUpdateStory(updated);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 2500);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl flex flex-col max-h-[85vh] space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-amber-400" />
              <h3 className="text-base font-semibold text-slate-100">
                Authoritative Story Bible &amp; Canon
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Source: <span className="text-slate-200 font-mono">{story.storyBibleFileName || 'Imported Text'}</span> · Story:{' '}
              <span className="text-amber-300 font-medium">{story.title}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-xl leading-none p-1"
          >
            &times;
          </button>
        </div>

        {/* Subtabs */}
        <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 self-start">
          <button
            type="button"
            onClick={() => setActiveTab('editor')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'editor'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Active Story Bible (Editable)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('original')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'original'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Original Upload
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'rules'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Canon Facts &amp; Rules
          </button>
        </div>

        {/* Content Panels */}
        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {activeTab === 'editor' && (
            <div className="space-y-3">
              <div className="p-2.5 bg-amber-950/20 border border-amber-800/30 rounded-lg text-amber-200 text-[11px] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  Edits made here update the active canon sent to DeepSeek/Gemini. The original uploaded text is permanently preserved under the &quot;Original Upload&quot; tab.
                </span>
              </div>
              <textarea
                rows={16}
                value={editedText}
                onChange={(e) => setEditedText(e.target.value)}
                placeholder="Story Bible text..."
                className="w-full p-4 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 font-mono leading-relaxed resize-none focus:outline-none focus:border-amber-400"
              />
            </div>
          )}

          {activeTab === 'original' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Pristine original file contents:</span>
                <span className="font-mono">{story.storyBibleFileName}</span>
              </div>
              <pre className="w-full p-4 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-300 font-mono leading-relaxed max-h-[420px] overflow-y-auto whitespace-pre-wrap">
                {story.originalStoryBibleText || 'No original Story Bible file was attached during import.'}
              </pre>
            </div>
          )}

          {activeTab === 'rules' && (
            <div className="space-y-4">
              {story.extractedCharacterProfiles && story.extractedCharacterProfiles.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5 mb-2">
                    <Users className="w-4 h-4 text-amber-400" />
                    Extracted Character Profiles
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {story.extractedCharacterProfiles.map((cp, i) => (
                      <div key={i} className="p-2.5 bg-slate-950 border border-slate-800 rounded-lg text-xs space-y-1">
                        <p className="font-bold text-amber-300">{cp.name}</p>
                        {cp.personality && (
                          <p className="text-[11px] text-slate-300">Personality: {cp.personality}</p>
                        )}
                        {cp.facts.map((f, j) => (
                          <p key={j} className="text-[10px] text-slate-400">
                            • {f}
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {story.extractedContinuityRules && story.extractedContinuityRules.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5 mb-2">
                    <Sliders className="w-4 h-4 text-cyan-400" />
                    Continuity Rules &amp; Canon
                  </h4>
                  <div className="space-y-1.5">
                    {story.extractedContinuityRules.map((rule, i) => (
                      <div key={i} className="p-2 bg-slate-950 border border-slate-800 rounded text-xs text-slate-200 flex items-start gap-2">
                        <span className="text-amber-400 font-bold">⚖</span>
                        <span>{rule}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-between">
          <span className="text-[11px] text-slate-400">
            {savedSuccess && <span className="text-emerald-400 font-medium">✓ Story Bible saved to IndexedDB</span>}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
            >
              Close
            </button>
            {activeTab === 'editor' && (
              <button
                type="button"
                onClick={handleSave}
                disabled={isSaving}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
              >
                {savedSuccess ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                {savedSuccess ? 'Saved' : 'Save Changes'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
