import React, { useState, useEffect } from 'react';
import {
  BackgroundAsset,
  BookRecord,
  PendingSceneAsset,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  normalizeAssetSlug,
  buildDefaultAliases,
  prettifyAssetName,
} from '../../services/assetMatcher';
import {
  getAvailableSceneCategories,
  inferPhysicalLocationAndVariant,
  inferSceneCategory,
} from '../../services/backgroundOrganizationService';
import { CategorizedBackgroundSelector } from './CategorizedBackgroundSelector';
import {
  X,
  Upload,
  Sparkles,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  Lock,
  Globe,
  Clock,
} from 'lucide-react';

interface SceneInitModalProps {
  pendingScene: PendingSceneAsset;
  activeBook?: BookRecord | null;
  allLibraryBackgrounds: BackgroundAsset[];
  onSaved: (savedBg: BackgroundAsset) => Promise<void> | void;
  onSkip: (sceneId: string) => Promise<void> | void;
  onClose: () => void;
}

export const SceneInitModal: React.FC<SceneInitModalProps> = ({
  pendingScene,
  activeBook,
  allLibraryBackgrounds,
  onSaved,
  onSkip,
  onClose,
}) => {
  const initialName = pendingScene.name || prettifyAssetName(pendingScene.id);
  const initialSlug = normalizeAssetSlug(pendingScene.id || initialName) || `scene_${Date.now()}`;

  const initialInferred = inferPhysicalLocationAndVariant(initialName, initialSlug);
  const [name, setName] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const [category, setCategory] = useState(() =>
    inferSceneCategory({
      name: initialName,
      id: initialSlug,
      physicalLocation: initialInferred.physicalLocation,
      description: pendingScene.description,
    })
  );
  const [physicalLocation, setPhysicalLocation] = useState(initialInferred.physicalLocation);
  const [visualVariant, setVisualVariant] = useState(initialInferred.visualVariant || '');
  const [aliasesInput, setAliasesInput] = useState(() =>
    buildDefaultAliases(initialName, initialSlug).join(', ')
  );
  const [description, setDescription] = useState(pendingScene.description || '');
  const [isShared, setIsShared] = useState(false);

  const [sourceTab, setSourceTab] = useState<'upload' | 'library' | 'generate'>('upload');
  const [selectedBlob, setSelectedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Library picker state
  const [selectedLibraryBgId, setSelectedLibraryBgId] = useState<string | null>(null);
  const availableCategories = getAvailableSceneCategories(allLibraryBackgrounds);

  // AI generation state
  const [genPrompt, setGenPrompt] = useState(() =>
    pendingScene.description
      ? `${initialName}. ${pendingScene.description}`
      : `${initialName}, atmospheric visual novel background illustration, high detail`
  );
  const [isGenerating, setIsGenerating] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Library thumbnails are managed directly inside CategorizedBackgroundSelector.

  // Clean up object URLs created via URL.createObjectURL
  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Please upload a valid image file (PNG, JPG, WebP, or SVG).');
      return;
    }
    setSelectedBlob(file);
    setSelectedLibraryBgId(null);
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
  };

  const handleSelectLibraryBg = async (bg: BackgroundAsset) => {
    setError(null);
    setSelectedLibraryBgId(bg.id);
    if (bg.blobId) {
      const blob = await assetRepository.getBlob(bg.blobId);
      const url = await assetRepository.getBlobUrl(bg.blobId);
      if (blob) setSelectedBlob(blob);
      if (url) setPreviewUrl(url);
    }
  };

  const handleGenerateImage = async () => {
    setIsGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/assets/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: genPrompt.trim() || `${name}, visual novel scene background`,
          aspectRatio: '16:9',
          assetType: 'background',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Image generation request failed.');
      }

      const byteCharacters = atob(data.imageBase64);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: data.mimeType || 'image/png' });
      setSelectedBlob(blob);
      setSelectedLibraryBgId(null);
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err: any) {
      setError(
        err?.message ||
          'AI image generation unavailable. You can upload an image or pick one from your library.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Location name is required.');
      return;
    }
    const finalSlug = normalizeAssetSlug(slug || name);
    if (!finalSlug) {
      setError('A valid scene ID slug is required.');
      return;
    }
    if (!selectedBlob) {
      setError('Please upload, choose from library, or generate a scene image before saving.');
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

      // Avoid overwriting another book's private asset with identical slug by scoping id cleanly if needed
      const existingWithSlug = allLibraryBackgrounds.find((b) => b.id === finalSlug);
      const resolvedId =
        existingWithSlug &&
        activeBook &&
        existingWithSlug.bookId &&
        existingWithSlug.bookId !== activeBook.id &&
        !existingWithSlug.isShared
          ? `${finalSlug}_${normalizeAssetSlug(activeBook.id).slice(-8)}`
          : finalSlug;

      const blobId = `bg_${resolvedId}_${Date.now()}`;
      const now = Date.now();

      const newBg: BackgroundAsset = {
        id: resolvedId,
        name: name.trim(),
        ...(category.trim() ? { category: category.trim() } : {}),
        ...(physicalLocation.trim() ? { physicalLocation: physicalLocation.trim() } : {}),
        ...(visualVariant.trim() ? { visualVariant: visualVariant.trim() } : {}),
        blobId,
        mimeType: selectedBlob.type || 'image/png',
        fileSize: selectedBlob.size || 0,
        tags: ['initialized'],
        scaleMode: 'cover',
        focalPoint: { x: 50, y: 50 },
        zoom: 1.0,
        description: description.trim() || undefined,
        aliases: parsedAliases,
        bookId: isShared ? undefined : activeBook?.id,
        isShared,
        initializationStatus: 'initialized',
        createdAt: existingWithSlug?.createdAt || now,
        updatedAt: now,
      };

      await assetRepository.saveBackground(newBg, selectedBlob);
      await onSaved(newBg);
    } catch (err: any) {
      setError(err?.message || 'Failed to save scene asset.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-3xl w-full p-6 shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-4 mb-4">
          <div>
            <span className="text-[10px] font-semibold uppercase tracking-widest text-amber-400">
              Initialize Scene Background
            </span>
            <h3 className="text-lg font-serif font-bold text-slate-100 mt-0.5">
              {name || initialName}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Register this location so NovelCraft displays it whenever the story visits here.
            </p>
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Metadata Inputs */}
            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Location Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                  placeholder="e.g., King's Cross Station"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Canonical Scene ID
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(normalizeAssetSlug(e.target.value))}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-amber-300 focus:outline-none focus:border-amber-400"
                  placeholder="kings_cross_station"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Scene Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                  >
                    {availableCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Visual Variant (Optional)
                  </label>
                  <input
                    type="text"
                    value={visualVariant}
                    onChange={(e) => setVisualVariant(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                    placeholder="e.g., Day, Midnight, Rain"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Physical Location (Groups variants)
                </label>
                <input
                  type="text"
                  value={physicalLocation}
                  onChange={(e) => setPhysicalLocation(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                  placeholder="e.g., Dormitory Bedroom"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Aliases (comma-separated)
                </label>
                <input
                  type="text"
                  value={aliasesInput}
                  onChange={(e) => setAliasesInput(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                  placeholder="King's Cross, Platform 9 3/4"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Scene Description (from story context)
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-400 resize-none"
                  placeholder="Optional atmospheric details from the story..."
                />
              </div>

              {/* Book Scope Toggle */}
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <span className="text-[11px] font-semibold text-slate-300 block">
                  Asset Library Scope
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsShared(false)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      !isShared
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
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

            {/* Visual Preview & Source Tabs */}
            <div className="space-y-3">
              {/* 16:9 Preview */}
              <div className="aspect-[16/9] w-full rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center relative">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="text-center p-4">
                    <ImageIcon className="w-8 h-8 text-slate-600 mx-auto mb-1.5" />
                    <p className="text-xs text-slate-400">Scene preview will appear here</p>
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
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload File
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('library')}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    sourceTab === 'library'
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Existing Library
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('generate')}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    sourceTab === 'generate'
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate AI
                </button>
              </div>

              {/* Source Tab Body */}
              {sourceTab === 'upload' && (
                <label className="block p-4 rounded-xl border-2 border-dashed border-slate-700 hover:border-amber-400/70 bg-slate-950/60 text-center cursor-pointer transition-colors">
                  <Upload className="w-5 h-5 text-amber-400 mx-auto mb-1" />
                  <p className="text-xs font-medium text-slate-200">
                    Click to select a background image
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    PNG, JPG, WebP, or SVG recommended in 16:9 widescreen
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
                <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800">
                  <CategorizedBackgroundSelector
                    backgrounds={allLibraryBackgrounds}
                    activeBook={activeBook}
                    selectedBackgroundId={selectedLibraryBgId || undefined}
                    onSelect={handleSelectLibraryBg}
                    showScopeFilter={true}
                    showThumbnails={true}
                    maxHeightClass="max-h-56"
                    emptyMessage="No background assets in library yet."
                    testIdPrefix="scene-init-library-bg"
                  />
                </div>
              )}

              {sourceTab === 'generate' && (
                <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2.5">
                  <textarea
                    rows={2}
                    value={genPrompt}
                    onChange={(e) => setGenPrompt(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-400 resize-none"
                    placeholder="Describe the scene atmosphere..."
                  />
                  <button
                    type="button"
                    onClick={handleGenerateImage}
                    disabled={isGenerating}
                    className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {isGenerating ? 'Generating Background...' : 'Generate Scene Image'}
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
            onClick={() => onSkip(pendingScene.id)}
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
              disabled={isSaving || !selectedBlob}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {isSaving ? 'Saving...' : 'Save & Initialize Scene'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
