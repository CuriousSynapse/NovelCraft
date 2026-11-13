import React, { useState, useRef, useEffect } from 'react';
import { CharacterAsset, BackgroundAsset, BookRecord } from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { resolveCharacterAsset, normalizeAssetSlug } from '../../services/assetMatcher';
import {
  User,
  Plus,
  Upload,
  Trash2,
  RefreshCw,
  Sliders,
  Check,
  Smile,
  Layers,
  Sparkles,
  Eye,
  AlertCircle,
  Edit3,
  Globe,
  Lock,
} from 'lucide-react';

interface CharacterLibraryProps {
  characters: CharacterAsset[];
  backgrounds: BackgroundAsset[];
  activeBook?: BookRecord | null;
  onRefresh: () => Promise<void>;
  onSelectCharacterForScene?: (char: CharacterAsset) => void;
}

const COMMON_EXPRESSIONS = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'surprised',
  'uncertain',
  'affectionate',
];

export const CharacterLibrary: React.FC<CharacterLibraryProps> = ({
  characters,
  backgrounds,
  activeBook,
  onRefresh,
  onSelectCharacterForScene,
}) => {
  const [selectedCharId, setSelectedCharId] = useState<string>(
    characters[0]?.id || ''
  );
  const [previewExpression, setPreviewExpression] = useState<string>('neutral');
  const [sampleBgId, setSampleBgId] = useState<string>(
    backgrounds[0]?.id || ''
  );
  const [spriteUrls, setSpriteUrls] = useState<Record<string, string>>({});
  const [bgUrls, setBgUrls] = useState<Record<string, string>>({});

  // Modals & form state
  const [isCharModalOpen, setIsCharModalOpen] = useState(false);
  const [charModalMode, setCharModalMode] = useState<'create' | 'edit'>('create');
  const [isExprModalOpen, setIsExprModalOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Character Profile Form (Create / Edit)
  const [newCharId, setNewCharId] = useState('');
  const [newCharName, setNewCharName] = useState('');
  const [newCharDescription, setNewCharDescription] = useState('');
  const [newCharAliases, setNewCharAliases] = useState('');
  const [newCharRole, setNewCharRole] = useState('');
  const [newCharAge, setNewCharAge] = useState('');
  const [newCharAppearance, setNewCharAppearance] = useState('');
  const [newCharIsShared, setNewCharIsShared] = useState(true);
  const [newCharTags, setNewCharTags] = useState('');
  const [newCharDefaultPos, setNewCharDefaultPos] = useState<'left' | 'center' | 'right'>('center');
  const [newCharScale, setNewCharScale] = useState(1.0);

  // New Expression Form
  const [targetCharIdForExpr, setTargetCharIdForExpr] = useState('');
  const [exprSlug, setExprSlug] = useState('neutral');
  const [exprLabel, setExprLabel] = useState('Neutral');
  const [pendingSpriteBlob, setPendingSpriteBlob] = useState<Blob | null>(null);
  const [pendingSpritePreviewUrl, setPendingSpritePreviewUrl] = useState<string | null>(null);

  // Replace sprite state
  const [replacingExprKey, setReplacingExprKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);

  const activeChar = characters.find((c) => c.id === selectedCharId) || characters[0];

  // Auto-sync preview expression when character changes
  useEffect(() => {
    if (activeChar) {
      if (!activeChar.expressions[previewExpression]) {
        setPreviewExpression(activeChar.defaultExpression || Object.keys(activeChar.expressions)[0] || 'neutral');
      }
    }
  }, [activeChar]);

  // Load all sprite URLs for all characters
  useEffect(() => {
    let isMounted = true;
    const loadUrls = async () => {
      const urls: Record<string, string> = {};
      for (const char of characters) {
        for (const [exprKey, expr] of Object.entries(char.expressions)) {
          if (expr.blobId) {
            const url = await assetRepository.getBlobUrl(expr.blobId);
            if (url) urls[`${char.id}_${exprKey}`] = url;
          }
        }
      }
      if (isMounted) setSpriteUrls(urls);
    };
    loadUrls();
    return () => {
      isMounted = false;
    };
  }, [characters]);

  // Load sample background URLs
  useEffect(() => {
    let isMounted = true;
    const loadBgs = async () => {
      const urls: Record<string, string> = {};
      for (const bg of backgrounds) {
        if (bg.blobId) {
          const url = await assetRepository.getBlobUrl(bg.blobId);
          if (url) urls[bg.id] = url;
        }
      }
      if (isMounted) setBgUrls(urls);
    };
    loadBgs();
    return () => {
      isMounted = false;
    };
  }, [backgrounds]);

  // Cleanup pending preview URL
  useEffect(() => {
    return () => {
      if (pendingSpritePreviewUrl) URL.revokeObjectURL(pendingSpritePreviewUrl);
    };
  }, [pendingSpritePreviewUrl]);

  // Handle character create / edit
  const handleSaveCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = normalizeAssetSlug(newCharId.trim());
    if (!cleanId) {
      setErrorMessage('Character ID is required.');
      return;
    }
    if (!newCharName.trim()) {
      setErrorMessage('Character name is required.');
      return;
    }
    if (charModalMode === 'create') {
      const existingMatch = resolveCharacterAsset(cleanId, newCharName.trim(), characters);
      if (existingMatch && (existingMatch.isShared !== false || existingMatch.bookId === activeBook?.id)) {
        setErrorMessage(`Character "${existingMatch.name}" (${existingMatch.id}) is already registered or matches an existing alias.`);
        return;
      }
    }

    const existing = characters.find((c) => c.id === cleanId);
    const parsedAliases = Array.from(
      new Set(
        newCharAliases
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean)
      )
    );

    try {
      const now = Date.now();
      const updatedChar: CharacterAsset = {
        id: cleanId,
        name: newCharName.trim(),
        expressions: existing?.expressions || {},
        defaultExpression: existing?.defaultExpression || 'neutral',
        aliases: parsedAliases,
        role: newCharRole.trim() || undefined,
        age: newCharAge.trim() || undefined,
        appearance: newCharAppearance.trim() || undefined,
        description: newCharDescription.trim(),
        tags: newCharTags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
        defaultScale: newCharScale,
        defaultPosition: newCharDefaultPos,
        bookId: newCharIsShared ? undefined : (existing?.bookId || activeBook?.id),
        isShared: newCharIsShared,
        initializationStatus: existing?.initializationStatus || 'initialized',
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      await assetRepository.saveCharacter(updatedChar);
      await onRefresh();
      setSelectedCharId(cleanId);
      setIsCharModalOpen(false);
      setStatusMessage(
        charModalMode === 'create'
          ? `Character "${cleanId}" created. You can now upload sprite expressions.`
          : `Character "${cleanId}" profile updated.`
      );
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to save character');
    }
  };

  // Handle expression upload file selection
  const handleSpriteFile = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const valid = ['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml'];
    if (!valid.includes(file.type)) {
      setErrorMessage('Please upload a PNG, WebP, JPG, or SVG file.');
      return;
    }
    setErrorMessage(null);
    setPendingSpriteBlob(file);
    if (pendingSpritePreviewUrl) URL.revokeObjectURL(pendingSpritePreviewUrl);
    setPendingSpritePreviewUrl(URL.createObjectURL(file));

    // Guess expression from filename if possible
    const nameWithoutExt = file.name.substring(0, file.name.lastIndexOf('.')).toLowerCase();
    for (const expr of COMMON_EXPRESSIONS) {
      if (nameWithoutExt.includes(expr)) {
        setExprSlug(expr);
        setExprLabel(expr.charAt(0).toUpperCase() + expr.slice(1));
        break;
      }
    }
  };

  // Handle saving new expression
  const handleSaveExpression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetCharIdForExpr || !pendingSpriteBlob) {
      setErrorMessage('Please select a character and an image file.');
      return;
    }
    const cleanSlug = exprSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    if (!cleanSlug) {
      setErrorMessage('Expression identifier is required.');
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);

    try {
      await assetRepository.saveCharacterExpression(
        targetCharIdForExpr,
        cleanSlug,
        exprLabel.trim() || cleanSlug,
        pendingSpriteBlob
      );
      await onRefresh();
      setIsExprModalOpen(false);
      setPendingSpriteBlob(null);
      setPendingSpritePreviewUrl(null);
      setPreviewExpression(cleanSlug);
      setStatusMessage(`Expression "${cleanSlug}" uploaded for ${targetCharIdForExpr}!`);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to upload expression sprite');
    } finally {
      setIsUploading(false);
    }
  };

  // Handle replacing expression sprite image
  const handleReplaceSprite = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeChar || !replacingExprKey) return;
    const file = files[0];
    const valid = ['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml'];
    if (!valid.includes(file.type)) {
      setErrorMessage('Please upload a PNG, WebP, JPG, or SVG file.');
      return;
    }

    setIsUploading(true);
    try {
      const existingExpr = activeChar.expressions[replacingExprKey];
      await assetRepository.saveCharacterExpression(
        activeChar.id,
        replacingExprKey,
        existingExpr?.label || replacingExprKey,
        file
      );
      await onRefresh();
      setStatusMessage(`Replaced image for expression "${replacingExprKey}"!`);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to replace expression image');
    } finally {
      setIsUploading(false);
      setReplacingExprKey(null);
    }
  };

  // Handle deleting expression
  const handleDeleteExpression = async (charId: string, slug: string) => {
    if (!confirm(`Delete expression "${slug}" for character "${charId}"?`)) return;
    await assetRepository.deleteCharacterExpression(charId, slug);
    await onRefresh();
  };

  // Handle deleting character
  const handleDeleteCharacter = async (charId: string) => {
    if (!confirm(`Delete character "${charId}" and all their expressions?`)) return;
    await assetRepository.deleteCharacter(charId);
    await onRefresh();
    const remaining = characters.filter((c) => c.id !== charId);
    setSelectedCharId(remaining[0]?.id || '');
  };

  const sampleBg = backgrounds.find((b) => b.id === sampleBgId) || backgrounds[0];
  const sampleBgUrl = sampleBg ? bgUrls[sampleBg.id] : null;

  return (
    <div className="space-y-6">
      {/* Action Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-xl bg-slate-900/60 border border-slate-800">
        <div>
          <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <User className="w-5 h-5 text-amber-400" />
            Character Sprite Studio
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Register characters with multiple expressions and poses (transparent PNG/WebP or portrait JPG).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setCharModalMode('create');
              setNewCharId('');
              setNewCharName('');
              setNewCharDescription('');
              setNewCharAliases('');
              setNewCharRole('');
              setNewCharAge('');
              setNewCharAppearance('');
              setNewCharIsShared(!activeBook);
              setNewCharTags('');
              setNewCharDefaultPos('center');
              setNewCharScale(1.0);
              setIsCharModalOpen(true);
            }}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-amber-400" />
            Register Character
          </button>
          <button
            onClick={() => {
              if (activeChar) {
                setTargetCharIdForExpr(activeChar.id);
                setExprSlug('neutral');
                setExprLabel('Neutral');
                setPendingSpriteBlob(null);
                setPendingSpritePreviewUrl(null);
                setIsExprModalOpen(true);
              }
            }}
            className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Upload Sprite Expression
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs rounded-lg flex items-center justify-between">
          <span>{statusMessage}</span>
          <button onClick={() => setStatusMessage(null)} className="font-bold ml-2">
            &times;
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 bg-red-950/60 border border-red-800/80 text-red-300 text-xs rounded-lg flex items-center justify-between">
          <span>{errorMessage}</span>
          <button onClick={() => setErrorMessage(null)} className="font-bold ml-2">
            &times;
          </button>
        </div>
      )}

      {/* Hidden file input for quick replace */}
      <input
        ref={replaceFileInputRef}
        type="file"
        accept="image/png,image/webp,image/jpeg,image/svg+xml"
        onChange={(e) => handleReplaceSprite(e.target.files)}
        className="hidden"
      />

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Character Selector & Expressions Gallery (7 cols) */}
        <div className="lg:col-span-7 space-y-5">
          {/* Character Selector Tabs */}
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="text-xs font-medium text-slate-400 uppercase tracking-wider">
                Select Character
              </span>
              <span className="text-[11px] text-slate-500">
                {characters.length} Registered
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {characters.map((char) => {
                const isSelected = char.id === selectedCharId;
                const exprCount = Object.keys(char.expressions).length;
                return (
                  <button
                    key={char.id}
                    onClick={() => {
                      setSelectedCharId(char.id);
                      setPreviewExpression(char.defaultExpression || Object.keys(char.expressions)[0] || 'neutral');
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-medium transition-all flex items-center gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500 text-slate-950 shadow-md font-semibold'
                        : 'bg-slate-800/80 hover:bg-slate-800 text-slate-300 border border-slate-700/60'
                    }`}
                  >
                    <span>{char.name}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        isSelected ? 'bg-black/25 text-slate-950' : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {exprCount} expr
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Character Details & Expression Grid */}
          {activeChar ? (
            <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4">
              <div className="flex items-start justify-between border-b border-slate-800 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-semibold text-slate-100">{activeChar.name}</h4>
                    <code className="px-2 py-0.5 rounded bg-black/60 text-amber-300 font-mono text-xs border border-amber-500/20">
                      ID: {activeChar.id}
                    </code>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-emerald-300 border border-slate-700">
                      {activeChar.bookId && activeChar.isShared === false ? 'Book-Scoped' : 'Shared'}
                    </span>
                  </div>
                  {(activeChar.role || activeChar.age) && (
                    <p className="text-[11px] text-indigo-300 mt-1">
                      {[activeChar.role, activeChar.age ? `Age: ${activeChar.age}` : ''].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {activeChar.appearance && (
                    <p className="text-xs text-slate-300 mt-1">Appearance: {activeChar.appearance}</p>
                  )}
                  {activeChar.description && (
                    <p className="text-xs text-slate-400 mt-1">{activeChar.description}</p>
                  )}
                  {activeChar.aliases && activeChar.aliases.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {activeChar.aliases.map((alias) => (
                        <span
                          key={alias}
                          className="text-[10px] text-amber-300 bg-amber-950/50 border border-amber-800/40 px-1.5 py-0.5 rounded"
                        >
                          aka {alias}
                        </span>
                      ))}
                    </div>
                  )}
                  {activeChar.tags && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {activeChar.tags.map((t) => (
                        <span key={t} className="text-[10px] text-slate-400 bg-slate-800 px-1.5 py-0.5 rounded">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      setCharModalMode('edit');
                      setNewCharId(activeChar.id);
                      setNewCharName(activeChar.name);
                      setNewCharDescription(activeChar.description || '');
                      setNewCharAliases((activeChar.aliases || []).join(', '));
                      setNewCharRole(activeChar.role || '');
                      setNewCharAge(activeChar.age || '');
                      setNewCharAppearance(activeChar.appearance || '');
                      setNewCharIsShared(activeChar.isShared !== false && !activeChar.bookId);
                      setNewCharTags((activeChar.tags || []).join(', '));
                      setNewCharDefaultPos(activeChar.defaultPosition || 'center');
                      setNewCharScale(activeChar.defaultScale || 1.0);
                      setIsCharModalOpen(true);
                    }}
                    className="p-1.5 text-slate-400 hover:text-amber-400 rounded-lg hover:bg-slate-800 transition-colors"
                    title="Edit character profile and aliases"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDeleteCharacter(activeChar.id)}
                    className="p-1.5 text-slate-400 hover:text-red-400 rounded-lg hover:bg-red-950/30 transition-colors"
                    title="Delete character and all expressions"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Expression Sprites List */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <Smile className="w-4 h-4 text-amber-400" />
                    Registered Expressions ({Object.keys(activeChar.expressions).length})
                  </span>
                  <button
                    onClick={() => {
                      setTargetCharIdForExpr(activeChar.id);
                      setExprSlug('neutral');
                      setExprLabel('Neutral');
                      setPendingSpriteBlob(null);
                      setPendingSpritePreviewUrl(null);
                      setIsExprModalOpen(true);
                    }}
                    className="text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Expression
                  </button>
                </div>

                {Object.keys(activeChar.expressions).length === 0 ? (
                  <div className="p-8 border border-dashed border-slate-800 rounded-xl text-center">
                    <p className="text-xs text-slate-400">
                      No sprite expressions uploaded for {activeChar.name} yet.
                    </p>
                    <button
                      onClick={() => {
                        setTargetCharIdForExpr(activeChar.id);
                        setIsExprModalOpen(true);
                      }}
                      className="mt-3 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-medium rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload First Expression
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {Object.entries(activeChar.expressions).map(([slug, expr]) => {
                      const url = spriteUrls[`${activeChar.id}_${slug}`];
                      const isDefault = activeChar.defaultExpression === slug;
                      const isCurrentlyPreviewed = previewExpression === slug;

                      return (
                        <div
                          key={slug}
                          onClick={() => setPreviewExpression(slug)}
                          className={`rounded-xl border p-2.5 transition-all cursor-pointer flex flex-col justify-between ${
                            isCurrentlyPreviewed
                              ? 'border-amber-400 bg-amber-500/10 shadow-lg ring-1 ring-amber-400/50'
                              : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                          }`}
                        >
                          {/* Checkerboard Backdrop for Transparent PNG verification */}
                          <div
                            className="w-full aspect-[3/4] rounded-lg overflow-hidden flex items-end justify-center relative select-none"
                            style={{
                              backgroundImage:
                                'linear-gradient(45deg, #181920 25%, transparent 25%), linear-gradient(-45deg, #181920 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #181920 75%), linear-gradient(-45deg, transparent 75%, #181920 75%)',
                              backgroundSize: '16px 16px',
                              backgroundColor: '#0d0e12',
                            }}
                          >
                            {url ? (
                              <img
                                src={url}
                                alt={slug}
                                className="max-h-full max-w-full object-contain pointer-events-none drop-shadow-md"
                              />
                            ) : (
                              <div className="text-[10px] text-slate-500 p-2">Loading...</div>
                            )}

                            {isDefault && (
                              <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-bold">
                                DEFAULT
                              </span>
                            )}
                          </div>

                          {/* Info & Actions */}
                          <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between">
                            <div>
                              <p className="text-xs font-semibold text-slate-200 font-mono">{slug}</p>
                              <p className="text-[10px] text-slate-400">{expr.label}</p>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReplacingExprKey(slug);
                                  replaceFileInputRef.current?.click();
                                }}
                                className="p-1 text-slate-400 hover:text-cyan-400 rounded"
                                title="Replace image file"
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteExpression(activeChar.id, slug);
                                }}
                                className="p-1 text-slate-400 hover:text-red-400 rounded"
                                title="Delete expression"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-slate-500 bg-slate-900/40 rounded-xl border border-slate-800">
              No character registered yet. Click &quot;Register Character&quot; above to create one.
            </div>
          )}
        </div>

        {/* Right Column: Stage Alignment & Live Expression Preview (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4 sticky top-6">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-cyan-400" />
                Live Sprite Stage Preview
              </h4>
              <span className="text-[11px] text-slate-400">Sample Alignment</span>
            </div>

            {/* Background Sample Picker */}
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Preview Background</label>
              <select
                value={sampleBgId}
                onChange={(e) => setSampleBgId(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
              >
                {backgrounds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.id})
                  </option>
                ))}
              </select>
            </div>

            {/* Stage Viewport */}
            <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 shadow-inner flex items-end justify-center">
              {/* Background */}
              {sampleBgUrl ? (
                <div
                  className="absolute inset-0 bg-cover bg-center opacity-85"
                  style={{ backgroundImage: `url(${sampleBgUrl})` }}
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-b from-slate-900 to-indigo-950" />
              )}

              {/* Grid guide */}
              <div className="absolute inset-0 border-t border-cyan-500/10 flex">
                <div className="w-1/3 border-r border-cyan-500/15" />
                <div className="w-1/3 border-r border-cyan-500/15" />
                <div className="w-1/3" />
              </div>

              {/* Sprite */}
              {activeChar && spriteUrls[`${activeChar.id}_${previewExpression}`] ? (
                <img
                  src={spriteUrls[`${activeChar.id}_${previewExpression}`]}
                  alt={previewExpression}
                  className="relative z-10 max-h-[85%] w-auto object-contain transition-all duration-200 drop-shadow-2xl"
                  style={{
                    transform: `scale(${activeChar.defaultScale || 1.0})`,
                  }}
                />
              ) : (
                <div className="relative z-10 p-4 text-center text-xs text-slate-400">
                  Select or upload an expression to preview sprite over background
                </div>
              )}

              {/* Expression Badge on Stage */}
              <div className="absolute bottom-2 left-2 z-20 px-2 py-0.5 rounded bg-black/70 backdrop-blur-md text-[10px] text-amber-300 border border-amber-500/20 font-mono">
                {activeChar?.name}: {previewExpression}
              </div>
            </div>

            {/* Expression Quick-Click Switcher */}
            {activeChar && Object.keys(activeChar.expressions).length > 0 && (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1.5">
                  Test Expression Continuity (Click to swap):
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {Object.keys(activeChar.expressions).map((slug) => (
                    <button
                      key={slug}
                      onClick={() => setPreviewExpression(slug)}
                      className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                        previewExpression === slug
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      }`}
                    >
                      {slug}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Register / Edit Character Modal */}
      {isCharModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <User className="w-5 h-5 text-amber-400" />
                {charModalMode === 'create' ? 'Register New Character' : `Edit Profile: ${newCharName}`}
              </h3>
              <button
                onClick={() => setIsCharModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveCharacter} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Character ID (Slug)
                  </label>
                  <input
                    type="text"
                    required
                    disabled={charModalMode === 'edit'}
                    value={newCharId}
                    onChange={(e) => setNewCharId(e.target.value)}
                    placeholder="e.g. draco, luna_lovegood"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Full Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newCharName}
                    onChange={(e) => setNewCharName(e.target.value)}
                    placeholder="e.g. Draco Malfoy"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Name Aliases (Comma-separated)
                </label>
                <input
                  type="text"
                  value={newCharAliases}
                  onChange={(e) => setNewCharAliases(e.target.value)}
                  placeholder="e.g. Draco, Malfoy, Draco Malfoy"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Role (Optional)
                  </label>
                  <input
                    type="text"
                    value={newCharRole}
                    onChange={(e) => setNewCharRole(e.target.value)}
                    placeholder="e.g. Ravenclaw student"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Age (Optional)
                  </label>
                  <input
                    type="text"
                    value={newCharAge}
                    onChange={(e) => setNewCharAge(e.target.value)}
                    placeholder="Leave blank if unknown"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Physical Appearance
                </label>
                <input
                  type="text"
                  value={newCharAppearance}
                  onChange={(e) => setNewCharAppearance(e.target.value)}
                  placeholder="e.g. Silver hair, pale features, dark robes"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Description &amp; Personality Cues
                </label>
                <input
                  type="text"
                  value={newCharDescription}
                  onChange={(e) => setNewCharDescription(e.target.value)}
                  placeholder="e.g. Sharp-tongued Slytherin heir with hidden doubts"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-xs text-slate-300 font-medium">Sharing Scope</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewCharIsShared(false)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border flex items-center gap-1 cursor-pointer ${
                      !newCharIsShared
                        ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Lock className="w-3 h-3" />
                    Book-Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewCharIsShared(true)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border flex items-center gap-1 cursor-pointer ${
                      newCharIsShared
                        ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    Shared
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Default Stage Position
                  </label>
                  <select
                    value={newCharDefaultPos}
                    onChange={(e) => setNewCharDefaultPos(e.target.value as any)}
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
                  >
                    <option value="left">Left (25%)</option>
                    <option value="center">Center (50%)</option>
                    <option value="right">Right (75%)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Default Scale ({newCharScale.toFixed(2)}x)
                  </label>
                  <input
                    type="range"
                    min="0.7"
                    max="1.3"
                    step="0.05"
                    value={newCharScale}
                    onChange={(e) => setNewCharScale(parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCharModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  {charModalMode === 'create' ? 'Save Character' : 'Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload Sprite Expression Modal */}
      {isExprModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Upload className="w-5 h-5 text-amber-400" />
                Upload Sprite Expression
              </h3>
              <button
                onClick={() => setIsExprModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveExpression} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Target Character</label>
                <select
                  value={targetCharIdForExpr}
                  onChange={(e) => setTargetCharIdForExpr(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
                >
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.id})
                    </option>
                  ))}
                </select>
              </div>

              {/* Quick Tag Selector Buttons */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Select Common Expression Tag or type custom:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {COMMON_EXPRESSIONS.map((tag) => (
                    <button
                      type="button"
                      key={tag}
                      onClick={() => {
                        setExprSlug(tag);
                        setExprLabel(tag.charAt(0).toUpperCase() + tag.slice(1));
                      }}
                      className={`px-2.5 py-1 rounded text-xs cursor-pointer ${
                        exprSlug === tag
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Expression Slug
                  </label>
                  <input
                    type="text"
                    required
                    value={exprSlug}
                    onChange={(e) => setExprSlug(e.target.value)}
                    placeholder="e.g. neutral, uncertain"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Display Label
                  </label>
                  <input
                    type="text"
                    required
                    value={exprLabel}
                    onChange={(e) => setExprLabel(e.target.value)}
                    placeholder="e.g. Uncertain Smirk"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              {/* Drag & Drop Sprite Box */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Sprite File (Transparent PNG / WebP or Portrait JPG)
                </label>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    handleSpriteFile(e.dataTransfer.files);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
                    dragActive
                      ? 'border-amber-400 bg-amber-500/10'
                      : 'border-slate-800 hover:border-slate-700 bg-slate-950/60'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/webp,image/jpeg,image/svg+xml"
                    onChange={(e) => handleSpriteFile(e.target.files)}
                    className="hidden"
                  />
                  {pendingSpritePreviewUrl ? (
                    <div className="flex flex-col items-center">
                      <div
                        className="w-28 h-36 rounded-lg overflow-hidden flex items-end justify-center mb-2"
                        style={{
                          backgroundImage:
                            'linear-gradient(45deg, #222 25%, transparent 25%), linear-gradient(-45deg, #222 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #222 75%), linear-gradient(-45deg, transparent 75%, #222 75%)',
                          backgroundSize: '12px 12px',
                          backgroundColor: '#111',
                        }}
                      >
                        <img
                          src={pendingSpritePreviewUrl}
                          alt="preview"
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <p className="text-xs text-emerald-400 font-medium">Ready to save</p>
                      <p className="text-[10px] text-slate-400">Click to choose another file</p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <Upload className="w-6 h-6 mx-auto text-slate-400 mb-2" />
                      <p className="text-xs font-medium text-slate-300">
                        Click or drag transparent sprite image here
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Supports PNG, WebP, JPG, or SVG
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsExprModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUploading || !pendingSpriteBlob}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  {isUploading ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Save Expression
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
