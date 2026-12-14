import React, { useState } from 'react';
import {
  BookRecord,
  ImportedStoryRecord,
  NarrativeSettings,
  BookExportPackage,
  StoryBiblePolicy,
} from '../../types/vn';
import { BookManagerService } from '../../services/bookManager';
import { StoryImporterService } from '../../services/storyImporter';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  X,
  BookPlus,
  GitFork,
  Upload,
  Sparkles,
  Check,
  AlertCircle,
  FileCode,
  Shield,
  Layers,
  Palette,
} from 'lucide-react';

interface CreateBookModalProps {
  existingBooks: BookRecord[];
  initialTab?: 'optionA' | 'optionB' | 'optionC';
  onBookCreated: (book: BookRecord) => void;
  onClose: () => void;
}

const GRADIENT_PRESETS = [
  { id: 'emerald', label: 'Forest Emerald', class: 'from-emerald-950 via-slate-900 to-amber-950' },
  { id: 'indigo', label: 'Midnight Indigo', class: 'from-indigo-950 via-slate-900 to-purple-950' },
  { id: 'ruby', label: 'Velvet Crimson', class: 'from-red-950 via-slate-900 to-amber-900' },
  { id: 'sapphire', label: 'Deep Sapphire', class: 'from-blue-950 via-slate-900 to-cyan-950' },
  { id: 'amber', label: 'Burnished Amber', class: 'from-amber-950 via-slate-900 to-stone-900' },
  { id: 'obsidian', label: 'Dark Obsidian', class: 'from-slate-950 via-zinc-900 to-neutral-950' },
];

export const CreateBookModal: React.FC<CreateBookModalProps> = ({
  existingBooks,
  initialTab = 'optionA',
  onBookCreated,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'optionA' | 'optionB' | 'optionC'>(initialTab);

  // Option A State
  const [titleA, setTitleA] = useState('');
  const [universeA, setUniverseA] = useState('');
  const [genreA, setGenreA] = useState('Fantasy');
  const [descriptionA, setDescriptionA] = useState('');
  const [gradientA, setGradientA] = useState(GRADIENT_PRESETS[1].class);
  const [povA, setPovA] = useState<'first_person' | 'second_person' | 'third_person'>('second_person');
  const [writingStyleA, setWritingStyleA] = useState('Atmospheric descriptive prose, dynamic choice-driven branching, dialogue-rich');

  // Option A Optional Materials
  const [storyBiblePolicyA, setStoryBiblePolicyA] = useState<StoryBiblePolicy>('optional');
  const [gameBibleFileA, setGameBibleFileA] = useState<File | null>(null);
  const [storyBibleFileA, setStoryBibleFileA] = useState<File | null>(null);
  const [conversationFileA, setConversationFileA] = useState<File | null>(null);

  // Option B State
  const availableSourceBooks = existingBooks.filter((b) => b.status !== 'archived');
  const [selectedSourceBookId, setSelectedSourceBookId] = useState<string>(
    availableSourceBooks[0]?.id || ''
  );
  const [titleB, setTitleB] = useState('');
  const [descriptionB, setDescriptionB] = useState('');
  const [inheritStoryBible, setInheritStoryBible] = useState(true);
  const [inheritGameBible, setInheritGameBible] = useState(true);
  const [inheritRules, setInheritRules] = useState(true);
  const [inheritProfiles, setInheritProfiles] = useState(true);
  const [inheritAssets, setInheritAssets] = useState(true);
  const [inheritNarrativeSettings, setInheritNarrativeSettings] = useState(true);
  const [gradientB, setGradientB] = useState(GRADIENT_PRESETS[0].class);

  // Option C State
  const [packageFile, setPackageFile] = useState<File | null>(null);
  const [packagePreview, setPackagePreview] = useState<BookExportPackage | null>(null);
  const [importAsCopy, setImportAsCopy] = useState(true);

  // DeepSeek raw dual files state (Option C fallback)
  const [deepseekFile, setDeepseekFile] = useState<File | null>(null);
  const [bibleFile, setBibleFile] = useState<File | null>(null);
  const [rawTitleC, setRawTitleC] = useState('');
  const [rawUniverseC, setRawUniverseC] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Selected source book for Option B
  const selectedSourceBook = existingBooks.find((b) => b.id === selectedSourceBookId);

  // Handle Option A Submit
  const handleCreateOptionA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleA.trim()) {
      setErrorMessage('Please enter a book title.');
      return;
    }

    try {
      setIsLoading(true);
      setErrorMessage(null);
      const narrativeSettings: NarrativeSettings = {
        pov: povA,
        writingStyle: writingStyleA,
        tone: 'Immersive',
      };

      let gameBibleText: string | undefined = undefined;
      let gameBibleFileName: string | undefined = undefined;
      if (gameBibleFileA) {
        gameBibleText = await gameBibleFileA.text();
        gameBibleFileName = gameBibleFileA.name;
      }

      let storyBibleText: string | undefined = undefined;
      let storyBibleFileName: string | undefined = undefined;
      if (storyBibleFileA) {
        storyBibleText = await storyBibleFileA.text();
        storyBibleFileName = storyBibleFileA.name;
      }

      let conversationTranscriptJson: string | undefined = undefined;
      let conversationFileName: string | undefined = undefined;
      if (conversationFileA) {
        conversationTranscriptJson = await conversationFileA.text();
        conversationFileName = conversationFileA.name;
      }

      const result = await BookManagerService.createOptionABook({
        title: titleA,
        universe: universeA || 'Original',
        genre: genreA || 'Fantasy',
        description: descriptionA,
        coverGradient: gradientA,
        narrativeSettings,
        gameBibleText,
        gameBibleFileName,
        storyBibleText,
        storyBibleFileName,
        storyBiblePolicy: storyBiblePolicyA,
        conversationTranscriptJson,
        conversationFileName,
      });

      onBookCreated(result.book);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to create new book.');
    } finally {
      setIsLoading(false);
    }
  };

  // Handle Option B Submit
  const handleCreateOptionB = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSourceBook) {
      setErrorMessage('Please select a source book to continue the universe.');
      return;
    }
    if (!titleB.trim()) {
      setErrorMessage('Please enter a title for the sequel / continuation book.');
      return;
    }

    try {
      setIsLoading(true);
      setErrorMessage(null);

      const sourceStory = await assetRepository.getImportedStory(selectedSourceBook.activeStoryId);
      if (!sourceStory) {
        throw new Error(`Could not find source story for ${selectedSourceBook.title}.`);
      }

      const result = await BookManagerService.createOptionBBook({
        sourceBook: selectedSourceBook,
        sourceStory,
        title: titleB,
        universe: selectedSourceBook.universe,
        genre: selectedSourceBook.genre,
        description: descriptionB || `Sequel to ${selectedSourceBook.title}.`,
        coverGradient: gradientB,
        inheritStoryBible,
        inheritGameBible,
        inheritRules,
        selectedCharacterProfiles: inheritProfiles
          ? (sourceStory.extractedCharacterProfiles || []).map((cp) => cp.name)
          : [],
        inheritAssets,
        inheritNarrativeSettings,
      });

      onBookCreated(result.book);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to create continuation book.');
    } finally {
      setIsLoading(false);
    }
  };

  // Handle Option C Submit
  const handleCreateOptionC = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsLoading(true);
      setErrorMessage(null);

      if (packagePreview) {
        // Import standalone .novelcraft book package
        const result = await BookManagerService.importBookPackage(packagePreview, importAsCopy);
        onBookCreated(result.book);
        onClose();
        return;
      }

      if (deepseekFile) {
        // Import raw DeepSeek JSON conversation (+ optional Story Bible) into a new Book
        const transcriptText = await deepseekFile.text();
        const bgs = await assetRepository.getBackgrounds();
        const chars = await assetRepository.getCharacters();

        let storyBibleText = '';
        if (bibleFile) {
          storyBibleText = await bibleFile.text();
        }

        const parsedTranscript = StoryImporterService.parseConversationTranscript(
          transcriptText,
          deepseekFile.name,
          bgs,
          chars
        );

        let parsedBible = { text: '', characters: [] as any[], continuityRules: [] as string[] };
        if (bibleFile && storyBibleText) {
          parsedBible = StoryImporterService.parseStoryBible(storyBibleText, bibleFile.name);
        }

        const timestamp = Date.now();
        const bookId = `book_imp_${timestamp}_${Math.random().toString(36).substring(2, 6)}`;
        const storyId = `story_${bookId}`;

        const parsedStory: ImportedStoryRecord = {
          id: storyId,
          title: rawTitleC.trim() || deepseekFile.name.replace(/\.[^/.]+$/, ''),
          createdAt: timestamp,
          updatedAt: timestamp,
          transcriptFileName: deepseekFile.name,
          originalTranscriptJson: transcriptText,
          parsedMessages: parsedTranscript.messages,
          hasStoryBible: !!storyBibleText,
          storyBiblePolicy: 'optional',
          storyBibleFileName: bibleFile?.name,
          originalStoryBibleText: storyBibleText,
          editedStoryBibleText: storyBibleText,
          editableSummary: parsedTranscript.summary,
          extractedContinuityRules: parsedBible.continuityRules,
          extractedCharacterProfiles: parsedBible.characters,
          detectedCharacters: parsedTranscript.detectedCharacters,
          potentialConflicts: [],
          continuationPoint: parsedTranscript.continuationPoint,
        };

        const newBook: BookRecord = {
          id: bookId,
          title: parsedStory.title || 'Imported Story',
          universe: rawUniverseC || 'Original',
          genre: 'Fantasy / Roleplay',
          description: parsedStory.editableSummary || 'Imported DeepSeek visual novel roleplay.',
          status: 'in_progress',
          coverGradient: GRADIENT_PRESETS[0].class,
          createdAt: timestamp,
          updatedAt: timestamp,
          lastPlayedAt: timestamp,
          currentChapter: 'Chapter 1',
          activeStoryId: parsedStory.id,
          hasStoryBible: !!storyBibleText,
          storyBiblePolicy: 'optional',
          characterIds: parsedStory.detectedCharacters || [],
          backgroundIds: [],
          narrativeSettings: {
            pov: 'second_person',
            writingStyle: 'Choice-driven roleplay, atmospheric prose',
            tone: 'Immersive',
          },
        };

        await assetRepository.saveImportedStory(parsedStory);
        await assetRepository.saveBook(newBook);

        onBookCreated(newBook);
        onClose();
        return;
      }

      setErrorMessage('Please select a .novelcraft package or a DeepSeek JSON file to import.');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to import book.');
    } finally {
      setIsLoading(false);
    }
  };

  // Handle .novelcraft file selection
  const handleSelectPackageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setErrorMessage(null);
      setPackageFile(file);
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.type === 'novelcraft_book_package' && parsed.book && parsed.story) {
        setPackagePreview(parsed);
      } else {
        // Fallback or generic package
        setErrorMessage('This file is not a standalone book package. You can also import DeepSeek JSON below.');
      }
    } catch (err) {
      setErrorMessage('Could not parse file as JSON.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col my-8">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-amber-600 to-amber-400 flex items-center justify-center text-slate-950 font-bold shadow-md">
              <BookPlus className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-serif font-bold text-lg text-slate-100">
                Create New Book
              </h3>
              <p className="text-xs text-slate-400">
                Choose how you want to author or import your story
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3 Tabs Selection */}
        <div className="grid grid-cols-3 border-b border-slate-800 bg-slate-950/30 p-2 gap-2 text-xs font-medium">
          <button
            type="button"
            onClick={() => setActiveTab('optionA')}
            className={`py-2.5 px-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all ${
              activeTab === 'optionA'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <BookPlus className="w-4 h-4" />
            <span>Option A: New Book</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('optionB')}
            className={`py-2.5 px-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all ${
              activeTab === 'optionB'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <GitFork className="w-4 h-4" />
            <span>Option B: Continue Universe</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('optionC')}
            className={`py-2.5 px-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all ${
              activeTab === 'optionC'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <Upload className="w-4 h-4" />
            <span>Option C: Import Book</span>
          </button>
        </div>

        {/* Error message */}
        {errorMessage && (
          <div className="mx-6 mt-4 p-3 bg-red-950/50 border border-red-800/50 rounded-xl text-red-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Content Body */}
        <div className="p-6 overflow-y-auto max-h-[65vh]">
          {/* OPTION A: Completely New Book */}
          {activeTab === 'optionA' && (
            <form onSubmit={handleCreateOptionA} className="space-y-4">
              <div className="p-3 bg-slate-950/40 rounded-xl border border-slate-800 text-xs text-slate-300 leading-relaxed">
                Create an independent blank book with fresh context, empty dialogue history, and no inherited Story Bible. No AI generation calls are triggered automatically.
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Book Title *
                </label>
                <input
                  type="text"
                  required
                  value={titleA}
                  onChange={(e) => setTitleA(e.target.value)}
                  placeholder="e.g. Chronicles of the Silver Sanctum"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                    Universe / Setting
                  </label>
                  <input
                    type="text"
                    value={universeA}
                    onChange={(e) => setUniverseA(e.target.value)}
                    placeholder="e.g. Original Fantasy, Sci-Fi Colony, Historical Mystery"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                    Genre
                  </label>
                  <input
                    type="text"
                    value={genreA}
                    onChange={(e) => setGenreA(e.target.value)}
                    placeholder="e.g. Dark Fantasy, Mystery, Romance"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Short Description
                </label>
                <textarea
                  rows={2}
                  value={descriptionA}
                  onChange={(e) => setDescriptionA(e.target.value)}
                  placeholder="Brief synopsis of this book's premise..."
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500 resize-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
                  Cover Aesthetic Theme
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {GRADIENT_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setGradientA(p.class)}
                      className={`h-14 rounded-xl bg-gradient-to-br ${p.class} border-2 flex items-center justify-center p-2 text-left transition-all ${
                        gradientA === p.class
                          ? 'border-amber-400 shadow-md ring-2 ring-amber-400/20'
                          : 'border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <span className="text-[11px] font-medium text-slate-200 drop-shadow">
                        {p.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Starting Materials (Game Bible, Story Bible, Previous Transcript) */}
              <div className="pt-2 border-t border-slate-800/80 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Optional Story Materials
                  </span>
                  <span className="text-[10px] text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded-full">
                    All Optional
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Provide custom lore, game mechanics, or previous conversation history. You can supply none, any, or all of these.
                </p>

                {/* 1. Game Bible / Instructions */}
                <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <FileCode className="w-3.5 h-3.5 text-amber-400" />
                      <span>Game Instructions / Game Bible</span>
                    </label>
                    <span className="text-[10px] uppercase font-bold text-slate-400 px-1.5 py-0.5 rounded bg-slate-800/60">
                      Optional
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mb-2 leading-tight">
                    Rules, character creation steps (e.g. 11 attributes, random/manual), favorability, and opening scenes.
                  </p>
                  <input
                    type="file"
                    accept=".txt,.md,.json"
                    onChange={(e) => setGameBibleFileA(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700 cursor-pointer"
                  />
                  {gameBibleFileA && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                      <Check className="w-3.5 h-3.5" />
                      <span>Loaded: {gameBibleFileA.name}</span>
                    </div>
                  )}
                </div>

                {/* 2. Story Bible / Lore */}
                <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80 space-y-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-amber-400" />
                      <span>Story Bible / Lore Reference</span>
                    </label>
                    <span className="text-[10px] uppercase font-bold text-slate-400 px-1.5 py-0.5 rounded bg-slate-800/60">
                      Optional
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-tight">
                    Established canon, character backgrounds, universe facts, and narrative continuity rules. Independent stories do not require one.
                  </p>
                  <div>
                    <label className="block text-[11px] text-slate-300 font-medium mb-1">
                      Story Bible Context Policy
                    </label>
                    <select
                      value={storyBiblePolicyA}
                      onChange={(e) => setStoryBiblePolicyA(e.target.value as StoryBiblePolicy)}
                      className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-500"
                    >
                      <option value="optional">Story Bible Optional (Default — no warning if empty)</option>
                      <option value="none">No Story Bible Needed (Standalone original story)</option>
                      <option value="required">Story Bible Required (Show notice if missing)</option>
                    </select>
                  </div>
                  <input
                    type="file"
                    accept=".txt,.md,.json"
                    onChange={(e) => setStoryBibleFileA(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700 cursor-pointer"
                  />
                  {storyBibleFileA && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                      <Check className="w-3.5 h-3.5" />
                      <span>Loaded: {storyBibleFileA.name}</span>
                    </div>
                  )}
                </div>

                {/* 3. Previous Conversation Transcript */}
                <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>Previous Conversation Transcript</span>
                    </label>
                    <span className="text-[10px] uppercase font-bold text-slate-400 px-1.5 py-0.5 rounded bg-slate-800/60">
                      Optional
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mb-2 leading-tight">
                    Only upload if continuing a prior conversation. If omitted, your book starts with fresh, empty dialogue history.
                  </p>
                  <input
                    type="file"
                    accept=".json"
                    onChange={(e) => setConversationFileA(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700 cursor-pointer"
                  />
                  {conversationFileA && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                      <Check className="w-3.5 h-3.5" />
                      <span>Loaded: {conversationFileA.name}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-sm shadow-md transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <BookPlus className="w-4 h-4" />
                  <span>Create Completely New Book</span>
                </button>
              </div>
            </form>
          )}

          {/* OPTION B: Continue Existing Universe */}
          {activeTab === 'optionB' && (
            <form onSubmit={handleCreateOptionB} className="space-y-4">
              <div className="p-3 bg-amber-950/30 rounded-xl border border-amber-800/40 text-xs text-amber-200/90 leading-relaxed">
                Branch into a new chapter or sequel in an established universe. You can selectively inherit the Story Bible, canon rules, character profiles, and assets.
                <span className="block mt-1 font-semibold text-amber-300">
                  Strict Isolation: The previous conversation transcript is NOT copied. The source book remains 100% untouched.
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Select Source Book to Continue *
                </label>
                <select
                  value={selectedSourceBookId}
                  onChange={(e) => {
                    setSelectedSourceBookId(e.target.value);
                    const sb = existingBooks.find((b) => b.id === e.target.value);
                    if (sb) {
                      setTitleB(`${sb.title} - Book II`);
                    }
                  }}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
                >
                  {availableSourceBooks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.universe || 'Original'} - {b.genre})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  New Sequel / Continuation Book Title *
                </label>
                <input
                  type="text"
                  required
                  value={titleB}
                  onChange={(e) => setTitleB(e.target.value)}
                  placeholder="e.g. Chronicles of the Silver Sanctum: Part II"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Sequel Synopsis / Description
                </label>
                <textarea
                  rows={2}
                  value={descriptionB}
                  onChange={(e) => setDescriptionB(e.target.value)}
                  placeholder="Brief synopsis of this continuation arc..."
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500 resize-none"
                />
              </div>

              {/* Granular Inheritance Checkboxes */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
                  Selectable Universe Lore Inheritance
                </label>
                <div className="space-y-2 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                  <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inheritStoryBible}
                      onChange={(e) => setInheritStoryBible(e.target.checked)}
                      className="mt-0.5 rounded text-amber-500 focus:ring-0"
                    />
                    <div>
                      <span className="font-semibold text-slate-100">Inherit Story Bible Lore &amp; Canon</span>
                      <p className="text-slate-400 text-[11px]">Copies authoritative worldbuilding notes &amp; canon text into the new book.</p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inheritGameBible}
                      onChange={(e) => setInheritGameBible(e.target.checked)}
                      className="mt-0.5 rounded text-amber-500 focus:ring-0"
                    />
                    <div>
                      <span className="font-semibold text-slate-100">Inherit Game Instructions / Game Bible</span>
                      <p className="text-slate-400 text-[11px]">Copies game mechanics, favorability rules, and operational guidelines.</p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inheritRules}
                      onChange={(e) => setInheritRules(e.target.checked)}
                      className="mt-0.5 rounded text-amber-500 focus:ring-0"
                    />
                    <div>
                      <span className="font-semibold text-slate-100">Inherit Continuity Rules</span>
                      <p className="text-slate-400 text-[11px]">Enforces consistent world and story continuity rules in AI prompts.</p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inheritProfiles}
                      onChange={(e) => setInheritProfiles(e.target.checked)}
                      className="mt-0.5 rounded text-amber-500 focus:ring-0"
                    />
                    <div>
                      <span className="font-semibold text-slate-100">Inherit Character Fact Profiles</span>
                      <p className="text-slate-400 text-[11px]">Keeps established character backgrounds, traits, and personalities.</p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inheritAssets}
                      onChange={(e) => setInheritAssets(e.target.checked)}
                      className="mt-0.5 rounded text-amber-500 focus:ring-0"
                    />
                    <div>
                      <span className="font-semibold text-slate-100">Link Visual Assets (Backgrounds &amp; Characters)</span>
                      <p className="text-slate-400 text-[11px]">Shares sprite expressions and staged backgrounds without duplicating files.</p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inheritNarrativeSettings}
                      onChange={(e) => setInheritNarrativeSettings(e.target.checked)}
                      className="mt-0.5 rounded text-amber-500 focus:ring-0"
                    />
                    <div>
                      <span className="font-semibold text-slate-100">Inherit Narrative Tone &amp; AI Config</span>
                      <p className="text-slate-400 text-[11px]">Maintains the same writing style, POV, and model temperature.</p>
                    </div>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
                  Cover Aesthetic Theme
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {GRADIENT_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setGradientB(p.class)}
                      className={`h-14 rounded-xl bg-gradient-to-br ${p.class} border-2 flex items-center justify-center p-2 text-left transition-all ${
                        gradientB === p.class
                          ? 'border-amber-400 shadow-md ring-2 ring-amber-400/20'
                          : 'border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <span className="text-[11px] font-medium text-slate-200 drop-shadow">
                        {p.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading || !availableSourceBooks.length}
                  className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-sm shadow-md transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <GitFork className="w-4 h-4" />
                  <span>Create Continuation Book</span>
                </button>
              </div>
            </form>
          )}

          {/* OPTION C: Import Book Package */}
          {activeTab === 'optionC' && (
            <form onSubmit={handleCreateOptionC} className="space-y-4">
              <div className="p-3 bg-slate-950/40 rounded-xl border border-slate-800 text-xs text-slate-300 leading-relaxed">
                Restore a standalone <code className="text-amber-400">.novelcraft</code> book package or upload a DeepSeek JSON conversation to generate a new book.
              </div>

              {/* Package Upload */}
              <div className="border-2 border-dashed border-slate-700 hover:border-amber-500/60 rounded-xl p-5 text-center transition-colors bg-slate-950/40">
                <Upload className="w-8 h-8 text-amber-400 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-200 mb-1">
                  Upload Standalone Book Package (.novelcraft)
                </p>
                <p className="text-xs text-slate-400 mb-3">
                  Restores complete book metadata, story lore, dialogue history, and linked sprites
                </p>
                <input
                  type="file"
                  accept=".novelcraft,.json"
                  onChange={handleSelectPackageFile}
                  className="block w-full text-xs text-slate-400 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-amber-500 file:text-slate-950 hover:file:bg-amber-400 cursor-pointer"
                />
              </div>

              {packagePreview && (
                <div className="p-3 bg-emerald-950/30 border border-emerald-800/40 rounded-xl text-xs space-y-1">
                  <div className="flex items-center gap-2 text-emerald-300 font-semibold">
                    <Check className="w-4 h-4" />
                    <span>Valid Book Package: {packagePreview.book.title}</span>
                  </div>
                  <p className="text-slate-300">
                    Universe: <span className="text-amber-300">{packagePreview.book.universe}</span> • {packagePreview.story.parsedMessages?.length || 0} dialogue turns
                  </p>
                </div>
              )}

              {/* Deduplication Protection */}
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer bg-slate-950/40 p-3 rounded-xl border border-slate-800">
                <input
                  type="checkbox"
                  checked={importAsCopy}
                  onChange={(e) => setImportAsCopy(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-0"
                />
                <div>
                  <span className="font-semibold text-slate-100">Import as New Copy (Deduplicate IDs)</span>
                  <p className="text-slate-400 text-[11px]">
                    Assigns fresh IDs so existing books are never overwritten.
                  </p>
                </div>
              </label>

              {/* DeepSeek Raw Import alternative */}
              {!packagePreview && (
                <div className="pt-2 border-t border-slate-800 space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Or Import from DeepSeek JSON + Story Bible
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-300 mb-1">
                        DeepSeek JSON Transcript
                      </label>
                      <input
                        type="file"
                        accept=".json"
                        onChange={(e) => setDeepseekFile(e.target.files?.[0] || null)}
                        className="block w-full text-[11px] text-slate-400 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-[11px] file:bg-slate-800 file:text-slate-200 cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-300 mb-1">
                        Story Bible (.txt / .md)
                      </label>
                      <input
                        type="file"
                        accept=".txt,.md"
                        onChange={(e) => setBibleFile(e.target.files?.[0] || null)}
                        className="block w-full text-[11px] text-slate-400 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-[11px] file:bg-slate-800 file:text-slate-200 cursor-pointer"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Book Title"
                      value={rawTitleC}
                      onChange={(e) => setRawTitleC(e.target.value)}
                      className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                    />
                    <input
                      type="text"
                      placeholder="Universe / Setting (e.g. Original Fantasy)"
                      value={rawUniverseC}
                      onChange={(e) => setRawUniverseC(e.target.value)}
                      className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                    />
                  </div>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading || (!packagePreview && !deepseekFile)}
                  className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-sm shadow-md transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  <span>Import as New Book</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
