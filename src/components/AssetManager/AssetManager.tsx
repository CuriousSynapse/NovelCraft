import React, { useState } from 'react';
import { BackgroundAsset, CharacterAsset, BookRecord } from '../../types/vn';
import { BackgroundLibrary } from './BackgroundLibrary';
import { CharacterLibrary } from './CharacterLibrary';
import { StorageManager } from './StorageManager';
import { Image as ImageIcon, Users, HardDrive } from 'lucide-react';

interface AssetManagerProps {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  activeBook?: BookRecord | null;
  onRefresh: () => Promise<void>;
  onSelectForScene?: (bg: BackgroundAsset) => void;
  onSelectCharacterForScene?: (char: CharacterAsset) => void;
}

export const AssetManager: React.FC<AssetManagerProps> = ({
  backgrounds,
  characters,
  activeBook,
  onRefresh,
  onSelectForScene,
  onSelectCharacterForScene,
}) => {
  const [activeTab, setActiveTab] = useState<'backgrounds' | 'characters' | 'storage'>('backgrounds');

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Sub-navigation tabs */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-3">
        <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800">
          <button
            onClick={() => setActiveTab('backgrounds')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'backgrounds'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ImageIcon className="w-4 h-4" />
            <span>Scene Backgrounds</span>
            <span className="text-[10px] opacity-75">({backgrounds.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('characters')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'characters'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Character Sprites</span>
            <span className="text-[10px] opacity-75">({characters.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('storage')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'storage'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <HardDrive className="w-4 h-4" />
            <span>Storage &amp; Backup</span>
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400">
          <span>Local IndexedDB Persistence</span>
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
        </div>
      </div>

      {/* Tab Panels */}
      {activeTab === 'backgrounds' && (
        <BackgroundLibrary
          backgrounds={backgrounds}
          activeBook={activeBook}
          onRefresh={onRefresh}
          onSelectForScene={onSelectForScene}
        />
      )}

      {activeTab === 'characters' && (
        <CharacterLibrary
          characters={characters}
          backgrounds={backgrounds}
          activeBook={activeBook}
          onRefresh={onRefresh}
          onSelectCharacterForScene={onSelectCharacterForScene}
        />
      )}

      {activeTab === 'storage' && <StorageManager onRefresh={onRefresh} />}
    </div>
  );
};
