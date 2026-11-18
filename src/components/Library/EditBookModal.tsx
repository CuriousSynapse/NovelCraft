import React, { useState } from 'react';
import { BookRecord, BookStatus, StoryBiblePolicy } from '../../types/vn';
import { resolveStoryBiblePolicy } from '../../services/storyBiblePolicy';
import { X, Edit3, Save } from 'lucide-react';

interface EditBookModalProps {
  book: BookRecord;
  onSave: (updatedBook: BookRecord) => void;
  onClose: () => void;
}

const GRADIENT_PRESETS = [
  { id: 'emerald', label: 'Slytherin Emerald', class: 'from-emerald-950 via-slate-900 to-amber-950' },
  { id: 'indigo', label: 'Midnight Arcana', class: 'from-indigo-950 via-slate-900 to-purple-950' },
  { id: 'ruby', label: 'Gryffindor Crimson', class: 'from-red-950 via-slate-900 to-amber-900' },
  { id: 'sapphire', label: 'Ravenclaw Azure', class: 'from-blue-950 via-slate-900 to-cyan-950' },
  { id: 'amber', label: 'Hufflepuff Amber', class: 'from-amber-950 via-slate-900 to-stone-900' },
  { id: 'obsidian', label: 'Dark Obsidian', class: 'from-slate-950 via-zinc-900 to-neutral-950' },
];

export const EditBookModal: React.FC<EditBookModalProps> = ({
  book,
  onSave,
  onClose,
}) => {
  const [title, setTitle] = useState(book.title);
  const [universe, setUniverse] = useState(book.universe);
  const [genre, setGenre] = useState(book.genre);
  const [description, setDescription] = useState(book.description);
  const [status, setStatus] = useState<BookStatus>(book.status);
  const [currentChapter, setCurrentChapter] = useState(book.currentChapter || 'Prologue');
  const [gradient, setGradient] = useState(book.coverGradient || GRADIENT_PRESETS[0].class);
  const [pov, setPov] = useState(book.narrativeSettings?.pov || 'second_person');
  const [writingStyle, setWritingStyle] = useState(
    book.narrativeSettings?.writingStyle || 'Gothic fantasy, atmospheric prose, character-driven'
  );
  const [storyBiblePolicy, setStoryBiblePolicy] = useState<StoryBiblePolicy>(
    resolveStoryBiblePolicy(book, null)
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const updated: BookRecord = {
      ...book,
      title: title.trim() || book.title,
      universe: universe.trim() || book.universe,
      genre: genre.trim() || book.genre,
      description: description.trim(),
      status,
      currentChapter: currentChapter.trim(),
      coverGradient: gradient,
      storyBiblePolicy,
      updatedAt: Date.now(),
      narrativeSettings: {
        ...(book.narrativeSettings || {}),
        pov,
        writingStyle,
      },
    };
    onSave(updated);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden flex flex-col my-8">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-amber-600 to-amber-400 flex items-center justify-center text-slate-950 font-bold shadow-md">
              <Edit3 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-serif font-bold text-lg text-slate-100">
                Edit Book Details
              </h3>
              <p className="text-xs text-slate-400">
                Update metadata, genre, status, and narrative framing
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto max-h-[70vh]">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
              Book Title *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Universe / Canon
              </label>
              <input
                type="text"
                value={universe}
                onChange={(e) => setUniverse(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Genre
              </label>
              <input
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as BookStatus)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
              >
                <option value="draft">Draft</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Current Chapter / Arc
              </label>
              <input
                type="text"
                value={currentChapter}
                onChange={(e) => setCurrentChapter(e.target.value)}
                placeholder="e.g. Chapter 3: Night in the Dungeons"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
              Short Description / Premise
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500 resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
              Cover Aesthetic Theme
            </label>
            <div className="grid grid-cols-3 gap-2">
              {GRADIENT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setGradient(p.class)}
                  className={`h-12 rounded-xl bg-gradient-to-br ${p.class} border-2 flex items-center justify-center p-2 text-left transition-all ${
                    gradient === p.class
                      ? 'border-amber-400 shadow-md ring-2 ring-amber-400/20'
                      : 'border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <span className="text-[11px] font-medium text-slate-200 drop-shadow">
                    {p.label}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Point of View (POV)
              </label>
              <select
                value={pov}
                onChange={(e) => setPov(e.target.value as any)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
              >
                <option value="second_person">Second Person ("You say...")</option>
                <option value="first_person">First Person ("I whisper...")</option>
                <option value="third_person">Third Person ("The traveler sat...")</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Writing Style Notes
              </label>
              <input
                type="text"
                value={writingStyle}
                onChange={(e) => setWritingStyle(e.target.value)}
                placeholder="e.g. Gothic, sensory prose, witty"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
              Story Bible Context Policy
            </label>
            <select
              value={storyBiblePolicy}
              onChange={(e) => setStoryBiblePolicy(e.target.value as StoryBiblePolicy)}
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-slate-100 text-sm focus:outline-none focus:border-amber-500"
            >
              <option value="optional">Story Bible Optional (Recommended — uses canon if attached, no warning if omitted)</option>
              <option value="required">Story Bible Required (Warn if canon document is missing or empty)</option>
              <option value="none">No Story Bible Needed (Independent story without canon Bible)</option>
            </select>
          </div>

          <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-xs text-slate-300 hover:text-slate-100 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-md transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              <span>Save Changes</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
