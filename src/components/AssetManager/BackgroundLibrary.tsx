import React, { useState, useRef, useEffect, useMemo } from 'react';
import { BackgroundAsset, BookRecord, ScaleMode, SceneEnvironmentType } from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { deleteSceneBackgroundAsset } from '../../services/sceneAssetService';
import { resolveBackgroundAsset, normalizeAssetSlug } from '../../services/assetMatcher';
import {
  BackgroundCategoryGroup,
  BackgroundScopeFilter,
  BackgroundSortOrder,
  DEFAULT_SCENE_CATEGORIES,
  OrganizedBackgroundItem,
  PhysicalLocationGroup,
  VISUAL_VARIANT_PRESETS,
  getAvailableSceneCategories,
  getKnownPhysicalLocations,
  getVariantChipLabel,
  inferPhysicalLocationAndVariant,
  inferSceneCategory,
  loadCustomSceneCategories,
  organizeBackgroundLibrary,
  resolveBackgroundOrganization,
  saveCustomSceneCategory,
} from '../../services/backgroundOrganizationService';
import {
  Upload,
  Trash2,
  Edit3,
  Image as ImageIcon,
  Sliders,
  Check,
  RefreshCw,
  Eye,
  Globe,
  Lock,
  AlertTriangle,
  Search,
  X,
  Folder,
  FolderPlus,
  FolderInput,
  ChevronDown,
  ChevronRight,
  Layers,
  LayoutGrid,
  Plus,
  MapPin,
  Sun,
} from 'lucide-react';

interface BackgroundLibraryProps {
  backgrounds: BackgroundAsset[];
  activeBook?: BookRecord | null;
  onRefresh: () => Promise<void>;
  onSelectForScene?: (bg: BackgroundAsset) => void;
}

const QUICK_VARIANT_OPTIONS = [
  'Morning',
  'Day',
  'Afternoon',
  'Sunset',
  'Evening',
  'Night',
  'Midnight',
  'Rain',
  'Winter',
];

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

  // Library navigation, search, filter & sort state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('__ALL__');
  const [scopeFilter, setScopeFilter] = useState<BackgroundScopeFilter>('all');
  const [sortBy, setSortBy] = useState<BackgroundSortOrder>('name_asc');
  const [groupByLocation, setGroupByLocation] = useState(true);
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [customCategories, setCustomCategories] = useState<string[]>(() =>
    loadCustomSceneCategories()
  );
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [quickMoveBgId, setQuickMoveBgId] = useState<string | null>(null);
  const [isMovingBgId, setIsMovingBgId] = useState<string | null>(null);

  // Form State (Create / Edit Modal)
  const [formId, setFormId] = useState('');
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [formCategoryIsCustomNew, setFormCategoryIsCustomNew] = useState(false);
  const [formCustomCategoryDraft, setFormCustomCategoryDraft] = useState('');
  const [formPhysicalLocation, setFormPhysicalLocation] = useState('');
  const [formVisualVariant, setFormVisualVariant] = useState('');
  const [formCategoryWasInferred, setFormCategoryWasInferred] = useState(false);
  const [formDescription, setFormDescription] = useState('');
  const [formTagsList, setFormTagsList] = useState<string[]>([]);
  const [formTagDraft, setFormTagDraft] = useState('');
  const [formAliases, setFormAliases] = useState('');
  const [formIsShared, setFormIsShared] = useState(true);
  const [formEnvironment, setFormEnvironment] = useState<SceneEnvironmentType>('unknown');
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

  // Close quick-move menu when clicking outside
  useEffect(() => {
    if (!quickMoveBgId) return;
    const handleDocClick = () => setQuickMoveBgId(null);
    window.addEventListener('click', handleDocClick);
    return () => window.removeEventListener('click', handleDocClick);
  }, [quickMoveBgId]);

  const availableCategories = useMemo(
    () => getAvailableSceneCategories(backgrounds, customCategories),
    [backgrounds, customCategories]
  );

  const knownPhysicalLocations = useMemo(
    () => getKnownPhysicalLocations(backgrounds),
    [backgrounds]
  );

  const organized = useMemo(
    () =>
      organizeBackgroundLibrary(backgrounds, {
        searchQuery,
        scopeFilter,
        activeBook,
        sortBy,
        includeEmptyCategories: false,
        extraCustomCategories: customCategories,
      }),
    [backgrounds, searchQuery, scopeFilter, activeBook, sortBy, customCategories]
  );

  const isSearching = searchQuery.trim().length > 0;

  // Categories displayed in main viewport:
  // - When searching, search across ALL categories so matches are never hidden by an active category tab.
  // - Otherwise, when a specific category is selected, show ONLY that category.
  const visibleCategoryGroups: BackgroundCategoryGroup[] = useMemo(() => {
    if (isSearching || selectedCategory === '__ALL__') {
      return organized.categories;
    }
    return organized.categories.filter((g) => g.category === selectedCategory);
  }, [organized.categories, isSearching, selectedCategory]);

  const scopeTotalCount = useMemo(
    () => Object.values(organized.categoryCountsForScope).reduce((sum, n) => sum + n, 0),
    [organized.categoryCountsForScope]
  );

  const handleAddCustomCategory = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = newCategoryInput.trim().replace(/\s+/g, ' ');
    if (!clean) return;
    const next = saveCustomSceneCategory(clean);
    setCustomCategories(next);
    setNewCategoryInput('');
    setIsAddingCategory(false);
    setSelectedCategory(clean);
    setStatusMessage(`Added category "${clean}". You can now assign or move backgrounds into it.`);
  };

  const handleQuickMoveCategory = async (bg: BackgroundAsset, targetCategory: string) => {
    const cleanCategory = targetCategory.trim();
    if (!cleanCategory || isMovingBgId) return;
    setIsMovingBgId(bg.id);
    setQuickMoveBgId(null);
    setErrorMessage(null);
    try {
      const org = resolveBackgroundOrganization(bg);
      const updatedAsset: BackgroundAsset = {
        ...bg,
        category: cleanCategory,
        // Preserve existing explicit physicalLocation/visualVariant without overwriting unrelated metadata
        ...(bg.physicalLocation ? { physicalLocation: bg.physicalLocation } : {}),
        ...(bg.visualVariant ? { visualVariant: bg.visualVariant } : {}),
        updatedAt: Date.now(),
      };
      await assetRepository.saveBackground(updatedAsset);
      await onRefresh();
      if (selectedBg?.id === bg.id) {
        setSelectedBg(updatedAsset);
      }
      setStatusMessage(
        `Moved "${bg.name}" from "${org.category}" to "${cleanCategory}" (ID & image preserved).`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || `Failed to move "${bg.name}" to "${cleanCategory}".`);
    } finally {
      setIsMovingBgId(null);
    }
  };

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const validTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!validTypes.includes(file.type)) {
      setErrorMessage('Unsupported format. Please upload PNG, JPG, JPEG, or WebP.');
      return;
    }
    setErrorMessage(null);

    const cleanName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
    const suggestedId = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 32);

    const readableName = cleanName
      .split(/[-_]/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');

    const previewUrl = URL.createObjectURL(file);
    setPendingPreviewUrl(previewUrl);
    setPendingBlob(file);

    const img = new Image();
    img.onload = () => {
      setPendingDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = previewUrl;

    if (editMode !== 'edit') {
      const inferredLoc = inferPhysicalLocationAndVariant(readableName, suggestedId);
      const suggestedCat =
        selectedCategory !== '__ALL__'
          ? selectedCategory
          : inferSceneCategory({
              name: readableName,
              id: suggestedId,
              physicalLocation: inferredLoc.physicalLocation,
            });

      setEditMode('create');
      setFormId(suggestedId);
      setFormName(readableName);
      setFormCategory(suggestedCat);
      setFormCategoryIsCustomNew(false);
      setFormCustomCategoryDraft('');
      setFormCategoryWasInferred(selectedCategory === '__ALL__');
      setFormPhysicalLocation(inferredLoc.physicalLocation);
      setFormVisualVariant(inferredLoc.visualVariant || '');
      setFormDescription('');
      setFormTagsList(
        inferredLoc.visualVariant
          ? [inferredLoc.visualVariant.toLowerCase()]
          : []
      );
      setFormTagDraft('');
      setFormAliases('');
      setFormIsShared(!activeBook);
      setFormEnvironment('unknown');
      setFormScaleMode('cover');
      setFormFocalX(50);
      setFormFocalY(50);
      setFormZoom(1.0);
    }
  };

  const commitDraftTags = (rawInput: string, currentTags: string[]): string[] => {
    const extras = rawInput
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    return Array.from(new Set([...currentTags, ...extras]));
  };

  const handleAddTagFromDraft = () => {
    if (!formTagDraft.trim()) return;
    setFormTagsList((prev) => commitDraftTags(formTagDraft, prev));
    setFormTagDraft('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setFormTagsList((prev) => prev.filter((t) => t !== tagToRemove));
  };

  const handleSaveBackground = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = editMode === 'edit' && selectedBg ? selectedBg.id : normalizeAssetSlug(formId.trim());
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

    if (editMode === 'create') {
      const existingMatch = resolveBackgroundAsset(cleanId, formName.trim(), backgrounds);
      if (existingMatch && (existingMatch.isShared !== false || existingMatch.bookId === activeBook?.id)) {
        setErrorMessage(`Asset "${existingMatch.name}" (${existingMatch.id}) already exists or matches an existing alias.`);
        return;
      }
    }

    // Resolve category (including newly typed custom category)
    let resolvedCategory = formCategory.trim();
    if (formCategoryIsCustomNew) {
      const customClean = formCustomCategoryDraft.trim().replace(/\s+/g, ' ');
      if (!customClean) {
        setErrorMessage('Please enter a name for the new category, or choose an existing category.');
        return;
      }
      resolvedCategory = customClean;
      const updatedCustom = saveCustomSceneCategory(customClean);
      setCustomCategories(updatedCustom);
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
      const finalTags = commitDraftTags(formTagDraft, formTagsList);
      const cleanPhysicalLocation = formPhysicalLocation.trim();
      const cleanVisualVariant = formVisualVariant.trim();

      const now = Date.now();
      const asset: BackgroundAsset = {
        id: cleanId,
        name: formName.trim(),
        blobId,
        description: formDescription.trim(),
        tags: finalTags,
        aliases: parsedAliases,
        ...(resolvedCategory ? { category: resolvedCategory } : {}),
        ...(cleanPhysicalLocation ? { physicalLocation: cleanPhysicalLocation } : {}),
        ...(cleanVisualVariant ? { visualVariant: cleanVisualVariant } : {}),
        bookId: formIsShared ? undefined : (selectedBg?.bookId || activeBook?.id),
        isShared: formIsShared,
        ...(formEnvironment !== 'unknown' ? { environment: formEnvironment } : {}),
        initializationStatus: selectedBg?.initializationStatus || 'initialized',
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

      setEditMode(null);
      setPendingBlob(null);
      setPendingPreviewUrl(null);
      setSelectedBg(asset);
      setStatusMessage(
        editMode === 'edit'
          ? `Updated "${asset.name}" metadata without altering its asset ID or image.`
          : `Registered "${asset.name}" in "${resolvedCategory || resolveBackgroundOrganization(asset).category}".`
      );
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
      setStatusMessage(`Replaced image file for "${updatedAsset.name}" while preserving ID and metadata.`);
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
    const org = resolveBackgroundOrganization(bg);
    setSelectedBg(bg);
    setEditMode('edit');
    setFormId(bg.id);
    setFormName(bg.name);
    setFormCategory(org.category);
    setFormCategoryIsCustomNew(false);
    setFormCustomCategoryDraft('');
    setFormCategoryWasInferred(org.categorySource === 'inferred');
    setFormPhysicalLocation(bg.physicalLocation || org.physicalLocation);
    setFormVisualVariant(bg.visualVariant || org.visualVariant || '');
    setFormDescription(bg.description || '');
    setFormTagsList(Array.from(new Set((bg.tags || []).map((t) => t.trim().toLowerCase()).filter(Boolean))));
    setFormTagDraft('');
    setFormAliases((bg.aliases || []).join(', '));
    setFormIsShared(bg.isShared !== false && !bg.bookId);
    setFormEnvironment(bg.environment || 'unknown');
    setFormScaleMode(bg.scaleMode);
    setFormFocalX(bg.focalPoint.x);
    setFormFocalY(bg.focalPoint.y);
    setFormZoom(bg.zoom);
    setPendingBlob(null);
    setPendingPreviewUrl(null);
    setPendingDimensions(bg.width && bg.height ? { width: bg.width, height: bg.height } : null);
    setErrorMessage(null);
  };

  const toggleCategoryCollapse = (cat: string) => {
    setCollapsedCategories((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  const renderBackgroundCard = (
    item: OrganizedBackgroundItem,
    options?: { inVariantGroup?: boolean; groupSize?: number; showCategoryMeta?: boolean }
  ) => {
    const { asset: bg, org } = item;
    const url = bgUrls[bg.id];
    const isSelected = selectedBg?.id === bg.id;
    const variantLabel = getVariantChipLabel(item, options?.groupSize || 1);
    const isQuickMoveOpen = quickMoveBgId === bg.id;
    const isMoving = isMovingBgId === bg.id;

    return (
      <div
        key={bg.id}
        data-testid={`bg-card-${bg.id}`}
        className={`rounded-xl border bg-slate-900/80 transition-colors group flex flex-col relative ${
          isSelected
            ? 'border-amber-500/80 ring-1 ring-amber-500/50'
            : 'border-slate-800 hover:border-slate-700'
        }`}
      >
        {/* 16:9 Image Preview */}
        <div className="relative aspect-[16/9] w-full bg-slate-950 overflow-hidden rounded-t-[11px]">
          {url ? (
            <div
              className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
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
            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-xs text-slate-500 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950">
              <ImageIcon className="w-5 h-5 text-slate-600" />
              <span>Loading preview...</span>
            </div>
          )}

          {/* Subtle measured bottom contrast scrim for clean non-intrusive metadata */}
          <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 via-black/35 to-transparent pointer-events-none" />
          <div className="absolute inset-x-3 bottom-2 flex items-center justify-between gap-2 text-[11px] pointer-events-none">
            <span className="font-mono text-amber-200/95 truncate">{bg.id}</span>
            <span className="text-slate-200/90 font-medium whitespace-nowrap shrink-0">
              {variantLabel ? `${variantLabel} · ` : ''}
              {org.scopeLabel}
            </span>
          </div>

          {/* Quick Actions Hover Overlay */}
          <div className="absolute inset-0 bg-black/65 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2 p-3">
            <button
              type="button"
              onClick={() => openEditModal(bg)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs rounded-lg flex items-center gap-1.5 border border-slate-700 cursor-pointer whitespace-nowrap"
              title="Edit category, location, variant, focal point, and metadata"
            >
              <Sliders className="w-3.5 h-3.5 text-amber-400" />
              Configure
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedBg(bg);
                replaceFileInputRef.current?.click();
              }}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs rounded-lg flex items-center gap-1.5 border border-slate-700 cursor-pointer whitespace-nowrap"
              title="Replace image file while keeping asset ID and metadata"
            >
              <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
              Replace
            </button>
            {onSelectForScene && (
              <button
                type="button"
                onClick={() => onSelectForScene(bg)}
                className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium text-xs rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                title="Stage in Scene Editor"
              >
                <Eye className="w-3.5 h-3.5" />
                Stage
              </button>
            )}
          </div>
        </div>

        {/* Clean Card Body (Zero-Pill Unboxed Metadata) */}
        <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-sm font-semibold text-slate-100 truncate">
                {options?.inVariantGroup && variantLabel ? variantLabel : bg.name}
              </h4>
              {options?.inVariantGroup && (
                <span className="text-[11px] text-slate-400 truncate shrink-0 max-w-[50%]">
                  {bg.name}
                </span>
              )}
            </div>

            {/* Clean unboxed organizational metadata row */}
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400">
              <span className="text-slate-300 truncate max-w-[180px]" title={org.physicalLocation}>
                {org.physicalLocation}
              </span>
              {!options?.inVariantGroup && org.visualVariant && (
                <>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-amber-300/90">{org.visualVariant}</span>
                </>
              )}
              {options?.showCategoryMeta && (
                <>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="truncate">{org.category}</span>
                </>
              )}
            </div>

            {bg.description && (
              <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                {bg.description}
              </p>
            )}

            {(bg.tags?.length > 0 || (bg.aliases && bg.aliases.length > 0)) && (
              <div className="text-[11px] text-slate-400/90 leading-snug pt-0.5 truncate" title={[...(bg.tags || []).map((t) => `#${t}`), ...(bg.aliases || []).map((a) => `aka ${a}`)].join(' · ')}>
                {bg.tags?.length > 0 && (
                  <span className="text-slate-400">
                    {bg.tags.slice(0, 4).map((t) => `#${t}`).join(' · ')}
                    {bg.tags.length > 4 ? ` +${bg.tags.length - 4}` : ''}
                  </span>
                )}
                {bg.tags?.length > 0 && bg.aliases && bg.aliases.length > 0 && (
                  <span className="text-slate-600 mx-1.5">·</span>
                )}
                {bg.aliases && bg.aliases.length > 0 && (
                  <span className="text-amber-300/80">
                    aka {bg.aliases.slice(0, 2).join(', ')}
                    {bg.aliases.length > 2 ? ` +${bg.aliases.length - 2}` : ''}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Card Footer Actions */}
          <div className="pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="tabular-nums truncate">
              {bg.width && bg.height ? `${bg.width}×${bg.height}` : bg.scaleMode} ·{' '}
              {(bg.fileSize / 1024).toFixed(1)} KB
            </span>

            <div className="flex items-center gap-1 shrink-0 relative">
              {/* Quick Move Category Popover */}
              <button
                type="button"
                disabled={isMoving}
                onClick={(e) => {
                  e.stopPropagation();
                  setQuickMoveBgId(isQuickMoveOpen ? null : bg.id);
                }}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  isQuickMoveOpen
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-slate-400 hover:text-amber-300 hover:bg-slate-800'
                }`}
                title="Move to another category"
                aria-label={`Move ${bg.name} to another category`}
              >
                <FolderInput className="w-3.5 h-3.5" />
              </button>

              {isQuickMoveOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 bottom-8 z-30 w-56 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-1.5 space-y-0.5"
                >
                  <div className="px-2 py-1 text-[10px] font-medium text-slate-400 border-b border-slate-800 mb-1">
                    Move to category
                  </div>
                  <div className="max-h-52 overflow-y-auto space-y-0.5">
                    {availableCategories.map((cat) => {
                      const isCurrentCat = org.category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => handleQuickMoveCategory(bg, cat)}
                          className={`w-full text-left px-2 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            isCurrentCat
                              ? 'bg-amber-500/15 text-amber-300 font-medium'
                              : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                          }`}
                        >
                          <span className="truncate">{cat}</span>
                          {isCurrentCat && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openEditModal(bg);
                }}
                className="p-1.5 rounded-md text-slate-400 hover:text-amber-400 hover:bg-slate-800 transition-colors cursor-pointer"
                title="Edit organization & visual settings"
                aria-label={`Edit ${bg.name}`}
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => handleRequestDeleteBackground(bg, e)}
                className="p-1.5 rounded-md text-slate-400 hover:text-red-400 hover:bg-slate-800 transition-colors cursor-pointer"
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
  };

  const renderCategoryContent = (group: BackgroundCategoryGroup, showCategoryMeta = false) => {
    if (!groupByLocation) {
      return (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {group.items.map((item) =>
            renderBackgroundCard(item, { showCategoryMeta })
          )}
        </div>
      );
    }

    const multiVariantLocations: PhysicalLocationGroup[] = group.locations.filter(
      (loc) => loc.hasMultipleVariants
    );
    const singleVariantItems: OrganizedBackgroundItem[] = group.locations
      .filter((loc) => !loc.hasMultipleVariants)
      .flatMap((loc) => loc.variants);

    return (
      <div className="space-y-5">
        {/* Multi-variant physical locations grouped clearly together */}
        {multiVariantLocations.map((locGroup) => (
          <div
            key={`${group.category}::${locGroup.locationKey}`}
            data-testid={`location-group-${locGroup.locationKey}`}
            className="space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800/80">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <h4 className="text-xs font-semibold text-slate-200 truncate">
                  {locGroup.physicalLocation}
                </h4>
                <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                  · {locGroup.variants.length} visual variants
                </span>
              </div>
              <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
                {locGroup.variants
                  .map((v) => getVariantChipLabel(v, locGroup.variants.length))
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {locGroup.variants.map((item) =>
                renderBackgroundCard(item, {
                  inVariantGroup: true,
                  groupSize: locGroup.variants.length,
                  showCategoryMeta,
                })
              )}
            </div>
          </div>
        ))}

        {/* Single-variant locations flow cleanly in the main visual grid */}
        {singleVariantItems.length > 0 && (
          <div className="space-y-2.5">
            {multiVariantLocations.length > 0 && (
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-800/80">
                <span className="text-xs font-medium text-slate-400">
                  Other locations in {group.category}
                </span>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {singleVariantItems.length}
                </span>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {singleVariantItems.map((item) =>
                renderBackgroundCard(item, { showCategoryMeta })
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="space-y-5 relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Drag-anywhere overlay */}
      {dragActive && (
        <div
          onDragLeave={() => setDragActive(false)}
          className="fixed inset-0 z-40 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none"
        >
          <div className="max-w-md w-full rounded-2xl border-2 border-dashed border-amber-400 bg-slate-900/95 p-8 text-center shadow-2xl">
            <Upload className="w-8 h-8 text-amber-400 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-100">
              Drop image to register a new scene background
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Supports PNG, JPG, JPEG, WebP, and SVG
            </p>
          </div>
        </div>
      )}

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

      {/* Compact Header & Primary Action Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-amber-400 shrink-0" />
            <span>Scene Backgrounds Library</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
            {backgrounds.length} {backgrounds.length === 1 ? 'background' : 'backgrounds'} ·{' '}
            {organized.totalLocationsCount}{' '}
            {organized.totalLocationsCount === 1 ? 'physical location' : 'physical locations'} · Drag
            and drop an image anywhere to upload
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditMode('create');
            setFormId('');
            setFormName('');
            setFormCategory(
              selectedCategory !== '__ALL__' ? selectedCategory : DEFAULT_SCENE_CATEGORIES[0]
            );
            setFormCategoryIsCustomNew(false);
            setFormCustomCategoryDraft('');
            setFormCategoryWasInferred(false);
            setFormPhysicalLocation('');
            setFormVisualVariant('');
            setFormDescription('');
            setFormTagsList([]);
            setFormTagDraft('');
            setFormAliases('');
            setFormIsShared(!activeBook);
            setFormEnvironment('unknown');
            setFormScaleMode('cover');
            setFormFocalX(50);
            setFormFocalY(50);
            setFormZoom(1.0);
            setPendingBlob(null);
            setPendingPreviewUrl(null);
            fileInputRef.current?.click();
          }}
          className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-2 shadow-sm cursor-pointer whitespace-nowrap shrink-0"
        >
          <Upload className="w-4 h-4" />
          Upload Background
        </button>
      </div>

      {/* Feedback Banners */}
      {statusMessage && (
        <div className="px-3.5 py-2.5 bg-emerald-950/60 border border-emerald-800/80 text-emerald-200 text-xs rounded-lg flex items-center justify-between gap-3">
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-400 hover:text-emerald-200 font-bold cursor-pointer shrink-0"
            aria-label="Dismiss status message"
          >
            &times;
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="px-3.5 py-2.5 bg-red-950/60 border border-red-800/80 text-red-200 text-xs rounded-lg flex items-center justify-between gap-3">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-400 hover:text-red-200 font-bold cursor-pointer shrink-0"
            aria-label="Dismiss error message"
          >
            &times;
          </button>
        </div>
      )}

      {/* Search, Scope Filter, Sort & Grouping Toolbar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
        {/* Search Input */}
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search backgrounds by name, physical location, variant, tag, or ID..."
            aria-label="Search scene backgrounds"
            data-testid="bg-library-search"
            className="w-full pl-9 pr-8 py-2 bg-slate-900 border border-slate-800 focus:border-amber-500/70 rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Scope Segmented Filter */}
        <div
          className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg shrink-0"
          role="group"
          aria-label="Filter by library scope"
        >
          {(
            [
              { id: 'all', label: 'All', count: organized.scopeCounts.all },
              { id: 'shared', label: 'Shared', count: organized.scopeCounts.shared },
              { id: 'book', label: 'Book-Scoped', count: organized.scopeCounts.book },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`bg-scope-filter-${tab.id}`}
              onClick={() => setScopeFilter(tab.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                scopeFilter === tab.id
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              <span className="text-[10px] opacity-75 tabular-nums">({tab.count})</span>
            </button>
          ))}
        </div>

        {/* Sort & Variant Grouping Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as BackgroundSortOrder)}
            aria-label="Sort backgrounds"
            data-testid="bg-library-sort"
            className="px-3 py-2 bg-slate-900 border border-slate-800 focus:border-amber-500/70 rounded-lg text-xs text-slate-200 focus:outline-none cursor-pointer"
          >
            <option value="name_asc">Name (A–Z)</option>
            <option value="name_desc">Name (Z–A)</option>
            <option value="recent">Recently Added</option>
            <option value="location">Physical Location</option>
          </select>

          <button
            type="button"
            onClick={() => setGroupByLocation((prev) => !prev)}
            title={
              groupByLocation
                ? 'Showing visual variants grouped by physical location'
                : 'Showing flat visual card grid'
            }
            className={`px-2.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              groupByLocation
                ? 'bg-slate-800 border-amber-500/50 text-amber-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {groupByLocation ? (
              <>
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Variants Grouped</span>
              </>
            ) : (
              <>
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Flat Grid</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Empty Library State */}
      {backgrounds.length === 0 ? (
        <div
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-slate-800 hover:border-slate-700 rounded-xl p-10 text-center cursor-pointer transition-colors bg-slate-900/30"
        >
          <div className="w-12 h-12 mx-auto rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400 mb-3">
            <Upload className="w-6 h-6" />
          </div>
          <p className="text-sm font-medium text-slate-200">
            Drop PNG, JPG, JPEG, or WebP images here to upload your first scene background
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Organize scenes into categories, group visual variants by physical location, and tune focal points.
          </p>
        </div>
      ) : (
        /* Structured Category Sidebar + Main Visual Grid */
        <div className="flex flex-col lg:flex-row items-start gap-5">
          {/* Mobile Horizontal Category Bar */}
          <div className="flex lg:hidden items-center gap-1.5 w-full overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('__ALL__')}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                selectedCategory === '__ALL__' && !isSearching
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                  : 'bg-slate-900 border-slate-800 text-slate-400'
              }`}
            >
              <span>All Categories</span>
              <span className="tabular-nums opacity-75">({scopeTotalCount})</span>
            </button>
            {availableCategories.map((cat) => {
              const count = organized.categoryCountsForScope[cat] || 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(cat);
                    if (isSearching) setSearchQuery('');
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                    selectedCategory === cat && !isSearching
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                      : count === 0
                      ? 'bg-slate-900/50 border-slate-800/70 text-slate-500'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  <span>{cat}</span>
                  <span className="tabular-nums opacity-75">({count})</span>
                </button>
              );
            })}
          </div>

          {/* Desktop Left Category Navigation Sidebar */}
          <aside
            aria-label="Scene categories"
            className="hidden lg:flex flex-col w-60 shrink-0 rounded-xl bg-slate-900/60 border border-slate-800 p-2.5 space-y-1 sticky top-4"
          >
            <div className="px-2 py-1.5 text-[11px] font-semibold text-slate-400 flex items-center justify-between">
              <span>Categories</span>
              <span className="tabular-nums text-slate-500">{availableCategories.length}</span>
            </div>

            <button
              type="button"
              data-testid="bg-category-nav-all"
              onClick={() => {
                setSelectedCategory('__ALL__');
                if (isSearching) setSearchQuery('');
              }}
              className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                selectedCategory === '__ALL__' && !isSearching
                  ? 'bg-amber-500/15 text-amber-300 font-semibold'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Folder className="w-3.5 h-3.5 shrink-0 opacity-80" />
                <span className="truncate">All Categories</span>
              </span>
              <span className="text-[11px] tabular-nums opacity-80 shrink-0">
                {scopeTotalCount}
              </span>
            </button>

            <div className="border-t border-slate-800/80 my-1" />

            <div className="space-y-0.5 max-h-[60vh] overflow-y-auto pr-0.5">
              {availableCategories.map((cat) => {
                const count = organized.categoryCountsForScope[cat] || 0;
                const isActive = selectedCategory === cat && !isSearching;
                return (
                  <button
                    key={cat}
                    type="button"
                    data-testid={`bg-category-nav-${normalizeAssetSlug(cat)}`}
                    onClick={() => {
                      setSelectedCategory(cat);
                      if (isSearching) setSearchQuery('');
                    }}
                    className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-amber-500/15 text-amber-300 font-semibold'
                        : count === 0
                        ? 'text-slate-500 hover:bg-slate-800/50 hover:text-slate-300'
                        : 'text-slate-300 hover:bg-slate-800/70 hover:text-slate-100'
                    }`}
                  >
                    <span className="truncate text-left">{cat}</span>
                    <span className="text-[11px] tabular-nums opacity-75 shrink-0">{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 mt-1 border-t border-slate-800/80">
              {isAddingCategory ? (
                <form onSubmit={handleAddCustomCategory} className="space-y-1.5 p-1">
                  <input
                    type="text"
                    autoFocus
                    value={newCategoryInput}
                    onChange={(e) => setNewCategoryInput(e.target.value)}
                    placeholder="e.g. Ministry of Magic"
                    className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-md text-xs text-slate-100 focus:outline-none"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingCategory(false);
                        setNewCategoryInput('');
                      }}
                      className="px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!newCategoryInput.trim()}
                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-[11px] rounded-md cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsAddingCategory(true)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs text-slate-400 hover:text-amber-300 hover:bg-slate-800/60 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>New Category</span>
                </button>
              )}
            </div>
          </aside>

          {/* Main Category Content Area */}
          <div className="flex-1 min-w-0 w-full space-y-5">
            {/* Context Header when searching or viewing a specific category */}
            {isSearching ? (
              <div className="flex items-center justify-between gap-3 pb-2 border-b border-slate-800/80 text-xs">
                <span className="text-slate-300">
                  Found{' '}
                  <strong className="text-amber-300 tabular-nums">
                    {organized.allFilteredItems.length}
                  </strong>{' '}
                  {organized.allFilteredItems.length === 1 ? 'background' : 'backgrounds'} matching{' '}
                  <span className="text-slate-100 font-medium">"{searchQuery.trim()}"</span> across
                  all categories
                </span>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-amber-400 hover:text-amber-300 font-medium whitespace-nowrap cursor-pointer"
                >
                  Clear search
                </button>
              </div>
            ) : selectedCategory !== '__ALL__' ? (
              <div className="flex items-center justify-between gap-3 pb-2 border-b border-slate-800/80">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-slate-100 truncate">
                    {selectedCategory}
                  </h4>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {visibleCategoryGroups[0]?.count || 0}{' '}
                    {(visibleCategoryGroups[0]?.count || 0) === 1 ? 'background' : 'backgrounds'}
                    {visibleCategoryGroups[0]?.locationCount
                      ? ` · ${visibleCategoryGroups[0].locationCount} ${
                          visibleCategoryGroups[0].locationCount === 1 ? 'location' : 'locations'
                        }`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('__ALL__')}
                  className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer whitespace-nowrap"
                >
                  View all categories
                </button>
              </div>
            ) : null}

            {/* Filtered Empty State */}
            {visibleCategoryGroups.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-200">
                  {isSearching
                    ? `No backgrounds match "${searchQuery.trim()}"`
                    : selectedCategory !== '__ALL__'
                    ? `No backgrounds in "${selectedCategory}"`
                    : 'No backgrounds match the selected scope filter'}
                </p>
                <p className="text-xs text-slate-400">
                  {isSearching
                    ? 'Try searching by a different name, physical location, visual variant, or tag.'
                    : selectedCategory !== '__ALL__'
                    ? 'Move an existing background here using the folder icon on any card, or upload a new scene.'
                    : 'Switch scope filter to All to view all library assets.'}
                </p>
                <div className="pt-2 flex items-center justify-center gap-2">
                  {(isSearching || scopeFilter !== 'all' || selectedCategory !== '__ALL__') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setScopeFilter('all');
                        setSelectedCategory('__ALL__');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  )}
                </div>
              </div>
            ) : selectedCategory !== '__ALL__' && !isSearching ? (
              /* Single Selected Category View */
              renderCategoryContent(visibleCategoryGroups[0], false)
            ) : (
              /* All Categories / Search Results Collapsible Sections */
              <div className="space-y-6">
                {visibleCategoryGroups.map((group) => {
                  const isCollapsed = !isSearching && Boolean(collapsedCategories[group.category]);
                  return (
                    <section
                      key={group.category}
                      data-testid={`bg-category-section-${normalizeAssetSlug(group.category)}`}
                      className="space-y-3"
                    >
                      <div className="flex items-center justify-between gap-3 pb-2 border-b border-slate-800">
                        <button
                          type="button"
                          onClick={() => toggleCategoryCollapse(group.category)}
                          className="flex items-center gap-2 text-left min-w-0 cursor-pointer group"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-amber-400 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-500 group-hover:text-amber-400 shrink-0" />
                          )}
                          <h4 className="text-sm font-semibold text-slate-100 group-hover:text-amber-300 transition-colors truncate">
                            {group.category}
                          </h4>
                          <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                            · {group.count} {group.count === 1 ? 'scene' : 'scenes'}
                            {group.locationCount !== group.count
                              ? ` · ${group.locationCount} ${
                                  group.locationCount === 1 ? 'location' : 'locations'
                                }`
                              : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCategory(group.category);
                            if (isSearching) setSearchQuery('');
                          }}
                          className="text-[11px] text-slate-400 hover:text-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Focus category
                        </button>
                      </div>

                      {!isCollapsed && renderCategoryContent(group, false)}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {editMode && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-5 my-8 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  {editMode === 'create'
                    ? 'Register New Background Asset'
                    : `Configure Background "${formId}"`}
                </h3>
                {editMode === 'edit' && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Editing organization and metadata keeps the image file and asset ID unchanged.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEditMode(null)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1 cursor-pointer"
                aria-label="Close modal"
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
                  <div
                    className="absolute w-6 h-6 border-2 border-amber-400 rounded-full -translate-x-1/2 -translate-y-1/2 pointer-events-none shadow-lg flex items-center justify-center"
                    style={{ left: `${formFocalX}%`, top: `${formFocalY}%` }}
                  >
                    <div className="w-1.5 h-1.5 bg-amber-400 rounded-full" />
                  </div>
                  <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[10px] text-slate-300 pointer-events-none tabular-nums">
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
                    <span className="text-amber-400 font-mono text-[11px] tabular-nums">
                      {formZoom.toFixed(2)}x
                    </span>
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
                    className="w-full px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg border border-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
                    Choose New File
                  </button>
                </div>
              </div>

              {/* Core Identity Inputs */}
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
                    {editMode === 'edit'
                      ? 'Locked to keep saved scenes and book references intact.'
                      : 'Unique slug identifier used by scenes and AI staging.'}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Dormitory Bedroom – Midnight"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              {/* Scene Organization & Visual Variant Metadata */}
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Scene Organization &amp; Visual Variant
                  </span>
                  {formCategoryWasInferred && (
                    <span className="text-[11px] text-amber-300/80">
                      Auto-suggested from name · Save to lock
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Category
                    </label>
                    <select
                      value={formCategoryIsCustomNew ? '__NEW__' : formCategory}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__NEW__') {
                          setFormCategoryIsCustomNew(true);
                        } else {
                          setFormCategoryIsCustomNew(false);
                          setFormCategory(val);
                          setFormCategoryWasInferred(false);
                        }
                      }}
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                    >
                      {availableCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                      <option value="__NEW__">+ Create new category...</option>
                    </select>
                    {formCategoryIsCustomNew && (
                      <input
                        type="text"
                        autoFocus
                        value={formCustomCategoryDraft}
                        onChange={(e) => setFormCustomCategoryDraft(e.target.value)}
                        placeholder="Enter custom category name..."
                        className="w-full mt-2 px-3 py-1.5 bg-slate-900 border border-amber-500/60 rounded-lg text-xs text-slate-100 focus:outline-none"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Physical Location (Groups variants together)
                    </label>
                    <input
                      type="text"
                      list="novelcraft-physical-locations"
                      value={formPhysicalLocation}
                      onChange={(e) => setFormPhysicalLocation(e.target.value)}
                      placeholder="e.g. Dormitory Bedroom, Black Lake"
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                    />
                    <datalist id="novelcraft-physical-locations">
                      {knownPhysicalLocations.map((loc) => (
                        <option key={loc} value={loc} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>Visual Variant / Time of Day (Optional)</span>
                  </label>
                  <input
                    type="text"
                    list="novelcraft-visual-variants"
                    value={formVisualVariant}
                    onChange={(e) => setFormVisualVariant(e.target.value)}
                    placeholder="e.g. Day, Morning, Midnight, Rain, Candlelit..."
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                  <datalist id="novelcraft-visual-variants">
                    {VISUAL_VARIANT_PRESETS.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    {QUICK_VARIANT_OPTIONS.map((preset) => {
                      const active =
                        formVisualVariant.trim().toLowerCase() === preset.toLowerCase();
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setFormVisualVariant(active ? '' : preset)}
                          className={`px-2 py-0.5 rounded-md text-[11px] border transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 font-medium'
                              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Description (Optional)
                </label>
                <input
                  type="text"
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Atmospheric cues, lighting conditions, or lore..."
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              {/* Tags (interactive add/remove) & Location Aliases */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">Tags</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={formTagDraft}
                      onChange={(e) => setFormTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          handleAddTagFromDraft();
                        }
                      }}
                      placeholder="Add tag and press Enter..."
                      className="flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={handleAddTagFromDraft}
                      disabled={!formTagDraft.trim()}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 rounded-lg text-xs text-slate-200 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                  {formTagsList.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {formTagsList.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => handleRemoveTag(tag)}
                          title={`Remove tag #${tag}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-red-950/60 border border-slate-700 hover:border-red-800/60 text-[11px] text-slate-200 hover:text-red-200 transition-colors cursor-pointer"
                        >
                          <span>#{tag}</span>
                          <X className="w-3 h-3 opacity-70" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Location Aliases (Comma-separated)
                  </label>
                  <input
                    type="text"
                    value={formAliases}
                    onChange={(e) => setFormAliases(e.target.value)}
                    placeholder="e.g. King's Cross, Platform 9 3/4"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800 gap-3">
                <div>
                  <span className="text-xs font-medium text-slate-200 block">
                    Environment Lighting Scope
                  </span>
                  <span className="text-[10px] text-slate-400">
                    Outdoor scenes receive subtle time-of-day tinting; indoor &amp; unspecified scenes remain unchanged.
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(['unknown', 'indoor', 'outdoor'] as const).map((envOpt) => (
                    <button
                      key={envOpt}
                      type="button"
                      onClick={() => setFormEnvironment(envOpt)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium border capitalize cursor-pointer ${
                        formEnvironment === envOpt
                          ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      {envOpt === 'unknown' ? 'Unspecified' : envOpt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800 gap-3">
                <div>
                  <span className="text-xs font-medium text-slate-200 block">
                    Library Sharing Scope
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {formIsShared
                      ? 'Available across all books'
                      : `Private to active book${activeBook ? `: ${activeBook.title}` : ''}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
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
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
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
