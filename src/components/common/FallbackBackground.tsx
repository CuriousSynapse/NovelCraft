import React from 'react';

interface FallbackBackgroundProps {
  id?: string;
  name?: string;
}

export const FallbackBackground: React.FC<FallbackBackgroundProps> = ({ id, name }) => {
  return (
    <div className="w-full h-full relative overflow-hidden bg-gradient-to-b from-slate-900 via-indigo-950 to-slate-950 flex flex-col items-center justify-center text-center p-6 select-none">
      <div 
        className="absolute inset-0 opacity-15" 
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, #94a3b8 1px, transparent 0)',
          backgroundSize: '32px 32px'
        }}
      />
      <div className="relative z-10 max-w-md p-5 bg-black/60 backdrop-blur-md rounded-xl border border-amber-500/30 shadow-2xl">
        <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-amber-500/10 border border-amber-500/40 flex items-center justify-center text-amber-400">
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
        <h4 className="text-sm font-semibold text-amber-200 tracking-wide font-serif uppercase">
          Background Fallback
        </h4>
        <p className="text-xs text-slate-300 mt-1">
          Requested Asset ID: <code className="px-1.5 py-0.5 bg-black/50 rounded text-amber-400 font-mono">{id || 'unknown'}</code>
        </p>
        <p className="text-[11px] text-slate-400 mt-2">
          {name || 'The requested background asset was not found in the local library.'}
        </p>
      </div>
    </div>
  );
};
