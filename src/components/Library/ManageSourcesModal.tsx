import React, { useState, useEffect, useRef } from 'react';
import {
  BookRecord,
  ImportedSourceRecord,
  ImportedStoryRecord,
  ImportedMessage,
} from '../../types/vn';
import { SourceManagerService } from '../../services/sourceManager';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  X,
  FolderArchive,
  FileText,
  FileCode,
  Trash2,
  Eye,
  Upload,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  Clock,
  Layers,
  BookOpen,
  ArrowRight,
  ShieldCheck,
  Copy,
  Check,
  MessageSquare,
  Sparkles,
} from 'lucide-react';

interface ManageSourcesModalProps {
  book: BookRecord;
  story: ImportedStoryRecord | null;
  onStoryUpdated: (updatedStory: ImportedStoryRecord) => void;
  onClose: () => void;
}

export const ManageSourcesModal: React.FC<ManageSourcesModalProps> = ({
  book,
  story,
  onStoryUpdated,
  onClose,
}) => {
  const [sources, setSources] = useState<ImportedSourceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [feedbackNotice, setFeedbackNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // View Source Modal
  const [viewingSource, setViewingSource] = useState<ImportedSourceRecord | null>(null);
  const [viewTab, setViewTab] = useState<'dialogue' | 'raw'>('dialogue');
  const [isCopied, setIsCopied] = useState(false);

  // Delete Confirmation Modal
  const [deletingSource, setDeletingSource] = useState<ImportedSourceRecord | null>(null);
  const [deleteOption, setDeleteOption] = useState<'keep_dialogue' | 'remove_dialogue'>('keep_dialogue');
  const [isDeleting, setIsDeleting] = useState(false);

  // Import Another Transcript State
  const [isImportingOpen, setIsImportingOpen] = useState(false);
  const [newTranscriptFile, setNewTranscriptFile] = useState<File | null>(null);
  const [newStoryBibleFile, setNewStoryBibleFile] = useState<File | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bibleInputRef = useRef<HTMLInputElement>(null);

  // Replace Source State
  const [replacingSourceId, setReplacingSourceId] = useState<string | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  // Load sources
  const loadSources = async () => {
    try {
      setIsLoading(true);
      const loaded = await SourceManagerService.getSourcesForBook(book.id);
      setSources(loaded);
    } catch (err: any) {
      console.error('Failed to load sources:', err);
      setFeedbackNotice({ type: 'error', message: err.message || 'Failed to load imported sources.' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadSources();
  }, [book.id]);

  // Format date helper
  const formatDate = (timestamp: number) => {
    if (!timestamp) return 'Unknown date';
    const d = new Date(timestamp);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // Handle Delete Confirmed
  const handleConfirmDelete = async () => {
    if (!deletingSource) return;
    try {
      setIsDeleting(true);
      const res = await SourceManagerService.deleteSource({
        sourceId: deletingSource.id,
        bookId: book.id,
        removeDialogue: deleteOption === 'remove_dialogue',
      });

      // Reload fresh story record
      const refreshedStory = await assetRepository.getImportedStory(book.activeStoryId);
      if (refreshedStory) {
        onStoryUpdated(refreshedStory);
      }

      await loadSources();
      setFeedbackNotice({
        type: 'success',
        message:
          deleteOption === 'remove_dialogue'
            ? `Source "${deletingSource.fileName}" deleted and ${res.removedDialogueCount} dialogue entries were removed. (${res.remainingDialogueCount} continuous turns remaining).`
            : `Source file "${deletingSource.fileName}" deleted. All incorporated story dialogue was preserved.`,
      });
      setDeletingSource(null);
    } catch (err: any) {
      console.error('Delete source failed:', err);
      setFeedbackNotice({ type: 'error', message: err.message || 'Failed to delete imported source.' });
    } finally {
      setIsDeleting(false);
    }
  };

  // Handle Import Another Transcript or Story Bible
  const handlePerformImport = async () => {
    if (!newTranscriptFile && !newStoryBibleFile) {
      setFeedbackNotice({ type: 'error', message: 'Please select a conversation transcript (.json) or Story Bible document (.txt, .md, .json).' });
      return;
    }

    try {
      setIsImporting(true);
      setFeedbackNotice(null);

      // Case 1: Standalone Story Bible integration
      if (!newTranscriptFile && newStoryBibleFile) {
        const bibleText = await newStoryBibleFile.text();
        const validation = SourceManagerService.validateStoryBibleText(bibleText);
        if (!validation.isValid) {
          throw new Error(validation.error || 'Invalid Story Bible file format.');
        }

        const res = await SourceManagerService.integrateStoryBibleIntoBook({
          bookId: book.id,
          fileName: newStoryBibleFile.name,
          bibleText,
        });

        onStoryUpdated(res.updatedStory);
        await loadSources();

        setFeedbackNotice({
          type: 'success',
          message: `Successfully integrated authoritative Story Bible "${newStoryBibleFile.name}" into ${book.title}! Extracted ${res.extractedRulesCount} canon rules and ${res.extractedProfilesCount} character profiles.`,
        });

        setNewStoryBibleFile(null);
        setIsImportingOpen(false);
        return;
      }

      // Case 2: Transcript with optional Story Bible
      if (newTranscriptFile) {
        const rawJson = await newTranscriptFile.text();
        let storyBibleText: string | undefined = undefined;
        let storyBibleFileName: string | undefined = undefined;

        if (newStoryBibleFile) {
          storyBibleText = await newStoryBibleFile.text();
          storyBibleFileName = newStoryBibleFile.name;
        }

        const res = await SourceManagerService.integrateTranscriptIntoBook({
          bookId: book.id,
          fileName: newTranscriptFile.name,
          rawJson,
          storyBibleFileName,
          storyBibleText,
        });

        onStoryUpdated(res.updatedStory);
        await loadSources();

        setFeedbackNotice({
          type: 'success',
          message: `Successfully integrated ${res.newMessagesCount} messages from "${newTranscriptFile.name}" into the unified story history!${storyBibleText ? ` (Authoritative Story Bible "${storyBibleFileName}" linked)` : ''}`,
        });

        setNewTranscriptFile(null);
        setNewStoryBibleFile(null);
        setIsImportingOpen(false);
      }
    } catch (err: any) {
      console.error('Integration failed:', err);
      // Show actual error and preserve the uploaded file(s) in state
      setFeedbackNotice({ type: 'error', message: err.message || 'Failed to integrate source into storyline.' });
    } finally {
      setIsImporting(false);
    }
  };

  // Handle Replace Source
  const handleFileReplaced = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !replacingSourceId) return;

    try {
      setIsLoading(true);
      const text = await file.text();
      await SourceManagerService.replaceSource(replacingSourceId, book.id, file.name, text);
      await loadSources();
      setFeedbackNotice({ type: 'success', message: `Replaced source with "${file.name}".` });
    } catch (err: any) {
      console.error('Replace failed:', err);
      setFeedbackNotice({ type: 'error', message: err.message || 'Failed to replace source.' });
    } finally {
      setReplacingSourceId(null);
      setIsLoading(false);
      e.target.value = '';
    }
  };

  // Parse raw JSON of viewingSource safely for preview
  const parsedPreviewMessages: ImportedMessage[] = React.useMemo(() => {
    if (!viewingSource) return [];
    try {
      const parsed = JSON.parse(viewingSource.rawContent);
      if (Array.isArray(parsed)) return parsed;
      if (parsed.messages && Array.isArray(parsed.messages)) return parsed.messages;
      return [];
    } catch {
      return [];
    }
  }, [viewingSource]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl space-y-6 my-auto flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-4 shrink-0">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
                <FolderArchive className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg font-serif font-bold text-slate-100 flex items-center gap-2">
                  <span>Manage Imported Sources</span>
                  <span className="text-xs font-sans font-normal px-2 py-0.5 rounded-full bg-slate-800 text-amber-300 border border-slate-700">
                    {book.title}
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Inspect, view, delete, or append imported source transcripts for this book's single continuous storyline.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsImportingOpen(true)}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-md transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Another Transcript</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Feedback Alert */}
        {feedbackNotice && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center justify-between gap-3 shrink-0 ${
              feedbackNotice.type === 'success'
                ? 'bg-emerald-950/80 border border-emerald-800 text-emerald-200'
                : 'bg-red-950/80 border border-red-800 text-red-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedbackNotice.type === 'success' ? (
                <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              )}
              <span>{feedbackNotice.message}</span>
            </div>
            <button
              onClick={() => setFeedbackNotice(null)}
              className="text-slate-400 hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Stats Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="p-3 bg-slate-950/50 rounded-xl border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Continuous Turns</div>
            <div className="text-lg font-bold font-mono text-amber-400 mt-0.5">
              {story?.parsedMessages?.length || 0}
            </div>
          </div>
          <div className="p-3 bg-slate-950/50 rounded-xl border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Tracked Sources</div>
            <div className="text-lg font-bold font-mono text-cyan-400 mt-0.5">
              {sources.length}
            </div>
          </div>
          <div className="p-3 bg-slate-950/50 rounded-xl border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Story Bible</div>
            <div className="text-xs font-semibold text-emerald-400 mt-1 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{story?.hasStoryBible ? 'Canon Active' : 'None Attached'}</span>
            </div>
          </div>
          <div className="p-3 bg-slate-950/50 rounded-xl border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Continuation Point</div>
            <div className="text-xs font-semibold text-slate-200 mt-1 truncate">
              {story?.continuationPoint?.lastSpeaker || 'Narrator'}
            </div>
          </div>
        </div>

        {/* Sources List / Table */}
        <div className="flex-1 overflow-y-auto space-y-3 min-h-[220px]">
          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-400 space-y-2">
              <RefreshCw className="w-6 h-6 animate-spin text-amber-400" />
              <p className="text-xs">Loading imported sources...</p>
            </div>
          ) : sources.length === 0 ? (
            <div className="py-12 text-center text-slate-400 border border-dashed border-slate-800 rounded-xl p-6">
              <FileCode className="w-8 h-8 text-slate-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-300">No imported sources tracked yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Upload a DeepSeek conversation transcript JSON to incorporate it into this book's continuous storyline.
              </p>
              <button
                type="button"
                onClick={() => setIsImportingOpen(true)}
                className="mt-4 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import First Transcript</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-xl overflow-hidden bg-slate-950/40">
              {sources.map((src) => (
                <div
                  key={src.id}
                  className="p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 hover:bg-slate-800/30 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                      {src.sourceType === 'story_bible' ? (
                        <BookOpen className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <FileCode className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-200 text-xs truncate max-w-xs sm:max-w-md">
                          {src.fileName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-800 text-slate-400 border border-slate-700">
                          {src.sourceType === 'story_bible'
                            ? 'Story Bible'
                            : src.sourceType === 'combined'
                            ? 'Transcript + Bible'
                            : 'Transcript'}
                        </span>
                        {src.isIncorporated ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-950/80 text-emerald-400 border border-emerald-800/60 flex items-center gap-1">
                            <CheckCircle className="w-2.5 h-2.5" />
                            <span>Incorporated in Story</span>
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-cyan-950/80 text-cyan-400 border border-cyan-800/60">
                            Source File Only
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-400 mt-1">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-500" />
                          <span>{formatDate(src.importedAt)}</span>
                        </span>
                        <span>•</span>
                        <span className="text-amber-400/90 font-mono">
                          {src.messageCount} {src.messageCount === 1 ? 'message' : 'messages'}
                        </span>
                        {src.summary && (
                          <>
                            <span>•</span>
                            <span className="text-slate-500 truncate max-w-xs">
                              {src.summary}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewingSource(src)}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-100 rounded-lg text-xs font-medium border border-slate-700 transition-colors cursor-pointer flex items-center gap-1"
                      title="View source messages & raw file"
                    >
                      <Eye className="w-3.5 h-3.5 text-cyan-400" />
                      <span>View</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setReplacingSourceId(src.id);
                        replaceInputRef.current?.click();
                      }}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-100 rounded-lg text-xs font-medium border border-slate-700 transition-colors cursor-pointer flex items-center gap-1"
                      title="Replace source file"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                      <span>Replace</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDeletingSource(src);
                        setDeleteOption('keep_dialogue');
                      }}
                      className="px-2.5 py-1.5 bg-red-950/40 hover:bg-red-950/80 text-red-300 hover:text-red-200 rounded-lg text-xs font-medium border border-red-900/40 transition-colors cursor-pointer flex items-center gap-1"
                      title="Delete source file"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-red-400" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Hidden File Input for Replace */}
        <input
          type="file"
          ref={replaceInputRef}
          onChange={handleFileReplaced}
          accept=".json,.txt"
          className="hidden"
        />

        {/* Modal Footer */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <span>
            Book storyline is continuous. Deleting sources never deletes the Story Bible or the book.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-200 font-semibold rounded-xl transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>

      {/* Delete Source Dialog Modal (Option A vs Option B) */}
      {deletingSource && (
        <div className="fixed inset-0 z-60 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-red-900/40 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-red-400">
              <div className="w-10 h-10 rounded-xl bg-red-950/80 border border-red-800/60 flex items-center justify-center text-red-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-serif font-bold text-lg text-slate-100">
                  Delete Imported Source
                </h3>
                <p className="text-xs text-red-300/80">Choose how to handle the associated story dialogue</p>
              </div>
            </div>

            <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800 text-xs space-y-1">
              <div>
                <span className="text-slate-400">File:</span>{' '}
                <strong className="text-slate-200">{deletingSource.fileName}</strong>
              </div>
              <div>
                <span className="text-slate-400">Import Date:</span>{' '}
                <span className="text-slate-300">{formatDate(deletingSource.importedAt)}</span>
              </div>
              <div>
                <span className="text-slate-400">Extracted Messages:</span>{' '}
                <span className="text-amber-400 font-mono font-semibold">{deletingSource.messageCount} turns</span>
              </div>
            </div>

            {/* Radio Options A vs B */}
            <div className="space-y-2.5">
              <label
                className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                  deleteOption === 'keep_dialogue'
                    ? 'bg-amber-500/10 border-amber-500/50 text-slate-100'
                    : 'bg-slate-950/40 border-slate-800 text-slate-300 hover:bg-slate-800/30'
                }`}
              >
                <input
                  type="radio"
                  name="delete_opt"
                  checked={deleteOption === 'keep_dialogue'}
                  onChange={() => setDeleteOption('keep_dialogue')}
                  className="mt-0.5 text-amber-500 focus:ring-amber-500"
                />
                <div>
                  <div className="font-semibold text-xs text-amber-300">
                    Option A: Delete source file only (Keep dialogue)
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Removes this uploaded backup record. The dialogue already incorporated into the book's story remains intact.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                  deleteOption === 'remove_dialogue'
                    ? 'bg-red-500/10 border-red-500/50 text-slate-100'
                    : 'bg-slate-950/40 border-slate-800 text-slate-300 hover:bg-slate-800/30'
                }`}
              >
                <input
                  type="radio"
                  name="delete_opt"
                  checked={deleteOption === 'remove_dialogue'}
                  onChange={() => setDeleteOption('remove_dialogue')}
                  className="mt-0.5 text-red-500 focus:ring-red-500"
                />
                <div>
                  <div className="font-semibold text-xs text-red-400">
                    Option B: Delete source file AND remove dialogue entries
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Removes this source record AND deletes the {deletingSource.messageCount} dialogue turns originating from this import from the continuous story history.
                  </p>
                </div>
              </label>
            </div>

            <div className="p-2.5 bg-emerald-950/30 rounded-xl border border-emerald-900/40 text-[11px] text-emerald-300/90 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Safe guarantee: The persistent Story Bible and book will NEVER be deleted.</span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeletingSource(null)}
                disabled={isDeleting}
                className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className={`px-4 py-2 font-bold rounded-xl text-xs shadow-md transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50 ${
                  deleteOption === 'remove_dialogue'
                    ? 'bg-red-600 hover:bg-red-500 text-white'
                    : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                <span>
                  {isDeleting
                    ? 'Processing Deletion...'
                    : deleteOption === 'remove_dialogue'
                    ? 'Confirm Delete with Dialogue Removal'
                    : 'Confirm Delete Source Only'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* View Source Modal */}
      {viewingSource && (
        <div className="fixed inset-0 z-60 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3 shrink-0">
              <div>
                <h3 className="font-serif font-bold text-base text-slate-100 flex items-center gap-2">
                  <FileCode className="w-4 h-4 text-amber-400" />
                  <span>{viewingSource.fileName}</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Imported on {formatDate(viewingSource.importedAt)} • {viewingSource.messageCount} messages
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingSource(null)}
                className="p-1 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* View Tabs */}
            <div className="flex items-center gap-2 border-b border-slate-800 pb-2 shrink-0">
              <button
                type="button"
                onClick={() => setViewTab('dialogue')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  viewTab === 'dialogue'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                Extracted Turns ({parsedPreviewMessages.length})
              </button>
              <button
                type="button"
                onClick={() => setViewTab('raw')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  viewTab === 'raw'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                Raw Source File
              </button>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(viewingSource.rawContent);
                  setIsCopied(true);
                  setTimeout(() => setIsCopied(false), 2000);
                }}
                className="ml-auto px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-md text-[11px] flex items-center gap-1 cursor-pointer"
              >
                {isCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{isCopied ? 'Copied' : 'Copy Content'}</span>
              </button>
            </div>

            {/* View Content Body */}
            <div className="flex-1 overflow-y-auto space-y-2 p-3 bg-slate-950 rounded-xl border border-slate-800/80 font-mono text-xs">
              {viewTab === 'dialogue' ? (
                parsedPreviewMessages.length > 0 ? (
                  parsedPreviewMessages.map((msg, i) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-sans space-y-1"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-amber-400">{msg.speaker || msg.role}</span>
                        <span className="text-slate-500 uppercase text-[10px]">{msg.role}</span>
                      </div>
                      <p className="text-slate-300 leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-slate-500 text-center py-6 font-sans">
                    No individual parsed messages cached in raw view. Check Raw Source File tab.
                  </p>
                )
              ) : (
                <pre className="text-slate-300 whitespace-pre-wrap text-[11px] leading-relaxed">
                  {viewingSource.rawContent}
                </pre>
              )}
            </div>

            <div className="flex justify-end pt-2 shrink-0">
              <button
                type="button"
                onClick={() => setViewingSource(null)}
                className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import Another Transcript Modal */}
      {isImportingOpen && (
        <div className="fixed inset-0 z-60 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Upload className="w-5 h-5 text-amber-400" />
                <h3 className="font-serif font-bold text-base text-slate-100">
                  Import Transcript into Unified Story
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsImportingOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Upload a new DeepSeek conversation transcript. NovelCraft will parse and append its dialogue in chronological order directly into{' '}
              <strong className="text-amber-300 font-semibold">{book.title}</strong>'s continuous story history.
            </p>

            <div className="space-y-4">
              {/* Transcript File Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                  <FileCode className="w-3.5 h-3.5 text-amber-400" />
                  <span>DeepSeek Conversation JSON (Required)</span>
                </label>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="p-4 border-2 border-dashed border-slate-700 hover:border-amber-500/60 rounded-xl bg-slate-950/60 cursor-pointer text-center transition-colors"
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept=".json"
                    onChange={(e) => setNewTranscriptFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  {newTranscriptFile ? (
                    <div className="flex items-center justify-center gap-2 text-emerald-400 text-xs font-semibold">
                      <CheckCircle className="w-4 h-4" />
                      <span>{newTranscriptFile.name} ({(newTranscriptFile.size / 1024).toFixed(1)} KB)</span>
                    </div>
                  ) : (
                    <div className="text-slate-400 text-xs">
                      <Upload className="w-5 h-5 text-slate-500 mx-auto mb-1" />
                      <span>Click to select DeepSeek transcript (.json)</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Story Bible File Input (Optional) */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Story Bible (.txt, .md, or .json) (Optional)</span>
                </label>
                <div
                  onClick={() => bibleInputRef.current?.click()}
                  className="p-3 border border-dashed border-slate-800 hover:border-emerald-500/60 rounded-xl bg-slate-950/40 cursor-pointer text-center transition-colors"
                >
                  <input
                    type="file"
                    ref={bibleInputRef}
                    accept=".txt,.md,.json"
                    onChange={(e) => setNewStoryBibleFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  {newStoryBibleFile ? (
                    <div className="flex items-center justify-center gap-2 text-emerald-400 text-xs font-semibold">
                      <CheckCircle className="w-4 h-4" />
                      <span>{newStoryBibleFile.name}</span>
                    </div>
                  ) : (
                    <div className="text-slate-500 text-xs">
                      <span>Click to attach additional Story Bible canon rules</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsImportingOpen(false)}
                disabled={isImporting}
                className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-slate-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePerformImport}
                disabled={isImporting || (!newTranscriptFile && !newStoryBibleFile)}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-md transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {isImporting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Integrating into Story...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Integrate into Storyline</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
