import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MapIcon,
  Plus,
  MapPin,
  ChevronRight,
  ChevronDown,
  Eye,
  EyeOff,
  Pencil,
  Image as ImageIcon,
  Trash2,
  FolderTree,
  Search,
  Layers,
  BookOpen,
  AlertTriangle,
  X,
  Upload,
} from 'lucide-react';
import type {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  LocationType,
  LocationVisibility,
  MapConnectionDirection,
  MapConnectionRecord,
  MapLevelType,
  MapLocationRecord,
  MapMarkerRecord,
  SceneEnvironmentType,
  WorldMapRecord,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  LOCATION_TYPE_OPTIONS,
  LOCATION_VISIBILITY_OPTIONS,
  assignLocationAssetAsChild,
  buildLocationTree,
  buildNavigationBreadcrumbs,
  createLocationWithOptionalVisualAsset,
  createMapMarker,
  createWorldMap,
  deleteMapLocationSafe,
  deleteMapMarkerOnly,
  deleteWorldMapSafe,
  findExistingLocationForVisualAsset,
  formatLocationTypeLabel,
  formatMapLevelLabel,
  getChildLocations,
  getVisibleMarkersForMap,
  inferLocationTypeForAsset,
  inspectWorldMapDeletionImpact,
  listMapLocationsForBook,
  listMapMarkersForBook,
  listWorldMapsForBook,
  moveMapMarker,
  replaceWorldMapImage,
  updateMapLocation,
  updateMapMarker,
  updateWorldMapMetadata,
  validateMapImageFile,
  type LocationTreeNode,
  type MapBreadcrumbItem,
  type MapDeletionImpactSummary,
} from '../../services/worldMapService';
import {
  cleanupWorldMapStateOnLocationDelete,
  clearCharacterMapPositionOnBook,
  deleteMapConnectionOnBook,
  getCharacterMapOccupancySummary,
  getUpcomingPlannedEventsByLocation,
  getVisibleCharactersAtLocation,
  isLocationVisibleToPlayer,
  normalizeBookWorldMapState,
  resolveCurrentMapLocationForBook,
  setCharacterMapPositionOnBook,
  setLocationDiscoveryOnBook,
  upsertMapConnectionOnBook,
} from '../../services/worldMapGameplayService';
import { getLocationAncestors } from '../../services/worldMapService';
import { InteractiveMapCanvas } from './InteractiveMapCanvas';
import { LocationDetailPanel } from './LocationDetailPanel';
import { LocationAssetPicker } from './LocationAssetPicker';
import { MapFormModal } from './MapFormModal';

interface WorldMapWorkspaceProps {
  activeBook: BookRecord | null;
  bookBackgrounds: BackgroundAsset[];
  bookCharacters?: CharacterAsset[];
  onUpdateBook?: (book: BookRecord) => Promise<void> | void;
  onRefreshAssets?: () => Promise<void> | void;
  onNavigateToBooks: () => void;
  focusLocationId?: string | null;
  focusNonce?: number;
}

interface PendingPinPlacement {
  x: number;
  y: number;
}

export const WorldMapWorkspace: React.FC<WorldMapWorkspaceProps> = ({
  activeBook,
  bookBackgrounds,
  bookCharacters = [],
  onUpdateBook,
  onRefreshAssets,
  onNavigateToBooks,
  focusLocationId = null,
  focusNonce = 0,
}) => {
  const [maps, setMaps] = useState<WorldMapRecord[]>([]);
  const [locations, setLocations] = useState<MapLocationRecord[]>([]);
  const [markers, setMarkers] = useState<MapMarkerRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  // Navigation & Editor UI state
  const [mode, setMode] = useState<'view' | 'edit'>('edit');
  const [showHiddenInEdit, setShowHiddenInEdit] = useState<boolean>(true);
  const [activeMapId, setActiveMapId] = useState<string | null>(null);
  const [focusedLocationId, setFocusedLocationId] = useState<string | null>(null);
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const [isPlacingMarker, setIsPlacingMarker] = useState<boolean>(false);
  const [activeMapImageUrl, setActiveMapImageUrl] = useState<string | null>(null);
  const [bgThumbnailUrls, setBgThumbnailUrls] = useState<Record<string, string>>({});
  const [characterThumbnailUrls, setCharacterThumbnailUrls] = useState<Record<string, string>>({});
  const [locationSearch, setLocationSearch] = useState<string>('');
  const [collapsedLocationIds, setCollapsedLocationIds] = useState<Set<string>>(new Set());
  const handledFocusNonceRef = useRef<number>(0);

  // Modals
  const [mapModalState, setMapModalState] = useState<{
    open: boolean;
    mode: 'create' | 'edit' | 'replace_image';
    targetMap?: WorldMapRecord | null;
    defaultParentMapId?: string | null;
    defaultParentLocationId?: string | null;
  }>({ open: false, mode: 'create' });

  const [deleteMapImpact, setDeleteMapImpact] = useState<MapDeletionImpactSummary | null>(null);
  const [pendingPinPlacement, setPendingPinPlacement] = useState<PendingPinPlacement | null>(null);
  const [quickLocationModal, setQuickLocationModal] = useState<{
    open: boolean;
    defaultParentLocationId: string | null;
  }>({ open: false, defaultParentLocationId: null });

  // Quick-add location / pin form state
  const [pinModeTab, setPinModeTab] = useState<'asset' | 'new' | 'existing'>('asset');
  const [quickLocModeTab, setQuickLocModeTab] = useState<'asset' | 'new'>('asset');
  const [selectedLocationAssetId, setSelectedLocationAssetId] = useState<string | null>(null);
  const [newLocName, setNewLocName] = useState('');
  const [newLocDesc, setNewLocDesc] = useState('');
  const [newLocType, setNewLocType] = useState<LocationType>('building');
  const [newLocCustomType, setNewLocCustomType] = useState('');
  const [newLocVisibility, setNewLocVisibility] = useState<LocationVisibility>('always_visible');
  const [newLocParentId, setNewLocParentId] = useState<string>('');
  const [newLocAssetFile, setNewLocAssetFile] = useState<File | null>(null);
  const [newLocAssetPreviewUrl, setNewLocAssetPreviewUrl] = useState<string | null>(null);
  const [newLocAssetCategory, setNewLocAssetCategory] = useState<string>('Other / Custom');
  const [newLocAssetEnvironment, setNewLocAssetEnvironment] =
    useState<SceneEnvironmentType>('unknown');
  const [existingPinLocationId, setExistingPinLocationId] = useState<string>('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSubmittingModal, setIsSubmittingModal] = useState(false);

  const loadBookMapData = useCallback(async (bookId: string, preserveSelection = true) => {
    setIsLoading(true);
    try {
      const [bookMaps, bookLocations, bookMarkers] = await Promise.all([
        listWorldMapsForBook(bookId, assetRepository),
        listMapLocationsForBook(bookId, assetRepository),
        listMapMarkersForBook(bookId, assetRepository),
      ]);
      setMaps(bookMaps);
      setLocations(bookLocations);
      setMarkers(bookMarkers);

      if (!preserveSelection) {
        setActiveMapId(bookMaps[0]?.id || null);
        setFocusedLocationId(null);
        setSelectedMarkerId(null);
        setSelectedLocationId(null);
        setIsPlacingMarker(false);
      } else {
        setActiveMapId((prev) => {
          if (prev && bookMaps.some((m) => m.id === prev)) return prev;
          return bookMaps[0]?.id || null;
        });
        setSelectedLocationId((prev) =>
          prev && bookLocations.some((l) => l.id === prev) ? prev : null
        );
        setSelectedMarkerId((prev) =>
          prev && bookMarkers.some((m) => m.id === prev) ? prev : null
        );
        setFocusedLocationId((prev) =>
          prev && bookLocations.some((l) => l.id === prev) ? prev : null
        );
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Strict book isolation: switching books reloads only that book's map records
  useEffect(() => {
    if (!activeBook?.id) {
      setMaps([]);
      setLocations([]);
      setMarkers([]);
      setActiveMapId(null);
      setFocusedLocationId(null);
      setSelectedMarkerId(null);
      setSelectedLocationId(null);
      setActiveMapImageUrl(null);
      return;
    }
    loadBookMapData(activeBook.id, false);
  }, [activeBook?.id, loadBookMapData]);

  // Load thumbnail object URLs for book-scoped Location Assets (shared across picker, inspector, and tree)
  useEffect(() => {
    let cancelled = false;
    if (!bookBackgrounds.length) {
      setBgThumbnailUrls({});
      return;
    }
    (async () => {
      const next: Record<string, string> = {};
      for (const bg of bookBackgrounds) {
        if (!bg.blobId) continue;
        try {
          const url = await assetRepository.getBlobUrl(bg.blobId);
          if (url) next[bg.id] = url;
        } catch {
          // Non-fatal fallback
        }
      }
      if (!cancelled) setBgThumbnailUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [bookBackgrounds]);

  // Load portrait thumbnail URLs for character position markers on maps
  useEffect(() => {
    let cancelled = false;
    if (!bookCharacters.length) {
      setCharacterThumbnailUrls({});
      return;
    }
    (async () => {
      const next: Record<string, string> = {};
      for (const ch of bookCharacters) {
        const poseBlobId =
          ch.expressions?.neutral?.blobId ||
          Object.values(ch.expressions || {})[0]?.blobId;
        if (!poseBlobId) continue;
        try {
          const url = await assetRepository.getBlobUrl(poseBlobId);
          if (url) next[ch.id] = url;
        } catch {
          // Non-fatal fallback
        }
      }
      if (!cancelled) setCharacterThumbnailUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [bookCharacters]);

  // Preview object URL for an optional new Location Asset image in Create New modal
  useEffect(() => {
    if (!newLocAssetFile) {
      setNewLocAssetPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(newLocAssetFile);
    setNewLocAssetPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [newLocAssetFile]);

  const activeMap = useMemo(
    () => (activeMapId ? maps.find((m) => m.id === activeMapId) || null : null),
    [maps, activeMapId]
  );

  // Resolve blob object URL for the active map
  useEffect(() => {
    let cancelled = false;
    let createdLocalUrl: string | null = null;

    if (!activeMap?.blobId) {
      setActiveMapImageUrl(null);
      return;
    }

    (async () => {
      try {
        const blob = await assetRepository.getBlob(activeMap.blobId);
        if (cancelled) return;
        if (blob) {
          createdLocalUrl = URL.createObjectURL(blob);
          setActiveMapImageUrl(createdLocalUrl);
        } else {
          setActiveMapImageUrl(null);
        }
      } catch {
        if (!cancelled) setActiveMapImageUrl(null);
      }
    })();

    return () => {
      cancelled = true;
      if (createdLocalUrl) URL.revokeObjectURL(createdLocalUrl);
    };
  }, [activeMap?.blobId, activeMap?.updatedAt]);

  const focusedLocation = useMemo(
    () => (focusedLocationId ? locations.find((l) => l.id === focusedLocationId) || null : null),
    [locations, focusedLocationId]
  );

  const selectedLocation = useMemo(
    () => (selectedLocationId ? locations.find((l) => l.id === selectedLocationId) || null : null),
    [locations, selectedLocationId]
  );

  const selectedMarker = useMemo(
    () => (selectedMarkerId ? markers.find((m) => m.id === selectedMarkerId) || null : null),
    [markers, selectedMarkerId]
  );

  const worldMapState = useMemo(
    () => normalizeBookWorldMapState(activeBook?.worldMapState),
    [activeBook?.worldMapState]
  );

  const visibleMarkers = useMemo(() => {
    if (!activeMap) return [];
    return getVisibleMarkersForMap({
      mapId: activeMap.id,
      markers,
      locations,
      maps,
      mode,
      showHiddenInEdit,
      discoveredLocationIds: worldMapState.discoveredLocationIds,
    });
  }, [activeMap, markers, locations, maps, mode, showHiddenInEdit, worldMapState.discoveredLocationIds]);

  const currentMapLocation = useMemo(
    () =>
      resolveCurrentMapLocationForBook({
        book: activeBook,
        allBookLocations: locations,
        bookBackgrounds,
      }),
    [activeBook, locations, bookBackgrounds]
  );

  const currentLocationMarkerIdOnActiveMap = useMemo(() => {
    if (!activeMap || !currentMapLocation) return null;
    const pinnedIds = new Set(visibleMarkers.map((m) => m.location.id));
    if (pinnedIds.has(currentMapLocation.id)) return currentMapLocation.id;
    const chain = getLocationAncestors(currentMapLocation.id, locations);
    for (let i = chain.length - 2; i >= 0; i--) {
      if (pinnedIds.has(chain[i].id)) return chain[i].id;
    }
    return null;
  }, [activeMap, currentMapLocation, visibleMarkers, locations]);

  const characterOccupancyByLocation = useMemo(() => {
    if (!activeMap) return {};
    return getCharacterMapOccupancySummary({
      mapId: activeMap.id,
      markers: visibleMarkers.map((m) => m.marker),
      allBookLocations: locations,
      worldMapState,
      bookCharacters,
      playerName: activeBook?.playerCharacterProfile?.name || 'Player',
      mode,
    });
  }, [activeMap, visibleMarkers, locations, worldMapState, bookCharacters, activeBook?.playerCharacterProfile?.name, mode]);

  const plannedEventsByLocation = useMemo(
    () =>
      getUpcomingPlannedEventsByLocation({
        plannedEvents: activeBook?.plannedEvents || [],
        timeState: activeBook?.timeEngine || null,
        allBookLocations: locations,
        worldMapState,
        mode,
      }),
    [activeBook?.plannedEvents, activeBook?.timeEngine, locations, worldMapState, mode]
  );

  const selectedLocationOccupants = useMemo(() => {
    if (!selectedLocation) return [];
    return getVisibleCharactersAtLocation({
      locationId: selectedLocation.id,
      worldMapState,
      allBookLocations: locations,
      bookCharacters,
      playerName: activeBook?.playerCharacterProfile?.name || 'Player',
      mode,
      includeDescendants: true,
    });
  }, [selectedLocation, worldMapState, locations, bookCharacters, activeBook?.playerCharacterProfile?.name, mode]);

  const selectedLocationEvents = useMemo(
    () => (selectedLocation ? plannedEventsByLocation[selectedLocation.id] || [] : []),
    [selectedLocation, plannedEventsByLocation]
  );

  const selectedLocationIsDiscovered = useMemo(() => {
    if (!selectedLocation) return true;
    return isLocationVisibleToPlayer(selectedLocation.id, locations, worldMapState);
  }, [selectedLocation, locations, worldMapState]);

  const breadcrumbs = useMemo(
    () =>
      buildNavigationBreadcrumbs({
        activeMap,
        activeLocation: focusedLocation || selectedLocation,
        allBookMaps: maps,
        allBookLocations: locations,
      }),
    [activeMap, focusedLocation, selectedLocation, maps, locations]
  );

  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);

  // Turn off pin placement automatically if switching to View mode
  useEffect(() => {
    if (mode === 'view' && isPlacingMarker) {
      setIsPlacingMarker(false);
    }
  }, [mode, isPlacingMarker]);

  // ---- Navigation Helpers ----
  const handleSelectMapFromList = (mapId: string) => {
    const map = maps.find((m) => m.id === mapId) || null;
    setActiveMapId(mapId);
    setFocusedLocationId(map?.parentLocationId || null);
    setSelectedMarkerId(null);
    setSelectedLocationId(map?.parentLocationId || null);
  };

  const handleNavigateToLocation = (locationId: string) => {
    const loc = locations.find((l) => l.id === locationId);
    if (!loc) return;
    setSelectedLocationId(loc.id);
    setFocusedLocationId(loc.id);

    // If this location has its own interior/detail map, open it
    const dedicatedMap =
      (loc.mapId ? maps.find((m) => m.id === loc.mapId) : null) ||
      maps.find((m) => m.parentLocationId === loc.id) ||
      null;

    if (dedicatedMap) {
      setActiveMapId(dedicatedMap.id);
      setSelectedMarkerId(null);
      return;
    }

    // Otherwise check if a marker for this location sits on a map — if so, focus that map & marker;
    // otherwise switch into the structural location view (so parent/child levels without maps work cleanly)
    const markerOnCurrentMap = activeMapId
      ? markers.find((m) => m.mapId === activeMapId && m.locationId === loc.id)
      : null;
    if (markerOnCurrentMap) {
      setSelectedMarkerId(markerOnCurrentMap.id);
      return;
    }
    const anyMarker = markers.find((m) => m.locationId === loc.id);
    if (anyMarker && getChildLocations(loc.id, locations).length === 0) {
      setActiveMapId(anyMarker.mapId);
      setSelectedMarkerId(anyMarker.id);
      return;
    }

    // Structural location level without its own map image
    setActiveMapId(null);
    setSelectedMarkerId(null);
  };

  // Focus a specific location when navigated externally (e.g., Planned Events -> Locate on Map)
  useEffect(() => {
    if (!focusLocationId || !focusNonce || focusNonce === handledFocusNonceRef.current) return;
    if (!locations.some((l) => l.id === focusLocationId)) return;
    handledFocusNonceRef.current = focusNonce;
    handleNavigateToLocation(focusLocationId);
  }, [focusLocationId, focusNonce, locations, maps, markers]);

  const persistBookUpdate = useCallback(
    async (nextBook: BookRecord) => {
      if (onUpdateBook) {
        await onUpdateBook(nextBook);
      } else {
        await assetRepository.saveBook(nextBook);
      }
    },
    [onUpdateBook]
  );

  const handleAddConnection = async (input: {
    fromLocationId: string;
    toLocationId: string;
    direction: MapConnectionDirection;
    label?: string;
    travelDescription?: string;
    travelConstraint?: string;
    isBlocked?: boolean;
    blockedReason?: string;
  }) => {
    if (!activeBook) return;
    const { nextBook } = upsertMapConnectionOnBook({
      book: activeBook,
      allBookLocations: locations,
      input,
    });
    await persistBookUpdate(nextBook);
  };

  const handleDeleteConnection = async (connectionId: string) => {
    if (!activeBook) return;
    const nextBook = deleteMapConnectionOnBook(activeBook, connectionId);
    if (nextBook !== activeBook) {
      await persistBookUpdate(nextBook);
    }
  };

  const handleToggleConnectionBlocked = async (connection: MapConnectionRecord) => {
    if (!activeBook) return;
    const { nextBook } = upsertMapConnectionOnBook({
      book: activeBook,
      allBookLocations: locations,
      input: {
        id: connection.id,
        fromLocationId: connection.fromLocationId,
        toLocationId: connection.toLocationId,
        direction: connection.direction,
        label: connection.label,
        travelDescription: connection.travelDescription,
        travelConstraint: connection.travelConstraint,
        isBlocked: !connection.isBlocked,
        blockedReason: !connection.isBlocked ? connection.blockedReason || 'Path currently blocked' : undefined,
      },
    });
    await persistBookUpdate(nextBook);
  };

  const handleAssignCharacterPosition = async (characterId: string, locationId: string) => {
    if (!activeBook) return;
    const nextBook = setCharacterMapPositionOnBook({
      book: activeBook,
      characterId,
      locationId,
      allBookLocations: locations,
      source: 'manual',
    });
    if (nextBook !== activeBook) {
      await persistBookUpdate(nextBook);
    }
  };

  const handleClearCharacterPosition = async (characterId: string) => {
    if (!activeBook) return;
    const nextBook = clearCharacterMapPositionOnBook(activeBook, characterId);
    if (nextBook !== activeBook) {
      await persistBookUpdate(nextBook);
    }
  };

  const handleToggleDiscovery = async (locationId: string, discovered: boolean) => {
    if (!activeBook) return;
    const nextBook = setLocationDiscoveryOnBook({
      book: activeBook,
      locationId,
      discovered,
      allBookLocations: locations,
    });
    if (nextBook !== activeBook) {
      await persistBookUpdate(nextBook);
    }
  };

  const handleBreadcrumbClick = (crumb: MapBreadcrumbItem) => {
    if (crumb.mapId) {
      setActiveMapId(crumb.mapId);
      setFocusedLocationId(crumb.locationId || null);
      setSelectedLocationId(crumb.locationId || null);
      setSelectedMarkerId(null);
    } else if (crumb.locationId) {
      setActiveMapId(null);
      setFocusedLocationId(crumb.locationId);
      setSelectedLocationId(crumb.locationId);
      setSelectedMarkerId(null);
    }
  };

  const handleOpenChildMap = (childMapId: string, locationId?: string) => {
    setActiveMapId(childMapId);
    setFocusedLocationId(locationId || null);
    setSelectedLocationId(locationId || null);
    setSelectedMarkerId(null);
  };

  // ---- Map CRUD Handlers ----
  const handleCreateMap = async (data: {
    name: string;
    description?: string;
    mapLevel: MapLevelType;
    customMapLevelLabel?: string;
    parentMapId?: string | null;
    parentLocationId?: string | null;
    imageBlob: File;
  }) => {
    if (!activeBook) return;
    const { map } = await createWorldMap(
      {
        bookId: activeBook.id,
        ...data,
      },
      assetRepository
    );
    await loadBookMapData(activeBook.id, true);
    setActiveMapId(map.id);
    if (map.parentLocationId) {
      setFocusedLocationId(map.parentLocationId);
      setSelectedLocationId(map.parentLocationId);
    }
  };

  const handleEditMap = async (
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
  ) => {
    if (!activeBook) return;
    await updateWorldMapMetadata(
      mapId,
      {
        name: data.name,
        description: data.description,
        mapLevel: data.mapLevel,
        customMapLevelLabel: data.customMapLevelLabel,
        parentMapId: data.parentMapId,
        parentLocationId: data.parentLocationId,
      },
      assetRepository
    );
    if (data.newImageBlob) {
      await replaceWorldMapImage(mapId, data.newImageBlob, assetRepository);
    }
    await loadBookMapData(activeBook.id, true);
  };

  const handleRequestDeleteMap = async (mapId: string) => {
    const impact = await inspectWorldMapDeletionImpact(mapId, assetRepository);
    setDeleteMapImpact(impact);
  };

  const handleConfirmDeleteMap = async () => {
    if (!activeBook || !deleteMapImpact) return;
    await deleteWorldMapSafe(deleteMapImpact.mapId, assetRepository);
    setDeleteMapImpact(null);
    await loadBookMapData(activeBook.id, true);
  };

  // ---- Location & Marker CRUD Handlers ----
  const resetLocationDraftFields = (parentId: string | null, defaultType: LocationType) => {
    setSelectedLocationAssetId(null);
    setNewLocName('');
    setNewLocDesc('');
    setNewLocType(defaultType);
    setNewLocCustomType('');
    setNewLocVisibility('always_visible');
    setNewLocParentId(parentId || '');
    setNewLocAssetFile(null);
    setNewLocAssetCategory('Other / Custom');
    setNewLocAssetEnvironment('unknown');
    setModalError(null);
    setIsSubmittingModal(false);
  };

  const openPlacePinDialog = (coords: { x: number; y: number }) => {
    setPendingPinPlacement(coords);
    setPinModeTab(bookBackgrounds.length > 0 ? 'asset' : 'new');
    resetLocationDraftFields(activeMap?.parentLocationId || null, 'building');
    setExistingPinLocationId(locations[0]?.id || '');
  };

  const openQuickLocationDialog = (defaultParentLocationId: string | null) => {
    setQuickLocationModal({ open: true, defaultParentLocationId });
    setQuickLocModeTab(bookBackgrounds.length > 0 ? 'asset' : 'new');
    const parentObj = defaultParentLocationId
      ? locations.find((l) => l.id === defaultParentLocationId) || null
      : null;
    const defaultType: LocationType =
      parentObj?.locationType === 'floor' || parentObj?.locationType === 'building'
        ? 'room'
        : defaultParentLocationId
          ? 'room'
          : 'region';
    resetLocationDraftFields(defaultParentLocationId, defaultType);
  };

  const handleSelectAssetForDraft = (asset: BackgroundAsset) => {
    setSelectedLocationAssetId(asset.id);
    setModalError(null);
    const parentObj = newLocParentId
      ? locations.find((l) => l.id === newLocParentId) || null
      : null;
    setNewLocType(inferLocationTypeForAsset(asset, parentObj));
  };

  const handleAttachNewAssetFile = (file: File | null) => {
    if (!file) {
      setNewLocAssetFile(null);
      return;
    }
    try {
      validateMapImageFile(file);
      setModalError(null);
      setNewLocAssetFile(file);
    } catch (err: any) {
      setModalError(err?.message || 'Unsupported image file.');
    }
  };

  const handleConfirmPlacePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBook || !activeMap || !pendingPinPlacement) return;
    setModalError(null);
    setIsSubmittingModal(true);

    try {
      let targetLocationId = existingPinLocationId;
      let createdNewBackground = false;

      if (pinModeTab === 'asset') {
        const chosenAsset = bookBackgrounds.find((b) => b.id === selectedLocationAssetId);
        if (!chosenAsset) {
          setModalError('Please select a Location Asset to pin on this map.');
          setIsSubmittingModal(false);
          return;
        }
        const existingLinked = findExistingLocationForVisualAsset({
          asset: chosenAsset,
          allBookLocations: locations,
          allBookBackgrounds: bookBackgrounds,
        });
        if (existingLinked) {
          targetLocationId = existingLinked.id;
        } else {
          const res = await assignLocationAssetAsChild(
            {
              bookId: activeBook.id,
              asset: chosenAsset,
              parentLocationId: newLocParentId || null,
              allBookBackgrounds: bookBackgrounds,
              locationType: newLocType,
              customLocationTypeLabel:
                newLocType === 'custom' ? newLocCustomType.trim() : undefined,
              visibility: newLocVisibility,
            },
            assetRepository
          );
          targetLocationId = res.location.id;
        }
      } else if (pinModeTab === 'new') {
        if (!newLocName.trim()) {
          setModalError('Please enter a location name.');
          setIsSubmittingModal(false);
          return;
        }
        const res = await createLocationWithOptionalVisualAsset(
          {
            bookId: activeBook.id,
            name: newLocName.trim(),
            description: newLocDesc.trim(),
            locationType: newLocType,
            customLocationTypeLabel:
              newLocType === 'custom' ? newLocCustomType.trim() : undefined,
            visibility: newLocVisibility,
            parentLocationId: newLocParentId || null,
            imageBlob: newLocAssetFile,
            assetCategory: newLocAssetCategory,
            assetEnvironment: newLocAssetEnvironment,
          },
          assetRepository
        );
        targetLocationId = res.location.id;
        createdNewBackground = Boolean(res.createdBackgroundAsset);
      } else {
        if (!targetLocationId) {
          setModalError('Please select an existing location to pin on this map.');
          setIsSubmittingModal(false);
          return;
        }
      }

      const marker = await createMapMarker(
        {
          bookId: activeBook.id,
          mapId: activeMap.id,
          locationId: targetLocationId,
          x: pendingPinPlacement.x,
          y: pendingPinPlacement.y,
        },
        assetRepository
      );

      setPendingPinPlacement(null);
      setIsPlacingMarker(false);
      await loadBookMapData(activeBook.id, true);
      if (createdNewBackground && onRefreshAssets) {
        await onRefreshAssets();
      }
      setSelectedMarkerId(marker.id);
      setSelectedLocationId(targetLocationId);
    } catch (err: any) {
      setModalError(err?.message || 'Could not place marker.');
    } finally {
      setIsSubmittingModal(false);
    }
  };

  const handleConfirmQuickLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBook) return;
    setModalError(null);
    setIsSubmittingModal(true);

    try {
      let targetLocation: MapLocationRecord;
      let createdNewBackground = false;

      if (quickLocModeTab === 'asset') {
        const chosenAsset = bookBackgrounds.find((b) => b.id === selectedLocationAssetId);
        if (!chosenAsset) {
          setModalError('Please select an existing Location Asset.');
          setIsSubmittingModal(false);
          return;
        }
        const res = await assignLocationAssetAsChild(
          {
            bookId: activeBook.id,
            asset: chosenAsset,
            parentLocationId: newLocParentId || null,
            allBookBackgrounds: bookBackgrounds,
            locationType: newLocType,
            customLocationTypeLabel:
              newLocType === 'custom' ? newLocCustomType.trim() : undefined,
            visibility: newLocVisibility,
          },
          assetRepository
        );
        targetLocation = res.location;
      } else {
        if (!newLocName.trim()) {
          setModalError('Please enter a location name.');
          setIsSubmittingModal(false);
          return;
        }
        const res = await createLocationWithOptionalVisualAsset(
          {
            bookId: activeBook.id,
            name: newLocName.trim(),
            description: newLocDesc.trim(),
            locationType: newLocType,
            customLocationTypeLabel:
              newLocType === 'custom' ? newLocCustomType.trim() : undefined,
            visibility: newLocVisibility,
            parentLocationId: newLocParentId || null,
            imageBlob: newLocAssetFile,
            assetCategory: newLocAssetCategory,
            assetEnvironment: newLocAssetEnvironment,
          },
          assetRepository
        );
        targetLocation = res.location;
        createdNewBackground = Boolean(res.createdBackgroundAsset);
      }

      const assignedParentId = targetLocation.parentLocationId || null;
      setQuickLocationModal({ open: false, defaultParentLocationId: null });
      await loadBookMapData(activeBook.id, true);
      if (createdNewBackground && onRefreshAssets) {
        await onRefreshAssets();
      }
      if (assignedParentId) {
        setCollapsedLocationIds((prev) => {
          if (!prev.has(assignedParentId)) return prev;
          const next = new Set(prev);
          next.delete(assignedParentId);
          return next;
        });
      }
      setSelectedLocationId(targetLocation.id);
      if (!activeMapId) {
        setFocusedLocationId(assignedParentId || targetLocation.id);
      }
      setSelectedMarkerId(null);
    } catch (err: any) {
      setModalError(err?.message || 'Could not add location.');
    } finally {
      setIsSubmittingModal(false);
    }
  };

  const handleMoveMarker = async (markerId: string, coords: { x: number; y: number }) => {
    if (!activeBook) return;
    // Optimistic update for snappy responsiveness
    setMarkers((prev) =>
      prev.map((m) => (m.id === markerId ? { ...m, x: coords.x, y: coords.y } : m))
    );
    await moveMapMarker(markerId, coords.x, coords.y, assetRepository);
    await loadBookMapData(activeBook.id, true);
  };

  const handleUpdateLocation = async (
    locationId: string,
    updates: Parameters<typeof updateMapLocation>[1]
  ) => {
    if (!activeBook) return;
    await updateMapLocation(locationId, updates, assetRepository);
    await loadBookMapData(activeBook.id, true);
  };

  const handleUpdateMarkerLabel = async (markerId: string, labelOverride: string) => {
    if (!activeBook) return;
    await updateMapMarker(markerId, { labelOverride }, assetRepository);
    await loadBookMapData(activeBook.id, true);
  };

  const handleRemoveMarkerOnly = async (markerId: string) => {
    if (!activeBook) return;
    await deleteMapMarkerOnly(markerId, assetRepository);
    setSelectedMarkerId(null);
    await loadBookMapData(activeBook.id, true);
  };

  const handleDeleteLocation = async (locationId: string) => {
    if (!activeBook) return;
    await deleteMapLocationSafe(locationId, assetRepository);
    const cleanedBook = cleanupWorldMapStateOnLocationDelete(activeBook, locationId);
    if (cleanedBook !== activeBook) {
      await persistBookUpdate(cleanedBook);
    }
    setSelectedLocationId(null);
    setSelectedMarkerId(null);
    if (focusedLocationId === locationId) setFocusedLocationId(null);
    await loadBookMapData(activeBook.id, true);
  };

  const toggleTreeCollapse = (id: string) => {
    setCollapsedLocationIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderLocationTreeNodes = (nodes: LocationTreeNode[]) => {
    const query = locationSearch.trim().toLowerCase();
    return nodes.map((node) => {
      const matchesSelf = !query || node.location.name.toLowerCase().includes(query);
      const isVisibleToPlayer = isLocationVisibleToPlayer(
        node.location.id,
        locations,
        worldMapState
      );
      const isHiddenPlayer = !isVisibleToPlayer;
      if (mode === 'view' && isHiddenPlayer) return null;

      const hasChildren = node.children.length > 0;
      const isCollapsed = collapsedLocationIds.has(node.location.id) && !query;
      const isSelected = selectedLocationId === node.location.id;
      const hasLinkedMap =
        Boolean(node.location.mapId) ||
        maps.some((m) => m.parentLocationId === node.location.id);

      const childElements = hasChildren && !isCollapsed ? renderLocationTreeNodes(node.children) : null;
      const hasMatchingDescendant =
        Array.isArray(childElements) && childElements.some((el) => el !== null);

      if (query && !matchesSelf && !hasMatchingDescendant) return null;

      return (
        <div key={node.location.id}>
          <div
            style={{ paddingLeft: `${8 + node.depth * 14}px` }}
            className={`group flex items-center gap-1 pr-2 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
              isSelected
                ? 'bg-amber-500/15 text-amber-200 border border-amber-500/30'
                : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
            }`}
            onClick={() => handleNavigateToLocation(node.location.id)}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleTreeCollapse(node.location.id);
                }}
                className="p-0.5 text-slate-500 hover:text-slate-200 cursor-pointer"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            ) : (
              <span className="w-4 inline-block shrink-0" />
            )}
            <MapPin
              className={`w-3 h-3 shrink-0 ${
                isSelected ? 'text-amber-400' : 'text-slate-500'
              }`}
            />
            <span className="truncate flex-1">{node.location.name}</span>
            {node.location.visualAssetId && (
              <span title="Linked to Location Asset" className="inline-flex shrink-0">
                <ImageIcon className="w-3 h-3 text-slate-500" />
              </span>
            )}
            {hasLinkedMap && (
              <span title="Has linked map" className="inline-flex shrink-0">
                <Layers className="w-3 h-3 text-amber-400/80" />
              </span>
            )}
            {isHiddenPlayer && (
              <span title="Hidden until discovered" className="inline-flex shrink-0">
                <EyeOff className="w-3 h-3 text-slate-500" />
              </span>
            )}
          </div>
          {childElements}
        </div>
      );
    });
  };

  // ---- Empty State: No Active Book ----
  if (!activeBook) {
    return (
      <div className="max-w-2xl mx-auto mt-10 p-8 bg-slate-900 border border-slate-800 rounded-2xl text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center mx-auto">
          <MapIcon className="w-6 h-6 text-amber-400" />
        </div>
        <h2 className="font-serif text-xl font-bold text-slate-100">
          Select a Book to Open Its Maps
        </h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Every map, floor plan, and location hierarchy in NovelCraft is scoped to an individual
          book. Open a book from your library to build or explore its world maps.
        </p>
        <button
          type="button"
          onClick={onNavigateToBooks}
          className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer"
        >
          <BookOpen className="w-4 h-4" />
          <span>Go to My Library</span>
        </button>
      </div>
    );
  }

  const isBookCompletelyEmpty = !isLoading && maps.length === 0 && locations.length === 0;

  return (
    <div className="space-y-4">
      {/* Top Bar: Breadcrumbs, Mode Toggle, Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl">
        {/* Left: Book & Breadcrumb Trail */}
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setFocusedLocationId(null);
              setSelectedLocationId(null);
              setSelectedMarkerId(null);
              if (maps.length > 0) setActiveMapId(maps[0].id);
            }}
            className="text-xs font-semibold text-slate-200 hover:text-amber-300 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <MapIcon className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate max-w-[180px]">{activeBook.title}</span>
          </button>

          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={crumb.key}>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <button
                  type="button"
                  onClick={() => handleBreadcrumbClick(crumb)}
                  className={`text-xs px-2 py-0.5 rounded transition-colors cursor-pointer truncate max-w-[180px] ${
                    isLast
                      ? 'text-amber-300 font-semibold bg-amber-500/10'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
                  }`}
                  title={crumb.levelLabel ? `${crumb.label} (${crumb.levelLabel})` : crumb.label}
                >
                  {crumb.label}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {/* Right: View/Edit Mode Toggle + Primary Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Edit / View Mode Toggle */}
          <div className="flex items-center p-0.5 bg-slate-950 border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('view')}
              className={`px-2.5 py-1 text-xs rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'view'
                  ? 'bg-slate-800 text-slate-100 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>View Mode</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('edit')}
              className={`px-2.5 py-1 text-xs rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'edit'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit Mode</span>
            </button>
          </div>

          {mode === 'edit' && (
            <>
              <button
                type="button"
                onClick={() => setShowHiddenInEdit((v) => !v)}
                className={`px-2.5 py-1.5 text-xs rounded-lg border flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  showHiddenInEdit
                    ? 'bg-slate-800 border-slate-700 text-slate-200'
                    : 'bg-slate-950 border-slate-800 text-slate-500'
                }`}
                title="Show or hide locations marked Hidden Until Discovered while editing"
              >
                {showHiddenInEdit ? (
                  <Eye className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {showHiddenInEdit ? 'Showing Hidden' : 'Hidden Masked'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => openQuickLocationDialog(focusedLocationId)}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                <span>Add Location</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setMapModalState({
                    open: true,
                    mode: 'create',
                    defaultParentMapId: activeMap?.id || null,
                    defaultParentLocationId: focusedLocationId,
                  })
                }
                className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Map</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Empty State for a Book With No Maps & No Locations Yet */}
      {isBookCompletelyEmpty ? (
        <div className="p-10 bg-slate-900/90 border border-slate-800 rounded-2xl text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-center mx-auto">
            <MapIcon className="w-7 h-7 text-amber-400" />
          </div>
          <div className="space-y-1.5 max-w-lg mx-auto">
            <h2 className="font-serif text-xl font-bold text-slate-100">
              No Maps in &ldquo;{activeBook.title}&rdquo; Yet
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Upload a world map, regional chart, city plan, building floor plan, or room layout
              for this book. Place markers, organize nested locations, and connect them to your
              book&rsquo;s scenes.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() =>
                setMapModalState({
                  open: true,
                  mode: 'create',
                })
              }
              className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Upload First Map</span>
            </button>
            <button
              type="button"
              onClick={() => openQuickLocationDialog(null)}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-medium text-sm rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <MapPin className="w-4 h-4 text-amber-400" />
              <span>Create Location Without Map</span>
            </button>
          </div>
        </div>
      ) : (
        /* Main 3-Pane Map Editor Layout */
        <div className="flex flex-col lg:flex-row gap-4 items-stretch min-h-[580px]">
          {/* Left Rail: Book Maps + Location Hierarchy Tree */}
          <aside className="w-full lg:w-[265px] shrink-0 bg-slate-900 border border-slate-800 rounded-xl flex flex-col max-h-[calc(100vh-180px)] overflow-hidden">
            {/* Maps Section */}
            <div className="p-3 border-b border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-amber-400" />
                  <span>Maps ({maps.length})</span>
                </span>
                {mode === 'edit' && (
                  <button
                    type="button"
                    onClick={() => setMapModalState({ open: true, mode: 'create' })}
                    className="p-1 text-slate-400 hover:text-amber-300 hover:bg-slate-800 rounded transition-colors cursor-pointer"
                    title="Upload new map"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {maps.length === 0 ? (
                <p className="text-[11px] text-slate-500 py-1">
                  No map images uploaded yet.
                </p>
              ) : (
                <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
                  {maps.map((m) => {
                    const isActive = activeMap?.id === m.id;
                    const markerCount = markers.filter((mk) => mk.mapId === m.id).length;
                    return (
                      <div
                        key={m.id}
                        onClick={() => handleSelectMapFromList(m.id)}
                        className={`group px-2.5 py-2 rounded-lg text-xs cursor-pointer border transition-colors ${
                          isActive
                            ? 'bg-amber-500/12 border-amber-500/40 text-amber-100'
                            : 'bg-slate-950/60 border-transparent hover:border-slate-800 text-slate-300 hover:text-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-medium truncate">{m.name}</span>
                          <span className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0">
                            {markerCount}
                          </span>
                        </div>
                        <div className="flex items-center justify-between mt-1">
                          <span className="text-[10px] text-slate-500 truncate">
                            {formatMapLevelLabel(m)}
                          </span>
                          {mode === 'edit' && (
                            <div
                              className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setMapModalState({ open: true, mode: 'edit', targetMap: m })
                                }
                                className="p-1 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded cursor-pointer"
                                title="Rename or edit map details"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setMapModalState({
                                    open: true,
                                    mode: 'replace_image',
                                    targetMap: m,
                                  })
                                }
                                className="p-1 text-slate-400 hover:text-amber-300 hover:bg-slate-800 rounded cursor-pointer"
                                title="Replace map image"
                              >
                                <ImageIcon className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRequestDeleteMap(m.id)}
                                className="p-1 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded cursor-pointer"
                                title="Delete map (preserves all locations)"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Locations Hierarchy Section */}
            <div className="flex-1 flex flex-col min-h-0 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <FolderTree className="w-3.5 h-3.5 text-amber-400" />
                  <span>Locations ({locations.length})</span>
                </span>
                {mode === 'edit' && (
                  <button
                    type="button"
                    onClick={() => openQuickLocationDialog(focusedLocationId)}
                    className="p-1 text-slate-400 hover:text-amber-300 hover:bg-slate-800 rounded transition-colors cursor-pointer"
                    title="Add location"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={locationSearch}
                  onChange={(e) => setLocationSearch(e.target.value)}
                  placeholder="Filter locations..."
                  className="w-full pl-8 pr-2.5 py-1.5 bg-slate-950 border border-slate-800 focus:border-amber-500 rounded-lg text-xs text-slate-200 outline-none"
                />
              </div>

              <div className="flex-1 overflow-y-auto space-y-0.5 pr-0.5">
                {locationTree.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-2">
                    No locations yet. Switch to Edit Mode and place markers on a map or add a
                    location directly.
                  </p>
                ) : (
                  renderLocationTreeNodes(locationTree)
                )}
              </div>
            </div>
          </aside>

          {/* Center Viewport: Interactive Map Canvas OR Non-Map Location Level View */}
          <div className="flex-1 min-w-0 flex flex-col">
            {activeMap ? (
              <InteractiveMapCanvas
                map={activeMap}
                imageUrl={activeMapImageUrl}
                markers={visibleMarkers}
                mode={mode}
                selectedMarkerId={selectedMarkerId}
                selectedLocationId={selectedLocationId}
                currentLocationId={currentLocationMarkerIdOnActiveMap}
                connections={worldMapState.connections}
                characterOccupancyByLocation={characterOccupancyByLocation}
                characterThumbnailUrls={characterThumbnailUrls}
                plannedEventsByLocation={plannedEventsByLocation}
                isPlacingMarker={isPlacingMarker}
                onTogglePlacingMarker={setIsPlacingMarker}
                onSelectMarker={(markerId, locationId) => {
                  setSelectedMarkerId(markerId);
                  setSelectedLocationId(locationId);
                }}
                onClearSelection={() => {
                  setSelectedMarkerId(null);
                  setSelectedLocationId(null);
                }}
                onRequestPlaceMarker={openPlacePinDialog}
                onMoveMarker={handleMoveMarker}
                onOpenChildMap={handleOpenChildMap}
              />
            ) : focusedLocation ? (
              /* Structural Location View (when a parent/child location has no dedicated map image yet) */
              <div className="flex-1 bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold">
                      {formatLocationTypeLabel(focusedLocation)} · No Dedicated Map Image
                    </span>
                    <h2 className="font-serif text-xl font-bold text-slate-100 mt-1">
                      {focusedLocation.name}
                    </h2>
                    {focusedLocation.description && (
                      <p className="text-sm text-slate-400 mt-1.5 max-w-2xl leading-relaxed">
                        {focusedLocation.description}
                      </p>
                    )}
                  </div>
                  {mode === 'edit' && (
                    <button
                      type="button"
                      onClick={() =>
                        setMapModalState({
                          open: true,
                          mode: 'create',
                          defaultParentLocationId: focusedLocation.id,
                        })
                      }
                      className="px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Map for {focusedLocation.name}</span>
                    </button>
                  )}
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Nested Child Locations
                    </h3>
                    {mode === 'edit' && (
                      <button
                        type="button"
                        onClick={() => openQuickLocationDialog(focusedLocation.id)}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs rounded-lg flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Child Location</span>
                      </button>
                    )}
                  </div>

                  {getChildLocations(focusedLocation.id, locations).filter(
                    (c) =>
                      mode === 'edit' || isLocationVisibleToPlayer(c.id, locations, worldMapState)
                  ).length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">
                      No child locations inside {focusedLocation.name} yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {getChildLocations(focusedLocation.id, locations)
                        .filter(
                          (c) =>
                            mode === 'edit' ||
                            isLocationVisibleToPlayer(c.id, locations, worldMapState)
                        )
                        .map((child) => {
                          const childMap =
                            (child.mapId ? maps.find((m) => m.id === child.mapId) : null) ||
                            maps.find((m) => m.parentLocationId === child.id) ||
                            null;
                          const childThumb = child.visualAssetId
                            ? bgThumbnailUrls[child.visualAssetId]
                            : null;
                          return (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => handleNavigateToLocation(child.id)}
                              className="text-left p-3 bg-slate-950 hover:bg-slate-800/70 border border-slate-800 hover:border-slate-700 rounded-xl transition-colors cursor-pointer flex items-start gap-3"
                            >
                              {childThumb && (
                                <div className="w-16 h-11 rounded-lg overflow-hidden bg-slate-900 border border-slate-800 shrink-0">
                                  <img
                                    src={childThumb}
                                    alt={child.name}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                              )}
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-sm font-medium text-slate-100 truncate">
                                    {child.name}
                                  </span>
                                  {childMap && (
                                    <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {formatLocationTypeLabel(child)}
                                  {childMap ? ` · Map: ${childMap.name}` : ''}
                                </div>
                                {child.description && (
                                  <p className="text-xs text-slate-400 line-clamp-2 pt-0.5">
                                    {child.description}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 bg-slate-900 border border-slate-800 rounded-xl p-8 flex flex-col items-center justify-center text-center space-y-3">
                <MapIcon className="w-8 h-8 text-slate-600" />
                <p className="text-sm text-slate-300 font-medium">
                  Select a map or location from the sidebar
                </p>
                {mode === 'edit' && (
                  <button
                    type="button"
                    onClick={() => setMapModalState({ open: true, mode: 'create' })}
                    className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Map Image</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right Inspector Panel: Selected Location Details */}
          {selectedLocation && (
            <LocationDetailPanel
              activeBook={activeBook}
              location={selectedLocation}
              activeMarker={
                selectedMarker && selectedMarker.locationId === selectedLocation.id
                  ? selectedMarker
                  : null
              }
              allBookMaps={maps}
              allBookLocations={locations}
              bookBackgrounds={bookBackgrounds}
              bookCharacters={bookCharacters}
              bgThumbnailUrls={bgThumbnailUrls}
              mode={mode}
              connections={worldMapState.connections}
              occupants={selectedLocationOccupants}
              upcomingEvents={selectedLocationEvents}
              isDiscovered={selectedLocationIsDiscovered}
              onAddConnection={handleAddConnection}
              onDeleteConnection={handleDeleteConnection}
              onToggleConnectionBlocked={handleToggleConnectionBlocked}
              onAssignCharacterPosition={handleAssignCharacterPosition}
              onClearCharacterPosition={handleClearCharacterPosition}
              onToggleDiscovery={handleToggleDiscovery}
              onUpdateLocation={handleUpdateLocation}
              onUpdateMarkerLabel={handleUpdateMarkerLabel}
              onRemoveMarkerOnly={handleRemoveMarkerOnly}
              onDeleteLocation={handleDeleteLocation}
              onNavigateToLocation={handleNavigateToLocation}
              onOpenMap={handleOpenChildMap}
              onCreateChildLocation={(parentId) => openQuickLocationDialog(parentId)}
              onCreateMapForLocation={(locationId) =>
                setMapModalState({
                  open: true,
                  mode: 'create',
                  defaultParentMapId: activeMap?.id || null,
                  defaultParentLocationId: locationId,
                })
              }
              onClose={() => {
                setSelectedLocationId(null);
                setSelectedMarkerId(null);
              }}
            />
          )}
        </div>
      )}

      {/* Create / Edit / Replace Map Image Modal */}
      {mapModalState.open && (
        <MapFormModal
          mode={mapModalState.mode}
          initialMap={mapModalState.targetMap}
          defaultParentMapId={mapModalState.defaultParentMapId}
          defaultParentLocationId={mapModalState.defaultParentLocationId}
          allBookMaps={maps}
          allBookLocations={locations}
          onClose={() => setMapModalState({ open: false, mode: 'create' })}
          onSubmitCreate={handleCreateMap}
          onSubmitEdit={handleEditMap}
        />
      )}

      {/* Safe Delete Map Confirmation Modal */}
      {deleteMapImpact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-950 border border-red-800 text-red-400">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-100">
                  Delete Map &ldquo;{deleteMapImpact.mapName}&rdquo;?
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Only the visual map record and pins placed directly on it will be removed.
                  Independent location records and scenes are never deleted.
                </p>
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-300">
                <span>Markers on this map to remove</span>
                <span className="font-mono tabular-nums text-amber-300">
                  {deleteMapImpact.markerCountToRemove}
                </span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Linked locations preserved safely</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  {deleteMapImpact.referencingLocationsCount}
                </span>
              </div>
              {deleteMapImpact.childMapsCount > 0 && (
                <div className="flex justify-between text-slate-300">
                  <span>Child maps re-parented safely</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {deleteMapImpact.childMapsCount}
                  </span>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteMapImpact(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteMap}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Delete Map Only
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Place Marker on Canvas Modal (Location Asset, Create New, or Existing Location) */}
      {pendingPinPlacement && activeMap && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Place Location Marker</h3>
                <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                  {activeMap.name} · X {pendingPinPlacement.x.toFixed(3)}, Y{' '}
                  {pendingPinPlacement.y.toFixed(3)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingPinPlacement(null)}
                className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleConfirmPlacePin}
              className="p-5 space-y-3.5 text-xs overflow-y-auto flex-1"
            >
              {(bookBackgrounds.length > 0 || locations.length > 0) && (
                <div className="flex p-0.5 bg-slate-950 border border-slate-800 rounded-lg gap-0.5">
                  {bookBackgrounds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPinModeTab('asset');
                        setModalError(null);
                      }}
                      className={`flex-1 py-1.5 px-2 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                        pinModeTab === 'asset'
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Location Assets
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPinModeTab('new');
                      setModalError(null);
                    }}
                    className={`flex-1 py-1.5 px-2 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                      pinModeTab === 'new'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Create New
                  </button>
                  {locations.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPinModeTab('existing');
                        setModalError(null);
                      }}
                      className={`flex-1 py-1.5 px-2 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                        pinModeTab === 'existing'
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Map Locations
                    </button>
                  )}
                </div>
              )}

              {modalError && (
                <div className="p-2.5 rounded-lg bg-red-950/80 border border-red-800 text-red-200">
                  {modalError}
                </div>
              )}

              {pinModeTab === 'asset' ? (
                <div className="space-y-3">
                  <LocationAssetPicker
                    backgrounds={bookBackgrounds}
                    activeBook={activeBook}
                    allBookLocations={locations}
                    mode="link_visual"
                    selectedAssetId={selectedLocationAssetId}
                    onSelectAsset={(asset) => handleSelectAssetForDraft(asset)}
                    thumbnailUrls={bgThumbnailUrls}
                    maxHeightClass="max-h-60"
                  />
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Parent Location
                      </label>
                      <select
                        value={newLocParentId}
                        onChange={(e) => setNewLocParentId(e.target.value)}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                      >
                        <option value="">None (Top-level)</option>
                        {locations.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.name} ({formatLocationTypeLabel(loc)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Type</label>
                      <select
                        value={newLocType}
                        onChange={(e) => setNewLocType(e.target.value as LocationType)}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                      >
                        {LOCATION_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              ) : pinModeTab === 'new' ? (
                <>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Location Name</label>
                    <input
                      type="text"
                      autoFocus
                      value={newLocName}
                      onChange={(e) => setNewLocName(e.target.value)}
                      placeholder="e.g. Old Watchtower, Market Square, Archive Room"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Type</label>
                      <select
                        value={newLocType}
                        onChange={(e) => setNewLocType(e.target.value as LocationType)}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                      >
                        {LOCATION_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Visibility</label>
                      <select
                        value={newLocVisibility}
                        onChange={(e) => setNewLocVisibility(e.target.value as LocationVisibility)}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                      >
                        {LOCATION_VISIBILITY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {newLocType === 'custom' && (
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Custom Type Label
                      </label>
                      <input
                        type="text"
                        value={newLocCustomType}
                        onChange={(e) => setNewLocCustomType(e.target.value)}
                        placeholder="e.g. Harbor Pier, Sub-Vault"
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Parent Location (optional)
                    </label>
                    <select
                      value={newLocParentId}
                      onChange={(e) => setNewLocParentId(e.target.value)}
                      className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                    >
                      <option value="">None (Top-level)</option>
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name} ({formatLocationTypeLabel(loc)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Description (optional)
                    </label>
                    <textarea
                      value={newLocDesc}
                      onChange={(e) => setNewLocDesc(e.target.value)}
                      rows={2}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none resize-y"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Location Asset Image (optional — adds to Assets library)
                    </label>
                    {newLocAssetPreviewUrl ? (
                      <div className="p-2 bg-slate-950 border border-slate-800 rounded-lg flex items-center gap-3">
                        <img
                          src={newLocAssetPreviewUrl}
                          alt="New location asset preview"
                          referrerPolicy="no-referrer"
                          className="w-16 h-10 rounded object-cover border border-slate-800"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-slate-200 truncate">{newLocAssetFile?.name}</p>
                          <p className="text-[11px] text-slate-500">
                            Will register as a new Location Asset
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAttachNewAssetFile(null)}
                          className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                          title="Remove image"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-950 hover:bg-slate-900 border border-dashed border-slate-700 rounded-lg text-slate-400 hover:text-slate-200 cursor-pointer transition-colors">
                        <Upload className="w-3.5 h-3.5 text-amber-400" />
                        <span>Upload PNG, JPG, or WebP background image</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => handleAttachNewAssetFile(e.target.files?.[0] || null)}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </>
              ) : (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Select Existing Map Location
                  </label>
                  <select
                    value={existingPinLocationId}
                    onChange={(e) => setExistingPinLocationId(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                  >
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({formatLocationTypeLabel(loc)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setPendingPinPlacement(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingModal}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-lg font-semibold cursor-pointer"
                >
                  {isSubmittingModal ? 'Placing...' : 'Place Marker'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Location / Add Child Location Modal (Select from Location Assets OR Create New) */}
      {quickLocationModal.open && (() => {
        const activeParentObj = newLocParentId
          ? locations.find((l) => l.id === newLocParentId) || null
          : null;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
            <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {activeParentObj
                      ? `Add Child Location to ${activeParentObj.name}`
                      : 'Add Location'}
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Select from existing Location Assets or create a new location record.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setQuickLocationModal({ open: false, defaultParentLocationId: null })
                  }
                  className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form
                onSubmit={handleConfirmQuickLocation}
                className="p-5 space-y-3.5 text-xs overflow-y-auto flex-1"
              >
                {/* Segmented Mode Toggle */}
                <div className="flex p-0.5 bg-slate-950 border border-slate-800 rounded-lg gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQuickLocModeTab('asset');
                      setModalError(null);
                    }}
                    className={`flex-1 py-1.5 px-2.5 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                      quickLocModeTab === 'asset'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    From Location Assets ({bookBackgrounds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickLocModeTab('new');
                      setModalError(null);
                    }}
                    className={`flex-1 py-1.5 px-2.5 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                      quickLocModeTab === 'new'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Create New Location
                  </button>
                </div>

                {modalError && (
                  <div className="p-2.5 rounded-lg bg-red-950/80 border border-red-800 text-red-200">
                    {modalError}
                  </div>
                )}

                {/* Parent Location Selector */}
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Parent Location (optional)
                  </label>
                  <select
                    value={newLocParentId}
                    onChange={(e) => {
                      setNewLocParentId(e.target.value);
                      setSelectedLocationAssetId(null);
                      setModalError(null);
                    }}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                  >
                    <option value="">None (Top-level)</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({formatLocationTypeLabel(loc)})
                      </option>
                    ))}
                  </select>
                </div>

                {quickLocModeTab === 'asset' ? (
                  <div className="space-y-3">
                    <LocationAssetPicker
                      backgrounds={bookBackgrounds}
                      activeBook={activeBook}
                      allBookLocations={locations}
                      targetParentLocationId={newLocParentId || null}
                      targetParentName={activeParentObj?.name || 'top level'}
                      mode="assign_child"
                      selectedAssetId={selectedLocationAssetId}
                      onSelectAsset={(asset) => handleSelectAssetForDraft(asset)}
                      thumbnailUrls={bgThumbnailUrls}
                      maxHeightClass="max-h-64"
                    />

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Location Type
                        </label>
                        <select
                          value={newLocType}
                          onChange={(e) => setNewLocType(e.target.value as LocationType)}
                          className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                        >
                          {LOCATION_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Visibility</label>
                        <select
                          value={newLocVisibility}
                          onChange={(e) =>
                            setNewLocVisibility(e.target.value as LocationVisibility)
                          }
                          className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                        >
                          {LOCATION_VISIBILITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {newLocType === 'custom' && (
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Custom Type Label
                        </label>
                        <input
                          type="text"
                          value={newLocCustomType}
                          onChange={(e) => setNewLocCustomType(e.target.value)}
                          placeholder="e.g. Starship Deck, Courtyard, Archive"
                          className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Location Name</label>
                      <input
                        type="text"
                        autoFocus
                        value={newLocName}
                        onChange={(e) => setNewLocName(e.target.value)}
                        placeholder="e.g. Ground Floor, Library, East Courtyard"
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Location Type
                        </label>
                        <select
                          value={newLocType}
                          onChange={(e) => setNewLocType(e.target.value as LocationType)}
                          className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                        >
                          {LOCATION_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Visibility</label>
                        <select
                          value={newLocVisibility}
                          onChange={(e) =>
                            setNewLocVisibility(e.target.value as LocationVisibility)
                          }
                          className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                        >
                          {LOCATION_VISIBILITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {newLocType === 'custom' && (
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Custom Type Label
                        </label>
                        <input
                          type="text"
                          value={newLocCustomType}
                          onChange={(e) => setNewLocCustomType(e.target.value)}
                          placeholder="e.g. Starship Deck, Underground Tunnel"
                          className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Description (optional)
                      </label>
                      <textarea
                        value={newLocDesc}
                        onChange={(e) => setNewLocDesc(e.target.value)}
                        rows={2}
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none resize-y"
                      />
                    </div>

                    {/* Optional New Location Asset Upload */}
                    <div className="pt-2 border-t border-slate-800 space-y-2">
                      <label className="block text-[11px] font-medium text-slate-400">
                        Create New Location Asset (optional)
                      </label>
                      {newLocAssetPreviewUrl ? (
                        <div className="space-y-2.5 p-2.5 bg-slate-950 border border-slate-800 rounded-lg">
                          <div className="flex items-center gap-3">
                            <img
                              src={newLocAssetPreviewUrl}
                              alt="New location asset preview"
                              referrerPolicy="no-referrer"
                              className="w-20 h-12 rounded object-cover border border-slate-800 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs text-slate-200 font-medium truncate">
                                {newLocAssetFile?.name}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Will be saved to Assets and linked to this location
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleAttachNewAssetFile(null)}
                              className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                              title="Remove image"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-1">
                                Asset Category
                              </label>
                              <input
                                type="text"
                                value={newLocAssetCategory}
                                onChange={(e) => setNewLocAssetCategory(e.target.value)}
                                placeholder="e.g. Interior, Outdoors"
                                className="w-full px-2 py-1.5 bg-slate-900 border border-slate-700 rounded text-[11px] text-slate-100 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-1">
                                Environment
                              </label>
                              <select
                                value={newLocAssetEnvironment}
                                onChange={(e) =>
                                  setNewLocAssetEnvironment(
                                    e.target.value as SceneEnvironmentType
                                  )
                                }
                                className="w-full px-2 py-1.5 bg-slate-900 border border-slate-700 rounded text-[11px] text-slate-100 outline-none"
                              >
                                <option value="unknown">Unspecified</option>
                                <option value="indoor">Indoor</option>
                                <option value="outdoor">Outdoor</option>
                              </select>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <label className="flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-950 hover:bg-slate-900 border border-dashed border-slate-700 rounded-lg text-slate-400 hover:text-slate-200 cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5 text-amber-400" />
                          <span>Upload image to also create a Location Asset</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => handleAttachNewAssetFile(e.target.files?.[0] || null)}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() =>
                      setQuickLocationModal({ open: false, defaultParentLocationId: null })
                    }
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      isSubmittingModal ||
                      (quickLocModeTab === 'asset' && !selectedLocationAssetId)
                    }
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-lg font-semibold cursor-pointer"
                  >
                    {isSubmittingModal
                      ? 'Saving...'
                      : quickLocModeTab === 'asset'
                        ? activeParentObj
                          ? 'Add Selected Child'
                          : 'Add Selected Location'
                        : 'Create Location'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
