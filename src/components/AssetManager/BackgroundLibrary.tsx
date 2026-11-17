import React, { useState, useRef, useEffect } from 'react';
import { BackgroundAsset, BookRecord, ScaleMode } from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { deleteSceneBackgroundAsset } from '../../services/sceneAssetService';
import { resolveBackgroundAsset, normalizeAssetSlug } from '../../services/assetMatcher';
import { Upload, Trash2, Edit3, Image as ImageIcon, Sliders, Check, RefreshCw, ZoomIn, Eye, Globe, Lock, AlertTriangle } from 'lucide-react';

interface BackgroundLibraryProps {
  backgrounds: BackgroundAsset[];
  activeBook?: BookRecord | null;
  onRefresh: () => Promise<void>;
  onSelectForScene?: (bg: BackgroundAsset) => void;
}

export const BackgroundLibrary: React.FC<BackgroundLibraryProps> = ({
  backgrounds,
  activeBook,
  onRefresh,
  onSelectForScene,
}) => {
  const [selectedBg, setSelectedBg] = useState<BackgroundAsset | null>(null);
  const [bgUrls, setBgUrls] = useState<Record<string, string>>({});
  const [isUploading, setIsUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [editMode, setEditMode] = useState<'create' | 'edit' | null>(null);

  // Form State
  const [formId, setFormId] = useState('');
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formTags, setFormTags] = useState('');
  const [formAliases, setFormAliases] = useState('');
  const [formIsShared, setFormIsShared] = useState(true);
  const [formScaleMode, setFormScaleMode] = useState<ScaleMode>('cover');
  const [formFocalX, setFormFocalX] = useState(50);
  const [formFocalY, setFormFocalY] = useState(50);
  const [formZoom, setFormZoom] = useState(1.0);
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [pendingDimensions, setPendingDimensions] = useState<{ width: number; height: number } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [deletingBg, setDeletingBg] = useState<BackgroundAsset | null>(null);
  const [isDeletingBg, setIsDeletingBg] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);

  // Load preview URLs for all backgrounds
  useEffect(() => {
    let isMounted = true;
    const loadUrls = async () => {
      const urls: Record<string, string> = {};
      for (const bg of backgrounds) {
        if (bg.blobId) {
          const url = await assetRepository.getBlobUrl(bg.blobId);
          if (url) urls[bg.id] = url;
        }
      }
      if (isMounted) setBgUrls(urls);
    };
    loadUrls();
    return () => {
      isMounted = false;
    };
  }, [backgrounds]);

  // Clean up pending preview URL
  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    };
  }, [pendingPreviewUrl]);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const validTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!validTypes.includes(file.type)) {
      setErrorMessage('Unsupported format. Please upload PNG, JPG, JPEG, or WebP.');
      return;
    }
    setErrorMessage(null);

    // Auto-generate suggested ID from filename
    const cleanName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
    const suggestedId = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 32);

    const previewUrl = URL.createObjectURL(file);
    setPendingPreviewUrl(previewUrl);
    setPendingBlob(file);

    // Measure dimensions
    const img = new Image();
    img.onload = () => {
      setPendingDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = previewUrl;

    if (editMode !== 'edit') {
      setEditMode('create');
      setFormId(suggestedId);
      setFormName(
        cleanName
          .split(/[-_]/)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ')
      );
      setFormDescription('');
      setFormTags('interior, location');
      setFormAliases('');
      setFormIsShared(!activeBook);
      setFormScaleMode('cover');
      setFormFocalX(50);
      setFormFocalY(50);
      setFormZoom(1.0);
    }
  };

  const handleSaveBackground = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = normalizeAssetSlug(formId.trim());
    if (!cleanId) {
      setErrorMessage('Asset ID is required.');
      return;
    }
    if (!formName.trim()) {
      setErrorMessage('Human-readable name is required.');
      return;
    }

    if (editMode === 'create' && !pendingBlob) {
      setErrorMessage('Please select an image file to upload.');
      return;
    }

    // Check collision / duplicate alias if creating new asset
    if (editMode === 'create') {
      const existingMatch = resolveBackgroundAsset(cleanId, formName.trim(), backgrounds);
      if (existingMatch && (existingMatch.isShared !== false || existingMatch.bookId === activeBook?.id)) {
        setErrorMessage(`Asset "${existingMatch.name}" (${existingMatch.id}) already exists or matches an existing alias.`);
        return;
      }
    }

    setIsUploading(true);
    setErrorMessage(null);

    try {
      const blobId = pendingBlob ? `bg_${cleanId}_${Date.now()}` : selectedBg?.blobId || `bg_${cleanId}`;
      const parsedAliases = Array.from(
        new Set(
          formAliases
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean)
        )
      );

      const now = Date.now();
      const asset: BackgroundAsset = {
        id: cleanId,
        name: formName.trim(),
        blobId,
        description: formDescription.trim(),
        tags: formTags
          .split(',')
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean),
        aliases: parsedAliases,
        bookId: formIsShared ? undefined : (selectedBg?.bookId || activeBook?.id),
        isShared: formIsShared,
        initializationStatus: 'initialized',
        createdAt: selectedBg?.createdAt || now,
        scaleMode: formScaleMode,
        focalPoint: { x: formFocalX, y: formFocalY },
        zoom: formZoom,
        mimeType: pendingBlob?.type || selectedBg?.mimeType || 'image/jpeg',
        fileSize: pendingBlob?.size || selectedBg?.fileSize || 0,
        width: pendingDimensions?.width || selectedBg?.width,
        height: pendingDimensions?.height || selectedBg?.height,
        updatedAt: now,
      };

      await assetRepository.saveBackground(asset, pendingBlob || undefined);
      await onRefresh();

      // Reset
      setEditMode(null);
      setPendingBlob(null);
      setPendingPreviewUrl(null);
      setSelectedBg(asset);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to save background');
    } finally {
      setIsUploading(false);
    }
  };

  const handleReplaceImage = async (files: FileList | null) => {
    if (!files || files.length === 0 || !selectedBg) return;
    const file = files[0];
    const validTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!validTypes.includes(file.type)) {
      setErrorMessage('Unsupported format. Please upload PNG, JPG, JPEG, or WebP.');
      return;
    }

    setIsUploading(true);
    try {
      const img = new Image();
      const tempUrl = URL.createObjectURL(file);
      await new Promise((resolve) => {
        img.onload = resolve;
        img.src = tempUrl;
      });
      URL.revokeObjectURL(tempUrl);

      const updatedAsset: BackgroundAsset = {
        ...selectedBg,
        mimeType: file.type,
        fileSize: file.size,
        width: img.naturalWidth,
        height: img.naturalHeight,
        updatedAt: Date.now(),
      };

      await assetRepository.saveBackground(updatedAsset, file);
      await onRefresh();
      setSelectedBg(updatedAsset);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to replace image');
    } finally {
      setIsUploading(false);
    }
  };

  const handleRequestDeleteBackground = (bg: BackgroundAsset, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setErrorMessage(null);
    setStatusMessage(null);
    setDeletingBg(bg);
  };

  const handleConfirmDeleteBackground = async () => {
    if (!deletingBg || isDeletingBg) return;

    const targetBg = deletingBg;
    setIsDeletingBg(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const result = await deleteSceneBackgroundAsset(targetBg.id);
      await onRefresh();
      if (selectedBg?.id === targetBg.id) {
        setSelectedBg(null);
      }
      setDeletingBg(null);
      const cleanupParts: string[] = [];
      if (result.affectedBooksCount > 0) {
        cleanupParts.push(`${result.affectedBooksCount} book(s)`);
      }
      if (result.affectedScenesCount > 0) {
        cleanupParts.push(`${result.affectedScenesCount} saved scene(s)`);
      }
      setStatusMessage(
        cleanupParts.length > 0
          ? `Deleted "${targetBg.name}" (${targetBg.id}) permanently and updated ${cleanupParts.join(' and ')} to use a missing-scene placeholder.`
          : `Deleted "${targetBg.name}" (${targetBg.id}) permanently from IndexedDB.`
      );
    } catch (err: any) {
      console.error('Failed to delete scene background:', err);
      setErrorMessage(
        `Failed to delete "${targetBg.name}": ${err?.message || 'An unexpected storage error occurred.'}`
      );
      setDeletingBg(null);
    } finally {
      setIsDeletingBg(false);
    }
  };

  const openEditModal = (bg: BackgroundAsset) => {
    setSelectedBg(bg);
    setEditMode('edit');
    setFormId(bg.id);
    setFormName(bg.name);
    setFormDescription(bg.description || '');
    setFormTags((bg.tags || []).join(', '));
    setFormAliases((bg.aliases || []).join(', '));
    setFormIsShared(bg.isShared !== false && !bg.bookId);
    setFormScaleMode(bg.scaleMode);
    setFormFocalX(bg.focalPoint.x);
    setFormFocalY(bg.focalPoint.y);
    setFormZoom(bg.zoom);
    setPendingBlob(null);
    setPendingPreviewUrl(null);
    setPendingDimensions(bg.width && bg.height ? { width: bg.width, height: bg.height } : null);
  };

  return (
    <div className="space-y-6">
      {/* Header and Upload Action Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-xl bg-slate-900/60 border border-slate-800">
        <div>
          <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-amber-400" />
            Scene Backgrounds Library
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Registered background scenes for story events, locations, and times of day. Persisted in IndexedDB.
          </p>
        </div>
        <button
          onClick={() => {
            setEditMode('create');
            setFormId('');
            setFormName('');
            setFormDescription('');
            setFormTags('');
            setFormAliases('');
            setFormIsShared(!activeBook);
            setFormScaleMode('cover');
            setFormFocalX(50);
            setFormFocalY(50);
            setFormZoom(1.0);
            setPendingBlob(null);
            setPendingPreviewUrl(null);
            fileInputRef.current?.click();
          }}
          className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium text-xs rounded-lg transition-colors flex items-center gap-2 shadow-md cursor-pointer"
        >
          <Upload className="w-4 h-4" />
          Upload Background Image
        </button>
      </div>

      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={(e) => handleFiles(e.target.files)}
        className="hidden"
      />
      <input
        ref={replaceFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={(e) => handleReplaceImage(e.target.files)}
        className="hidden"
      />

      {/* Drag & Drop Upload Zone (shown when empty or on request) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${
          dragActive
            ? 'border-amber-400 bg-amber-500/10'
            : 'border-slate-800 hover:border-slate-700 bg-slate-900/30'
        }`}
      >
        <div className="w-12 h-12 mx-auto rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400 mb-3">
          <Upload className="w-6 h-6" />
        </div>
        <p className="text-sm font-medium text-slate-200">
          Drop PNG, JPG, JPEG, or WebP images here to upload a new scene background
        </p>
        <p className="text-xs text-slate-400 mt-1">
          Supports 1080p, 4K, and custom aspect ratios with focal point tuning and cover/contain scaling.
        </p>
      </div>

      {statusMessage && (
        <div className="p-3 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs rounded-lg flex items-center justify-between">
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-400 hover:text-emerald-200 font-bold ml-2 cursor-pointer"
          >
            &times;
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 bg-red-950/60 border border-red-800/80 text-red-300 text-xs rounded-lg flex items-center justify-between">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-400 hover:text-red-200 font-bold ml-2 cursor-pointer"
          >
            &times;
          </button>
        </div>
      )}

      {/* Backgrounds Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {backgrounds.map((bg) => {
          const url = bgUrls[bg.id];
          const isSelected = selectedBg?.id === bg.id;

          return (
            <div
              key={bg.id}
              className={`rounded-xl overflow-hidden border bg-slate-900/80 transition-all group flex flex-col ${
                isSelected
                  ? 'border-amber-500 ring-1 ring-amber-500 shadow-xl'
                  : 'border-slate-800 hover:border-slate-700 shadow-md'
              }`}
            >
              {/* Image Preview with Aspect Ratio & Focal Point */}
              <div className="relative aspect-[16/9] w-full bg-slate-950 overflow-hidden">
                {url ? (
                  <div
                    className="w-full h-full transition-transform duration-300 group-hover:scale-105"
                    style={{
                      backgroundImage: `url(${url})`,
                      backgroundPosition: `${bg.focalPoint?.x ?? 50}% ${bg.focalPoint?.y ?? 50}%`,
                      backgroundSize:
                        bg.scaleMode === 'contain'
                          ? 'contain'
                          : bg.scaleMode === 'fill'
                          ? '100% 100%'
                          : `${(bg.zoom ?? 1.0) * 100}% auto`,
                      backgroundRepeat: 'no-repeat',
                    }}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
                    Loading asset...
                  </div>
                )}

                {/* Badges Overlay */}
                <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-black/75 backdrop-blur-md text-[11px] font-mono text-amber-300 border border-amber-500/30">
                    {bg.id}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-black/60 backdrop-blur-md text-[10px] text-slate-300 uppercase">
                    {bg.scaleMode}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-black/70 backdrop-blur-md text-[10px] text-emerald-300 border border-slate-700">
                    {bg.bookId && bg.isShared === false ? 'Book-Scoped' : 'Shared'}
                  </span>
                </div>

                {/* Quick Actions Hover Overlay */}
                <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2 p-4">
                  <button
                    onClick={() => openEditModal(bg)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs rounded-lg flex items-center gap-1.5 border border-slate-700"
                    title="Adjust focal point, zoom, or metadata"
                  >
                    <Sliders className="w-3.5 h-3.5 text-amber-400" />
                    Configure
                  </button>
                  <button
                    onClick={() => {
                      setSelectedBg(bg);
                      replaceFileInputRef.current?.click();
                    }}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs rounded-lg flex items-center gap-1.5 border border-slate-700"
                    title="Replace image file while keeping asset ID"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
                    Replace
                  </button>
                  {onSelectForScene && (
                    <button
                      onClick={() => onSelectForScene(bg)}
                      className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium text-xs rounded-lg flex items-center gap-1.5"
                      title="Stage in Scene Editor"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Stage
                    </button>
                  )}
                </div>
              </div>

              {/* Card Meta Content */}
              <div className="p-4 flex-1 flex flex-col justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100 truncate">{bg.name}</h4>
                  {bg.description && (
                    <p className="text-xs text-slate-400 mt-1 line-clamp-2">{bg.description}</p>
                  )}
                  {bg.aliases && bg.aliases.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {bg.aliases.map((alias) => (
                        <span
                          key={alias}
                          className="px-1.5 py-0.5 rounded text-[10px] bg-amber-950/60 border border-amber-800/40 text-amber-300"
                        >
                          aka {alias}
                        </span>
                      ))}
                    </div>
                  )}
                  {bg.tags?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {bg.tags.map((tag) => (
                        <span
                          key={tag}
                          className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    {bg.width && bg.height ? `${bg.width}x${bg.height}` : 'Vector/Dynamic'} ·{' '}
                    {(bg.fileSize / 1024).toFixed(1)} KB
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(bg);
                      }}
                      className="text-slate-400 hover:text-amber-400 p-1 cursor-pointer"
                      title="Edit settings"
                      aria-label={`Edit ${bg.name}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleRequestDeleteBackground(bg, e)}
                      className="text-slate-400 hover:text-red-400 p-1 cursor-pointer"
                      title="Delete background"
                      aria-label={`Delete ${bg.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Create / Edit Modal */}
      {editMode && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-5 my-8">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <h3 className="text-base font-semibold text-slate-100">
                {editMode === 'create' ? 'Register New Background Asset' : `Edit Background "${formId}"`}
              </h3>
              <button
                onClick={() => setEditMode(null)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveBackground} className="space-y-4">
              {/* Live Preview & Focal Point Tuning */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Focal Point &amp; Display Tuning (Click canvas to set focal point)
                </label>
                <div
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
                    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
                    setFormFocalX(Math.max(0, Math.min(100, x)));
                    setFormFocalY(Math.max(0, Math.min(100, y)));
                  }}
                  className="relative aspect-[16/9] w-full rounded-xl bg-slate-950 border border-slate-800 overflow-hidden cursor-crosshair select-none group"
                >
                  <div
                    className="w-full h-full"
                    style={{
                      backgroundImage: `url(${pendingPreviewUrl || (selectedBg ? bgUrls[selectedBg.id] : '')})`,
                      backgroundPosition: `${formFocalX}% ${formFocalY}%`,
                      backgroundSize:
                        formScaleMode === 'contain'
                          ? 'contain'
                          : formScaleMode === 'fill'
                          ? '100% 100%'
                          : `${formZoom * 100}% auto`,
                      backgroundRepeat: 'no-repeat',
                    }}
                  />
                  {/* Crosshair indicator */}
                  <div
                    className="absolute w-6 h-6 border-2 border-amber-400 rounded-full -translate-x-1/2 -translate-y-1/2 pointer-events-none shadow-lg flex items-center justify-center"
                    style={{ left: `${formFocalX}%`, top: `${formFocalY}%` }}
                  >
                    <div className="w-1.5 h-1.5 bg-amber-400 rounded-full" />
                  </div>
                  <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[10px] text-slate-300 pointer-events-none">
                    Focal: {formFocalX}% X, {formFocalY}% Y · Zoom: {formZoom.toFixed(2)}x
                  </div>
                </div>
              </div>

              {/* Scaling Mode & Zoom Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Scale Display</label>
                  <select
                    value={formScaleMode}
                    onChange={(e) => setFormScaleMode(e.target.value as ScaleMode)}
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
                  >
                    <option value="cover">Cover (Fill stage, crop borders)</option>
                    <option value="contain">Contain (Preserve aspect ratio)</option>
                    <option value="fill">Fill (Stretch to fit)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1 flex items-center justify-between">
                    <span>Zoom Factor</span>
                    <span className="text-amber-400 font-mono text-[11px]">{formZoom.toFixed(2)}x</span>
                  </label>
                  <input
                    type="range"
                    min="0.5"
                    max="2.0"
                    step="0.05"
                    value={formZoom}
                    onChange={(e) => setFormZoom(parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Replace Image File</label>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg border border-slate-700 flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
                    Choose New File
                  </button>
                </div>
              </div>

              {/* Metadata Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Asset ID (Used by AI &amp; scenes)
                  </label>
                  <input
                    type="text"
                    required
                    disabled={editMode === 'edit'}
                    value={formId}
                    onChange={(e) => setFormId(e.target.value)}
                    placeholder="e.g. bedroom_night, great_hall"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono disabled:opacity-60"
                  />
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Unique slug identifier. DeepSeek/AI targets this ID directly.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Human-Readable Name</label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Slytherin Dorms - Midnight"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Description (Optional)</label>
                <input
                  type="text"
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Atmospheric cues, lighting conditions, or lore..."
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Tags (Comma-separated)</label>
                  <input
                    type="text"
                    value={formTags}
                    onChange={(e) => setFormTags(e.target.value)}
                    placeholder="e.g. night, bedroom, moody, castle"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Location Aliases (Comma-separated)</label>
                  <input
                    type="text"
                    value={formAliases}
                    onChange={(e) => setFormAliases(e.target.value)}
                    placeholder="e.g. King's Cross, Platform 9 3/4"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800">
                <div>
                  <span className="text-xs font-medium text-slate-200 block">Library Sharing Scope</span>
                  <span className="text-[10px] text-slate-400">
                    {formIsShared ? 'Available across all books' : `Private to active book${activeBook ? `: ${activeBook.title}` : ''}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFormIsShared(false)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border flex items-center gap-1 cursor-pointer ${
                      !formIsShared
                        ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Lock className="w-3 h-3" />
                    Book-Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormIsShared(true)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border flex items-center gap-1 cursor-pointer ${
                      formIsShared
                        ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    Shared
                  </button>
                </div>
              </div>

              {/* Submit / Cancel */}
              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditMode(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUploading}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  {isUploading ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Saving to IndexedDB...
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      {editMode === 'create' ? 'Register Background' : 'Save Changes'}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {deletingBg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md"
          onClick={() => {
            if (!isDeletingBg) setDeletingBg(null);
          }}
        >
          <div
            className="bg-slate-900 border border-red-900/50 rounded-2xl max-w-md w-full shadow-2xl overflow-hidden p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 text-red-400">
              <div className="w-10 h-10 rounded-xl bg-red-950/80 border border-red-800/60 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-serif font-bold text-lg text-slate-100">
                  Delete Scene Background
                </h3>
                <p className="text-xs text-red-300/80">This action cannot be undone</p>
              </div>
            </div>

            {bgUrls[deletingBg.id] && (
              <div className="aspect-[16/9] w-full rounded-xl overflow-hidden border border-slate-800 bg-slate-950">
                <img
                  src={bgUrls[deletingBg.id]}
                  alt={deletingBg.name}
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            <p className="text-xs text-slate-300 leading-relaxed">
              Are you sure you want to permanently delete{' '}
              <strong className="text-red-300 font-semibold">"{deletingBg.name}"</strong>{' '}
              (<code className="px-1 py-0.5 rounded bg-slate-950 text-amber-300 font-mono text-[11px]">{deletingBg.id}</code>)?
              Any active scenes or books currently using this background will safely display a missing-background placeholder instead of a broken image.
            </p>

            <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800 text-[11px] text-slate-400 space-y-1">
              <div>
                <span className="font-semibold text-slate-300">Scope:</span>{' '}
                <span className="text-slate-200">
                  {deletingBg.bookId && deletingBg.isShared === false
                    ? 'Private to active book'
                    : 'Shared across library'}
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-300">Story History:</span>{' '}
                <span className="text-slate-200">Preserved intact</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeletingBg(null)}
                disabled={isDeletingBg}
                className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteBackground}
                disabled={isDeletingBg}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold rounded-xl text-xs shadow-md transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {isDeletingBg ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirm Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
