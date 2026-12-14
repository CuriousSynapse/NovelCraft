import React, { useState, useMemo } from 'react';
import { BookRecord, BookStatus, ImportedStoryRecord } from '../../types/vn';
import { CreateBookModal } from './CreateBookModal';
import { EditBookModal } from './EditBookModal';
import { DeleteBookModal } from './DeleteBookModal';
import { ManageSourcesModal } from './ManageSourcesModal';
import { StoryMemoryModal } from '../StoryEngine/StoryMemoryModal';
import { WorkspaceBackupModal } from '../Backup/WorkspaceBackupModal';
import {
  PublicStartExperience,
  shouldShowPublicStartExperience,
} from './PublicStartExperience';
import { BookManagerService } from '../../services/bookManager';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  BookOpen,
  Plus,
  Play,
  Search,
  MoreVertical,
  Edit3,
  Copy,
  Archive,
  CheckCircle,
  Download,
  Trash2,
  Sparkles,
  Calendar,
  Layers,
  ArrowRight,
  Bookmark,
  RefreshCw,
  FolderOpen,
  FolderArchive,
  FileArchive,
  Brain,
} from 'lucide-react';

interface BookLibraryProps {
  books: BookRecord[];
  activeBookId: string | null;
  onSelectBook: (bookId: string) => Promise<boolean | void> | void;
  onRefreshBooks: () => Promise<void>;
  onNavigateToPlay: () => void;
}

export const BookLibrary: React.FC<BookLibraryProps> = ({
  books,
  activeBookId,
  onSelectBook,
  onRefreshBooks,
  onNavigateToPlay,
}) => {
  const [filterTab, setFilterTab] = useState<'all' | 'in_progress' | 'completed' | 'archived'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMenuBookId, setActiveMenuBookId] = useState<string | null>(null);

  // Modal States
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createModalInitialTab, setCreateModalInitialTab] = useState<'optionA' | 'optionB' | 'optionC'>('optionA');
  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const [deletingBook, setDeletingBook] = useState<BookRecord | null>(null);
  const [managingSourcesBook, setManagingSourcesBook] = useState<BookRecord | null>(null);
  const [managingSourcesStory, setManagingSourcesStory] = useState<ImportedStoryRecord | null>(null);
  const [memoryModalBook, setMemoryModalBook] = useState<BookRecord | null>(null);
  const [memoryModalStory, setMemoryModalStory] = useState<ImportedStoryRecord | null>(null);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isExporting, setIsExporting] = useState<string | null>(null);

  // Active book lookup
  const activeBook = useMemo(() => {
    return books.find((b) => b.id === activeBookId) || books[0] || null;
  }, [books, activeBookId]);

  // Filter books
  const filteredBooks = useMemo(() => {
    return books.filter((book) => {
      // Status filter
      if (filterTab === 'in_progress' && book.status !== 'in_progress' && book.status !== 'draft') {
        return false;
      }
      if (filterTab === 'completed' && book.status !== 'completed') {
        return false;
      }
      if (filterTab === 'archived' && book.status !== 'archived') {
        return false;
      }
      if (filterTab === 'all' && book.status === 'archived') {
        // Exclude archived by default from 'All' unless searched
        if (!searchQuery.trim()) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const titleMatch = book.title.toLowerCase().includes(query);
        const universeMatch = (book.universe || '').toLowerCase().includes(query);
        const genreMatch = (book.genre || '').toLowerCase().includes(query);
        const descMatch = (book.description || '').toLowerCase().includes(query);
        return titleMatch || universeMatch || genreMatch || descMatch;
      }

      return true;
    });
  }, [books, filterTab, searchQuery]);

  // Handle Open / Play
  const handleOpenBook = async (bookId: string) => {
    const ok = await onSelectBook(bookId);
    if (ok !== false) {
      onNavigateToPlay();
    }
  };

  // Handle Duplicate
  const handleDuplicate = async (book: BookRecord) => {
    try {
      setActiveMenuBookId(null);
      await BookManagerService.duplicateBook(book.id);
      await onRefreshBooks();
    } catch (err) {
      console.error('Failed to duplicate book:', err);
      alert('Failed to duplicate book.');
    }
  };

  // Handle Status Toggle (Archive / Unarchive)
  const handleToggleArchive = async (book: BookRecord) => {
    try {
      setActiveMenuBookId(null);
      const newStatus: BookStatus = book.status === 'archived' ? 'in_progress' : 'archived';
      await BookManagerService.updateBookStatus(book.id, newStatus);
      await onRefreshBooks();
    } catch (err) {
      console.error('Failed to update book status:', err);
      alert('Failed to update book archive status.');
    }
  };

  // Handle Mark Completed / In Progress
  const handleToggleCompleted = async (book: BookRecord) => {
    try {
      setActiveMenuBookId(null);
      const newStatus: BookStatus = book.status === 'completed' ? 'in_progress' : 'completed';
      await BookManagerService.updateBookStatus(book.id, newStatus);
      await onRefreshBooks();
    } catch (err) {
      console.error('Failed to mark book completed:', err);
      alert('Failed to update book completion status.');
    }
  };

  // Handle Open Manage Sources
  const handleOpenManageSources = async (b: BookRecord) => {
    try {
      setActiveMenuBookId(null);
      const story = await assetRepository.getImportedStory(b.activeStoryId);
      setManagingSourcesStory(story);
      setManagingSourcesBook(b);
    } catch (err) {
      console.error('Failed to open manage sources:', err);
    }
  };

  // Handle Open Story Memory
  const handleOpenStoryMemory = async (b: BookRecord) => {
    try {
      setActiveMenuBookId(null);
      if (!b.activeStoryId) return;
      const story = await assetRepository.getImportedStory(b.activeStoryId);
      if (story) {
        setMemoryModalStory(story);
        setMemoryModalBook(b);
      }
    } catch (err) {
      console.error('Failed to open story memory:', err);
    }
  };

  // Handle Export .novelcraft standalone package
  const handleExportBook = async (book: BookRecord) => {
    try {
      setActiveMenuBookId(null);
      setIsExporting(book.id);
      const pkg = await BookManagerService.exportBookPackage(book.id);
      const jsonStr = JSON.stringify(pkg, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const cleanTitle = book.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      a.download = `${cleanTitle}_book_package.novelcraft`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to export book package:', err);
      alert('Export failed. Check console for details.');
    } finally {
      setIsExporting(null);
    }
  };

  // Handle Delete Confirmed
  const handleDeleteConfirmed = async () => {
    if (!deletingBook) return;
    try {
      setIsDeleting(true);
      const res = await BookManagerService.deleteBook(deletingBook.id);
      await onRefreshBooks();
      if (res.fallbackBookId) {
        onSelectBook(res.fallbackBookId);
      }
      setDeletingBook(null);
    } catch (err: any) {
      console.error('Failed to delete book:', err);
      alert(`Failed to delete book: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsDeleting(false);
    }
  };

  // Format date helper
  const formatDate = (timestamp?: number) => {
    if (!timestamp) return 'Recently';
    const date = new Date(timestamp);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const openCreateModal = (tab: 'optionA' | 'optionB' | 'optionC' = 'optionA') => {
    setCreateModalInitialTab(tab);
    setIsCreateModalOpen(true);
  };

  const showPublicStart = shouldShowPublicStartExperience(books.length);

  return (
    <div className="space-y-6">
      {showPublicStart ? (
        <PublicStartExperience
          onCreateOriginalBook={() => openCreateModal('optionA')}
          onImportBookOrStory={() => openCreateModal('optionC')}
          onOpenBackupRestore={() => setIsBackupModalOpen(true)}
        />
      ) : (
        <>
          {/* Top Hero Banner / Quick Resume */}
          {activeBook && (
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900 to-amber-950/40 border border-amber-500/30 p-5 sm:p-6 shadow-xl">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className={`w-14 h-20 rounded-xl bg-gradient-to-br ${
                  activeBook.coverGradient || 'from-emerald-950 via-slate-900 to-amber-950'
                } border border-amber-500/40 flex flex-col justify-between p-2 shadow-lg shrink-0`}
              >
                <span className="text-[8px] font-mono uppercase text-amber-300 font-bold tracking-widest">
                  Active
                </span>
                <BookOpen className="w-5 h-5 text-amber-400 self-center opacity-80" />
                <span className="text-[7px] text-slate-300 truncate">
                  {activeBook.universe}
                </span>
              </div>
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    Currently Active
                  </span>
                  <span className="text-xs text-slate-400">
                    {activeBook.universe} • {activeBook.genre}
                  </span>
                </div>
                <h2 className="text-xl sm:text-2xl font-serif font-extrabold text-slate-100">
                  {activeBook.title}
                </h2>
                <p className="text-xs text-slate-300 line-clamp-1 max-w-xl mt-0.5">
                  {activeBook.currentChapter
                    ? `${activeBook.currentChapter}: ${activeBook.description}`
                    : activeBook.description}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <button
                onClick={() => handleOpenBook(activeBook.id)}
                className="flex-1 sm:flex-none px-5 py-2.5 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-slate-950 font-bold rounded-xl text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Resume Story</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header and Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif font-bold text-slate-100 flex items-center gap-2.5">
            <BookOpen className="w-6 h-6 text-amber-400" />
            <span>My Library</span>
            <span className="text-xs font-sans font-normal px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
              {books.length} {books.length === 1 ? 'Book' : 'Books'}
            </span>
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Author and play interactive books with isolated story contexts, canon rules, and dialogue
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => setIsBackupModalOpen(true)}
            className="px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-slate-200 font-semibold rounded-xl text-xs sm:text-sm border border-slate-700 transition-colors cursor-pointer flex items-center gap-2"
          >
            <FileArchive className="w-4 h-4 text-cyan-400" />
            <span>Backup &amp; Restore</span>
          </button>
          <button
            onClick={() => openCreateModal('optionA')}
            className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs sm:text-sm shadow-md transition-colors cursor-pointer flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Book</span>
          </button>
        </div>
      </div>

      {/* Filter Tabs and Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-slate-900/80 p-2 rounded-2xl border border-slate-800">
        {/* Status Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto">
          <button
            onClick={() => setFilterTab('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              filterTab === 'all'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            All Active
          </button>
          <button
            onClick={() => setFilterTab('in_progress')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              filterTab === 'in_progress'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            In Progress
          </button>
          <button
            onClick={() => setFilterTab('completed')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              filterTab === 'completed'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            Completed
          </button>
          <button
            onClick={() => setFilterTab('archived')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              filterTab === 'archived'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            Archived
          </button>
        </div>

        {/* Search */}
        <div className="relative min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, universe, or genre..."
            className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* Book Grid */}
      {filteredBooks.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
          <BookOpen className="w-12 h-12 text-slate-600 mx-auto" />
          <h3 className="font-serif font-bold text-lg text-slate-200">
            No Books Found
          </h3>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            {searchQuery
              ? `No books match "${searchQuery}". Try clearing the search query or changing filters.`
              : 'You do not have any books in this section yet. Create a new book to begin writing!'}
          </p>
          <button
            onClick={() => setIsCreateModalOpen(true)}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-md transition-colors cursor-pointer inline-flex items-center gap-2 mt-2"
          >
            <Plus className="w-4 h-4" />
            <span>Create First Book</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredBooks.map((book) => {
            const isActive = book.id === activeBookId;
            const isMenuOpen = activeMenuBookId === book.id;

            return (
              <div
                key={book.id}
                className={`group relative bg-slate-900 rounded-2xl border transition-all duration-200 flex flex-col shadow-lg hover:shadow-2xl hover:border-amber-500/50 ${
                  isMenuOpen ? 'z-30' : 'z-10'
                } ${
                  isActive
                    ? 'border-amber-500 ring-2 ring-amber-500/20'
                    : 'border-slate-800 hover:bg-slate-900/90'
                }`}
              >
                {/* Book Cover Aesthetic Header */}
                <div
                  className={`relative h-44 bg-gradient-to-br ${
                    book.coverGradient || 'from-emerald-950 via-slate-900 to-amber-950'
                  } p-4 flex flex-col justify-between rounded-t-2xl border-b border-slate-800`}
                >
                  {/* Subtle Ornamental Background Pattern */}
                  <div className="absolute inset-0 rounded-t-2xl opacity-15 pointer-events-none bg-[radial-gradient(#A5DBFA_1px,transparent_1px)] [background-size:16px_16px]" />

                  {/* Top Badges & Actions Menu */}
                  <div className="relative z-10 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-slate-950/70 text-amber-300 border border-amber-500/30 backdrop-blur-sm">
                        {book.universe || 'Original'}
                      </span>
                      {isActive && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-500 text-slate-950 shadow-sm font-bold">
                          Active
                        </span>
                      )}
                    </div>

                    {/* Actions Menu Trigger */}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuBookId(isMenuOpen ? null : book.id);
                        }}
                        className="p-1.5 rounded-lg bg-slate-950/70 hover:bg-slate-950 text-slate-300 hover:text-slate-100 border border-slate-800/80 backdrop-blur-sm transition-colors cursor-pointer"
                        title="Book actions"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {/* Dropdown Menu */}
                      {isMenuOpen && (
                        <>
                          <div
                            className="fixed inset-0 z-30"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuBookId(null);
                            }}
                          />
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute right-0 top-9 z-40 w-52 bg-slate-950 border border-slate-700/90 rounded-xl shadow-2xl py-1 text-xs backdrop-blur-md"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuBookId(null);
                                setEditingBook(book);
                              }}
                              className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800/80 flex items-center gap-2 cursor-pointer transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                              <span>Edit Details</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenManageSources(book)}
                              className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800/80 flex items-center gap-2 cursor-pointer transition-colors"
                            >
                              <FolderArchive className="w-3.5 h-3.5 text-amber-400" />
                              <span>Manage Sources</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenStoryMemory(book)}
                              className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800/80 flex items-center gap-2 cursor-pointer transition-colors"
                            >
                              <Brain className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Story Memory</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicate(book)}
                              className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800/80 flex items-center gap-2 cursor-pointer transition-colors"
                            >
                              <Copy className="w-3.5 h-3.5 text-cyan-400" />
                              <span>Duplicate Book</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportBook(book)}
                              className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800/80 flex items-center gap-2 cursor-pointer transition-colors"
                            >
                              <Download className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Export (.novelcraft)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleCompleted(book)}
                              className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800/80 flex items-center gap-2 cursor-pointer transition-colors"
                            >
                              <CheckCircle className="w-3.5 h-3.5 text-blue-400" />
                              <span>
                                {book.status === 'completed'
                                  ? 'Mark In Progress'
                                  : 'Mark as Completed'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleArchive(book)}
                              className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-800/80 flex items-center gap-2 cursor-pointer transition-colors"
                            >
                              <Archive className="w-3.5 h-3.5 text-slate-400" />
                              <span>
                                {book.status === 'archived' ? 'Unarchive' : 'Archive'}
                              </span>
                            </button>
                            <div className="h-px bg-slate-800 my-1" />
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuBookId(null);
                                setDeletingBook(book);
                              }}
                              className="w-full px-3 py-2 text-left text-red-400 hover:bg-red-950/60 flex items-center gap-2 cursor-pointer transition-colors font-medium"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-red-400" />
                              <span>Delete Book</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Center Book Spine & Title Preview */}
                  <div className="relative z-10 my-auto text-center px-4">
                    <h3 className="font-serif font-black text-xl text-slate-100 tracking-wide line-clamp-2 drop-shadow-md">
                      {book.title}
                    </h3>
                    <p className="text-[11px] font-sans text-amber-200/80 uppercase tracking-widest mt-1">
                      {book.genre || 'Interactive Novel'}
                    </p>
                  </div>

                  {/* Status Indicator pill (Clickable quick status toggle) */}
                  <div className="relative z-10 flex items-center justify-between text-[11px]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleCompleted(book);
                      }}
                      title={book.status === 'completed' ? 'Click to mark as In Progress' : 'Click to mark as Completed'}
                      className={`px-2 py-0.5 rounded-md font-medium capitalize backdrop-blur-sm border transition-all cursor-pointer hover:scale-105 flex items-center gap-1 ${
                        book.status === 'completed'
                          ? 'bg-blue-950/80 text-blue-300 border-blue-800/60 hover:bg-blue-900/90'
                          : book.status === 'archived'
                          ? 'bg-slate-950/80 text-slate-400 border-slate-800 hover:bg-slate-900/90'
                          : book.status === 'draft'
                          ? 'bg-stone-900/80 text-stone-300 border-stone-700 hover:bg-stone-800/90'
                          : 'bg-emerald-950/80 text-emerald-300 border-emerald-800/60 hover:bg-emerald-900/90'
                      }`}
                    >
                      {book.status === 'completed' && <CheckCircle className="w-3 h-3 text-blue-400" />}
                      <span>{book.status === 'in_progress' ? 'In Progress' : book.status}</span>
                    </button>
                    <span className="text-slate-300/80 text-[10px] drop-shadow">
                      {formatDate(book.lastPlayedAt || book.updatedAt)}
                    </span>
                  </div>
                </div>

                {/* Card Details Body */}
                <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                  <div>
                    {book.currentChapter && (
                      <div className="flex items-center gap-1.5 text-amber-400 text-xs font-semibold mb-1">
                        <Bookmark className="w-3.5 h-3.5" />
                        <span>{book.currentChapter}</span>
                      </div>
                    )}
                    <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed">
                      {book.description || 'No description provided.'}
                    </p>
                  </div>

                  {/* Footer Actions */}
                  <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11px] text-slate-400">
                      <div className="flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-500" />
                        <span>{formatDate(book.lastPlayedAt)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveMenuBookId(null);
                          setDeletingBook(book);
                        }}
                        className="p-1 rounded-md text-slate-500 hover:text-red-400 hover:bg-red-950/40 transition-colors cursor-pointer"
                        title={`Delete "${book.title}"`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenBook(book.id)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                        isActive
                          ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md font-bold'
                          : 'bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200'
                      }`}
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>{isActive ? 'Continue Playing' : 'Open Book'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Modals */}
      {isCreateModalOpen && (
        <CreateBookModal
          existingBooks={books}
          initialTab={createModalInitialTab}
          onBookCreated={async (newBook) => {
            await onRefreshBooks();
            const ok = await onSelectBook(newBook.id);
            if (ok !== false) {
              onNavigateToPlay();
            }
          }}
          onClose={() => setIsCreateModalOpen(false)}
        />
      )}

      {editingBook && (
        <EditBookModal
          book={editingBook}
          onSave={async (updated) => {
            const { assetRepository } = await import('../../services/storage/assetRepository');
            await assetRepository.saveBook(updated);
            if (updated.activeStoryId) {
              const linkedStory = await assetRepository.getImportedStory(updated.activeStoryId);
              if (linkedStory && linkedStory.storyBiblePolicy !== updated.storyBiblePolicy) {
                await assetRepository.saveImportedStory({
                  ...linkedStory,
                  storyBiblePolicy: updated.storyBiblePolicy,
                  updatedAt: Date.now(),
                });
              }
            }
            await onRefreshBooks();
            setEditingBook(null);
          }}
          onClose={() => setEditingBook(null)}
        />
      )}

      {deletingBook && (
        <DeleteBookModal
          book={deletingBook}
          isDeleting={isDeleting}
          onConfirm={handleDeleteConfirmed}
          onClose={() => setDeletingBook(null)}
        />
      )}

      {managingSourcesBook && (
        <ManageSourcesModal
          book={managingSourcesBook}
          story={managingSourcesStory}
          onStoryUpdated={async (updated) => {
            setManagingSourcesStory(updated);
            await onRefreshBooks();
          }}
          onClose={() => {
            setManagingSourcesBook(null);
            setManagingSourcesStory(null);
          }}
        />
      )}

      {memoryModalBook && memoryModalStory && (
        <StoryMemoryModal
          story={memoryModalStory}
          activeBook={memoryModalBook}
          onUpdateStory={async (updated) => {
            setMemoryModalStory(updated);
            await onRefreshBooks();
          }}
          onClose={() => {
            setMemoryModalBook(null);
            setMemoryModalStory(null);
          }}
        />
      )}

      {isBackupModalOpen && (
        <WorkspaceBackupModal
          books={books}
          onRefresh={onRefreshBooks}
          onClose={() => setIsBackupModalOpen(false)}
        />
      )}
    </div>
  );
};
