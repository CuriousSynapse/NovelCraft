import React from 'react';
import { prettifyAssetName } from '../../services/assetMatcher';

interface FallbackBackgroundProps {
  id?: string;
  name?: string;
  description?: string;
  onInitializeClick?: () => void;
}

export const FallbackBackground: React.FC<FallbackBackgroundProps> = ({
  id,
  name,
  description,
  onInitializeClick,
}) => {
  const displayName = name || (id ? prettifyAssetName(id) : 'New Location');

  return (
    <div className="w-full h-full relative overflow-hidden bg-gradient-to-b from-slate-900 via-slate-950 to-black flex flex-col items-center justify-center text-center p-6 select-none">
      <div
        className="absolute inset-0 opacity-15"
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, #94a3b8 1px, transparent 0)',
          backgroundSize: '28px 28px',
        }}
      />
      <div className="relative z-20 max-w-md px-6 py-5 bg-slate-950/85 backdrop-blur-md rounded-xl border border-slate-700/80 shadow-2xl">
        <div className="w-11 h-11 mx-auto mb-3 rounded-lg bg-slate-800/80 border border-slate-600/60 flex items-center justify-center text-amber-300">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
        </div>

        <p className="text-[10px] font-semibold text-amber-400 tracking-widest uppercase">
          Location Not Initialized
        </p>
        <h4 className="text-base font-serif font-semibold text-slate-100 mt-1">
          {displayName}
        </h4>
        {id && (
          <p className="text-[11px] text-slate-400 mt-1">
            Scene ID: <code className="px-1.5 py-0.5 bg-black/50 rounded text-slate-300 font-mono">{id}</code>
          </p>
        )}
        {description && (
          <p className="text-xs text-slate-400 mt-2 line-clamp-2 leading-relaxed">
            {description}
          </p>
        )}

        {onInitializeClick && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onInitializeClick();
            }}
            className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500/90 hover:bg-amber-400 text-slate-950 font-semibold text-xs shadow-lg transition-colors cursor-pointer"
          >
            Initialize Scene
          </button>
        )}
      </div>
    </div>
  );
};
