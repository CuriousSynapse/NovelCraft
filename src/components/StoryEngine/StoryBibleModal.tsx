import React, { useState, useRef } from 'react';
import { ImportedStoryRecord, BookRecord } from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { SourceManagerService } from '../../services/sourceManager';
import { StoryImporterService } from '../../services/storyImporter';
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
  UploadCloud,
  Sparkles,
  RefreshCw,
  Clock,
  CheckCircle2,
} from 'lucide-react';

interface StoryBibleModalProps {
  story: ImportedStoryRecord;
  activeBook?: BookRecord | null;
  onUpdateStory: (updatedStory: ImportedStoryRecord) => void;
  onClose: () => void;
}

export const StoryBibleModal: React.FC<StoryBibleModalProps> = ({
  story,
  activeBook,
  onUpdateStory,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'editor' | 'upload' | 'original' | 'rules'>('editor');
  const [editedText, setEditedText] = useState(story.editedStoryBibleText || story.originalStoryBibleText || '');
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Upload & Reintegrate State
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadText, setUploadText] = useState<string>('');
  const [replaceOriginal, setReplaceOriginal] = useState<boolean>(false);
  const [isIntegrating, setIsIntegrating] = useState<boolean>(false);

  const lastUpdated = story.storyBibleUpdatedAt || story.updatedAt;
  const lastUpdatedFormatted = lastUpdated ? new Date(lastUpdated).toLocaleString() : 'Never';

  // Handle direct file selection
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMessage(null);
    setSavedSuccess(null);

    try {
      const text = await file.text();
      const validation = SourceManagerService.validateStoryBibleText(text);
      if (!validation.isValid) {
        setErrorMessage(validation.error || 'The selected file is not a valid text document.');
        // Preserve selected file in state so user can inspect it
        setUploadFile(file);
        setUploadText(text);
        return;
      }
      setUploadFile(file);
      setUploadText(text);
    } catch (err: any) {
      setErrorMessage(`Failed to read file: ${err.message}`);
    }
  };

  // Perform "Integrate into Storyline"
  const handleIntegrateStoryBible = async () => {
    if (!uploadFile || !uploadText) {
      setErrorMessage('Please choose a valid Story Bible (.txt, .md, .json) file first.');
      return;
    }

    setIsIntegrating(true);
    setErrorMessage(null);
    setSavedSuccess(null);

    try {
      const bookId = activeBook?.id || 'book_the_grey_line_1';
      const result = await SourceManagerService.integrateStoryBibleIntoBook({
        bookId,
        fileName: uploadFile.name,
        bibleText: uploadText,
        replaceOriginal,
      });

      // Update story context
      onUpdateStory(result.updatedStory);
      setEditedText(result.updatedStory.editedStoryBibleText);

      setSavedSuccess(
        `✓ Story Bible "${uploadFile.name}" successfully integrated into ${activeBook?.title || 'active book'}! Extracted ${result.extractedRulesCount} canon rules and ${result.extractedProfilesCount} character profiles.`
      );

      // Switch to editor view to show newly integrated content
      setTimeout(() => {
        setActiveTab('editor');
      }, 1200);
    } catch (err: any) {
      console.error('Story Bible integration error:', err);
      // Actual error is shown, and the uploaded file is preserved in state
      setErrorMessage(err.message || 'Failed to integrate Story Bible into storyline.');
    } finally {
      setIsIntegrating(false);
    }
  };

  // Save changes from manual text editor & re-extract canon
  const handleSaveEditor = async (reExtractRules: boolean = false) => {
    setIsSaving(true);
    setErrorMessage(null);
    setSavedSuccess(null);

    try {
      const validation = SourceManagerService.validateStoryBibleText(editedText);
      if (!validation.isValid) {
        setErrorMessage(validation.error || 'Story Bible text must contain readable words.');
        return;
      }

      let continuityRules = story.extractedContinuityRules || [];
      let characterProfiles = story.extractedCharacterProfiles || [];

      if (reExtractRules) {
        const parsed = StoryImporterService.parseStoryBible(editedText);
        continuityRules = parsed.continuityRules;
        characterProfiles = parsed.characters;
      }

      const timestamp = Date.now();
      const updated: ImportedStoryRecord = {
        ...story,
        editedStoryBibleText: editedText,
        hasStoryBible: true,
        storyBibleUpdatedAt: timestamp,
        updatedAt: timestamp,
        extractedContinuityRules: continuityRules,
        extractedCharacterProfiles: characterProfiles,
      };

      await assetRepository.saveImportedStory(updated);
      onUpdateStory(updated);

      setSavedSuccess(
        reExtractRules
          ? `✓ Story Bible saved & canon re-extracted (${continuityRules.length} rules, ${characterProfiles.length} profiles)!`
          : '✓ Story Bible saved to IndexedDB canon repository.'
      );
      setTimeout(() => setSavedSuccess(null), 3500);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to save Story Bible.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl flex flex-col max-h-[88vh] space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-amber-400" />
              <h3 className="text-base font-semibold text-slate-100">
                Authoritative Story Bible &amp; Canon
              </h3>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-400 mt-1 flex-wrap">
              <span>
                Book: <span className="text-amber-300 font-medium">{activeBook?.title || story.title}</span>
              </span>
              <span>•</span>
              <span>
                Source File: <span className="text-slate-200 font-mono">{story.storyBibleFileName || 'Story_Bible.txt'}</span>
              </span>
              <span>•</span>
              <span className="flex items-center gap-1 text-slate-300">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                Last Integrated: <span className="font-mono text-cyan-300">{lastUpdatedFormatted}</span>
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-xl leading-none p-1 cursor-pointer"
          >
            &times;
          </button>
        </div>

        {/* Subtabs */}
        <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 self-start">
          <button
            type="button"
            onClick={() => setActiveTab('editor')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'editor'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Active Story Bible (Editable)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'upload'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            Upload &amp; Replace / Reintegrate
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('original')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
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
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'rules'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Canon Facts &amp; Rules ({story.extractedContinuityRules?.length || 0})
          </button>
        </div>

        {/* Notices */}
        {savedSuccess && (
          <div className="p-3 bg-emerald-950/50 border border-emerald-700/60 rounded-xl text-emerald-200 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{savedSuccess}</span>
          </div>
        )}
        {errorMessage && (
          <div className="p-3 bg-red-950/50 border border-red-700/60 rounded-xl text-red-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Tab 1: Editor */}
        {activeTab === 'editor' && (
          <div className="flex-1 overflow-y-auto space-y-3 pr-1">
            <div className="p-2.5 bg-amber-950/20 border border-amber-800/30 rounded-lg text-amber-200 text-[11px] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  Edits made here update the active canon sent to DeepSeek on all generation calls. Original upload remains preserved.
                </span>
              </div>
              <span className="text-[10px] text-amber-300 font-mono font-medium">
                {editedText.length} characters
              </span>
            </div>
            <textarea
              rows={15}
              value={editedText}
              onChange={(e) => setEditedText(e.target.value)}
              placeholder="Paste or write authoritative Story Bible canon text..."
              className="w-full p-4 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 font-mono leading-relaxed resize-none focus:outline-none focus:border-amber-400"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSaveEditor(false)}
                disabled={isSaving}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-xl font-medium cursor-pointer"
              >
                Save Draft
              </button>
              <button
                type="button"
                onClick={() => handleSaveEditor(true)}
                disabled={isSaving}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
              >
                {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save &amp; Re-extract Canon Rules
              </button>
            </div>
          </div>
        )}

        {/* Tab 2: Upload & Replace / Reintegrate */}
        {activeTab === 'upload' && (
          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            <div className="p-3 bg-cyan-950/25 border border-cyan-800/30 rounded-xl text-cyan-200 text-xs space-y-1">
              <p className="font-semibold flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-cyan-400" />
                Attach or Replace Story Bible for {activeBook?.title || 'Active Book'}
              </p>
              <p className="text-[11px] text-cyan-300/80">
                Upload your latest Story Bible canon rules (.txt, .md, or .json). The engine will validate readability, parse continuity rules, and immediately supply them as highest-priority canon to DeepSeek.
              </p>
            </div>

            <div
              onClick={() => fileInputRef.current?.click()}
              className="p-8 border-2 border-dashed border-slate-700 hover:border-amber-400/70 rounded-2xl bg-slate-950/60 cursor-pointer text-center transition-all flex flex-col items-center justify-center space-y-2"
            >
              <input
                type="file"
                ref={fileInputRef}
                accept=".txt,.md,.json"
                onChange={handleFileSelect}
                className="hidden"
              />
              <UploadCloud className="w-8 h-8 text-amber-400" />
              {uploadFile ? (
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-100">{uploadFile.name}</p>
                  <p className="text-[11px] text-emerald-400 font-medium">
                    ✓ Valid readable document ({uploadText.length} characters, {(uploadFile.size / 1024).toFixed(1)} KB)
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-200">
                    Click to select Story Bible document (.txt, .md, .json)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Contains character profiles, world laws, wand lore, and continuity constraints.
                  </p>
                </div>
              )}
            </div>

            {uploadText && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-semibold text-slate-300">File Preview:</span>
                  <label className="flex items-center gap-2 cursor-pointer text-slate-300 text-xs select-none">
                    <input
                      type="checkbox"
                      checked={replaceOriginal}
                      onChange={(e) => setReplaceOriginal(e.target.checked)}
                      className="rounded border-slate-700 text-amber-500 focus:ring-amber-400"
                    />
                    <span>Replace original document (instead of appending lore)</span>
                  </label>
                </div>
                <pre className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-300 font-mono leading-relaxed max-h-48 overflow-y-auto whitespace-pre-wrap">
                  {uploadText.slice(0, 1500)}
                  {uploadText.length > 1500 && '... [truncated preview]'}
                </pre>
              </div>
            )}

            <div className="pt-2 flex items-center justify-end">
              <button
                type="button"
                onClick={handleIntegrateStoryBible}
                disabled={isIntegrating || !uploadFile}
                className="px-6 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs shadow-md transition-all cursor-pointer flex items-center gap-2"
              >
                {isIntegrating ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Integrating into Storyline...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Integrate into Storyline</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Tab 3: Original Upload */}
        {activeTab === 'original' && (
          <div className="flex-1 overflow-y-auto space-y-2 pr-1">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Pristine original file contents:</span>
              <span className="font-mono text-slate-200">{story.storyBibleFileName}</span>
            </div>
            <pre className="w-full p-4 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-300 font-mono leading-relaxed max-h-[460px] overflow-y-auto whitespace-pre-wrap">
              {story.originalStoryBibleText || 'No original Story Bible file was attached during import.'}
            </pre>
          </div>
        )}

        {/* Tab 4: Rules & Canon */}
        {activeTab === 'rules' && (
          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            {story.extractedCharacterProfiles && story.extractedCharacterProfiles.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5 mb-2">
                  <Users className="w-4 h-4 text-amber-400" />
                  Extracted Character Profiles ({story.extractedCharacterProfiles.length})
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {story.extractedCharacterProfiles.map((cp, i) => (
                    <div key={i} className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs space-y-1">
                      <p className="font-bold text-amber-300">{cp.name}</p>
                      {cp.personality && (
                        <p className="text-[11px] text-slate-300">Personality: {cp.personality}</p>
                      )}
                      {cp.facts?.map((f, j) => (
                        <p key={j} className="text-[10px] text-slate-400">
                          • {f}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {story.extractedContinuityRules && story.extractedContinuityRules.length > 0 ? (
              <div>
                <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5 mb-2">
                  <Sliders className="w-4 h-4 text-cyan-400" />
                  Continuity Rules &amp; Canon ({story.extractedContinuityRules.length})
                </h4>
                <div className="space-y-1.5">
                  {story.extractedContinuityRules.map((rule, i) => (
                    <div key={i} className="p-2.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 flex items-start gap-2">
                      <span className="text-amber-400 font-bold">⚖</span>
                      <span>{rule}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">No explicit continuity rules extracted yet.</p>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-xl cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
