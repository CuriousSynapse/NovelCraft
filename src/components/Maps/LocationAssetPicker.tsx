import React, { useMemo, useState } from 'react';
import {
  Search,
  Image as ImageIcon,
  Check,
  AlertCircle,
  ArrowRightLeft,
  Layers,
} from 'lucide-react';
import type { BackgroundAsset, BookRecord, MapLocationRecord } from '../../types/vn';
import {
  getVariantChipLabel,
  organizeBackgroundLibrary,
  type PhysicalLocationGroup,
} from '../../services/backgroundOrganizationService';
import {
  findExistingLocationForVisualAsset,
  isLocationAssetAssignedUnderParent,
} from '../../services/worldMapService';

export interface LocationAssetPickerProps {
  backgrounds: BackgroundAsset[];
  activeBook?: BookRecord | null;
  allBookLocations: MapLocationRecord[];
  /** When mode === 'assign_child', disables assets already assigned under this parent */
  targetParentLocationId?: string | null;
  targetParentName?: string;
  mode: 'assign_child' | 'link_visual';
  selectedAssetId: string | null;
  onSelectAsset: (asset: BackgroundAsset) => void;
  thumbnailUrls: Record<string, string>;
  maxHeightClass?: string;
}

export const LocationAssetPicker: React.FC<LocationAssetPickerProps> = ({
  backgrounds,
  activeBook,
  allBookLocations,
  targetParentLocationId = null,
  targetParentName = 'this parent',
  mode,
  selectedAssetId,
  onSelectAsset,
  thumbnailUrls,
  maxHeightClass = 'max-h-64',
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [previewVariantByGroup, setPreviewVariantByGroup] = useState<Record<string, string>>({});

  const organizedAll = useMemo(
    () =>
      organizeBackgroundLibrary(backgrounds, {
        activeBook: activeBook ?? null,
        sortBy: 'name_asc',
      }),
    [backgrounds, activeBook]
  );

  const organizedFiltered = useMemo(
    () =>
      organizeBackgroundLibrary(backgrounds, {
        searchQuery,
        activeBook: activeBook ?? null,
        sortBy: 'name_asc',
      }),
    [backgrounds, activeBook, searchQuery]
  );

  const categoryOptions = useMemo(
    () => organizedAll.categories.map((cat) => ({ name: cat.category, count: cat.locationCount })),
    [organizedAll.categories]
  );

  const visibleGroups = useMemo<PhysicalLocationGroup[]>(() => {
    const groups: PhysicalLocationGroup[] = [];
    for (const cat of organizedFiltered.categories) {
      if (selectedCategory !== 'all' && cat.category !== selectedCategory) continue;
      for (const locGroup of cat.locations) {
        groups.push(locGroup);
      }
    }
    return groups;
  }, [organizedFiltered.categories, selectedCategory]);

  if (backgrounds.length === 0) {
    return (
      <div className="p-4 rounded-lg border border-dashed border-slate-700 bg-slate-950/60 text-center space-y-1.5">
        <ImageIcon className="w-5 h-5 text-slate-500 mx-auto" />
        <p className="text-xs text-slate-300 font-medium">No Location Assets in this book yet</p>
        <p className="text-[11px] text-slate-500">
          Switch to &ldquo;Create New Location&rdquo; to create a location and optionally upload a new Location Asset image.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {/* Search bar */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search Location Assets by name, category, or variant..."
          className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-xs text-slate-100 placeholder-slate-500 outline-none"
        />
      </div>

      {/* Category filter strip */}
      {categoryOptions.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
              selectedCategory === 'all'
                ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
            }`}
          >
            All ({organizedAll.totalLocationsCount})
          </button>
          {categoryOptions.map((cat) => (
            <button
              key={cat.name}
              type="button"
              onClick={() => setSelectedCategory(cat.name)}
              className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                selectedCategory === cat.name
                  ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              {cat.name} ({cat.count})
            </button>
          ))}
        </div>
      )}

      {/* Location Asset cards */}
      <div className={`${maxHeightClass} overflow-y-auto pr-1 space-y-2`}>
        {visibleGroups.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            No Location Assets match &ldquo;{searchQuery}&rdquo;.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {visibleGroups.map((group) => {
              const preferredVariantId = previewVariantByGroup[group.locationKey];
              const activeItem =
                group.variants.find((v) => v.asset.id === selectedAssetId) ||
                group.variants.find((v) => v.asset.id === preferredVariantId) ||
                group.variants[0];
              const activeAsset = activeItem.asset;
              const thumbUrl = thumbnailUrls[activeAsset.id];

              const dupStatus =
                mode === 'assign_child'
                  ? isLocationAssetAssignedUnderParent({
                      asset: activeAsset,
                      parentLocationId: targetParentLocationId,
                      allBookLocations,
                      allBookBackgrounds: backgrounds,
                    })
                  : { assigned: false, existingLocation: null };

              const existingElsewhere =
                mode === 'assign_child' && !dupStatus.assigned
                  ? findExistingLocationForVisualAsset({
                      asset: activeAsset,
                      allBookLocations,
                      allBookBackgrounds: backgrounds,
                    })
                  : null;

              const isSelected = group.variants.some((v) => v.asset.id === selectedAssetId);
              const isDisabled = mode === 'assign_child' && dupStatus.assigned;

              return (
                <div
                  key={group.locationKey}
                  className={`rounded-lg border overflow-hidden transition-all ${
                    isDisabled
                      ? 'bg-slate-950/50 border-slate-800/70 opacity-60'
                      : isSelected
                      ? 'bg-amber-500/10 border-amber-400 ring-1 ring-amber-400/40'
                      : 'bg-slate-950 border-slate-800 hover:border-slate-600'
                  }`}
                >
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => onSelectAsset(activeAsset)}
                    className={`w-full text-left block ${isDisabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    {/* 16:9 thumbnail preview */}
                    <div className="relative aspect-video w-full bg-slate-900 overflow-hidden">
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={group.physicalLocation}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600">
                          <ImageIcon className="w-6 h-6" />
                        </div>
                      )}

                      {isSelected && !isDisabled && (
                        <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow">
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </span>
                      )}

                      {group.hasMultipleVariants && (
                        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-medium text-slate-200 inline-flex items-center gap-1">
                          <Layers className="w-2.5 h-2.5 text-amber-400" />
                          {group.variants.length} views
                        </span>
                      )}
                    </div>

                    {/* Metadata body */}
                    <div className="p-2 space-y-1">
                      <div className="flex items-start justify-between gap-1.5">
                        <p className="text-xs font-medium text-slate-100 leading-snug line-clamp-1">
                          {group.physicalLocation}
                        </p>
                      </div>
                      <p className="text-[10px] text-slate-400 truncate">{group.category}</p>

                      {isDisabled && (
                        <p className="text-[10px] text-amber-300/90 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            Already assigned under {targetParentName}
                          </span>
                        </p>
                      )}

                      {!isDisabled && existingElsewhere && (
                        <p className="text-[10px] text-sky-300 flex items-center gap-1 pt-0.5">
                          <ArrowRightLeft className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            Already in hierarchy · will move under {targetParentName}
                          </span>
                        </p>
                      )}
                    </div>
                  </button>

                  {/* Variant switcher strip for multi-variant physical locations */}
                  {group.hasMultipleVariants && (
                    <div className="px-2 pb-2 flex flex-wrap gap-1 border-t border-slate-800/70 pt-1.5">
                      {group.variants.map((variantItem) => {
                        const isVariantActive = variantItem.asset.id === activeAsset.id;
                        const label = getVariantChipLabel(variantItem, group.variants.length);
                        return (
                          <button
                            key={variantItem.asset.id}
                            type="button"
                            disabled={isDisabled}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewVariantByGroup((prev) => ({
                                ...prev,
                                [group.locationKey]: variantItem.asset.id,
                              }));
                              if (!isDisabled) {
                                onSelectAsset(variantItem.asset);
                              }
                            }}
                            className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
                              isVariantActive
                                ? 'bg-slate-800 border-amber-500/60 text-amber-200'
                                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
