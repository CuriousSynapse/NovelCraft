import React from 'react';

interface FallbackSpriteProps {
  characterId: string;
  characterName?: string;
  expression: string;
}

export const FallbackSprite: React.FC<FallbackSpriteProps> = ({
  characterId,
  characterName,
  expression,
}) => {
  return (
    <div className="w-56 h-80 relative flex flex-col items-center justify-end select-none">
      {/* Silhouette character avatar */}
      <div className="relative w-44 h-72 flex flex-col items-center justify-center p-3 rounded-2xl bg-gradient-to-t from-slate-900/90 via-indigo-950/80 to-slate-900/90 border border-indigo-400/30 backdrop-blur-md shadow-2xl">
        <div className="w-20 h-20 rounded-full bg-indigo-500/10 border border-indigo-400/40 flex items-center justify-center mb-3">
          <svg className="w-10 h-10 text-indigo-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
          </svg>
        </div>

        <div className="text-center w-full px-2">
          <p className="text-xs font-semibold text-indigo-200 truncate">
            {characterName || characterId}
          </p>
          <div className="mt-1 flex items-center justify-center gap-1.5 text-[11px] text-slate-300">
            <span className="font-mono text-amber-300">{expression}</span>
          </div>
          <p className="text-[10px] text-slate-400 mt-2 italic">
            Sprite asset fallback
          </p>
        </div>
      </div>
    </div>
  );
};
