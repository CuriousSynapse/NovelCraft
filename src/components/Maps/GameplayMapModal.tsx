import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  ChevronRight,
  Compass,
  FolderTree,
  Layers,
  Map as MapIcon,
  MapPin,
  Navigation,
  Route,
  Search,
  Users,
  X,
} from 'lucide-react';
import type {
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookRecord,
  CharacterAsset,
  ExplicitLocationTransitionTarget,
  MapLocationRecord,
  MapMarkerRecord,
  SceneConfig,
  WorldMapRecord,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  buildNavigationBreadcrumbs,
  formatLocationTypeLabel,
  formatMapLevelLabel,
  getChildLocations,
  getLocationAncestors,
  getVisibleMarkersForMap,
  type MapBreadcrumbItem,
} from '../../services/worldMapService';
import {
  getCharacterMapOccupancySummary,
  getPlayerVisibleLocations,
  getUpcomingPlannedEventsByLocation,
  getVisibleCharactersAtLocation,
  isLocationVisibleToPlayer,
  normalizeBookWorldMapState,
  resolveCurrentMapLocationForBook,
  validateRouteContinuity,
  type MapRouteOption,
} from '../../services/worldMapGameplayService';
import { InteractiveMapCanvas } from './InteractiveMapCanvas';

interface GameplayMapModalProps {
  book: BookRecord;
  maps: WorldMapRecord[];
  locations: MapLocationRecord[];
  markers: MapMarkerRecord[];
  bookBackgrounds: BackgroundAsset[];
  bookCharacters: CharacterAsset[];
  savedScenes: SceneConfig[];
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  currentBackgroundId?: string;
  currentLocationName?: string;
  playerName?: string;
  isGenerating?: boolean;
  initialFocusLocationId?: string | null;
  onInitiateTravel: (target: ExplicitLocationTransitionTarget) => Promise<void> | void;
  onOpenGoToLocationList?: () => void;
  onOpenMapEditor?: () => void;
  onClose: () => void;
}

export const GameplayMapModal: React.FC<GameplayMapModalProps> = ({
  book,
  maps,
  locations,
  markers,
  bookBackgrounds,
  bookCharacters,
  savedScenes,
  authoritativeLocation,
  currentBackgroundId,
  currentLocationName,
  playerName = 'Protagonist',
  isGenerating = false,
  initialFocusLocationId = null,
  onInitiateTravel,
  onOpenGoToLocationList,
  onOpenMapEditor,
  onClose,
}) => {
  const worldMapState = useMemo(
    () => normalizeBookWorldMapState(book.worldMapState),
    [book.worldMapState]
  );

  const visibleLocations = useMemo(
    () => getPlayerVisibleLocations(locations, worldMapState),
    [locations, worldMapState]
  );

  const currentMapLocation = useMemo(
    () =>
      resolveCurrentMapLocationForBook({
        book,
        authoritativeLocation,
        allBookLocations: locations,
        bookBackgrounds,
        currentBackgroundId,
        currentLocationName,
      }),
    [book, authoritativeLocation, locations, bookBackgrounds, currentBackgroundId, currentLocationName]
  );

  // Determine initial active map: focus target's map -> current location's map -> first root map
  const findBestMapForLocation = (locId: string | null): string | null => {
    if (!maps.length) return null;
    if (locId) {
      const marker = markers.find((m) => m.locationId === locId);
      if (marker) return marker.mapId;
      const loc = locations.find((l) => l.id === locId);
      if (loc?.mapId && maps.some((m) => m.id === loc.mapId)) return loc.mapId;
      const owned = maps.find((m) => m.parentLocationId === locId);
      if (owned) return owned.id;
    }
    const rootMap = maps.find((m) => !m.parentMapId) || maps[0];
    return rootMap?.id || null;
  };

  const [activeMapId, setActiveMapId] = useState<string | null>(() =>
    findBestMapForLocation(initialFocusLocationId || currentMapLocation?.id || null)
  );
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(
    () => initialFocusLocationId || currentMapLocation?.id || null
  );
  const [selectedRouteIndex, setSelectedRouteIndex] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMapImageUrl, setActiveMapImageUrl] = useState<string | null>(null);
  const [selectedAssetPreviewUrl, setSelectedAssetPreviewUrl] = useState<string | null>(null);
  const [characterThumbnailUrls, setCharacterThumbnailUrls] = useState<Record<string, string>>({});

  // Reset selected route index whenever destination changes
  useEffect(() => {
    setSelectedRouteIndex(0);
  }, [selectedLocationId]);

  const activeMap = useMemo(
    () => (activeMapId ? maps.find((m) => m.id === activeMapId) || null : null),
    [maps, activeMapId]
  );

  const selectedLocation = useMemo(() => {
    if (!selectedLocationId) return null;
    if (!isLocationVisibleToPlayer(selectedLocationId, locations, worldMapState)) return null;
    return locations.find((l) => l.id === selectedLocationId) || null;
  }, [selectedLocationId, locations, worldMapState]);

  // Load active map image blob URL
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    if (!activeMap?.blobId) {
      setActiveMapImageUrl(null);
      return;
    }
    (async () => {
      try {
        const blob = await assetRepository.getBlob(activeMap.blobId);
        if (cancelled) return;
        if (blob) {
          url = URL.createObjectURL(blob);
          setActiveMapImageUrl(url);
        } else {
          setActiveMapImageUrl(null);
        }
      } catch {
        if (!cancelled) setActiveMapImageUrl(null);
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [activeMap?.blobId, activeMap?.updatedAt]);

  // Load linked Location Asset preview image for the selected location
  useEffect(() => {
    let cancelled = false;
    const bgId = selectedLocation?.visualAssetId;
    const bg = bgId ? bookBackgrounds.find((b) => b.id === bgId) : null;
    if (!bg?.blobId) {
      setSelectedAssetPreviewUrl(null);
      return;
    }
    assetRepository
      .getBlobUrl(bg.blobId)
      .then((u) => {
        if (!cancelled) setSelectedAssetPreviewUrl(u || null);
      })
      .catch(() => {
        if (!cancelled) setSelectedAssetPreviewUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLocation?.visualAssetId, bookBackgrounds]);

  // Load character portrait thumbnails for map markers
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const ch of bookCharacters) {
        const defaultBlobId =
          ch.expressions?.neutral?.blobId ||
          Object.values(ch.expressions || {})[0]?.blobId;
        if (!defaultBlobId) continue;
        try {
          const url = await assetRepository.getBlobUrl(defaultBlobId);
          if (url) next[ch.id] = url;
        } catch {
          // non-fatal
        }
      }
      if (!cancelled) setCharacterThumbnailUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [bookCharacters]);

  // Strictly player-visible markers on active map (enforces hidden_until_discovered & ancestor visibility)
  const visibleMarkers = useMemo(() => {
    if (!activeMap) return [];
    return getVisibleMarkersForMap({
      mapId: activeMap.id,
      markers,
      locations,
      maps,
      mode: 'view',
      showHiddenInEdit: false,
      discoveredLocationIds: worldMapState.discoveredLocationIds,
    });
  }, [activeMap, markers, locations, maps, worldMapState.discoveredLocationIds]);

  // Resolve which pinned marker on THIS map represents the player's current physical location (or its ancestor)
  const currentLocationMarkerIdOnActiveMap = useMemo(() => {
    if (!currentMapLocation || !visibleMarkers.length) return null;
    if (visibleMarkers.some((m) => m.location.id === currentMapLocation.id)) {
      return currentMapLocation.id;
    }
    const chain = getLocationAncestors(currentMapLocation.id, locations);
    for (let i = chain.length - 2; i >= 0; i--) {
      if (visibleMarkers.some((m) => m.location.id === chain[i].id)) {
        return chain[i].id;
      }
    }
    return null;
  }, [currentMapLocation, visibleMarkers, locations]);

  const characterOccupancyByLocation = useMemo(() => {
    if (!activeMap) return {};
    return getCharacterMapOccupancySummary({
      mapId: activeMap.id,
      markers,
      allBookLocations: locations,
      worldMapState,
      bookCharacters,
      playerName,
      mode: 'view',
    });
  }, [activeMap, markers, locations, worldMapState, bookCharacters, playerName]);

  const plannedEventsByLocation = useMemo(
    () =>
      getUpcomingPlannedEventsByLocation({
        plannedEvents: book.plannedEvents || [],
        timeState: book.timeEngine || null,
        allBookLocations: locations,
        worldMapState,
        mode: 'view',
      }),
    [book.plannedEvents, book.timeEngine, locations, worldMapState]
  );

  // Route & accessibility validation from current physical location to selected location
  const routeValidation = useMemo(() => {
    if (!selectedLocation) return null;
    return validateRouteContinuity({
      bookId: book.id,
      originLocationId: currentMapLocation?.id || null,
      destinationLocationId: selectedLocation.id,
      allBookLocations: locations,
      worldMapState,
      playerVisibleOnly: true,
    });
  }, [book.id, currentMapLocation?.id, selectedLocation, locations, worldMapState]);

  const activeRoute: MapRouteOption | null = useMemo(() => {
    if (!routeValidation?.routes.length) return null;
    return routeValidation.routes[selectedRouteIndex] || routeValidation.routes[0] || null;
  }, [routeValidation, selectedRouteIndex]);

  const selectedLocationOccupants = useMemo(() => {
    if (!selectedLocation) return [];
    return getVisibleCharactersAtLocation({
      locationId: selectedLocation.id,
      worldMapState,
      allBookLocations: locations,
      bookCharacters,
      playerName,
      mode: 'view',
      includeDescendants: true,
    });
  }, [selectedLocation, worldMapState, locations, bookCharacters, playerName]);

  const selectedLocationEvents = useMemo(
    () => (selectedLocation ? plannedEventsByLocation[selectedLocation.id] || [] : []),
    [selectedLocation, plannedEventsByLocation]
  );

  const selectedLocationChildren = useMemo(() => {
    if (!selectedLocation) return [];
    return getChildLocations(selectedLocation.id, locations).filter((c) =>
      isLocationVisibleToPlayer(c.id, locations, worldMapState)
    );
  }, [selectedLocation, locations, worldMapState]);

  const selectedLocationChildMap = useMemo(() => {
    if (!selectedLocation) return null;
    return (
      (selectedLocation.mapId ? maps.find((m) => m.id === selectedLocation.mapId) : null) ||
      maps.find((m) => m.parentLocationId === selectedLocation.id) ||
      null
    );
  }, [selectedLocation, maps]);

  const breadcrumbs = useMemo(
    () =>
      buildNavigationBreadcrumbs({
        activeMap,
        activeLocation: selectedLocation,
        allBookMaps: maps,
        allBookLocations: visibleLocations,
      }),
    [activeMap, selectedLocation, maps, visibleLocations]
  );

  const filteredSidebarLocations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleLocations
      .filter((loc) => !q || loc.name.toLowerCase().includes(q) || loc.description.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [visibleLocations, searchQuery]);

  const handleSelectLocationFromList = (locId: string) => {
    setSelectedLocationId(locId);
    const markerOnCurrent = activeMapId
      ? markers.find((m) => m.mapId === activeMapId && m.locationId === locId)
      : null;
    if (!markerOnCurrent) {
      const targetMapId = findBestMapForLocation(locId);
      if (targetMapId) setActiveMapId(targetMapId);
    }
  };

  const handleBreadcrumbClick = (crumb: MapBreadcrumbItem) => {
    if (crumb.mapId) setActiveMapId(crumb.mapId);
    if (crumb.locationId) setSelectedLocationId(crumb.locationId);
  };

  const handleConfirmTravel = async () => {
    if (!selectedLocation || isGenerating) return;
    if (routeValidation?.isSameLocation) return;

    const linkedBg = selectedLocation.visualAssetId
      ? bookBackgrounds.find((b) => b.id === selectedLocation.visualAssetId) || null
      : null;
    const matchedScene =
      (linkedBg
        ? savedScenes.find((s) => s.backgroundId === linkedBg.id)
        : null) ||
      savedScenes.find(
        (s) => s.name.trim().toLowerCase() === selectedLocation.name.trim().toLowerCase()
      ) ||
      null;

    const target: ExplicitLocationTransitionTarget = {
      destinationName: selectedLocation.name,
      destinationId: linkedBg?.id || selectedLocation.id,
      ...(linkedBg ? { backgroundId: linkedBg.id } : {}),
      ...(matchedScene ? { sceneId: matchedScene.id } : {}),
      ...(selectedLocation.description ? { description: selectedLocation.description } : {}),
      isInitialized: Boolean(linkedBg || matchedScene),
      source: 'map',
      mapLocationId: selectedLocation.id,
      ...(currentMapLocation ? { originMapLocationId: currentMapLocation.id } : {}),
      ...(activeRoute
        ? {
            routeLocationIds: activeRoute.pathLocationIds,
            routeLocationNames: activeRoute.pathLocationNames,
            routeSummary: activeRoute.routeSummary,
            travelConstraints: activeRoute.travelConstraints,
          }
        : {}),
    };

    onClose();
    await onInitiateTravel(target);
  };

  const canTravelHere = Boolean(
    selectedLocation &&
      !isGenerating &&
      routeValidation &&
      !routeValidation.isSameLocation &&
      routeValidation.valid
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      data-testid="gameplay-world-map-modal"
    >
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-[1320px] h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header Bar */}
        <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <Compass className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-serif text-sm sm:text-base font-bold text-slate-100 truncate">
                  {book.title} — World Map
                </h2>
                <span className="text-xs text-slate-500">·</span>
                <span className="text-xs text-emerald-300 font-medium truncate">
                  Here: {currentMapLocation?.name || currentLocationName || 'Unmapped'}
                </span>
              </div>
              {breadcrumbs.length > 0 && (
                <div className="flex items-center gap-1 text-[11px] text-slate-400 mt-0.5 flex-wrap">
                  {breadcrumbs.map((crumb, idx) => (
                    <React.Fragment key={crumb.key}>
                      {idx > 0 && <ChevronRight className="w-3 h-3 text-slate-600" />}
                      <button
                        type="button"
                        onClick={() => handleBreadcrumbClick(crumb)}
                        className="hover:text-amber-300 transition-colors cursor-pointer"
                      >
                        {crumb.label}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenGoToLocationList && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenGoToLocationList();
                }}
                className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                <span>Go to Location List</span>
              </button>
            )}
            {onOpenMapEditor && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMapEditor();
                }}
                className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MapIcon className="w-3.5 h-3.5 text-slate-400" />
                <span>Edit Maps</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close World Map"
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: 3-pane Visual Novel Map Layout */}
        {maps.length === 0 && visibleLocations.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <MapIcon className="w-10 h-10 text-slate-600" />
            <div className="space-y-1 max-w-md">
              <h3 className="font-serif text-lg font-bold text-slate-200">
                No World Maps Yet for This Book
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Upload a regional map or building floor plan in the World Map Editor to explore
                locations, track character positions, and travel visually during gameplay.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {onOpenMapEditor && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenMapEditor();
                  }}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
                >
                  Open Map Editor
                </button>
              )}
              {onOpenGoToLocationList && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenGoToLocationList();
                  }}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs cursor-pointer"
                >
                  Use Go to Location
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* Left Rail: Maps & Discovered Locations */}
            <aside className="w-full lg:w-[250px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-950/60 flex flex-col max-h-48 lg:max-h-none overflow-hidden">
              {maps.length > 0 && (
                <div className="p-3 border-b border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    <span>Maps ({maps.length})</span>
                  </div>
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {maps.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setActiveMapId(m.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
                          activeMap?.id === m.id
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-100 font-medium'
                            : 'bg-slate-900/60 border-transparent hover:border-slate-800 text-slate-300'
                        }`}
                      >
                        <div className="truncate">{m.name}</div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {formatMapLevelLabel(m)}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-0 flex flex-col p-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <FolderTree className="w-3.5 h-3.5 text-amber-400" />
                  <span>Known Places ({visibleLocations.length})</span>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search known places..."
                    className="w-full h-7 pl-8 pr-2 rounded-lg bg-slate-950 border border-slate-800 focus:border-amber-500 text-xs text-slate-200 outline-none"
                  />
                </div>
                <div className="flex-1 overflow-y-auto space-y-0.5 pr-0.5">
                  {filteredSidebarLocations.map((loc) => {
                    const isCurrent = currentMapLocation?.id === loc.id;
                    const isSelected = selectedLocation?.id === loc.id;
                    const evCount = (plannedEventsByLocation[loc.id] || []).length;
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => handleSelectLocationFromList(loc.id)}
                        className={`w-full text-left px-2 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-amber-500/15 text-amber-200 border border-amber-500/35'
                            : isCurrent
                            ? 'bg-emerald-500/10 text-emerald-200 border border-emerald-500/25'
                            : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
                        }`}
                      >
                        <MapPin
                          className={`w-3 h-3 shrink-0 ${
                            isCurrent
                              ? 'text-emerald-400'
                              : isSelected
                              ? 'text-amber-400'
                              : 'text-slate-500'
                          }`}
                        />
                        <span className="truncate flex-1">{loc.name}</span>
                        {isCurrent && (
                          <span className="text-[10px] text-emerald-300 font-medium shrink-0">
                            Here
                          </span>
                        )}
                        {evCount > 0 && (
                          <span
                            className="text-[10px] font-mono text-amber-300 shrink-0"
                            title={`${evCount} upcoming planned event(s)`}
                          >
                            {evCount} evt
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>

            {/* Center Viewport: Interactive Map Canvas */}
            <div className="flex-1 min-w-0 min-h-[280px] p-3 flex flex-col">
              {activeMap ? (
                <InteractiveMapCanvas
                  map={activeMap}
                  imageUrl={activeMapImageUrl}
                  markers={visibleMarkers}
                  mode="view"
                  selectedMarkerId={null}
                  selectedLocationId={selectedLocation?.id || null}
                  isPlacingMarker={false}
                  onTogglePlacingMarker={() => {}}
                  onSelectMarker={(_markerId, locId) => setSelectedLocationId(locId)}
                  onClearSelection={() => setSelectedLocationId(null)}
                  onRequestPlaceMarker={() => {}}
                  onMoveMarker={() => {}}
                  onOpenChildMap={(childMapId, locId) => {
                    setActiveMapId(childMapId);
                    setSelectedLocationId(locId);
                  }}
                  connections={worldMapState.connections}
                  highlightedRouteLocationIds={activeRoute?.pathLocationIds || []}
                  currentLocationId={currentLocationMarkerIdOnActiveMap}
                  characterOccupancyByLocation={characterOccupancyByLocation}
                  characterThumbnailUrls={characterThumbnailUrls}
                  plannedEventsByLocation={plannedEventsByLocation}
                />
              ) : (
                <div className="flex-1 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center p-6 text-center text-xs text-slate-400">
                  Select a location from the list on the left to inspect its details and travel options.
                </div>
              )}
            </div>

            {/* Right Rail: Location Detail Card, Route Selector & Travel Action */}
            <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-950/70 flex flex-col overflow-y-auto p-4 space-y-4">
              {selectedLocation ? (
                <>
                  {/* Linked Location Asset Visual Preview */}
                  {selectedAssetPreviewUrl && (
                    <div className="relative rounded-xl overflow-hidden border border-slate-800 aspect-[16/9] bg-slate-950">
                      <img
                        src={selectedAssetPreviewUrl}
                        alt={selectedLocation.name}
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent px-3 py-2">
                        <span className="text-[11px] font-medium text-slate-200">
                          {formatLocationTypeLabel(selectedLocation)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Title & Hierarchy */}
                  <div className="space-y-1">
                    <div className="text-[11px] text-slate-400">
                      {formatLocationTypeLabel(selectedLocation)}
                      {currentMapLocation?.id === selectedLocation.id && (
                        <span className="text-emerald-300 font-medium"> · Current Location</span>
                      )}
                    </div>
                    <h3 className="font-serif text-lg font-bold text-slate-100 leading-snug">
                      {selectedLocation.name}
                    </h3>
                    {selectedLocation.description && (
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {selectedLocation.description}
                      </p>
                    )}
                  </div>

                  {/* Child Map Drilldown */}
                  {selectedLocationChildMap && selectedLocationChildMap.id !== activeMap?.id && (
                    <button
                      type="button"
                      onClick={() => setActiveMapId(selectedLocationChildMap.id)}
                      className="w-full h-9 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-amber-200 inline-flex items-center justify-between cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="truncate">
                          Enter {selectedLocationChildMap.name}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  )}

                  {/* Travel & Route Panel */}
                  <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                      <span className="inline-flex items-center gap-1.5">
                        <Route className="w-3.5 h-3.5 text-amber-400" />
                        <span>Travel &amp; Route</span>
                      </span>
                      {routeValidation?.directAccessible && !routeValidation.isSameLocation && (
                        <span className="text-[11px] font-normal text-emerald-300">Direct</span>
                      )}
                      {routeValidation?.multiHopAccessible && (
                        <span className="text-[11px] font-normal text-amber-300">
                          {activeRoute?.hopCount || 2} steps
                        </span>
                      )}
                    </div>

                    {routeValidation?.isSameLocation ? (
                      <p className="text-xs text-emerald-300">
                        You are already physically at {selectedLocation.name}.
                      </p>
                    ) : routeValidation?.valid ? (
                      <>
                        {routeValidation.routes.length > 1 && (
                          <div className="space-y-1">
                            <span className="text-[11px] text-slate-400">
                              Select route ({routeValidation.routes.length} available):
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {routeValidation.routes.map((rt, idx) => (
                                <button
                                  key={rt.routeSummary}
                                  type="button"
                                  onClick={() => setSelectedRouteIndex(idx)}
                                  className={`px-2 py-1 rounded text-[11px] border cursor-pointer ${
                                    idx === selectedRouteIndex
                                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-200 font-medium'
                                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                                  }`}
                                >
                                  Route {idx + 1} ({rt.hopCount} {rt.hopCount === 1 ? 'step' : 'steps'})
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {activeRoute && (
                          <div className="space-y-1.5">
                            <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1">
                              {activeRoute.pathLocationNames.map((name, idx) => (
                                <React.Fragment key={`${name}_${idx}`}>
                                  {idx > 0 && <ArrowRight className="w-3 h-3 text-amber-400 shrink-0" />}
                                  <span
                                    className={
                                      idx === activeRoute.pathLocationNames.length - 1
                                        ? 'text-amber-200 font-medium'
                                        : 'text-slate-300'
                                    }
                                  >
                                    {name}
                                  </span>
                                </React.Fragment>
                              ))}
                            </div>

                            {activeRoute.steps.some((s) => s.travelDescription) && (
                              <div className="space-y-1 pt-1 border-t border-slate-800">
                                {activeRoute.steps
                                  .filter((s) => s.travelDescription)
                                  .map((s, idx) => (
                                    <p key={idx} className="text-[11px] text-slate-400">
                                      {s.label ? `${s.label}: ` : ''}
                                      {s.travelDescription}
                                    </p>
                                  ))}
                              </div>
                            )}

                            {activeRoute.travelConstraints.length > 0 && (
                              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 space-y-1">
                                <div className="text-[11px] font-medium text-amber-200 flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>Travel Note</span>
                                </div>
                                {activeRoute.travelConstraints.map((c, idx) => (
                                  <p key={idx} className="text-[11px] text-amber-100/90">
                                    {c}
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={!canTravelHere}
                          onClick={handleConfirmTravel}
                          data-testid="gameplay-map-travel-btn"
                          className="w-full h-9 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          <span>
                            {isGenerating ? 'Travel in Progress...' : `Travel to ${selectedLocation.name}`}
                          </span>
                        </button>
                      </>
                    ) : (
                      <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-2 text-xs text-rose-200 space-y-1">
                        <div className="font-medium flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Destination Not Directly Reachable</span>
                        </div>
                        <p className="text-[11px] text-rose-200/85">
                          {routeValidation?.blockedReason || routeValidation?.reason}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Characters Physically Here */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Characters Here ({selectedLocationOccupants.length})</span>
                    </div>
                    {selectedLocationOccupants.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No tracked characters are currently recorded at this location.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {selectedLocationOccupants.map((occ) => (
                          <div
                            key={occ.characterId}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs"
                          >
                            <span
                              className={
                                occ.isPlayer
                                  ? 'text-emerald-300 font-medium'
                                  : 'text-slate-200'
                              }
                            >
                              {occ.characterName}
                              {occ.isPlayer ? ' (You)' : ''}
                            </span>
                            {occ.rolledUpFromChild && (
                              <span className="text-[11px] text-slate-400 truncate max-w-[130px]">
                                in {occ.exactLocationName}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Upcoming Planned Events Here */}
                  {selectedLocationEvents.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                        <CalendarClock className="w-3.5 h-3.5 text-amber-400" />
                        <span>Upcoming Events ({selectedLocationEvents.length})</span>
                      </div>
                      <div className="space-y-1.5">
                        {selectedLocationEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="p-2.5 rounded-lg bg-slate-900 border border-amber-500/30 text-xs space-y-0.5"
                          >
                            <div className="font-medium text-amber-200">{ev.title}</div>
                            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                              {ev.date}
                              {ev.startTime ? ` · ${ev.startTime}` : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Visible Sub-Locations */}
                  {selectedLocationChildren.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Sub-Locations ({selectedLocationChildren.length})
                      </div>
                      <div className="space-y-1">
                        {selectedLocationChildren.map((child) => (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => handleSelectLocationFromList(child.id)}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 flex items-center justify-between cursor-pointer"
                          >
                            <span className="truncate">{child.name}</span>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-500 space-y-2 py-8">
                  <Compass className="w-6 h-6 text-slate-600" />
                  <p>Click any marker on the map or choose a known place to inspect routes and travel.</p>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};
