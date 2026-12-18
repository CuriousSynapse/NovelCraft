import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BackgroundAsset,
  BookRecord,
  ExplicitLocationTransitionTarget,
  ImportedStoryRecord,
  MapLocationRecord,
  SceneConfig,
} from '../../types/vn';
import {
  BookLocationDirectory,
  LocationDestinationOption,
  buildBookLocationDirectory,
  createCustomLocationTarget,
  toLocationTransitionTarget,
} from '../../services/locationNavigationService';
import { areLocationsEquivalent } from '../../services/sceneTransitionService';
import { normalizeAssetSlug } from '../../services/assetMatcher';
import {
  DEFAULT_SCENE_CATEGORIES,
  getAvailableSceneCategories,
  inferPhysicalLocationAndVariant,
  inferSceneCategory,
  resolveBackgroundOrganization,
} from '../../services/backgroundOrganizationService';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Map as MapIcon,
  MapPin,
  PlusCircle,
  Search,
  Sparkles,
  X,
} from 'lucide-react';

interface LocationSelectorModalProps {
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  savedScenes: SceneConfig[];
  backgrounds: BackgroundAsset[];
  mapLocations?: MapLocationRecord[];
  currentBackgroundId?: string;
  currentLocationName?: string;
  currentSceneId?: string;
  currentBackground?: BackgroundAsset | null;
  isGenerating?: boolean;
  onSelectDestination: (target: ExplicitLocationTransitionTarget) => void;
  onOpenWorldMap?: () => void;
  onClose: () => void;
}

export const LocationSelectorModal: React.FC<LocationSelectorModalProps> = ({
  activeBook,
  activeStory,
  savedScenes,
  backgrounds,
  mapLocations = [],
  currentBackgroundId,
  currentLocationName,
  currentSceneId,
  currentBackground,
  isGenerating = false,
  onSelectDestination,
  onOpenWorldMap,
  onClose,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [customDestination, setCustomDestination] = useState('');
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const directory: BookLocationDirectory = useMemo(
    () =>
      buildBookLocationDirectory({
        activeBook,
        activeStory,
        savedScenes,
        backgrounds,
        mapLocations,
        worldMapState: activeBook?.worldMapState || null,
        currentBackgroundId,
        currentLocationName,
        currentSceneId,
        currentBackground,
      }),
    [
      activeBook,
      activeStory,
      savedScenes,
      backgrounds,
      mapLocations,
      currentBackgroundId,
      currentLocationName,
      currentSceneId,
      currentBackground,
    ]
  );

  useEffect(() => {
    const focusTimer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
    return () => clearTimeout(focusTimer);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const backgroundById = useMemo(() => {
    const map = new Map<string, BackgroundAsset>();
    for (const bg of backgrounds) {
      map.set(bg.id, bg);
    }
    return map;
  }, [backgrounds]);

  const getOptionOrganization = (opt: LocationDestinationOption) => {
    const matchedBg =
      (opt.backgroundId ? backgroundById.get(opt.backgroundId) : undefined) ||
      backgroundById.get(opt.destinationId);
    if (matchedBg) {
      const org = resolveBackgroundOrganization(matchedBg);
      return {
        category: org.category,
        physicalLocation: org.physicalLocation,
        physicalLocationKey: org.physicalLocationKey,
        visualVariant: org.visualVariant,
        tags: matchedBg.tags || [],
      };
    }
    const inferred = inferPhysicalLocationAndVariant(opt.destinationName, opt.destinationId);
    const category = inferSceneCategory({
      name: opt.destinationName,
      id: opt.destinationId,
      physicalLocation: inferred.physicalLocation,
      aliases: opt.aliases,
      description: opt.description,
    });
    return {
      category,
      physicalLocation: inferred.physicalLocation,
      physicalLocationKey: normalizeAssetSlug(inferred.physicalLocation) || opt.destinationId,
      visualVariant: inferred.visualVariant,
      tags: [] as string[],
    };
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesQuery = (opt: LocationDestinationOption) => {
    if (!normalizedQuery) return true;
    const org = getOptionOrganization(opt);
    const haystack = [
      opt.destinationName,
      opt.destinationId,
      opt.description || '',
      org.category,
      org.physicalLocation,
      org.visualVariant || '',
      ...org.tags,
      ...(opt.aliases || []),
    ]
      .join(' ')
      .toLowerCase();
    return normalizedQuery
      .split(/\s+/)
      .filter(Boolean)
      .every((tok) => haystack.includes(tok));
  };

  const filteredRecent = useMemo(
    () => directory.recentLocations.filter(matchesQuery).slice(0, 6),
    [directory.recentLocations, normalizedQuery, backgroundById]
  );

  const filteredKnown = useMemo(
    () => directory.knownLocations.filter(matchesQuery),
    [directory.knownLocations, normalizedQuery, backgroundById]
  );

  const categorizedKnown = useMemo(() => {
    const orderedCategories = getAvailableSceneCategories(backgrounds);
    const categoryBuckets = new Map<
      string,
      Array<{ opt: LocationDestinationOption; org: ReturnType<typeof getOptionOrganization> }>
    >();
    for (const cat of orderedCategories) {
      categoryBuckets.set(cat, []);
    }
    for (const opt of filteredKnown) {
      const org = getOptionOrganization(opt);
      const list = categoryBuckets.get(org.category) || [];
      list.push({ opt, org });
      categoryBuckets.set(org.category, list);
    }

    const groups: Array<{
      category: string;
      count: number;
      locations: Array<{
        locationKey: string;
        physicalLocation: string;
        variants: Array<{ opt: LocationDestinationOption; org: ReturnType<typeof getOptionOrganization> }>;
      }>;
    }> = [];

    for (const [category, items] of categoryBuckets.entries()) {
      if (items.length === 0) continue;
      const locMap = new Map<
        string,
        {
          locationKey: string;
          physicalLocation: string;
          variants: Array<{ opt: LocationDestinationOption; org: ReturnType<typeof getOptionOrganization> }>;
        }
      >();
      for (const entry of items) {
        const existing = locMap.get(entry.org.physicalLocationKey);
        if (existing) {
          existing.variants.push(entry);
        } else {
          locMap.set(entry.org.physicalLocationKey, {
            locationKey: entry.org.physicalLocationKey,
            physicalLocation: entry.org.physicalLocation,
            variants: [entry],
          });
        }
      }
      groups.push({
        category,
        count: items.length,
        locations: Array.from(locMap.values()).sort((a, b) =>
          a.physicalLocation.localeCompare(b.physicalLocation)
        ),
      });
    }

    // Preserve default/custom ordering for any unexpected categories
    groups.sort((a, b) => {
      const aIdx = DEFAULT_SCENE_CATEGORIES.indexOf(a.category);
      const bIdx = DEFAULT_SCENE_CATEGORIES.indexOf(b.category);
      if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
      if (aIdx !== -1) return -1;
      if (bIdx !== -1) return 1;
      return a.category.localeCompare(b.category);
    });

    return groups;
  }, [filteredKnown, backgrounds, backgroundById]);

  useEffect(() => {
    if (categorizedKnown.length === 0) return;
    setExpandedCategories((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      if (categorizedKnown.length <= 2) {
        const next: Record<string, boolean> = {};
        for (const g of categorizedKnown) next[g.category] = true;
        return next;
      }
      const currentCat = categorizedKnown.find((g) =>
        g.locations.some((loc) => loc.variants.some((v) => v.opt.isCurrent))
      )?.category;
      return { [currentCat || categorizedKnown[0].category]: true };
    });
  }, [categorizedKnown]);

  const allCategoriesExpanded =
    categorizedKnown.length > 0 &&
    categorizedKnown.every((g) => Boolean(expandedCategories[g.category]));

  const toggleAllKnownCategories = () => {
    if (allCategoriesExpanded) {
      setExpandedCategories({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of categorizedKnown) next[g.category] = true;
      setExpandedCategories(next);
    }
  };

  const customPreview = useMemo(() => {
    const raw = customDestination.trim() || searchQuery.trim();
    if (!raw) return null;
    return createCustomLocationTarget(raw, directory);
  }, [customDestination, searchQuery, directory]);

  const handleChooseOption = (option: LocationDestinationOption) => {
    if (isGenerating) return;
    if (option.isCurrent) {
      setInlineNotice(
        `You are already at ${directory.currentLocation.name}. Choose another destination to move scenes.`
      );
      return;
    }
    onSelectDestination(toLocationTransitionTarget(option));
  };

  const handleSubmitCustom = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isGenerating) return;
    const rawInput = (customDestination.trim() || searchQuery.trim()).trim();
    if (!rawInput) return;

    const resolved = createCustomLocationTarget(rawInput, directory);
    if (!resolved) {
      setInlineNotice('Enter a specific location name such as "Grand Library" or "Harbor Market".');
      return;
    }
    if (resolved.isCurrent) {
      setInlineNotice(
        `You are already at ${directory.currentLocation.name}. Enter a different destination.`
      );
      return;
    }
    onSelectDestination(resolved.target);
  };

  const renderLocationRow = (option: LocationDestinationOption, sectionPrefix: string) => {
    const disabled = isGenerating || option.isCurrent;
    return (
      <button
        key={`${sectionPrefix}_${option.key}`}
        type="button"
        disabled={disabled}
        onClick={() => handleChooseOption(option)}
        data-testid={`location-option-${option.destinationId}`}
        className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors duration-150 flex items-center justify-between gap-3 ${
          option.isCurrent
            ? 'bg-slate-950/60 border-slate-800/80 opacity-60 cursor-not-allowed'
            : 'bg-slate-950/80 border-slate-800 hover:bg-slate-900 hover:border-amber-500/45 cursor-pointer group'
        }`}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin
              className={`w-3.5 h-3.5 shrink-0 ${
                option.isCurrent
                  ? 'text-slate-500'
                  : option.isInitialized
                  ? 'text-amber-400'
                  : 'text-slate-400'
              }`}
            />
            <span className="text-xs font-semibold text-slate-100 truncate">
              {option.destinationName}
            </span>
            {option.isCurrent && (
              <span className="text-[11px] font-medium text-amber-300/90 whitespace-nowrap shrink-0">
                · Current
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400 truncate pl-5">
            {option.metadataLabel}
            {option.description ? ` · ${option.description}` : ''}
          </p>
        </div>

        <span
          className={`text-[11px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
            option.isCurrent
              ? 'text-slate-500'
              : 'text-amber-300/90 group-hover:text-amber-200'
          }`}
        >
          {option.isCurrent ? (
            'Here now'
          ) : (
            <>
              <span>Travel</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </>
          )}
        </span>
      </button>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-selector-modal-title"
      data-testid="location-selector-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-xl w-full p-5 shadow-2xl flex flex-col max-h-[85vh] space-y-4"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Compass className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <h3
                id="location-selector-modal-title"
                className="text-sm font-bold text-slate-100"
              >
                Go To Location
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Current location:{' '}
                <span className="text-amber-300 font-medium">
                  {directory.currentLocation.name}
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenWorldMap && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWorldMap();
                }}
                className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-amber-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MapIcon className="w-3.5 h-3.5 text-amber-400" />
                <span>World Map</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Go To Location selector"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search Filter */}
        <div className="relative shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (inlineNotice) setInlineNotice(null);
            }}
            placeholder="Search saved scenes, recent places, or type a destination..."
            aria-label="Filter locations"
            className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
        </div>

        {inlineNotice && (
          <div className="px-3 py-2 rounded-lg bg-amber-950/40 border border-amber-700/50 text-[11px] text-amber-200 shrink-0">
            {inlineNotice}
          </div>
        )}

        {/* Scrollable Location Lists */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-1 min-h-0">
          {filteredRecent.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Clock className="w-3.5 h-3.5 text-amber-400/80" />
                <span>Recently Visited</span>
              </div>
              <div className="space-y-1.5">
                {filteredRecent.map((opt) => renderLocationRow(opt, 'recent'))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400/80" />
                <span>Book Locations</span>
              </span>
              <div className="flex items-center gap-2.5 font-normal normal-case">
                <span className="text-slate-500 tabular-nums">
                  {filteredKnown.length} {filteredKnown.length === 1 ? 'place' : 'places'}
                </span>
                {categorizedKnown.length > 1 && !normalizedQuery && (
                  <button
                    type="button"
                    onClick={toggleAllKnownCategories}
                    className="text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {allCategoriesExpanded ? 'Collapse all' : 'Expand all'}
                  </button>
                )}
              </div>
            </div>
            {filteredKnown.length === 0 ? (
              <p className="text-xs text-slate-400 py-3 px-3 rounded-xl bg-slate-950/60 border border-slate-800/80">
                {normalizedQuery
                  ? `No saved locations match "${searchQuery.trim()}". Use Custom Destination below to travel there directly.`
                  : 'No saved scenes or backgrounds in this book yet. Enter a Custom Destination below to travel anywhere.'}
              </p>
            ) : (
              <div className="space-y-2">
                {categorizedKnown.map((catGroup) => {
                  const isExpanded =
                    Boolean(normalizedQuery) || Boolean(expandedCategories[catGroup.category]);
                  return (
                    <div
                      key={catGroup.category}
                      data-testid={`location-category-${normalizeAssetSlug(catGroup.category)}`}
                      className="rounded-xl border border-slate-800 bg-slate-950/50 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCategories((prev) => ({
                            ...prev,
                            [catGroup.category]: !prev[catGroup.category],
                          }))
                        }
                        aria-expanded={isExpanded}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-900/70 transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span className="text-xs font-semibold text-slate-200 truncate">
                            {catGroup.category}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                          {catGroup.count}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="px-2.5 pb-2.5 pt-1 space-y-1.5 border-t border-slate-800/70">
                          {catGroup.locations.map((locGroup) => {
                            if (locGroup.variants.length === 1) {
                              return renderLocationRow(locGroup.variants[0].opt, 'known');
                            }
                            return (
                              <div
                                key={`${catGroup.category}::${locGroup.locationKey}`}
                                className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    <span className="text-xs font-semibold text-slate-100 truncate">
                                      {locGroup.physicalLocation}
                                    </span>
                                  </span>
                                  <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                                    {locGroup.variants.length} visual variants
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {locGroup.variants.map(({ opt, org }) => {
                                    const disabled = isGenerating || opt.isCurrent;
                                    const label = org.visualVariant || opt.destinationName;
                                    return (
                                      <button
                                        key={`known_${opt.key}`}
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => handleChooseOption(opt)}
                                        data-testid={`location-option-${opt.destinationId}`}
                                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors inline-flex items-center gap-1.5 ${
                                          opt.isCurrent
                                            ? 'bg-slate-900 border-slate-800 text-slate-500 cursor-not-allowed'
                                            : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-amber-500/60 hover:text-amber-200 cursor-pointer'
                                        }`}
                                      >
                                        <span>{label}</span>
                                        {opt.isCurrent ? (
                                          <span className="text-[10px] text-amber-300/80">
                                            (Current)
                                          </span>
                                        ) : (
                                          <ArrowRight className="w-3 h-3 text-amber-400/80" />
                                        )}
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
                })}
              </div>
            )}
          </div>
        </div>

        {/* Custom Uninitialized Destination */}
        <form
          onSubmit={handleSubmitCustom}
          className="pt-3 border-t border-slate-800 space-y-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="custom-location-destination-input"
              className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
            >
              <PlusCircle className="w-3.5 h-3.5 text-amber-400" />
              <span>Custom Destination</span>
            </label>
            <span className="text-[11px] text-slate-400">
              {customPreview?.matchedExisting
                ? customPreview.isCurrent
                  ? 'Matches current location'
                  : `Matches existing: ${customPreview.matchedExisting.destinationName}`
                : 'Initializes new scene on arrival'}
            </span>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              id="custom-location-destination-input"
              type="text"
              value={customDestination}
              onChange={(e) => {
                setCustomDestination(e.target.value);
                if (inlineNotice) setInlineNotice(null);
              }}
              placeholder={
                searchQuery.trim() &&
                !areLocationsEquivalent(searchQuery.trim(), directory.currentLocation.name)
                  ? `e.g. ${searchQuery.trim()}`
                  : 'Enter any destination (e.g., Grand Library, Harbor Market)...'
              }
              className="flex-1 px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={
                isGenerating ||
                !(customDestination.trim() || searchQuery.trim()) ||
                Boolean(customPreview?.isCurrent)
              }
              data-testid="submit-custom-location"
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5"
            >
              <span>Go to Destination</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
