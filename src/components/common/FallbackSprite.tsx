import React from 'react';
import { prettifyAssetName } from '../../services/assetMatcher';

interface FallbackSpriteProps {
  characterId: string;
  characterName?: string;
  expression: string;
  onInitializeClick?: () => void;
}

export const FallbackSprite: React.FC<FallbackSpriteProps> = ({
  characterId,
  characterName,
  expression,
  onInitializeClick,
}) => {
  const displayName = characterName || prettifyAssetName(characterId);

  return (
    <div className="w-48 sm:w-56 h-72 sm:h-80 relative flex flex-col items-center justify-end select-none">
      {/* Neutral character silhouette card */}
      <div className="relative w-40 sm:w-44 h-64 sm:h-72 flex flex-col items-center justify-center p-3 rounded-2xl bg-gradient-to-t from-slate-950/90 via-slate-900/85 to-slate-800/85 border border-slate-600/60 backdrop-blur-md shadow-2xl">
        <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-slate-800/90 border border-slate-600/70 flex items-center justify-center mb-3">
          <svg className="w-9 h-9 sm:w-10 sm:h-10 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
            />
          </svg>
        </div>

        <div className="text-center w-full px-1.5">
          <p className="text-xs font-semibold text-slate-100 truncate" title={displayName}>
            {displayName}
          </p>
          <div className="mt-1 flex items-center justify-center gap-1.5 text-[10px] text-slate-300">
            <span className="px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700 font-mono text-amber-300">
              {expression || 'neutral'}
            </span>
          </div>
          <p className="text-[10px] text-slate-400 mt-1.5">
            Sprite not initialized
          </p>

          {onInitializeClick && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onInitializeClick();
              }}
              className="mt-2.5 w-full px-2.5 py-1 rounded-md bg-indigo-500/85 hover:bg-indigo-400 text-white font-semibold text-[11px] shadow transition-colors cursor-pointer"
            >
              Initialize Character
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
