import React, { useEffect, useMemo, useState } from 'react';
import { BackgroundAsset, BookRecord } from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { normalizeAssetSlug } from '../../services/assetMatcher';
import {
  BackgroundScopeFilter,
  OrganizedBackgroundItem,
  getVariantChipLabel,
  organizeBackgroundLibrary,
} from '../../services/backgroundOrganizationService';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Image as ImageIcon,
  MapPin,
  Search,
  X,
} from 'lucide-react';

interface CategorizedBackgroundSelectorProps {
  backgrounds: BackgroundAsset[];
  activeBook?: BookRecord | null;
  selectedBackgroundId?: string;
  activeStageBackgroundId?: string;
  onSelect: (bg: BackgroundAsset) => void;
  showScopeFilter?: boolean;
  showThumbnails?: boolean;
  maxHeightClass?: string;
  emptyMessage?: string;
  searchPlaceholder?: string;
  testIdPrefix?: string;
}

export const CategorizedBackgroundSelector: React.FC<CategorizedBackgroundSelectorProps> = ({
  backgrounds,
  activeBook,
  selectedBackgroundId,
  activeStageBackgroundId,
  onSelect,
  showScopeFilter = true,
  showThumbnails = false,
  maxHeightClass = 'max-h-72',
  emptyMessage = 'No registered backgrounds available yet.',
  searchPlaceholder = 'Search backgrounds by name, location, variant, or tag...',
  testIdPrefix = 'categorized-bg-selector',
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<BackgroundScopeFilter>('all');
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  const organized = useMemo(
    () =>
      organizeBackgroundLibrary(backgrounds, {
        searchQuery,
        scopeFilter,
        activeBook,
        sortBy: 'location',
        includeEmptyCategories: false,
      }),
    [backgrounds, searchQuery, scopeFilter, activeBook]
  );

  // Initialize smart default expansion: expand only the category containing the
  // selected/active background (or the first category when none matches), so
  // large libraries never dump all locations simultaneously.
  useEffect(() => {
    if (organized.categories.length === 0) return;
    setExpandedCategories((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const targetId = selectedBackgroundId || activeStageBackgroundId;
      const matchingCat = targetId
        ? organized.categories.find((g) => g.items.some((i) => i.asset.id === targetId))?.category
        : undefined;
      const initialCat = matchingCat || organized.categories[0].category;
      return { [initialCat]: true };
    });
  }, [organized.categories, selectedBackgroundId, activeStageBackgroundId]);

  // Load lightweight thumbnails when enabled
  useEffect(() => {
    if (!showThumbnails || backgrounds.length === 0) return;
    let mounted = true;
    const load = async () => {
      const urls: Record<string, string> = {};
      for (const bg of backgrounds) {
        if (bg.blobId) {
          const url = await assetRepository.getBlobUrl(bg.blobId);
          if (url) urls[bg.id] = url;
        }
      }
      if (mounted) setThumbUrls(urls);
    };
    load();
    return () => {
      mounted = false;
    };
  }, [showThumbnails, backgrounds]);

  const isSearching = searchQuery.trim().length > 0;
  const hasMultipleScopes = organized.scopeCounts.shared > 0 && organized.scopeCounts.book > 0;

  const isCategoryExpanded = (cat: string) => {
    if (isSearching) return true;
    return Boolean(expandedCategories[cat]);
  };

  const toggleCategory = (cat: string) => {
    setExpandedCategories((prev) => ({
      ...prev,
      [cat]: !prev[cat],
    }));
  };

  const allExpanded =
    organized.categories.length > 0 &&
    organized.categories.every((g) => Boolean(expandedCategories[g.category]));

  const handleToggleAll = () => {
    if (allExpanded) {
      setExpandedCategories({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of organized.categories) next[g.category] = true;
      setExpandedCategories(next);
    }
  };

  const isBgSelected = (bg: BackgroundAsset) =>
    Boolean(selectedBackgroundId && selectedBackgroundId === bg.id);

  const isBgActiveOnStage = (bg: BackgroundAsset) =>
    Boolean(activeStageBackgroundId && activeStageBackgroundId === bg.id);

  const renderSingleItemRow = (item: OrganizedBackgroundItem) => {
    const { asset: bg, org } = item;
    const selected = isBgSelected(bg);
    const activeStage = isBgActiveOnStage(bg);
    const thumb = thumbUrls[bg.id];

    return (
      <button
        key={bg.id}
        type="button"
        data-testid={`${testIdPrefix}-item-${bg.id}`}
        onClick={() => onSelect(bg)}
        className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
          selected
            ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
            : activeStage
            ? 'bg-emerald-500/10 border-emerald-500/50 text-emerald-200 hover:border-amber-500/50'
            : 'bg-slate-900/90 border-slate-800 text-slate-200 hover:border-slate-600 hover:bg-slate-900'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {showThumbnails ? (
            <div className="w-12 aspect-[16/9] rounded bg-slate-950 border border-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
              {thumb ? (
                <img src={thumb} alt={bg.name} className="w-full h-full object-cover" />
              ) : (
                <ImageIcon className="w-3.5 h-3.5 text-slate-600" />
              )}
            </div>
          ) : (
            <MapPin
              className={`w-3.5 h-3.5 shrink-0 ${
                selected
                  ? 'text-amber-400'
                  : activeStage
                  ? 'text-emerald-400'
                  : 'text-slate-500'
              }`}
            />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-medium truncate">{org.physicalLocation}</span>
              {org.visualVariant && (
                <span className="text-[11px] text-amber-300/90 whitespace-nowrap shrink-0">
                  · {org.visualVariant}
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              <span>{org.scopeLabel}</span>
              {bg.name !== org.physicalLocation && !org.visualVariant && (
                <>
                  <span> · </span>
                  <span>{bg.name}</span>
                </>
              )}
              {bg.tags?.length > 0 && (
                <>
                  <span> · </span>
                  <span>{bg.tags.slice(0, 3).map((t) => `#${t}`).join(' ')}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 text-[10px] whitespace-nowrap">
          {activeStage && !selected && (
            <span className="text-emerald-300/90 font-medium">Current</span>
          )}
          {selected && <Check className="w-3.5 h-3.5 text-amber-400" />}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-2.5" data-testid={testIdPrefix}>
      {/* Search + Optional Scope Filter */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label="Search registered backgrounds"
            data-testid={`${testIdPrefix}-search`}
            className="w-full pl-8 pr-7 py-1.5 bg-slate-900 border border-slate-700/90 focus:border-amber-500 rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear background search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {showScopeFilter && hasMultipleScopes && (
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-900 border border-slate-800 rounded-lg shrink-0">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'shared', label: 'Shared' },
                { id: 'book', label: 'Book' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScopeFilter(opt.id)}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  scopeFilter === opt.id
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {organized.categories.length > 1 && !isSearching && (
          <button
            type="button"
            onClick={handleToggleAll}
            className="px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer text-left sm:text-right"
          >
            {allExpanded ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>

      {/* Collapsible Category List */}
      <div className={`${maxHeightClass} overflow-y-auto pr-1 space-y-2`}>
        {organized.categories.length === 0 ? (
          <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 text-[11px] text-slate-400 text-center">
            {isSearching
              ? `No registered backgrounds match "${searchQuery.trim()}".`
              : emptyMessage}
          </div>
        ) : (
          organized.categories.map((group) => {
            const expanded = isCategoryExpanded(group.category);
            const hasActiveInside = group.items.some(
              (i) => isBgSelected(i.asset) || isBgActiveOnStage(i.asset)
            );

            return (
              <div
                key={group.category}
                data-testid={`${testIdPrefix}-cat-${normalizeAssetSlug(group.category)}`}
                className="rounded-lg border border-slate-800/90 bg-slate-950/70 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleCategory(group.category)}
                  aria-expanded={expanded}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-900/70 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    {expanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span
                      className={`text-xs font-semibold truncate ${
                        hasActiveInside ? 'text-amber-300' : 'text-slate-200'
                      }`}
                    >
                      {group.category}
                    </span>
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                    {group.locationCount !== group.count
                      ? `${group.locationCount} loc · ${group.count} scenes`
                      : `${group.count} ${group.count === 1 ? 'scene' : 'scenes'}`}
                  </span>
                </button>

                {expanded && (
                  <div className="px-2.5 pb-2.5 pt-1 space-y-2 border-t border-slate-800/70">
                    {group.locations.map((locGroup) => {
                      if (!locGroup.hasMultipleVariants) {
                        return renderSingleItemRow(locGroup.variants[0]);
                      }

                      // Multi-variant physical location: show physical location clearly with selectable variant buttons
                      const hasSelectedVariant = locGroup.variants.some((v) =>
                        isBgSelected(v.asset)
                      );
                      const hasActiveVariant = locGroup.variants.some((v) =>
                        isBgActiveOnStage(v.asset)
                      );

                      return (
                        <div
                          key={`${group.category}::${locGroup.locationKey}`}
                          data-testid={`${testIdPrefix}-locgroup-${locGroup.locationKey}`}
                          className={`p-2.5 rounded-lg border space-y-2 ${
                            hasSelectedVariant
                              ? 'bg-amber-500/8 border-amber-500/45'
                              : hasActiveVariant
                              ? 'bg-emerald-500/8 border-emerald-500/40'
                              : 'bg-slate-900/80 border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 min-w-0">
                              <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span className="text-xs font-semibold text-slate-100 truncate">
                                {locGroup.physicalLocation}
                              </span>
                            </span>
                            <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                              {locGroup.variants.length} variants
                            </span>
                          </div>

                          <div
                            className={
                              showThumbnails
                                ? 'grid grid-cols-2 sm:grid-cols-3 gap-1.5'
                                : 'flex flex-wrap gap-1.5'
                            }
                          >
                            {locGroup.variants.map((item) => {
                              const bg = item.asset;
                              const selected = isBgSelected(bg);
                              const activeStage = isBgActiveOnStage(bg);
                              const label = getVariantChipLabel(item, locGroup.variants.length) || bg.name;
                              const thumb = thumbUrls[bg.id];

                              if (showThumbnails) {
                                return (
                                  <button
                                    key={bg.id}
                                    type="button"
                                    data-testid={`${testIdPrefix}-item-${bg.id}`}
                                    onClick={() => onSelect(bg)}
                                    className={`text-left rounded-md overflow-hidden border transition-colors cursor-pointer ${
                                      selected
                                        ? 'border-amber-400 ring-1 ring-amber-400 bg-amber-500/15'
                                        : activeStage
                                        ? 'border-emerald-500/60 bg-emerald-500/10'
                                        : 'border-slate-800 hover:border-slate-600 bg-slate-950'
                                    }`}
                                  >
                                    <div className="aspect-[16/9] bg-slate-950 overflow-hidden">
                                      {thumb ? (
                                        <img
                                          src={thumb}
                                          alt={bg.name}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <div className="w-full h-full flex items-center justify-center">
                                          <ImageIcon className="w-3.5 h-3.5 text-slate-600" />
                                        </div>
                                      )}
                                    </div>
                                    <div className="px-1.5 py-1 flex items-center justify-between gap-1">
                                      <span className="text-[10px] font-medium text-slate-200 truncate">
                                        {label}
                                      </span>
                                      {selected && (
                                        <Check className="w-3 h-3 text-amber-400 shrink-0" />
                                      )}
                                    </div>
                                  </button>
                                );
                              }

                              return (
                                <button
                                  key={bg.id}
                                  type="button"
                                  data-testid={`${testIdPrefix}-item-${bg.id}`}
                                  onClick={() => onSelect(bg)}
                                  title={`${bg.name} (${bg.id})`}
                                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                                    selected
                                      ? 'bg-amber-500/20 border-amber-500/70 text-amber-200'
                                      : activeStage
                                      ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-200 hover:border-amber-500/50'
                                      : 'bg-slate-950 border-slate-700/90 text-slate-300 hover:border-slate-500 hover:text-slate-100'
                                  }`}
                                >
                                  <span>{label}</span>
                                  {activeStage && !selected && (
                                    <span className="text-[9px] text-emerald-300/90">(Current)</span>
                                  )}
                                  {selected && <Check className="w-3 h-3 text-amber-400" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
