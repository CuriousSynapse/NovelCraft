import React, { useState, useEffect } from 'react';
import {
  CharacterAsset,
  CharacterExpression,
  BookRecord,
  PendingCharacterAsset,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  normalizeAssetSlug,
  buildDefaultAliases,
  prettifyAssetName,
} from '../../services/assetMatcher';
import {
  DEFAULT_CHARACTER_POSITION,
  DEFAULT_CHARACTER_SCALE,
  DEFAULT_CHARACTER_X,
  DEFAULT_CHARACTER_Y,
} from '../../services/stagePositioning';
import {
  X,
  Upload,
  Sparkles,
  UserPlus,
  CheckCircle2,
  AlertCircle,
  Lock,
  Globe,
  Clock,
  Image as ImageIcon,
} from 'lucide-react';

interface CharacterInitModalProps {
  pendingCharacter: PendingCharacterAsset;
  activeBook?: BookRecord | null;
  allLibraryCharacters: CharacterAsset[];
  onSaved: (savedChar: CharacterAsset) => Promise<void> | void;
  onSkip: (characterId: string) => Promise<void> | void;
  onClose: () => void;
}

const STANDARD_EXPRESSIONS = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'surprised',
  'uncertain',
  'affectionate',
];

export const CharacterInitModal: React.FC<CharacterInitModalProps> = ({
  pendingCharacter,
  activeBook,
  allLibraryCharacters,
  onSaved,
  onSkip,
  onClose,
}) => {
  const initialName =
    pendingCharacter.name || prettifyAssetName(pendingCharacter.id);
  const initialSlug =
    normalizeAssetSlug(pendingCharacter.id || initialName) || `char_${Date.now()}`;

  const [name, setName] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const [aliasesInput, setAliasesInput] = useState(() =>
    (pendingCharacter.aliases && pendingCharacter.aliases.length > 0
      ? pendingCharacter.aliases
      : buildDefaultAliases(initialName, initialSlug)
    ).join(', ')
  );
  const [role, setRole] = useState(pendingCharacter.role || '');
  const [age, setAge] = useState(pendingCharacter.age || '');
  const [appearance, setAppearance] = useState(pendingCharacter.appearance || '');
  const [description, setDescription] = useState(pendingCharacter.description || '');
  const [isShared, setIsShared] = useState(false);

  // Expressions map holds staged blobs & preview URLs so a single default expression or multiple can be saved cleanly
  const [activeExpression, setActiveExpression] = useState(
    pendingCharacter.expressionRequested || 'neutral'
  );
  const [customExprName, setCustomExprName] = useState('');
  const [stagedExpressions, setStagedExpressions] = useState<
    Record<string, { blob: Blob; previewUrl: string }>
  >({});

  const [sourceTab, setSourceTab] = useState<'upload' | 'library' | 'generate'>('upload');
  const [libraryThumbs, setLibraryThumbs] = useState<Record<string, string>>({});
  const [genPrompt, setGenPrompt] = useState(() => {
    const appText = pendingCharacter.appearance
      ? `, ${pendingCharacter.appearance}`
      : '';
    return `Visual novel character sprite portrait of ${initialName}${appText}, clean plain background, upper body illustration`;
  });
  const [isGenerating, setIsGenerating] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (sourceTab !== 'library') return;
    let mounted = true;
    const load = async () => {
      const urls: Record<string, string> = {};
      for (const ch of allLibraryCharacters) {
        const expr =
          ch.expressions[ch.defaultExpression] || Object.values(ch.expressions)[0];
        if (expr?.blobId) {
          const url = await assetRepository.getBlobUrl(expr.blobId);
          if (url) urls[ch.id] = url;
        }
      }
      if (mounted) setLibraryThumbs(urls);
    };
    load();
    return () => {
      mounted = false;
    };
  }, [sourceTab, allLibraryCharacters]);

  const setExpressionImage = (exprSlug: string, blob: Blob, url?: string) => {
    const nextUrl = url || URL.createObjectURL(blob);
    setStagedExpressions((prev) => ({
      ...prev,
      [exprSlug]: { blob, previewUrl: nextUrl },
    }));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Please upload a valid image file (PNG, JPG, WebP, or SVG).');
      return;
    }
    setExpressionImage(activeExpression, file);
  };

  const handleSelectLibraryCharacter = async (ch: CharacterAsset) => {
    setError(null);
    const expr =
      ch.expressions[activeExpression] ||
      ch.expressions[ch.defaultExpression] ||
      Object.values(ch.expressions)[0];
    if (expr?.blobId) {
      const blob = await assetRepository.getBlob(expr.blobId);
      const url = await assetRepository.getBlobUrl(expr.blobId);
      if (blob) {
        setExpressionImage(activeExpression, blob, url || undefined);
      }
    }
  };

  const handleGenerateSprite = async () => {
    setIsGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/assets/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: `${genPrompt.trim()}, expression: ${activeExpression}`,
          aspectRatio: '3:4',
          assetType: 'character_sprite',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Sprite generation failed.');
      }
      const byteCharacters = atob(data.imageBase64);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const blob = new Blob([new Uint8Array(byteNumbers)], {
        type: data.mimeType || 'image/png',
      });
      setExpressionImage(activeExpression, blob);
    } catch (err: any) {
      setError(
        err?.message ||
          'AI sprite generation unavailable. Upload an image file or pick from your library.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const stagedKeys = Object.keys(stagedExpressions);
  const currentPreview = stagedExpressions[activeExpression]?.previewUrl || null;

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Character name is required.');
      return;
    }
    const finalSlug = normalizeAssetSlug(slug || name);
    if (!finalSlug) {
      setError('A valid character ID slug is required.');
      return;
    }
    if (stagedKeys.length === 0) {
      setError(
        'Please provide at least one default sprite image (upload, library, or AI generate) before saving.'
      );
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const parsedAliases = Array.from(
        new Set(
          aliasesInput
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean)
            .concat(buildDefaultAliases(name.trim(), finalSlug))
        )
      );

      const existingWithSlug = allLibraryCharacters.find((c) => c.id === finalSlug);
      const resolvedId =
        existingWithSlug &&
        activeBook &&
        existingWithSlug.bookId &&
        existingWithSlug.bookId !== activeBook.id &&
        !existingWithSlug.isShared
          ? `${finalSlug}_${normalizeAssetSlug(activeBook.id).slice(-8)}`
          : finalSlug;

      const now = Date.now();
      const expressionsRecord: Record<string, CharacterExpression> = {};

      for (const exprKey of stagedKeys) {
        const entry = stagedExpressions[exprKey];
        const blobId = `char_${resolvedId}_${exprKey}_${now}`;
        await assetRepository.saveBlob(blobId, entry.blob);
        expressionsRecord[exprKey] = {
          expression: exprKey,
          blobId,
          label: exprKey.charAt(0).toUpperCase() + exprKey.slice(1),
          mimeType: entry.blob.type || 'image/png',
          updatedAt: now,
        };
      }

      const defaultExpr =
        expressionsRecord['neutral']
          ? 'neutral'
          : expressionsRecord[activeExpression]
          ? activeExpression
          : stagedKeys[0];

      const newCharacter: CharacterAsset = {
        id: resolvedId,
        name: name.trim(),
        aliases: parsedAliases,
        role: role.trim() || undefined,
        age: age.trim() || undefined,
        appearance: appearance.trim() || undefined,
        description: description.trim() || undefined,
        expressions: expressionsRecord,
        defaultExpression: defaultExpr,
        defaultScale: existingWithSlug?.defaultScale ?? DEFAULT_CHARACTER_SCALE,
        defaultPosition: existingWithSlug?.defaultPosition ?? DEFAULT_CHARACTER_POSITION,
        defaultStaging: existingWithSlug?.defaultStaging ?? {
          x: DEFAULT_CHARACTER_X,
          y: DEFAULT_CHARACTER_Y,
          scale: DEFAULT_CHARACTER_SCALE,
          flipped: false,
          expression: defaultExpr,
          updatedAt: now,
        },
        bookId: isShared ? undefined : activeBook?.id,
        isShared,
        initializationStatus: 'initialized',
        createdAt: existingWithSlug?.createdAt || now,
        updatedAt: now,
      };

      await assetRepository.saveCharacter(newCharacter);
      await onSaved(newCharacter);
    } catch (err: any) {
      setError(err?.message || 'Failed to save character asset.');
    } finally {
      setIsSaving(false);
    }
  };

  const allExpressionOptions = Array.from(
    new Set([...STANDARD_EXPRESSIONS, ...stagedKeys, activeExpression])
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-4xl w-full p-6 shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-4 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-500/15 border border-indigo-500/40 text-indigo-300">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-widest text-indigo-400">
                Initialize Character Sprite &amp; Profile
              </span>
              <h3 className="text-lg font-serif font-bold text-slate-100">
                {name || initialName}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto space-y-5 pr-1">
          {error && (
            <div className="p-3 bg-red-950/70 border border-red-800 rounded-xl text-red-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Left Column: Character Metadata */}
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Character Name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-indigo-400"
                    placeholder="e.g., Luna Lovegood"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Canonical ID
                  </label>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => setSlug(normalizeAssetSlug(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-indigo-300 focus:outline-none focus:border-indigo-400"
                    placeholder="luna_lovegood"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Name Aliases (prevents duplicate sprites)
                </label>
                <input
                  type="text"
                  value={aliasesInput}
                  onChange={(e) => setAliasesInput(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
                  placeholder="Luna Lovegood, Luna, Lovegood"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Role in Story (optional)
                  </label>
                  <input
                    type="text"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
                    placeholder="e.g., Guild archivist, Academy student"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Age / Approx Age (if stated)
                  </label>
                  <input
                    type="text"
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
                    placeholder="Leave blank if unknown"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Physical Appearance (from story context)
                </label>
                <textarea
                  rows={2}
                  value={appearance}
                  onChange={(e) => setAppearance(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-400 resize-none"
                  placeholder="Only record traits described in story..."
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Character Notes / Description
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-400 resize-none"
                  placeholder="Background or personality notes..."
                />
              </div>

              {/* Scope Toggle */}
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <span className="text-[11px] font-semibold text-slate-300 block">
                  Character Scope
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsShared(false)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      !isShared
                        ? 'bg-indigo-500/15 border-indigo-500/60 text-indigo-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Lock className="w-3 h-3" />
                    This Book Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsShared(true)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      isShared
                        ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    Shared Across Library
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Expression & Sprite Image */}
            <div className="space-y-3">
              {/* Expression Selector */}
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-300">
                    Expression Slot (upload default or multiple)
                  </span>
                  <span className="text-[10px] text-emerald-400 font-mono">
                    {stagedKeys.length} ready
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {allExpressionOptions.map((expr) => {
                    const hasImage = Boolean(stagedExpressions[expr]);
                    const isActive = activeExpression === expr;
                    return (
                      <button
                        key={expr}
                        type="button"
                        onClick={() => setActiveExpression(expr)}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-indigo-500/25 border-indigo-400 text-indigo-200'
                            : hasImage
                            ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {expr}
                        {hasImage ? ' ✓' : ''}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-1.5 pt-1">
                  <input
                    type="text"
                    value={customExprName}
                    onChange={(e) => setCustomExprName(e.target.value)}
                    placeholder="Custom expression..."
                    className="flex-1 px-2.5 py-1 bg-slate-900 border border-slate-800 rounded text-[11px] text-slate-200 focus:outline-none focus:border-indigo-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = normalizeAssetSlug(customExprName);
                      if (clean) {
                        setActiveExpression(clean);
                        setCustomExprName('');
                      }
                    }}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300 cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </div>

              {/* Sprite Preview */}
              <div className="h-48 w-full rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center relative">
                {currentPreview ? (
                  <img
                    src={currentPreview}
                    alt={`${name} (${activeExpression})`}
                    className="max-h-full w-auto object-contain"
                  />
                ) : (
                  <div className="text-center p-4">
                    <ImageIcon className="w-8 h-8 text-slate-600 mx-auto mb-1" />
                    <p className="text-xs text-slate-400">
                      Sprite preview for <code className="text-indigo-300">{activeExpression}</code>
                    </p>
                  </div>
                )}
              </div>

              {/* Source Selector Tabs */}
              <div className="flex items-center gap-1.5 p-1 bg-slate-950 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setSourceTab('upload')}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    sourceTab === 'upload'
                      ? 'bg-slate-800 text-indigo-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('library')}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    sourceTab === 'library'
                      ? 'bg-slate-800 text-indigo-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Library
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('generate')}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    sourceTab === 'generate'
                      ? 'bg-slate-800 text-indigo-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate AI
                </button>
              </div>

              {sourceTab === 'upload' && (
                <label className="block p-3.5 rounded-xl border-2 border-dashed border-slate-700 hover:border-indigo-400/70 bg-slate-950/60 text-center cursor-pointer transition-colors">
                  <Upload className="w-4 h-4 text-indigo-400 mx-auto mb-1" />
                  <p className="text-xs font-medium text-slate-200">
                    Upload sprite for &ldquo;{activeExpression}&rdquo;
                  </p>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              )}

              {sourceTab === 'library' && (
                <div className="max-h-36 overflow-y-auto grid grid-cols-3 gap-2 p-2 bg-slate-950 rounded-xl border border-slate-800">
                  {allLibraryCharacters.length === 0 ? (
                    <p className="col-span-3 text-xs text-slate-500 text-center py-4">
                      No character sprites in library yet.
                    </p>
                  ) : (
                    allLibraryCharacters.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => handleSelectLibraryCharacter(ch)}
                        className="text-left rounded-lg overflow-hidden border border-slate-800 hover:border-indigo-400 transition-all cursor-pointer"
                      >
                        <div className="h-16 bg-slate-900 flex items-center justify-center">
                          {libraryThumbs[ch.id] && (
                            <img
                              src={libraryThumbs[ch.id]}
                              alt={ch.name}
                              className="max-h-full w-auto object-contain"
                            />
                          )}
                        </div>
                        <p className="p-1 text-[10px] text-slate-200 truncate font-medium text-center">
                          {ch.name}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              )}

              {sourceTab === 'generate' && (
                <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2">
                  <textarea
                    rows={2}
                    value={genPrompt}
                    onChange={(e) => setGenPrompt(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-400 resize-none"
                  />
                  <button
                    type="button"
                    onClick={handleGenerateSprite}
                    disabled={isGenerating}
                    className="w-full py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {isGenerating ? 'Generating Sprite...' : 'Generate Character Sprite'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="pt-4 mt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSkip(pendingCharacter.id)}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            Skip for now
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || stagedKeys.length === 0}
              className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {isSaving ? 'Saving...' : 'Save & Initialize Character'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
