import React, { useEffect, useRef, useState } from 'react';
import { Upload, X, Image as ImageIcon, AlertCircle } from 'lucide-react';
import type { MapLevelType, MapLocationRecord, WorldMapRecord } from '../../types/vn';
import {
  MAP_LEVEL_OPTIONS,
  formatLocationTypeLabel,
  validateMapImageFile,
} from '../../services/worldMapService';

interface MapFormModalProps {
  mode: 'create' | 'edit' | 'replace_image';
  initialMap?: WorldMapRecord | null;
  defaultParentMapId?: string | null;
  defaultParentLocationId?: string | null;
  allBookMaps: WorldMapRecord[];
  allBookLocations: MapLocationRecord[];
  onClose: () => void;
  onSubmitCreate: (data: {
    name: string;
    description?: string;
    mapLevel: MapLevelType;
    customMapLevelLabel?: string;
    parentMapId?: string | null;
    parentLocationId?: string | null;
    imageBlob: File;
  }) => Promise<void>;
  onSubmitEdit: (
    mapId: string,
    data: {
      name: string;
      description?: string;
      mapLevel: MapLevelType;
      customMapLevelLabel?: string;
      parentMapId?: string | null;
      parentLocationId?: string | null;
      newImageBlob?: File | null;
    }
  ) => Promise<void>;
}

export const MapFormModal: React.FC<MapFormModalProps> = ({
  mode,
  initialMap,
  defaultParentMapId,
  defaultParentLocationId,
  allBookMaps,
  allBookLocations,
  onClose,
  onSubmitCreate,
  onSubmitEdit,
}) => {
  const [name, setName] = useState(initialMap?.name || '');
  const [description, setDescription] = useState(initialMap?.description || '');
  const [mapLevel, setMapLevel] = useState<MapLevelType>(initialMap?.mapLevel || 'region');
  const [customLevelLabel, setCustomLevelLabel] = useState(
    initialMap?.customMapLevelLabel || ''
  );
  const [parentMapId, setParentMapId] = useState<string>(
    initialMap?.parentMapId || defaultParentMapId || ''
  );
  const [parentLocationId, setParentLocationId] = useState<string>(
    initialMap?.parentLocationId || defaultParentLocationId || ''
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDims, setPreviewDims] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileChosen = (file: File | null) => {
    setError(null);
    if (!file) return;
    try {
      validateMapImageFile(file);
    } catch (err: any) {
      setError(err?.message || 'Invalid image file.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(url);
    if (!name.trim() && mode === 'create') {
      const cleaned = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (cleaned) setName(cleaned);
    }
    const img = new Image();
    img.onload = () => {
      setPreviewDims({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = url;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode !== 'replace_image' && !name.trim()) {
      setError('Please enter a map name.');
      return;
    }
    if ((mode === 'create' || mode === 'replace_image') && !selectedFile) {
      setError('Please choose a PNG, JPEG, or WebP map image.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'create' && selectedFile) {
        await onSubmitCreate({
          name: name.trim(),
          description: description.trim() || undefined,
          mapLevel,
          customMapLevelLabel: mapLevel === 'custom' ? customLevelLabel.trim() : undefined,
          parentMapId: parentMapId || null,
          parentLocationId: parentLocationId || null,
          imageBlob: selectedFile,
        });
      } else if (initialMap) {
        await onSubmitEdit(initialMap.id, {
          name: mode === 'replace_image' ? initialMap.name : name.trim(),
          description: mode === 'replace_image' ? initialMap.description : description.trim() || undefined,
          mapLevel: mode === 'replace_image' ? initialMap.mapLevel : mapLevel,
          customMapLevelLabel:
            mode === 'replace_image'
              ? initialMap.customMapLevelLabel
              : mapLevel === 'custom'
              ? customLevelLabel.trim()
              : undefined,
          parentMapId: mode === 'replace_image' ? initialMap.parentMapId ?? null : parentMapId || null,
          parentLocationId:
            mode === 'replace_image' ? initialMap.parentLocationId ?? null : parentLocationId || null,
          newImageBlob: selectedFile,
        });
      }
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not save map.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const parentMapOptions = allBookMaps.filter((m) => m.id !== initialMap?.id);

  const modalTitle =
    mode === 'create'
      ? 'Add World or Interior Map'
      : mode === 'replace_image'
      ? `Replace Image — ${initialMap?.name || ''}`
      : `Edit Map Details — ${initialMap?.name || ''}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">{modalTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-red-950/80 border border-red-800 text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Image Upload Dropzone */}
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
              {mode === 'edit' ? 'Replace Map Image (optional)' : 'Map Image (PNG, JPEG, or WebP)'}
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => handleFileChosen(e.target.files?.[0] || null)}
              className="hidden"
            />
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileChosen(e.dataTransfer.files?.[0] || null);
              }}
              className="border border-dashed border-slate-700 hover:border-amber-500/70 bg-slate-950/70 rounded-xl p-4 text-center cursor-pointer transition-colors"
            >
              {previewUrl ? (
                <div className="space-y-2">
                  <img
                    src={previewUrl}
                    alt="Map preview"
                    className="max-h-40 mx-auto rounded-lg border border-slate-800 object-contain"
                  />
                  <div className="text-[11px] text-slate-300 font-mono tabular-nums">
                    {selectedFile?.name}
                    {previewDims ? ` · ${previewDims.w} × ${previewDims.h}` : ''}
                    {selectedFile ? ` · ${(selectedFile.size / 1024).toFixed(1)} KB` : ''}
                  </div>
                </div>
              ) : (
                <div className="py-3 flex flex-col items-center gap-2 text-slate-400">
                  <div className="w-9 h-9 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center">
                    {mode === 'replace_image' ? (
                      <ImageIcon className="w-4 h-4 text-amber-400" />
                    ) : (
                      <Upload className="w-4 h-4 text-amber-400" />
                    )}
                  </div>
                  <p className="text-slate-200 font-medium">
                    Click to select or drop a map image
                  </p>
                  <p className="text-[11px] text-slate-500">
                    PNG, JPEG, or WebP · Stored in IndexedDB blob storage with automatic deduplication
                  </p>
                </div>
              )}
            </div>
            {mode === 'replace_image' && (
              <p className="text-[11px] text-slate-400 mt-2">
                Replacing the map image preserves all locations and keeps existing normalized marker
                positions intact.
              </p>
            )}
          </div>

          {mode !== 'replace_image' && (
            <>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Map Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                  placeholder="e.g. Northern Archipelago, Citadel Ground Floor, Observatory"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Description (optional)
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none resize-y"
                  placeholder="Optional overview of this geographic area or floor plan..."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Map Level / Scale
                  </label>
                  <select
                    value={mapLevel}
                    onChange={(e) => setMapLevel(e.target.value as MapLevelType)}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                  >
                    {MAP_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {mapLevel === 'custom' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Custom Level Label
                    </label>
                    <input
                      type="text"
                      value={customLevelLabel}
                      onChange={(e) => setCustomLevelLabel(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                      placeholder="e.g. Deck, District, Galaxy"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Parent Map (optional)
                  </label>
                  <select
                    value={parentMapId}
                    onChange={(e) => setParentMapId(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                  >
                    <option value="">None (Top-level map)</option>
                    {parentMapOptions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Represents Location (optional)
                  </label>
                  <select
                    value={parentLocationId}
                    onChange={(e) => setParentLocationId(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                  >
                    <option value="">Not linked to a specific location</option>
                    {allBookLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({formatLocationTypeLabel(loc)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-lg font-semibold cursor-pointer"
            >
              {isSubmitting
                ? 'Saving...'
                : mode === 'create'
                ? 'Create Map'
                : mode === 'replace_image'
                ? 'Replace Image'
                : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
