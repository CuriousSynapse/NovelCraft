import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookDiarySettings,
  BookRecord,
  CustomFontAsset,
  DiaryEntry,
  ImportedStoryRecord,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  createDiaryEntry,
  deleteDiaryEntryRecord,
  getBookDiaryEntries,
  getBookDiarySettings,
  resolveDiaryBackgroundUrl,
  saveDiaryEntryRecord,
  searchDiaryEntries,
  updateBookDiarySettings,
} from '../../services/diaryService';
import {
  getDiaryFontFamilyCss,
  restoreAllCustomFonts,
} from '../../services/customFontService';
import {
  applyAtTimeShortcutOnTextChange,
  DEFAULT_PARCHMENT_IMAGE_PATH,
  insertTimestampAtSelection,
  resolveCurrentInBookTimeline,
} from '../../services/diaryTimelineService';
import { DiaryFontSettingsModal } from './DiaryFontSettingsModal';
import {
  BookOpen,
  Calendar,
  Check,
  Clock,
  Feather,
  Plus,
  Search,
  Trash2,
  Type,
  X,
} from 'lucide-react';

interface PersonalDiaryViewProps {
  activeBook: BookRecord | null;
  activeStory: ImportedStoryRecord | null;
  onBookUpdated: (updatedBook: BookRecord) => void;
  onNavigateToBooks: () => void;
  onNavigateToPlay?: () => void;
}

export const PersonalDiaryView: React.FC<PersonalDiaryViewProps> = ({
  activeBook,
  activeStory,
  onBookUpdated,
  onNavigateToBooks,
  onNavigateToPlay,
}) => {
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftInBookDate, setDraftInBookDate] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [isLoadingEntries, setIsLoadingEntries] = useState(false);

  const [fonts, setFonts] = useState<CustomFontAsset[]>([]);
  const [isFontSettingsOpen, setIsFontSettingsOpen] = useState(false);
  const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<string | null>(null);

  const [parchmentUrl, setParchmentUrl] = useState<string>(DEFAULT_PARCHMENT_IMAGE_PATH);
  const [naturalAspectRatio, setNaturalAspectRatio] = useState<string>('1400 / 1870');

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{
    entryId: string;
    bookId: string;
    title: string;
    inBookDateTime: string;
    content: string;
    createdAt: number;
  } | null>(null);

  const resolvedTimeline = useMemo(
    () => resolveCurrentInBookTimeline(activeBook, activeStory),
    [activeBook, activeStory]
  );

  const diarySettings: BookDiarySettings = useMemo(
    () => getBookDiarySettings(activeBook),
    [activeBook]
  );

  const selectedFont = useMemo(
    () => fonts.find((f) => f.id === diarySettings.selectedFontId) || null,
    [fonts, diarySettings.selectedFontId]
  );

  const activeFontCss = useMemo(() => getDiaryFontFamilyCss(selectedFont), [selectedFont]);

  const filteredEntries = useMemo(
    () => searchDiaryEntries(entries, searchQuery),
    [entries, searchQuery]
  );

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedEntryId) || null,
    [entries, selectedEntryId]
  );

  // Flush any pending debounced edit immediately to IndexedDB
  const flushPendingSave = useCallback(async () => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;

    setSaveState('saving');
    const updated = await saveDiaryEntryRecord(
      {
        id: pending.entryId,
        bookId: pending.bookId,
        title: pending.title,
        inBookDateTime: pending.inBookDateTime,
        content: pending.content,
        createdAt: pending.createdAt,
        updatedAt: Date.now(),
      },
      assetRepository
    );
    setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    setSaveState('saved');
  }, []);

  const refreshFonts = useCallback(async () => {
    const loaded = await restoreAllCustomFonts(assetRepository);
    setFonts(loaded);
  }, []);

  // Load persisted fonts & background & book-specific entries when activeBook changes
  useEffect(() => {
    let cancelled = false;
    const loadForBook = async () => {
      await flushPendingSave();
      await refreshFonts();

      if (!activeBook) {
        if (!cancelled) {
          setEntries([]);
          setSelectedEntryId(null);
          setDraftTitle('');
          setDraftInBookDate('');
          setDraftContent('');
          setParchmentUrl(DEFAULT_PARCHMENT_IMAGE_PATH);
        }
        return;
      }

      setIsLoadingEntries(true);
      try {
        const [bookEntries, bgUrl] = await Promise.all([
          getBookDiaryEntries(activeBook.id, assetRepository),
          resolveDiaryBackgroundUrl(activeBook, assetRepository),
        ]);
        if (cancelled) return;
        setParchmentUrl(bgUrl || DEFAULT_PARCHMENT_IMAGE_PATH);
        setEntries(bookEntries);
        const first = bookEntries[0] || null;
        setSelectedEntryId(first ? first.id : null);
        setDraftTitle(first?.title || '');
        setDraftInBookDate(first?.inBookDateTime || '');
        setDraftContent(first?.content || '');
        setSaveState(first ? 'saved' : 'idle');
      } finally {
        if (!cancelled) setIsLoadingEntries(false);
      }
    };
    loadForBook();
    return () => {
      cancelled = true;
    };
  }, [activeBook?.id]);

  // Flush pending save on unmount or page close
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (pendingSaveRef.current) {
        const p = pendingSaveRef.current;
        pendingSaveRef.current = null;
        void saveDiaryEntryRecord(
          {
            id: p.entryId,
            bookId: p.bookId,
            title: p.title,
            inBookDateTime: p.inBookDateTime,
            content: p.content,
            createdAt: p.createdAt,
            updatedAt: Date.now(),
          },
          assetRepository
        );
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  const scheduleAutoSave = useCallback(
    (next: {
      entryId: string;
      bookId: string;
      title: string;
      inBookDateTime: string;
      content: string;
      createdAt: number;
    }) => {
      pendingSaveRef.current = next;
      setSaveState('saving');
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = window.setTimeout(async () => {
        autoSaveTimerRef.current = null;
        const p = pendingSaveRef.current;
        if (!p) return;
        pendingSaveRef.current = null;
        const saved = await saveDiaryEntryRecord(
          {
            id: p.entryId,
            bookId: p.bookId,
            title: p.title,
            inBookDateTime: p.inBookDateTime,
            content: p.content,
            createdAt: p.createdAt,
            updatedAt: Date.now(),
          },
          assetRepository
        );
        setEntries((prev) => prev.map((e) => (e.id === saved.id ? saved : e)));
        setSaveState('saved');
      }, 350);
    },
    []
  );

  const handleSelectEntry = async (entry: DiaryEntry) => {
    if (entry.id === selectedEntryId) return;
    await flushPendingSave();
    setConfirmDeleteEntryId(null);
    setSelectedEntryId(entry.id);
    setDraftTitle(entry.title || '');
    setDraftInBookDate(entry.inBookDateTime || '');
    setDraftContent(entry.content || '');
    setSaveState('saved');
  };

  const handleCreateEntry = async () => {
    if (!activeBook) return;
    await flushPendingSave();
    setConfirmDeleteEntryId(null);
    const created = await createDiaryEntry(
      activeBook.id,
      {
        title: '',
        content: '',
        inBookDateTime: resolvedTimeline.hasExactDate
          ? resolvedTimeline.formattedTimestamp
          : undefined,
      },
      assetRepository
    );
    setEntries((prev) => [created, ...prev]);
    setSelectedEntryId(created.id);
    setDraftTitle(created.title || '');
    setDraftInBookDate(created.inBookDateTime || '');
    setDraftContent(created.content || '');
    setSaveState('saved');
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (pendingSaveRef.current?.entryId === entryId) {
      pendingSaveRef.current = null;
    }

    await deleteDiaryEntryRecord(entryId, assetRepository);
    setConfirmDeleteEntryId(null);
    const remaining = entries.filter((e) => e.id !== entryId);
    setEntries(remaining);
    if (selectedEntryId === entryId) {
      const next = remaining[0] || null;
      setSelectedEntryId(next ? next.id : null);
      setDraftTitle(next?.title || '');
      setDraftInBookDate(next?.inBookDateTime || '');
      setDraftContent(next?.content || '');
      setSaveState(next ? 'saved' : 'idle');
    }
  };

  const handleDraftChange = (patch: {
    title?: string;
    inBookDateTime?: string;
    content?: string;
  }) => {
    if (!activeBook || !selectedEntryId) return;
    const nextTitle = patch.title !== undefined ? patch.title : draftTitle;
    const nextDate = patch.inBookDateTime !== undefined ? patch.inBookDateTime : draftInBookDate;
    const nextContent = patch.content !== undefined ? patch.content : draftContent;

    if (patch.title !== undefined) setDraftTitle(nextTitle);
    if (patch.inBookDateTime !== undefined) setDraftInBookDate(nextDate);
    if (patch.content !== undefined) setDraftContent(nextContent);

    // Update entry list snippet optimistically
    setEntries((prev) =>
      prev.map((e) =>
        e.id === selectedEntryId
          ? {
              ...e,
              title: nextTitle,
              inBookDateTime: nextDate,
              content: nextContent,
            }
          : e
      )
    );

    scheduleAutoSave({
      entryId: selectedEntryId,
      bookId: activeBook.id,
      title: nextTitle,
      inBookDateTime: nextDate,
      content: nextContent,
      createdAt: selectedEntry?.createdAt || Date.now(),
    });
  };

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const rawValue = e.target.value;
    const selStart = e.target.selectionStart ?? rawValue.length;
    const selEnd = e.target.selectionEnd ?? rawValue.length;

    const shortcutResult = applyAtTimeShortcutOnTextChange({
      value: rawValue,
      selectionStart: selStart,
      selectionEnd: selEnd,
      formattedTimestamp: resolvedTimeline.formattedTimestamp,
    });

    handleDraftChange({ content: shortcutResult.nextText });

    if (shortcutResult.replacedCount > 0) {
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(
            shortcutResult.nextSelectionStart,
            shortcutResult.nextSelectionEnd
          );
        }
      });
    }
  };

  const handleInsertTimeButton = async () => {
    if (!activeBook) return;
    let targetEntryId = selectedEntryId;
    let currentContent = draftContent;

    if (!targetEntryId) {
      const created = await createDiaryEntry(
        activeBook.id,
        {
          title: '',
          content: '',
          inBookDateTime: resolvedTimeline.hasExactDate
            ? resolvedTimeline.formattedTimestamp
            : undefined,
        },
        assetRepository
      );
      setEntries((prev) => [created, ...prev]);
      setSelectedEntryId(created.id);
      setDraftTitle('');
      setDraftInBookDate(created.inBookDateTime || '');
      setDraftContent('');
      targetEntryId = created.id;
      currentContent = '';
    }

    const el = textareaRef.current;
    const selStart = el ? el.selectionStart ?? currentContent.length : currentContent.length;
    const selEnd = el ? el.selectionEnd ?? currentContent.length : currentContent.length;

    const inserted = insertTimestampAtSelection(
      currentContent,
      selStart,
      selEnd,
      resolvedTimeline.formattedTimestamp
    );

    setDraftContent(inserted.nextText);
    setEntries((prev) =>
      prev.map((entry) =>
        entry.id === targetEntryId ? { ...entry, content: inserted.nextText } : entry
      )
    );
    scheduleAutoSave({
      entryId: targetEntryId,
      bookId: activeBook.id,
      title: draftTitle,
      inBookDateTime: draftInBookDate,
      content: inserted.nextText,
      createdAt: selectedEntry?.createdAt || Date.now(),
    });

    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(
          inserted.nextSelectionStart,
          inserted.nextSelectionEnd
        );
      }
    });
  };

  const handleSelectFontForBook = async (fontId: string | null) => {
    if (!activeBook) return;
    const updated = await updateBookDiarySettings(
      activeBook.id,
      { selectedFontId: fontId },
      assetRepository
    );
    if (updated) {
      onBookUpdated(updated);
    }
  };

  const handleUpdateTypography = async (patch: Partial<BookDiarySettings>) => {
    if (!activeBook) return;
    const updated = await updateBookDiarySettings(activeBook.id, patch, assetRepository);
    if (updated) {
      onBookUpdated(updated);
    }
  };

  if (!activeBook) {
    return (
      <div className="max-w-3xl mx-auto py-16 px-4 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-amber-400">
          <Feather className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-100">Personal Diary Requires an Active Book</h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Each book keeps its own private character diary. Select or create a book in My Library to
          open its diary.
        </p>
        <button
          type="button"
          onClick={onNavigateToBooks}
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer"
        >
          Go to My Library
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="rounded-xl bg-slate-900/80 border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
            <Feather className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-bold text-slate-100 truncate">
                Personal Diary
              </h1>
              <span className="text-xs font-medium text-amber-300 truncate max-w-[200px]">
                · {activeBook.title}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Private character reflections for this book · Never sent to AI or story history
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Auto-save indicator */}
          <span className="text-[11px] text-slate-400 px-2 flex items-center gap-1">
            {saveState === 'saving' && <span>Saving...</span>}
            {saveState === 'saved' && (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-300">Saved</span>
              </>
            )}
          </span>

          <button
            type="button"
            onClick={handleInsertTimeButton}
            title={`Stamp current in-book timeline (${resolvedTimeline.formattedTimestamp})`}
            className="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            <span>Insert @time</span>
          </button>

          <button
            type="button"
            onClick={() => setIsFontSettingsOpen(true)}
            className="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            title="Upload and choose handwriting fonts for this book's diary"
          >
            <Type className="w-3.5 h-3.5 text-amber-400" />
            <span className="truncate max-w-[140px]">
              {selectedFont ? selectedFont.displayName : 'Font Settings'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleCreateEntry}
            className="h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Entry</span>
          </button>

          {onNavigateToPlay && (
            <button
              type="button"
              onClick={async () => {
                await flushPendingSave();
                onNavigateToPlay();
              }}
              className="h-8 px-3 rounded-lg bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Back to Story</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Sidebar: Browse & Search Entries */}
        <aside className="lg:col-span-4 xl:col-span-3 rounded-xl bg-slate-900/75 border border-slate-800 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
              Entries ({entries.length})
            </h2>
            <span className="text-[11px] text-slate-500">
              {filteredEntries.length !== entries.length
                ? `${filteredEntries.length} matching`
                : 'Book-isolated'}
            </span>
          </div>

          {/* Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, text, or date..."
              aria-label="Search diary entries"
              className="w-full h-8 pl-8 pr-7 rounded-lg bg-slate-950 border border-slate-800 focus:border-amber-500/60 focus:outline-none text-xs text-slate-200 placeholder:text-slate-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear diary search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Entries List */}
          <div className="space-y-2 max-h-[560px] overflow-y-auto pr-0.5 novelcraft-dialogue-scroll">
            {isLoadingEntries ? (
              <p className="text-xs text-slate-400 py-6 text-center">Loading diary entries...</p>
            ) : filteredEntries.length === 0 ? (
              <div className="py-8 px-3 text-center space-y-2 border border-dashed border-slate-800 rounded-xl bg-slate-950/40">
                <p className="text-xs text-slate-400">
                  {entries.length === 0
                    ? `No diary entries yet for ${activeBook.title}.`
                    : 'No diary entries match your search.'}
                </p>
                {entries.length === 0 && (
                  <button
                    type="button"
                    onClick={handleCreateEntry}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-medium cursor-pointer"
                  >
                    Write First Entry
                  </button>
                )}
              </div>
            ) : (
              filteredEntries.map((entry) => {
                const isSelected = entry.id === selectedEntryId;
                const isConfirming = confirmDeleteEntryId === entry.id;
                const snippet = (entry.content || '').trim().replace(/\s+/g, ' ');
                return (
                  <div
                    key={entry.id}
                    className={`rounded-xl border p-2.5 transition-colors ${
                      isSelected
                        ? 'bg-amber-500/10 border-amber-500/45'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div
                      onClick={() => handleSelectEntry(entry)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectEntry(entry);
                        }
                      }}
                      className="cursor-pointer space-y-1 focus:outline-none"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-100 truncate">
                          {entry.title?.trim() || 'Untitled Entry'}
                        </p>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteEntryId(isConfirming ? null : entry.id);
                          }}
                          aria-label={`Delete entry ${entry.title || 'Untitled Entry'}`}
                          className="p-1 rounded text-slate-500 hover:text-red-300 hover:bg-red-950/50 transition-colors cursor-pointer shrink-0"
                          title="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {entry.inBookDateTime && (
                        <p className="text-[11px] text-amber-300/90 flex items-center gap-1 truncate">
                          <Calendar className="w-3 h-3 shrink-0" />
                          <span className="truncate">{entry.inBookDateTime}</span>
                        </p>
                      )}

                      <p className="text-[11px] text-slate-400 line-clamp-2 min-h-[16px]">
                        {snippet || 'Empty page...'}
                      </p>

                      <p className="text-[10px] text-slate-500">
                        Edited {new Date(entry.updatedAt || entry.createdAt).toLocaleString()}
                      </p>
                    </div>

                    {isConfirming && (
                      <div className="mt-2 pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-red-300">Delete this entry?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDeleteEntry(entry.id)}
                            className="px-2 py-1 rounded bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteEntryId(null)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Canvas: Actual Uploaded Parchment Image + Transparent Writing Layer */}
        <section className="lg:col-span-8 xl:col-span-9 flex flex-col items-center space-y-2.5">
          <div
            className="relative w-full max-w-[680px] mx-auto select-none"
            style={{ aspectRatio: naturalAspectRatio }}
          >
            {/* Exact Uploaded Parchment Page Image — rendered unmodified */}
            <img
              src={parchmentUrl}
              alt="Personal Diary Parchment Page"
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalAspectRatio(`${img.naturalWidth} / ${img.naturalHeight}`);
                }
              }}
              className="w-full h-full object-contain block pointer-events-none select-none"
            />

            {/* Transparent Writing Overlay positioned inside the bright inner region */}
            <div
              className="absolute flex flex-col select-text"
              style={{
                top: '9.5%',
                right: '10.5%',
                bottom: '11.5%',
                left: '10.5%',
              }}
            >
              {selectedEntry ? (
                <>
                  {/* Optional Title & In-Book Date Header */}
                  <div className="shrink-0 space-y-1 pb-2">
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => handleDraftChange({ title: e.target.value })}
                      placeholder="Entry title (optional)..."
                      aria-label="Diary entry title"
                      style={{
                        fontFamily: activeFontCss,
                        fontSize: `${Math.min(34, (diarySettings.fontSizePx ?? 20) + 5)}px`,
                        lineHeight: 1.25,
                      }}
                      className="w-full bg-transparent border-0 focus:outline-none text-[#24160e] placeholder:text-[#5c432c]/45 font-semibold"
                    />
                    <input
                      type="text"
                      value={draftInBookDate}
                      onChange={(e) => handleDraftChange({ inBookDateTime: e.target.value })}
                      placeholder={
                        resolvedTimeline.hasExactDate
                          ? resolvedTimeline.formattedTimestamp
                          : 'In-book date / time (optional)...'
                      }
                      aria-label="In-book date and time"
                      style={{
                        fontFamily: activeFontCss,
                        fontSize: `${Math.max(14, (diarySettings.fontSizePx ?? 20) - 2)}px`,
                        lineHeight: 1.3,
                      }}
                      className="w-full bg-transparent border-0 focus:outline-none text-[#47301d] placeholder:text-[#5c432c]/45"
                    />
                  </div>

                  {/* Transparent Handwriting Textarea */}
                  <textarea
                    ref={textareaRef}
                    value={draftContent}
                    onChange={handleTextareaChange}
                    placeholder="Write your thoughts here... Type @time anywhere to stamp the current in-book date and time."
                    aria-label="Personal diary writing area"
                    spellCheck={true}
                    style={{
                      fontFamily: activeFontCss,
                      fontSize: `${diarySettings.fontSizePx ?? 20}px`,
                      lineHeight: diarySettings.lineHeight ?? 1.65,
                    }}
                    className="flex-1 w-full h-full resize-none bg-transparent border-0 focus:outline-none text-[#24160e] placeholder:text-[#5c432c]/45 whitespace-pre-wrap overflow-y-auto"
                  />
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-6 space-y-3">
                  <p
                    className="text-[#3a2515] max-w-sm"
                    style={{
                      fontFamily: activeFontCss,
                      fontSize: `${Math.min(26, (diarySettings.fontSizePx ?? 20) + 2)}px`,
                      lineHeight: 1.5,
                    }}
                  >
                    This parchment awaits your private thoughts for {activeBook.title}.
                  </p>
                  <button
                    type="button"
                    onClick={handleCreateEntry}
                    className="px-4 py-2 rounded-lg bg-[#3b2616]/85 hover:bg-[#2a1a0e] text-[#f5e7cb] text-xs font-sans font-semibold cursor-pointer shadow-sm"
                  >
                    Start Writing
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Discreet Info Bar Below Parchment */}
          <div className="w-full max-w-[680px] flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
            <span className="inline-flex flex-wrap items-center gap-1.5">
              Shortcut: type <code className="text-amber-300 font-mono">@time</code> for{' '}
              <span className="text-slate-200 tabular-nums">{resolvedTimeline.formattedTimestamp}</span>
              {resolvedTimeline.timelineStatus === 'uncertain' && (
                <span
                  title="In-book time transition was vague or uncertain; review in Timeline & Schedule if needed."
                  className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-medium"
                >
                  time uncertain
                </span>
              )}
            </span>
            {selectedEntry && (
              <span className="tabular-nums text-slate-500">
                {draftContent.length} chars · Created{' '}
                {new Date(selectedEntry.createdAt).toLocaleDateString()}
              </span>
            )}
          </div>
        </section>
      </div>

      {/* Font Settings Modal */}
      {isFontSettingsOpen && (
        <DiaryFontSettingsModal
          bookTitle={activeBook.title}
          diarySettings={diarySettings}
          fonts={fonts}
          onSelectFont={handleSelectFontForBook}
          onUpdateTypography={handleUpdateTypography}
          onFontsChanged={refreshFonts}
          onClose={() => setIsFontSettingsOpen(false)}
        />
      )}
    </div>
  );
};
