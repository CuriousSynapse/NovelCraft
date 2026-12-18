import React from 'react';
import {
  Play,
  Film,
  FolderKanban,
  Sliders,
  HardDrive,
  Download,
  BookOpen,
  Upload,
  Feather,
  CalendarClock,
  Map as MapIcon,
} from 'lucide-react';
import type { AuthState } from '../../services/authService';
import type { CloudSyncStatusSnapshot } from '../../services/cloudSyncEngine';
import { SyncStatusControl } from '../Account/SyncStatusControl';

interface NavbarProps {
  activeView: 'books' | 'play' | 'editor' | 'assets' | 'diary' | 'timeline' | 'maps';
  onSelectView: (view: 'books' | 'play' | 'editor' | 'assets' | 'diary' | 'timeline' | 'maps') => void;
  onOpenAiSettings: () => void;
  onQuickExport: () => void;
  onOpenStoryImport?: () => void;
  storageUsagePercent?: number;
  activeBookTitle?: string;
  authState?: AuthState;
  syncStatus?: CloudSyncStatusSnapshot;
  onOpenAccountModal?: () => void;
  onOpenMigrationModal?: () => void;
  onOpenConflictModal?: () => void;
  onOpenSnapshotsModal?: () => void;
  onSyncNow?: () => Promise<void> | void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeView,
  onSelectView,
  onOpenAiSettings,
  onQuickExport,
  onOpenStoryImport,
  storageUsagePercent = 0,
  activeBookTitle,
  authState,
  syncStatus,
  onOpenAccountModal,
  onOpenMigrationModal,
  onOpenConflictModal,
  onOpenSnapshotsModal,
  onSyncNow,
}) => {
  return (
    <header className="sticky top-0 z-40 w-full bg-slate-950/80 backdrop-blur-md border-b border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Brand / Logo */}
        <div
          onClick={() => onSelectView('books')}
          className="flex items-center gap-3 cursor-pointer group select-none"
        >
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-amber-600 via-amber-500 to-amber-300 flex items-center justify-center text-slate-950 shadow-md group-hover:scale-105 transition-transform">
            <BookOpen className="w-5 h-5 font-bold" />
          </div>
          <div>
            <span className="font-serif font-extrabold text-base sm:text-lg text-slate-100 tracking-wide flex items-center gap-1.5">
              NovelCraft
              <span className="text-[10px] font-sans font-semibold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase tracking-wider">
                Studio
              </span>
            </span>
            <p className="text-[10px] text-slate-400 font-sans hidden sm:block">
              Interactive Fiction Studio &amp; World Engine
            </p>
          </div>
        </div>

        {/* Primary Navigation Tabs */}
        <nav className="flex items-center gap-1 p-1 bg-slate-900 rounded-xl border border-slate-800">
          <button
            onClick={() => onSelectView('books')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeView === 'books'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>My Library</span>
          </button>
          <button
            onClick={() => onSelectView('play')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeView === 'play'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Story Play</span>
          </button>
          <button
            onClick={() => onSelectView('editor')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeView === 'editor'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>Scene Editor</span>
          </button>
          <button
            onClick={() => onSelectView('assets')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeView === 'assets'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FolderKanban className="w-3.5 h-3.5" />
            <span>Asset Library</span>
          </button>
          <button
            onClick={() => onSelectView('diary')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeView === 'diary'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Open book-specific Personal Diary"
          >
            <Feather className="w-3.5 h-3.5" />
            <span>Diary</span>
          </button>
          <button
            onClick={() => onSelectView('timeline')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeView === 'timeline'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Open Timeline & Schedule Engine"
          >
            <CalendarClock className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Timeline &amp; Schedule</span>
            <span className="xl:hidden">Schedule</span>
          </button>
          <button
            onClick={() => onSelectView('maps')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeView === 'maps'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Open Book-Scoped Hierarchical World Maps"
          >
            <MapIcon className="w-3.5 h-3.5" />
            <span>Map</span>
          </button>
        </nav>

        {/* Utilities & Quick Export */}
        <div className="flex items-center gap-2">
          {/* Active Book Indicator Pill */}
          {activeBookTitle && (
            <div
              onClick={() => onSelectView('books')}
              className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300 cursor-pointer hover:bg-amber-500/20 transition-colors"
              title="Current Active Book"
            >
              <BookOpen className="w-3 h-3 text-amber-400 shrink-0" />
              <span className="font-semibold truncate max-w-[140px]">{activeBookTitle}</span>
            </div>
          )}

          {/* IndexedDB Storage Badge */}
          <div
            onClick={() => onSelectView('assets')}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-400 cursor-pointer hover:border-slate-700"
            title="IndexedDB Persistent Storage"
          >
            <HardDrive className="w-3.5 h-3.5 text-amber-400" />
            <span>IndexedDB:</span>
            <span className="text-slate-200 font-mono">{storageUsagePercent}%</span>
          </div>

          {onOpenStoryImport && (
            <button
              onClick={onOpenStoryImport}
              className="px-2.5 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 rounded-lg border border-amber-500/30 text-xs flex items-center gap-1.5 transition-colors cursor-pointer font-medium"
              title="Import Story Transcript & Story Bible"
            >
              <Upload className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Import Story</span>
            </button>
          )}

          <button
            onClick={onQuickExport}
            className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-lg border border-slate-800 text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Export full asset pack as .novelcraft package"
          >
            <Download className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Export Pack</span>
          </button>

          <button
            onClick={onOpenAiSettings}
            className="p-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-lg border border-slate-800 transition-colors cursor-pointer"
            title="AI & DeepSeek Settings"
          >
            <Sliders className="w-4 h-4 text-amber-400" />
          </button>

          {onOpenAccountModal && (
            <SyncStatusControl
              authState={authState}
              syncStatus={syncStatus}
              onOpenAccountModal={onOpenAccountModal}
              onOpenMigrationModal={onOpenMigrationModal}
              onOpenConflictModal={onOpenConflictModal}
              onOpenSnapshotsModal={onOpenSnapshotsModal}
              onSyncNow={onSyncNow}
            />
          )}
        </div>
      </div>
    </header>
  );
};
