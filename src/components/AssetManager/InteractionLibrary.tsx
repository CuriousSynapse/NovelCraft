import React, { useState, useRef, useEffect } from 'react';
import {
  BookRecord,
  CharacterAsset,
  InteractionAsset,
  InteractionAssetType,
  InteractionPositioning,
  SceneEnvironmentType,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  createInteractionAsset,
  deleteInteractionAsset,
  filterInteractionsForBook,
  PROTAGONIST_PARTICIPANT_ID,
  updateInteractionAsset,
} from '../../services/interactionAssetService';
import {
  AlertTriangle,
  Check,
  Edit3,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Globe,
  Image as ImageIcon,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';

interface InteractionLibraryProps {
  interactions: InteractionAsset[];
  characters: CharacterAsset[];
  activeBook?: BookRecord | null;
  onRefresh: () => Promise<void>;
}

const VALID_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

export const InteractionLibrary: React.FC<InteractionLibraryProps> = ({
  interactions,
  characters,
  activeBook,
  onRefresh,
}) => {
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [filterType, setFilterType] = useState<'all' | InteractionAssetType>('all');
  const [editMode, setEditMode] = useState<'create' | 'edit' | null>(null);
  const [editingItem, setEditingItem] = useState<InteractionAsset | null>(null);
  const [previewItem, setPreviewItem] = useState<InteractionAsset | null>(null);
  const [deletingItem, setDeletingItem] = useState<InteractionAsset | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Form state
  const [formType, setFormType] = useState<InteractionAssetType>('character_sprite');
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formLocation, setFormLocation] = useState('');
  const [formParticipantIds, setFormParticipantIds] = useState<string[]>([
    PROTAGONIST_PARTICIPANT_ID,
  ]);
  const [formTriggerTags, setFormTriggerTags] = useState('');
  const [formEnabled, setFormEnabled] = useState(true);
  const [formIsShared, setFormIsShared] = useState(!activeBook);
  const [formPosX, setFormPosX] = useState(50);
  const [formPosY, setFormPosY] = useState(56);
  const [formScale, setFormScale] = useState(1.0);
  const [formFlipped, setFormFlipped] = useState(false);
  const [formScaleMode, setFormScaleMode] = useState<'cover' | 'contain' | 'fill'>('cover');
  const [formEnvironment, setFormEnvironment] = useState<SceneEnvironmentType>('unknown');
  const [formReceiveEnvLighting, setFormReceiveEnvLighting] = useState(false);
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [pendingDimensions, setPendingDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const visibleInteractions = React.useMemo(() => {
    const bookScoped = filterInteractionsForBook(interactions, activeBook);
    if (filterType === 'all') return bookScoped;
    return bookScoped.filter((i) => i.type === filterType);
  }, [interactions, activeBook, filterType]);

  // Load blob preview URLs
  useEffect(() => {
    let isMounted = true;
    const loadUrls = async () => {
      const urls: Record<string, string> = {};
      for (const item of interactions) {
        if (item.blobId) {
          const url = await assetRepository.getBlobUrl(item.blobId);
          if (url) urls[item.id] = url;
        }
      }
      if (isMounted) setImageUrls(urls);
    };
    loadUrls();
    return () => {
      isMounted = false;
    };
  }, [interactions]);

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    };
  }, [pendingPreviewUrl]);

  const resetForm = (nextMode: 'create' | 'edit' | null, item?: InteractionAsset) => {
    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
      setPendingPreviewUrl(null);
    }
    setPendingBlob(null);
    setPendingDimensions(null);
    setErrorMessage(null);

    if (!nextMode) {
      setEditMode(null);
      setEditingItem(null);
      return;
    }

    if (nextMode === 'edit' && item) {
      setEditMode('edit');
      setEditingItem(item);
      setFormType(item.type);
      setFormName(item.name);
      setFormDescription(item.description || '');
      setFormLocation(item.location || '');
      setFormParticipantIds([...(item.participantIds || [])]);
      setFormTriggerTags((item.triggerTags || []).join(', '));
      setFormEnabled(item.enabled !== false);
      setFormIsShared(Boolean(item.isShared));
      setFormPosX(item.positioning?.x ?? 50);
      setFormPosY(item.positioning?.y ?? 56);
      setFormScale(item.positioning?.scale ?? 1.0);
      setFormFlipped(Boolean(item.positioning?.flipped));
      setFormScaleMode(item.positioning?.scaleMode || 'cover');
      setFormEnvironment(item.environment || 'unknown');
      setFormReceiveEnvLighting(Boolean(item.receiveEnvironmentalLighting));
      return;
    }

    setEditMode('create');
    setEditingItem(null);
    setFormType('character_sprite');
    setFormName('');
    setFormDescription('');
    setFormLocation('');
    setFormParticipantIds(
      characters.length > 0
        ? [PROTAGONIST_PARTICIPANT_ID, characters[0].id]
        : [PROTAGONIST_PARTICIPANT_ID]
    );
    setFormTriggerTags('');
    setFormEnabled(true);
    setFormIsShared(!activeBook);
    setFormPosX(50);
    setFormPosY(56);
    setFormScale(1.0);
    setFormFlipped(false);
    setFormScaleMode('cover');
    setFormEnvironment('unknown');
    setFormReceiveEnvLighting(false);
  };

  const handleImageFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!VALID_IMAGE_TYPES.includes(file.type)) {
      setErrorMessage('Unsupported image format. Please upload PNG, JPG, WebP, or SVG.');
      return;
    }
    setErrorMessage(null);

    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    const previewUrl = URL.createObjectURL(file);
    setPendingPreviewUrl(previewUrl);
    setPendingBlob(file);

    const img = new Image();
    img.onload = () => {
      setPendingDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = previewUrl;

    if (editMode !== 'edit' && !formName.trim()) {
      const cleanName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
      setFormName(
        cleanName
          .split(/[-_]/)
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ')
      );
    }
    if (editMode === null) {
      setEditMode('create');
      if (formParticipantIds.length < 2 && characters.length > 0) {
        setFormParticipantIds([PROTAGONIST_PARTICIPANT_ID, characters[0].id]);
      }
    }
  };

  const toggleParticipant = (id: string) => {
    setFormParticipantIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const resolveParticipantLabel = (pid: string): string => {
    if (pid === PROTAGONIST_PARTICIPANT_ID) {
      return 'Protagonist / Player';
    }
    const found = characters.find((c) => c.id === pid);
    return found?.name || pid;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!formName.trim()) {
      setErrorMessage('Please enter an interaction name.');
      return;
    }
    if (formParticipantIds.length < 2) {
      setErrorMessage('Select at least 2 participating characters for an interaction asset.');
      return;
    }
    if (editMode === 'create' && !pendingBlob) {
      setErrorMessage('Please upload an image for this interaction asset.');
      return;
    }

    const triggerTags = Array.from(
      new Set(
        formTriggerTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      )
    );

    const positioning: InteractionPositioning =
      formType === 'character_sprite'
        ? {
            x: formPosX,
            y: formPosY,
            scale: formScale,
            flipped: formFlipped,
          }
        : {
            scaleMode: formScaleMode,
          };

    setIsSaving(true);
    try {
      if (editMode === 'create' && pendingBlob) {
        await createInteractionAsset(
          {
            name: formName.trim(),
            type: formType,
            description: formDescription.trim() || formName.trim(),
            location: formLocation.trim() || undefined,
            participantIds: formParticipantIds,
            triggerTags,
            positioning,
            enabled: formEnabled,
            bookId: formIsShared ? undefined : activeBook?.id,
            isShared: formIsShared,
            ...(formEnvironment !== 'unknown' ? { environment: formEnvironment } : {}),
            ...(formType === 'full_scene' &&
            formEnvironment === 'outdoor' &&
            formReceiveEnvLighting
              ? { receiveEnvironmentalLighting: true }
              : {}),
            imageBlob: pendingBlob,
            width: pendingDimensions?.width,
            height: pendingDimensions?.height,
          },
          assetRepository
        );
        setStatusMessage(`Created "${formName.trim()}" interaction asset.`);
      } else if (editMode === 'edit' && editingItem) {
        await updateInteractionAsset(
          editingItem.id,
          {
            name: formName.trim(),
            type: formType,
            description: formDescription.trim() || formName.trim(),
            location: formLocation.trim() || undefined,
            participantIds: formParticipantIds,
            triggerTags,
            positioning,
            enabled: formEnabled,
            bookId: formIsShared ? undefined : activeBook?.id || editingItem.bookId,
            isShared: formIsShared,
            environment: formEnvironment !== 'unknown' ? formEnvironment : undefined,
            receiveEnvironmentalLighting:
              formType === 'full_scene' &&
              formEnvironment === 'outdoor' &&
              formReceiveEnvLighting,
            ...(pendingDimensions
              ? {
                  width: pendingDimensions.width,
                  height: pendingDimensions.height,
                }
              : {}),
          },
          pendingBlob || undefined,
          assetRepository
        );
        setStatusMessage(`Updated "${formName.trim()}".`);
      }

      await onRefresh();
      resetForm(null);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to save interaction asset.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleEnabled = async (item: InteractionAsset) => {
    try {
      await updateInteractionAsset(
        item.id,
        { enabled: item.enabled === false },
        undefined,
        assetRepository
      );
      setStatusMessage(
        `${item.enabled === false ? 'Enabled' : 'Disabled'} "${item.name}".`
      );
      await onRefresh();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to update interaction status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem) return;
    setIsDeleting(true);
    try {
      await deleteInteractionAsset(deletingItem.id, assetRepository);
      setStatusMessage(
        `Deleted interaction "${deletingItem.name}". Character records and ordinary sprites were kept intact.`
      );
      setDeletingItem(null);
      if (editingItem?.id === deletingItem.id) {
        resetForm(null);
      }
      await onRefresh();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to delete interaction asset.');
    } finally {
      setIsDeleting(false);
    }
  };

  const activePreviewUrl =
    pendingPreviewUrl || (editingItem ? imageUrls[editingItem.id] || null : null);

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/70 border border-slate-800 rounded-2xl p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <h2 className="text-lg font-serif font-semibold text-slate-100">
              Interaction Assets
            </h2>
            <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 tabular-nums">
              {visibleInteractions.length} available
            </span>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
            Optional visual assets for multi-character moments. Choose{' '}
            <span className="text-amber-300 font-medium">Type A (Character Sprite)</span> to swap
            only participating characters on the current background, or{' '}
            <span className="text-indigo-300 font-medium">Type B (Full Scene)</span> to display a
            complete scene illustration and restore the prior scene when the moment ends.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 text-xs">
            {(['all', 'character_sprite', 'full_scene'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterType(t)}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                  filterType === t
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t === 'all' ? 'All' : t === 'character_sprite' ? 'Type A · Sprites' : 'Type B · Full Scenes'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => resetForm('create')}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg shadow-sm flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Interaction</span>
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-800/80 text-red-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-800/70 text-emerald-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Create / Edit Form Panel */}
      {editMode && (
        <form
          onSubmit={handleSave}
          className="bg-slate-900 border border-slate-700/80 rounded-2xl p-6 space-y-5 shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-base font-serif font-semibold text-slate-100">
                {editMode === 'create'
                  ? 'Create Interaction Asset'
                  : `Edit Interaction: ${editingItem?.name}`}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {activeBook
                  ? `Currently viewing book: ${activeBook.title}`
                  : 'Shared workspace library'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => resetForm(null)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Type Selector: Type A vs Type B */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
              1. Interaction Asset Type
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setFormType('character_sprite')}
                className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                  formType === 'character_sprite'
                    ? 'bg-amber-500/10 border-amber-500/70 ring-1 ring-amber-500/40'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-semibold text-amber-300 flex items-center gap-2">
                    <Users className="w-4 h-4" />
                    Type A: Character Interaction Sprite
                  </span>
                  {formType === 'character_sprite' && (
                    <Check className="w-4 h-4 text-amber-400" />
                  )}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Transparent PNG containing only the interacting characters (hugging, holding hands,
                  dancing). Keeps the current scene background and unrelated characters visible.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setFormType('full_scene')}
                className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                  formType === 'full_scene'
                    ? 'bg-indigo-500/10 border-indigo-500/70 ring-1 ring-indigo-500/40'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-semibold text-indigo-300 flex items-center gap-2">
                    <Layers className="w-4 h-4" />
                    Type B: Full Scene Interaction
                  </span>
                  {formType === 'full_scene' && (
                    <Check className="w-4 h-4 text-indigo-400" />
                  )}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Complete artwork with background &amp; characters together (sitting by the lake,
                  stargazing, carriage). Temporarily replaces background &amp; hides duplicate sprites.
                </p>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left column: Image Upload & Live Preview */}
            <div className="lg:col-span-5 space-y-3">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                2. Artwork &amp; Composition Preview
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
                  handleImageFiles(e.dataTransfer.files);
                }}
                className={`relative aspect-[16/9] rounded-xl overflow-hidden border-2 border-dashed flex items-center justify-center transition-colors ${
                  dragActive
                    ? 'border-amber-400 bg-amber-500/10'
                    : 'border-slate-700 bg-slate-950'
                }`}
                style={
                  formType === 'character_sprite'
                    ? {
                        backgroundImage:
                          'linear-gradient(45deg, #111827 25%, transparent 25%), linear-gradient(-45deg, #111827 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #111827 75%), linear-gradient(-45deg, transparent 75%, #111827 75%)',
                        backgroundSize: '20px 20px',
                        backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
                      }
                    : undefined
                }
              >
                {activePreviewUrl ? (
                  formType === 'full_scene' ? (
                    <img
                      src={activePreviewUrl}
                      alt={formName || 'Full scene preview'}
                      className={`w-full h-full ${
                        formScaleMode === 'contain'
                          ? 'object-contain'
                          : formScaleMode === 'fill'
                          ? 'object-fill'
                          : 'object-cover'
                      }`}
                    />
                  ) : (
                    <div
                      className="absolute inset-0 pointer-events-none"
                      style={{
                        transform: `translate(${formPosX}%, ${formPosY}%)`,
                      }}
                    >
                      <div
                        className="absolute top-0 left-0 h-[82%] w-auto flex items-end justify-center"
                        style={{
                          transform: `translate(-50%, -50%) scale(${formScale})${
                            formFlipped ? ' scaleX(-1)' : ''
                          }`,
                        }}
                      >
                        <img
                          src={activePreviewUrl}
                          alt={formName || 'Interaction sprite preview'}
                          className="h-full w-auto max-w-none object-contain drop-shadow-lg"
                        />
                      </div>
                    </div>
                  )
                ) : (
                  <div className="text-center px-6 py-4 space-y-2">
                    <Upload className="w-7 h-7 text-slate-500 mx-auto" />
                    <p className="text-xs text-slate-300 font-medium">
                      {formType === 'character_sprite'
                        ? 'Drop transparent PNG sprite here'
                        : 'Drop complete scene illustration here'}
                    </p>
                    <p className="text-[11px] text-slate-500">PNG, WebP, JPG, or SVG</p>
                  </div>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => handleImageFiles(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {activePreviewUrl ? 'Replace Image File' : 'Upload Interaction Image'}
                </span>
              </button>

              {/* Positioning / Display Controls */}
              {formType === 'character_sprite' ? (
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-300">
                    <span className="flex items-center gap-1.5">
                      <Sliders className="w-3.5 h-3.5 text-amber-400" />
                      Stage Positioning &amp; Scale
                    </span>
                    <button
                      type="button"
                      onClick={() => setFormFlipped((v) => !v)}
                      className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 border cursor-pointer ${
                        formFlipped
                          ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      <FlipHorizontal2 className="w-3 h-3" />
                      <span>{formFlipped ? 'Flipped' : 'Flip'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <label className="space-y-1 text-slate-400">
                      <span>X: {formPosX}%</span>
                      <input
                        type="range"
                        min={10}
                        max={90}
                        value={formPosX}
                        onChange={(e) => setFormPosX(Number(e.target.value))}
                        className="w-full accent-amber-500"
                      />
                    </label>
                    <label className="space-y-1 text-slate-400">
                      <span>Y: {formPosY}%</span>
                      <input
                        type="range"
                        min={25}
                        max={85}
                        value={formPosY}
                        onChange={(e) => setFormPosY(Number(e.target.value))}
                        className="w-full accent-amber-500"
                      />
                    </label>
                    <label className="space-y-1 text-slate-400">
                      <span>Scale: {formScale.toFixed(2)}x</span>
                      <input
                        type="range"
                        min={0.5}
                        max={1.5}
                        step={0.05}
                        value={formScale}
                        onChange={(e) => setFormScale(Number(e.target.value))}
                        className="w-full accent-amber-500"
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
                  <span className="block text-xs font-medium text-slate-300">
                    Full Scene Framing
                  </span>
                  <div className="flex gap-2">
                    {(['cover', 'contain', 'fill'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setFormScaleMode(mode)}
                        className={`flex-1 py-1.5 rounded-lg text-xs capitalize border cursor-pointer ${
                          formScaleMode === mode
                            ? 'bg-indigo-500/20 border-indigo-500/70 text-indigo-200 font-medium'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-slate-800/80 space-y-2">
                    <span className="block text-xs font-medium text-slate-300">
                      Scene Environment
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['unknown', 'indoor', 'outdoor'] as const).map((envOption) => (
                        <button
                          key={envOption}
                          type="button"
                          onClick={() => {
                            setFormEnvironment(envOption);
                            if (envOption !== 'outdoor') {
                              setFormReceiveEnvLighting(false);
                            }
                          }}
                          className={`py-1.5 rounded-lg text-[11px] capitalize border cursor-pointer ${
                            formEnvironment === envOption
                              ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {envOption === 'unknown' ? 'Unspecified' : envOption}
                        </button>
                      ))}
                    </div>

                    {formEnvironment === 'outdoor' && (
                      <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={formReceiveEnvLighting}
                          onChange={(e) => setFormReceiveEnvLighting(e.target.checked)}
                          className="mt-0.5 rounded border-slate-700 bg-slate-950 text-amber-500 focus:ring-amber-500"
                        />
                        <span>
                          Apply dynamic outdoor time-of-day lighting to this full-scene image
                        </span>
                      </label>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Right column: Metadata & Participants */}
            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-300">
                    Interaction Name *
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder={
                      formType === 'character_sprite'
                        ? 'e.g. Comforting Hug, Holding Hands, Dancing Together'
                        : 'e.g. Sitting Together by the Black Lake, Stargazing on the Grass'
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-300">
                    Interaction Description (used for contextual AI detection) *
                  </label>
                  <textarea
                    rows={3}
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    placeholder={
                      formType === 'character_sprite'
                        ? 'Describe the physical action shown, e.g. Elena wraps her arms around the protagonist in a warm embrace.'
                        : 'Describe the full scene composition, e.g. Both characters sit side by side beside the lake watching the water at dusk.'
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500 resize-none"
                  />
                </div>
              </div>

              {/* Associated Participants (2+) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-300">
                    Participating Characters (select 2 or more) *
                  </label>
                  <span
                    className={`text-[11px] font-medium ${
                      formParticipantIds.length >= 2 ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {formParticipantIds.length} selected
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 p-3 rounded-xl bg-slate-950/70 border border-slate-800 max-h-40 overflow-y-auto">
                  <button
                    type="button"
                    onClick={() => toggleParticipant(PROTAGONIST_PARTICIPANT_ID)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${
                      formParticipantIds.includes(PROTAGONIST_PARTICIPANT_ID)
                        ? 'bg-amber-500/20 border-amber-500/70 text-amber-200'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {formParticipantIds.includes(PROTAGONIST_PARTICIPANT_ID) && (
                      <Check className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>Protagonist / Player</span>
                  </button>

                  {characters.map((char) => {
                    const selected = formParticipantIds.includes(char.id);
                    return (
                      <button
                        key={char.id}
                        type="button"
                        onClick={() => toggleParticipant(char.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-indigo-500/20 border-indigo-500/70 text-indigo-200'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {selected && <Check className="w-3.5 h-3.5 text-indigo-400" />}
                        <span>{char.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Optional Location / Setting
                  </label>
                  <input
                    type="text"
                    value={formLocation}
                    onChange={(e) => setFormLocation(e.target.value)}
                    placeholder="e.g. Common Room, Library, Black Lake"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Optional Trigger Tags / Keywords (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={formTriggerTags}
                    onChange={(e) => setFormTriggerTags(e.target.value)}
                    placeholder="e.g. talking, hug, embrace, fireside chat"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formEnabled}
                      onChange={(e) => setFormEnabled(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-950 text-amber-500 focus:ring-amber-500"
                    />
                    <span>Enabled during StoryPlay</span>
                  </label>

                  {activeBook && (
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formIsShared}
                        onChange={(e) => setFormIsShared(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-950 text-amber-500 focus:ring-amber-500"
                      />
                      <span>
                        {formIsShared
                          ? 'Shared across all books'
                          : `Scoped to "${activeBook.title}"`}
                      </span>
                    </label>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => resetForm(null)}
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    {isSaving ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          {editMode === 'create' ? 'Save Interaction' : 'Save Changes'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Library Grid */}
      {visibleInteractions.length === 0 ? (
        <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <ImageIcon className="w-9 h-9 text-slate-600 mx-auto" />
          <p className="text-sm font-medium text-slate-300">
            No interaction assets yet
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Upload a Character Interaction Sprite (Type A) or Full Scene Interaction (Type B) to
            depict special multi-character poses or compositions automatically during StoryPlay.
          </p>
          <button
            type="button"
            onClick={() => resetForm('create')}
            className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-amber-300 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Interaction Asset</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleInteractions.map((item) => {
            const url = imageUrls[item.id];
            const isDisabled = item.enabled === false;
            return (
              <div
                key={item.id}
                className={`bg-slate-900/80 border rounded-2xl overflow-hidden flex flex-col transition-colors ${
                  isDisabled
                    ? 'border-slate-800/70 opacity-75'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                {/* Thumbnail Preview */}
                <div
                  className="relative aspect-[16/9] bg-slate-950 overflow-hidden cursor-pointer group"
                  onClick={() => setPreviewItem(item)}
                  style={
                    item.type === 'character_sprite'
                      ? {
                          backgroundImage:
                            'linear-gradient(45deg, #111827 25%, transparent 25%), linear-gradient(-45deg, #111827 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #111827 75%), linear-gradient(-45deg, transparent 75%, #111827 75%)',
                          backgroundSize: '18px 18px',
                          backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0px',
                        }
                      : undefined
                  }
                >
                  {url ? (
                    <img
                      src={url}
                      alt={item.name}
                      className={`w-full h-full ${
                        item.type === 'full_scene' ? 'object-cover' : 'object-contain p-2'
                      } group-hover:scale-[1.02] transition-transform duration-300`}
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-600 text-xs">
                      Loading preview...
                    </div>
                  )}

                  {/* Top Badges */}
                  <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold backdrop-blur-md border ${
                        item.type === 'full_scene'
                          ? 'bg-indigo-950/85 border-indigo-500/50 text-indigo-200'
                          : 'bg-amber-950/85 border-amber-500/50 text-amber-200'
                      }`}
                    >
                      {item.type === 'full_scene' ? 'Type B · Full Scene' : 'Type A · Char Sprite'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-medium backdrop-blur-md border ${
                        isDisabled
                          ? 'bg-slate-950/85 border-slate-700 text-slate-400'
                          : 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300'
                      }`}
                    >
                      {isDisabled ? 'Disabled' : 'Active'}
                    </span>
                  </div>
                </div>

                {/* Card Body */}
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-100 leading-snug">
                        {item.name}
                      </h3>
                      <span
                        title={item.isShared ? 'Shared across books' : 'Book-scoped'}
                        className="text-slate-500 shrink-0 mt-0.5"
                      >
                        {item.isShared ? (
                          <Globe className="w-3.5 h-3.5" />
                        ) : (
                          <Lock className="w-3.5 h-3.5" />
                        )}
                      </span>
                    </div>

                    <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                      {item.description}
                    </p>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(item.participantIds || []).map((pid) => (
                        <span
                          key={pid}
                          className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                        >
                          {resolveParticipantLabel(pid)}
                        </span>
                      ))}
                    </div>

                    {item.location && (
                      <p className="text-[11px] text-cyan-300/90 truncate">
                        Location: {item.location}
                      </p>
                    )}

                    {item.triggerTags && item.triggerTags.length > 0 && (
                      <p className="text-[11px] text-slate-500 truncate">
                        Triggers: {item.triggerTags.join(', ')}
                      </p>
                    )}
                  </div>

                  {/* Card Actions */}
                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => handleToggleEnabled(item)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isDisabled
                          ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                          : 'bg-slate-950 border-slate-800 text-emerald-300 hover:border-emerald-700'
                      }`}
                    >
                      {isDisabled ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Enable</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Enabled</span>
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewItem(item)}
                        className="p-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
                        title="Preview"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => resetForm('edit', item)}
                        className="p-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
                        title="Edit / Replace Image"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingItem(item)}
                        className="p-1.5 rounded-lg bg-slate-950 hover:bg-red-950/70 border border-slate-800 hover:border-red-800 text-slate-400 hover:text-red-300 cursor-pointer"
                        title="Delete Interaction"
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
      )}

      {/* Full Preview Modal */}
      {previewItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
              <div>
                <h4 className="text-sm font-semibold text-slate-100">{previewItem.name}</h4>
                <p className="text-[11px] text-slate-400">
                  {previewItem.type === 'full_scene'
                    ? 'Type B · Full Scene Interaction (replaces background & sprites)'
                    : 'Type A · Character Interaction Sprite (preserves background)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-[16/9] bg-slate-950 flex items-center justify-center">
              {imageUrls[previewItem.id] && (
                <img
                  src={imageUrls[previewItem.id]}
                  alt={previewItem.name}
                  className={`w-full h-full ${
                    previewItem.type === 'full_scene' ? 'object-cover' : 'object-contain p-4'
                  }`}
                />
              )}
            </div>
            <div className="px-5 py-4 space-y-2 text-xs text-slate-300">
              <p>{previewItem.description}</p>
              {previewItem.location && (
                <p className="text-cyan-300/90">Location: {previewItem.location}</p>
              )}
              <p className="text-slate-400">
                Participants:{' '}
                {(previewItem.participantIds || []).map(resolveParticipantLabel).join(', ')}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Safe Delete Confirmation Modal */}
      {deletingItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !isDeleting && setDeletingItem(null)}
        >
          <div
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-slate-100">
                  Delete Interaction Asset?
                </h4>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Are you sure you want to delete{' '}
                  <span className="font-semibold text-white">"{deletingItem.name}"</span>?
                </p>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Character records, expressions, outfits, and ordinary stage sprites will NOT be
                  affected.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingItem(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {isDeleting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Interaction</span>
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
