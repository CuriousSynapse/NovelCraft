import React from 'react';
import { BookRecord } from '../../types/vn';
import { WorkspaceBackupPanel } from './WorkspaceBackupPanel';
import { FileArchive, X } from 'lucide-react';

interface WorkspaceBackupModalProps {
  books: BookRecord[];
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

export const WorkspaceBackupModal: React.FC<WorkspaceBackupModalProps> = ({
  books,
  onRefresh,
  onClose,
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Backup and Restore"
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-5xl w-full p-5 sm:p-6 shadow-2xl flex flex-col max-h-[92vh] space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <FileArchive className="w-5 h-5 text-amber-400" />
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Workspace Backup &amp; Restore
              </h3>
              <p className="text-[11px] text-slate-400">
                Export your complete NovelCraft library, stories, artwork, and settings or restore
                across browsers and computers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close backup modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pr-1">
          <WorkspaceBackupPanel books={books} onRefresh={onRefresh} />
        </div>
      </div>
    </div>
  );
};
