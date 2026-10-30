import React from 'react';
import { BookRecord } from '../../types/vn';
import { AlertTriangle, Trash2, X } from 'lucide-react';

interface DeleteBookModalProps {
  book: BookRecord;
  onConfirm: () => void;
  onClose: () => void;
}

export const DeleteBookModal: React.FC<DeleteBookModalProps> = ({
  book,
  onConfirm,
  onClose,
}) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="bg-slate-900 border border-red-900/40 rounded-2xl max-w-md w-full shadow-2xl overflow-hidden p-6 space-y-4">
        <div className="flex items-center gap-3 text-red-400">
          <div className="w-10 h-10 rounded-xl bg-red-950/80 border border-red-800/60 flex items-center justify-center text-red-400">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-serif font-bold text-lg text-slate-100">
              Delete Book
            </h3>
            <p className="text-xs text-red-300/80">This action cannot be undone</p>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          Are you sure you want to permanently delete{' '}
          <strong className="text-slate-100 font-semibold font-serif">"{book.title}"</strong>?
          All associated dialogue history, choices, and story continuation points will be removed.
        </p>

        <div className="p-3 bg-slate-950/50 rounded-xl border border-slate-800 text-[11px] text-slate-400">
          <span className="font-semibold text-slate-300">Book ID:</span> <code className="text-amber-400">{book.id}</code>
          <br />
          <span className="font-semibold text-slate-300">Universe:</span> {book.universe} ({book.genre})
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold rounded-xl text-xs shadow-md transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Trash2 className="w-4 h-4" />
            <span>Confirm Delete</span>
          </button>
        </div>
      </div>
    </div>
  );
};
