import React, { useEffect, useRef, useState } from 'react';
import {
  User,
  Cloud,
  CloudOff,
  CloudUpload,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
  History,
  Settings,
  ChevronDown,
} from 'lucide-react';
import type { AuthState } from '../../services/authService';
import {
  CloudSyncStatusSnapshot,
  getSyncStatusDisplay,
} from '../../services/cloudSyncEngine';

interface SyncStatusControlProps {
  authState?: AuthState;
  syncStatus?: CloudSyncStatusSnapshot;
  onOpenAccountModal: () => void;
  onOpenMigrationModal?: () => void;
  onOpenConflictModal?: () => void;
  onOpenSnapshotsModal?: () => void;
  onSyncNow?: () => Promise<void> | void;
}

export const SyncStatusControl: React.FC<SyncStatusControlProps> = ({
  authState,
  syncStatus,
  onOpenAccountModal,
  onOpenMigrationModal,
  onOpenConflictModal,
  onOpenSnapshotsModal,
  onSyncNow,
}) => {
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isPopoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isPopoverOpen]);

  // Signed-out / unconfigured / loading state: single clean Account / Sign In button
  if (!authState || authState.status !== 'signed_in' || !authState.user) {
    return (
      <button
        type="button"
        onClick={onOpenAccountModal}
        className="px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors cursor-pointer font-medium bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800"
        title={
          authState?.status === 'unconfigured'
            ? 'Account & Cloud Sync Setup (Local-Only Mode)'
            : 'Sign in to sync your workspace across devices'
        }
      >
        <User className="w-3.5 h-3.5 text-amber-400" />
        <span className="hidden sm:inline">
          {authState?.status === 'unconfigured' ? 'Account' : 'Sign In'}
        </span>
      </button>
    );
  }

  const user = authState.user;
  const effectiveStatus: CloudSyncStatusSnapshot = syncStatus || {
    status: 'synced',
    userId: user.id,
    isOnline: true,
    pendingCount: 0,
    conflictCount: 0,
    lastSyncAt: null,
    lastError: null,
    activeMessage: null,
  };
  const display = getSyncStatusDisplay(effectiveStatus);

  const buttonClasses =
    display.tone === 'emerald'
      ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200 border-emerald-500/30'
      : display.tone === 'sky'
      ? 'bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 border-sky-500/30'
      : display.tone === 'amber'
      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-500/40'
      : display.tone === 'red'
      ? 'bg-red-500/15 hover:bg-red-500/25 text-red-200 border-red-500/40'
      : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700';

  const renderStatusIcon = (className = 'w-3.5 h-3.5 shrink-0') => {
    switch (effectiveStatus.status) {
      case 'synced':
        return <CheckCircle2 className={`${className} text-emerald-400`} />;
      case 'syncing':
        return <RefreshCw className={`${className} text-sky-400 animate-spin`} />;
      case 'offline':
        return <CloudOff className={`${className} text-slate-400`} />;
      case 'pending':
        return <CloudUpload className={`${className} text-amber-400`} />;
      case 'conflict':
        return <AlertTriangle className={`${className} text-amber-400`} />;
      case 'error':
        return <AlertCircle className={`${className} text-red-400`} />;
      case 'needs_migration':
        return <Cloud className={`${className} text-amber-400`} />;
      default:
        return <Cloud className={`${className} text-slate-400`} />;
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsPopoverOpen((v) => !v)}
        className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors cursor-pointer font-medium ${buttonClasses}`}
        title={`${user.displayName} — ${display.label}`}
        aria-expanded={isPopoverOpen}
        aria-haspopup="menu"
      >
        {renderStatusIcon()}
        <span className="hidden sm:inline max-w-[110px] truncate">{display.shortLabel}</span>
        <ChevronDown className="w-3 h-3 opacity-70 hidden sm:inline shrink-0" />
      </button>

      {isPopoverOpen && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-72 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl overflow-hidden z-50"
        >
          {/* Account Summary Header */}
          <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800">
            <p className="text-xs font-semibold text-slate-100 truncate">{user.displayName}</p>
            {user.email && <p className="text-[11px] text-slate-400 truncate">{user.email}</p>}
          </div>

          {/* Live Sync Status Block */}
          <div className="px-4 py-3 border-b border-slate-800 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              {renderStatusIcon('w-4 h-4 shrink-0')}
              <span>{display.label}</span>
            </div>
            {display.detail && (
              <p className="text-[11px] text-slate-400 leading-relaxed">{display.detail}</p>
            )}
            {effectiveStatus.lastSyncAt && effectiveStatus.status !== 'synced' && (
              <p className="text-[10px] text-slate-500">
                Last synced: {new Date(effectiveStatus.lastSyncAt).toLocaleString()}
              </p>
            )}
          </div>

          {/* Quick Actions */}
          <div className="p-2 space-y-1">
            {effectiveStatus.status === 'needs_migration' && onOpenMigrationModal ? (
              <button
                type="button"
                onClick={() => {
                  setIsPopoverOpen(false);
                  onOpenMigrationModal();
                }}
                className="w-full px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer flex items-center gap-2"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Review &amp; Start Cloud Sync</span>
              </button>
            ) : (
              onSyncNow && (
                <button
                  type="button"
                  disabled={effectiveStatus.status === 'syncing' || !effectiveStatus.isOnline}
                  onClick={() => {
                    void onSyncNow();
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-800 disabled:opacity-45 text-slate-100 text-xs font-medium transition-colors cursor-pointer flex items-center justify-between"
                >
                  <span className="flex items-center gap-2">
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-emerald-400 ${
                        effectiveStatus.status === 'syncing' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {effectiveStatus.status === 'syncing'
                        ? 'Syncing...'
                        : effectiveStatus.status === 'error'
                        ? 'Retry Sync'
                        : 'Sync Now'}
                    </span>
                  </span>
                  {effectiveStatus.pendingCount > 0 && (
                    <span className="text-[10px] font-mono text-amber-300">
                      {effectiveStatus.pendingCount} queued
                    </span>
                  )}
                </button>
              )
            )}

            {effectiveStatus.conflictCount > 0 && onOpenConflictModal && (
              <button
                type="button"
                onClick={() => {
                  setIsPopoverOpen(false);
                  onOpenConflictModal();
                }}
                className="w-full px-3 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/30 text-xs font-semibold transition-colors cursor-pointer flex items-center gap-2"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Resolve Conflicts ({effectiveStatus.conflictCount})</span>
              </button>
            )}

            {onOpenSnapshotsModal && (
              <button
                type="button"
                onClick={() => {
                  setIsPopoverOpen(false);
                  onOpenSnapshotsModal();
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-300 text-xs font-medium transition-colors cursor-pointer flex items-center gap-2"
              >
                <History className="w-3.5 h-3.5 text-amber-400" />
                <span>Recovery Snapshots</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setIsPopoverOpen(false);
                onOpenAccountModal();
              }}
              className="w-full px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-300 text-xs font-medium transition-colors cursor-pointer flex items-center gap-2"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400" />
              <span>Account &amp; Sync Settings</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
