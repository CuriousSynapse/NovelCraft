import React, { useState, useRef, useEffect } from 'react';
import {
  BookRecord,
  ImportedStoryRecord,
  PlayerCharacterProfile,
  BookInitializationWorkflow,
} from '../../types/vn';
import {
  SAMPLE_CHARACTER_TEMPLATE_TXT,
  validateCharacterProfileFile,
  extractCharacterNameFromText,
  extractStructuredAttributesFromText,
  savePlayerCharacterToLocalStorage,
  loadPlayerCharacterFromLocalStorage,
  clearPlayerCharacterFromLocalStorage,
} from '../../services/playerCharacterProfileService';
import {
  Wand2,
  Upload,
  Download,
  FileText,
  Trash2,
  Check,
  AlertCircle,
  User,
  Sparkles,
  RefreshCw,
  X,
} from 'lucide-react';

interface CharacterCreationStudioProps {
  book: BookRecord;
  story: ImportedStoryRecord;
  onUpdateStory: (updatedStory: ImportedStoryRecord, updatedBook: BookRecord) => Promise<void>;
  onComplete: () => void;
  isModal?: boolean;
  onClose?: () => void;
}

export const CharacterCreationStudio: React.FC<CharacterCreationStudioProps> = ({
  book,
  story,
  onUpdateStory,
  onComplete,
  isModal = false,
  onClose,
}) => {
  const gameConfig = story.gameBibleConfig || book.gameBibleConfig;
  const existingProfile =
    story.playerCharacterProfile ||
    book.playerCharacterProfile ||
    loadPlayerCharacterFromLocalStorage(book.id);

  const reconstructLegacyText = (prof?: PlayerCharacterProfile | null): string => {
    if (!prof) return '';
    if (prof.rawProfileText && prof.rawProfileText.trim()) {
      return prof.rawProfileText;
    }
    const entries = Object.entries(prof.attributes || {});
    if (entries.length > 0) {
      return entries.map(([k, v]) => `${k}: ${v}`).join('\n');
    }
    return prof.name ? `Name: ${prof.name}` : '';
  };

  const [profileText, setProfileText] = useState<string>(() =>
    reconstructLegacyText(existingProfile)
  );
  const [characterName, setCharacterName] = useState<string>(() => {
    if (existingProfile?.name?.trim()) return existingProfile.name.trim();
    const text = reconstructLegacyText(existingProfile);
    return extractCharacterNameFromText(text);
  });
  const [hasManualNameOverride, setHasManualNameOverride] = useState<boolean>(false);
  const [sourceFileName, setSourceFileName] = useState<string | undefined>(
    existingProfile?.sourceFileName
  );
  const [isDragActive, setIsDragActive] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync from localStorage if switching books while open
  useEffect(() => {
    const bookProfile =
      story.playerCharacterProfile ||
      book.playerCharacterProfile ||
      loadPlayerCharacterFromLocalStorage(book.id);
    if (bookProfile) {
      const nextText = reconstructLegacyText(bookProfile);
      setProfileText(nextText);
      setCharacterName(
        bookProfile.name?.trim() || extractCharacterNameFromText(nextText)
      );
      setSourceFileName(bookProfile.sourceFileName);
    }
  }, [book.id]);

  // Persist draft edits smoothly to localStorage so accidental refreshes keep uploaded text
  useEffect(() => {
    if (!profileText.trim() && !characterName.trim()) return;
    const resolvedName =
      characterName.trim() || extractCharacterNameFromText(profileText) || '';
    if (!resolvedName && !profileText.trim()) return;

    savePlayerCharacterToLocalStorage(book.id, {
      name: resolvedName || 'Protagonist',
      creationMethod: 'text_file',
      rawProfileText: profileText,
      sourceFileName,
      attributes: extractStructuredAttributesFromText(profileText),
      confirmedAt: existingProfile?.confirmedAt || Date.now(),
    });
  }, [profileText, characterName, sourceFileName, book.id]);

  const handleDownloadSampleTemplate = () => {
    const blob = new Blob([SAMPLE_CHARACTER_TEMPLATE_TXT], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'character_profile_template.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const processUploadedFile = (file: File) => {
    setUploadError(null);

    const preCheck = validateCharacterProfileFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!preCheck.valid) {
      setUploadError(preCheck.error || 'Invalid file type.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const contentCheck = validateCharacterProfileFile(
        { name: file.name, type: file.type, size: file.size },
        content
      );
      if (!contentCheck.valid) {
        setUploadError(contentCheck.error || 'The uploaded file is empty or unreadable.');
        return;
      }

      const extracted = extractCharacterNameFromText(content);
      setProfileText(content);
      setSourceFileName(file.name);
      setHasManualNameOverride(false);
      if (extracted) {
        setCharacterName(extracted);
      } else {
        setCharacterName('');
      }
    };
    reader.onerror = () => {
      setUploadError('Unable to read the selected file. Please try another .txt file.');
    };
    reader.readAsText(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processUploadedFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processUploadedFile(file);
    }
  };

  const handleTextChange = (nextText: string) => {
    setUploadError(null);
    setProfileText(nextText);

    const extracted = extractCharacterNameFromText(nextText);
    if (!hasManualNameOverride) {
      setCharacterName(extracted);
    } else if (!characterName.trim() && extracted) {
      setCharacterName(extracted);
    }
  };

  const handleClearProfile = () => {
    setProfileText('');
    setCharacterName('');
    setHasManualNameOverride(false);
    setSourceFileName(undefined);
    setUploadError(null);
    clearPlayerCharacterFromLocalStorage(book.id);
  };

  const extractedNamePreview = extractCharacterNameFromText(profileText);
  const effectiveCharacterName =
    characterName.trim() || extractedNamePreview || '';

  const handleConfirmAndSave = async () => {
    if (!profileText.trim()) {
      setUploadError(
        'Please upload a .txt/.md character file or paste your character description before continuing.'
      );
      return;
    }

    const finalName = effectiveCharacterName || 'Protagonist';
    const parsedAttributes = extractStructuredAttributesFromText(profileText);
    const startingScene =
      gameConfig?.startingSceneName || 'One Month Before Hogwarts Begins — The Owl Post';

    try {
      setIsSaving(true);
      setUploadError(null);

      const playerProfile: PlayerCharacterProfile = {
        name: finalName,
        creationMethod: 'text_file',
        rawProfileText: profileText.trim(),
        sourceFileName,
        attributes: {
          ...parsedAttributes,
          Name: finalName,
        },
        startingScene,
        startingFavorability: gameConfig?.initialFavorability,
        confirmedAt: Date.now(),
      };

      // Persist immediately in localStorage
      savePlayerCharacterToLocalStorage(book.id, playerProfile);

      if (isModal) {
        // Mid-story profile update: preserve existing continuation point and conversation history
        const updatedStory: ImportedStoryRecord = {
          ...story,
          playerCharacterProfile: playerProfile,
          updatedAt: Date.now(),
        };
        const updatedBook: BookRecord = {
          ...book,
          playerCharacterProfile: playerProfile,
          updatedAt: Date.now(),
        };
        await onUpdateStory(updatedStory, updatedBook);
        onComplete();
        return;
      }

      // Initial onboarding completion
      const completedWorkflow: BookInitializationWorkflow = {
        state: 'story_in_progress',
        creationMethod: 'random',
        requiredAttributes: Object.keys(parsedAttributes),
        collectedAttributes: playerProfile.attributes,
        isConfirmed: true,
      };

      const updatedContinuation = {
        lastSpeaker: 'Narrator',
        lastDialogue: '',
        narration: `${startingScene}\n\nLetters from Hogwarts School of Witchcraft and Wizardry arrive by owl post. The parchment envelope is addressed to ${playerProfile.name}.`,
        backgroundId: story.continuationPoint?.backgroundId || 'bedroom_night',
        characters: [],
        choices: [
          {
            id: 'c1',
            text: 'Break the Wax Seal & Read the Letter',
            promptHint: `Open the Hogwarts acceptance letter delivered to ${playerProfile.name} and read the contents.`,
          },
          {
            id: 'c2',
            text: 'Inspect the Owl & Envelope Carefully',
            promptHint: `Examine the emerald ink and heavy parchment addressed to ${playerProfile.name} before opening.`,
          },
        ],
      };

      const updatedStory: ImportedStoryRecord = {
        ...story,
        playerCharacterProfile: playerProfile,
        initializationWorkflow: completedWorkflow,
        continuationPoint: updatedContinuation,
        updatedAt: Date.now(),
      };

      const updatedBook: BookRecord = {
        ...book,
        playerCharacterProfile: playerProfile,
        initializationWorkflow: completedWorkflow,
        currentChapter: book.currentChapter || 'The Owl Post',
        updatedAt: Date.now(),
      };

      await onUpdateStory(updatedStory, updatedBook);
      onComplete();
    } catch (err: any) {
      console.error('Failed to save character profile:', err);
      setUploadError(err?.message || 'Failed to save character profile. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const containerClasses = isModal
    ? 'bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]'
    : 'max-w-3xl w-full bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col my-4';

  const cardContent = (
    <div className={containerClasses}>
      {/* Top Header */}
      <div className="bg-gradient-to-r from-amber-950/80 via-slate-900 to-indigo-950/80 p-5 sm:p-6 border-b border-amber-900/30 flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1.5">
            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
              {isModal ? 'Player Character Profile' : 'Character Setup'}
            </span>
            <span className="text-xs text-slate-400">
              {book.universe} · {book.title}
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-serif font-bold text-slate-100 flex items-center gap-2.5">
            <Wand2 className="w-6 h-6 text-amber-400 shrink-0" />
            <span>Import or Edit Character Profile (.txt)</span>
          </h2>
        </div>

        {isModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close character profile editor"
            className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-slate-800/80 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <div className="p-5 sm:p-6 space-y-5 overflow-y-auto">
        {/* 1. Guideline Header / Checklist + Sample Template Download */}
        <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/35 space-y-3">
          <div className="flex items-start gap-2.5">
            <FileText className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs sm:text-[13px] text-slate-200 leading-relaxed">
              Upload or paste a <code className="font-mono text-amber-300">.txt</code> character profile. For best story integration, your description should at least include:{' '}
              <strong className="text-amber-300">
                Name, Hogwarts House, Blood Status / Background, Wand (wood, core, length), Patronus, Personality Traits, Appearance, and Relationships / Backstory
              </strong>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-amber-500/20">
            <span className="text-[11px] text-slate-400">
              Need a starting format? Download the starter template, fill it out, and drop it below.
            </span>
            <button
              type="button"
              onClick={handleDownloadSampleTemplate}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-amber-300 border border-amber-500/40 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              <span>Download Sample Template (.txt)</span>
            </button>
          </div>
        </div>

        {/* 2. Drag-and-Drop .txt Upload Box */}
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragEnter={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragActive(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!isDragActive) setIsDragActive(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragActive(false);
            }}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-all cursor-pointer select-none ${
              isDragActive
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-700 hover:border-amber-500/60 bg-slate-950/70 hover:bg-slate-950'
            }`}
          >
            <div className="flex flex-col items-center gap-2">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Upload className="w-5 h-5" />
              </div>
              <div className="space-y-0.5">
                <p className="text-xs sm:text-sm font-semibold text-slate-200">
                  {isDragActive
                    ? 'Drop your character .txt file here'
                    : sourceFileName
                    ? `Loaded: ${sourceFileName}`
                    : 'Drag & drop your .txt character file here, or click to browse'}
                </p>
                <p className="text-[11px] text-slate-400">
                  Supports <code className="font-mono text-slate-300">.txt</code> and{' '}
                  <code className="font-mono text-slate-300">.md</code> plain text files via FileReader
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Inline Error Message */}
        {uploadError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-red-950/70 border border-red-700/70 text-red-200 text-xs flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{uploadError}</span>
          </div>
        )}

        {/* Editable Character Profile Textarea */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="player-character-profile-textarea"
              className="text-xs font-semibold text-slate-200 flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Character Profile Text (Editable — injected directly into AI Story Context)</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-[11px] text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3 text-amber-400" />
                <span>Upload Different .txt File</span>
              </button>
              {profileText && (
                <button
                  type="button"
                  onClick={handleClearProfile}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-red-950/60 border border-slate-700 hover:border-red-700/60 rounded-lg text-[11px] text-slate-300 hover:text-red-300 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          <textarea
            id="player-character-profile-textarea"
            rows={11}
            value={profileText}
            onChange={(e) => handleTextChange(e.target.value)}
            placeholder={`Paste or type your character details here, or drop a .txt file above...\n\nExample:\nName: Lyra Blackwood\nHogwarts House: Slytherin\nBlood Status / Background: Pure-blood\nWand: 11½ inches, Black Walnut, Dragon Heartstring\nPatronus: Silver Fox\nPersonality Traits: Quietly observant, dry wit\nAppearance: Dark auburn hair, grey-green eyes\nRelationships / Backstory: ...`}
            className="w-full px-3.5 py-3 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl text-xs sm:text-[13px] text-slate-100 font-mono leading-relaxed focus:outline-none resize-y"
          />
        </div>

        {/* 3. Detected Character Name Badge / Editable Input */}
        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
              <User className="w-4 h-4" />
            </div>
            <div>
              <label
                htmlFor="detected-character-name-input"
                className="text-xs font-semibold text-slate-200 block"
              >
                Detected Character Name
              </label>
              <span className="text-[11px] text-slate-400">
                {extractedNamePreview
                  ? `Auto-extracted from Name line`
                  : 'Enter or add a "Name:" line so the AI knows what to call you'}
              </span>
            </div>
          </div>

          <input
            id="detected-character-name-input"
            type="text"
            value={characterName}
            onChange={(e) => {
              setHasManualNameOverride(true);
              setCharacterName(e.target.value);
            }}
            placeholder="e.g. Lyra Blackwood"
            className="sm:w-64 px-3 py-1.5 bg-slate-900 border border-slate-700 focus:border-amber-500 rounded-lg text-xs text-amber-200 font-semibold focus:outline-none"
          />
        </div>

        {/* Bottom Actions */}
        <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            Saved automatically to <code className="font-mono text-slate-300">localStorage</code> and linked to this book.
          </span>

          <div className="flex items-center gap-2 ml-auto">
            {isModal && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              onClick={handleConfirmAndSave}
              disabled={isSaving || !profileText.trim()}
              className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-slate-950 font-bold text-xs sm:text-sm shadow-lg flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>
                {isModal ? 'Save Character Profile' : 'Confirm Character & Launch Story'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (isModal) {
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
        {cardContent}
      </div>
    );
  }

  return (
    <div className="min-h-full w-full bg-slate-950 text-slate-100 flex flex-col justify-start items-center p-4 md:p-8 overflow-y-auto">
      {cardContent}
    </div>
  );
};
