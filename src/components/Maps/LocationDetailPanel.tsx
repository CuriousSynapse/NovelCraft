import React, { useEffect, useMemo, useState } from 'react';
import {
  MapPin,
  Layers,
  Eye,
  EyeOff,
  FolderTree,
  Plus,
  Trash2,
  ArrowUpRight,
  Check,
  X,
  Unlink,
  Map as MapIcon,
  Image as ImageIcon,
  Route,
  Users,
  CalendarClock,
  Lock,
} from 'lucide-react';
import type {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  LocationType,
  LocationVisibility,
  MapConnectionDirection,
  MapConnectionRecord,
  MapLocationRecord,
  MapMarkerRecord,
  PlannedEventRecord,
  WorldMapRecord,
} from '../../types/vn';
import {
  LOCATION_TYPE_OPTIONS,
  LOCATION_VISIBILITY_OPTIONS,
  formatLocationTypeLabel,
  getChildLocations,
  getDescendantLocationIds,
  resolveLocationVisualAssetMeta,
} from '../../services/worldMapService';
import {
  PLAYER_MAP_CHARACTER_ID,
  isLocationVisibleToPlayer,
  type CharacterMapOccupancyItem,
} from '../../services/worldMapGameplayService';
import { resolveBackgroundOrganization } from '../../services/backgroundOrganizationService';
import { LocationAssetPicker } from './LocationAssetPicker';

interface LocationDetailPanelProps {
  activeBook?: BookRecord | null;
  location: MapLocationRecord;
  activeMarker: MapMarkerRecord | null;
  allBookMaps: WorldMapRecord[];
  allBookLocations: MapLocationRecord[];
  bookBackgrounds: BackgroundAsset[];
  bookCharacters?: CharacterAsset[];
  bgThumbnailUrls: Record<string, string>;
  mode: 'view' | 'edit';
  connections?: MapConnectionRecord[];
  occupants?: CharacterMapOccupancyItem[];
  upcomingEvents?: PlannedEventRecord[];
  isDiscovered?: boolean;
  onAddConnection?: (input: {
    fromLocationId: string;
    toLocationId: string;
    direction: MapConnectionDirection;
    label?: string;
    travelDescription?: string;
    travelConstraint?: string;
    isBlocked?: boolean;
    blockedReason?: string;
  }) => Promise<void>;
  onDeleteConnection?: (connectionId: string) => Promise<void>;
  onToggleConnectionBlocked?: (connection: MapConnectionRecord) => Promise<void>;
  onAssignCharacterPosition?: (characterId: string, locationId: string) => Promise<void>;
  onClearCharacterPosition?: (characterId: string) => Promise<void>;
  onToggleDiscovery?: (locationId: string, discovered: boolean) => Promise<void>;
  onUpdateLocation: (
    locationId: string,
    updates: Partial<
      Pick<
        MapLocationRecord,
        | 'name'
        | 'description'
        | 'parentLocationId'
        | 'locationType'
        | 'customLocationTypeLabel'
        | 'mapId'
        | 'visualAssetId'
        | 'visualAssetIds'
        | 'physicalLocationKey'
        | 'visibility'
      >
    >
  ) => Promise<void>;
  onUpdateMarkerLabel: (markerId: string, labelOverride: string) => Promise<void>;
  onRemoveMarkerOnly: (markerId: string) => Promise<void>;
  onDeleteLocation: (locationId: string) => Promise<void>;
  onNavigateToLocation: (locationId: string) => void;
  onOpenMap: (mapId: string, locationId?: string) => void;
  onCreateChildLocation: (parentLocationId: string) => void;
  onCreateMapForLocation: (locationId: string) => void;
  onClose: () => void;
}

export const LocationDetailPanel: React.FC<LocationDetailPanelProps> = ({
  activeBook,
  location,
  activeMarker,
  allBookMaps,
  allBookLocations,
  bookBackgrounds,
  bookCharacters = [],
  bgThumbnailUrls,
  mode,
  connections = [],
  occupants = [],
  upcomingEvents = [],
  isDiscovered = true,
  onAddConnection,
  onDeleteConnection,
  onToggleConnectionBlocked,
  onAssignCharacterPosition,
  onClearCharacterPosition,
  onToggleDiscovery,
  onUpdateLocation,
  onUpdateMarkerLabel,
  onRemoveMarkerOnly,
  onDeleteLocation,
  onNavigateToLocation,
  onOpenMap,
  onCreateChildLocation,
  onCreateMapForLocation,
  onClose,
}) => {
  const [name, setName] = useState(location.name);
  const [description, setDescription] = useState(location.description || '');
  const [locationType, setLocationType] = useState<LocationType>(location.locationType);
  const [connTargetId, setConnTargetId] = useState('');
  const [connDirection, setConnDirection] = useState<MapConnectionDirection>('bidirectional');
  const [connLabel, setConnLabel] = useState('');
  const [connDescription, setConnDescription] = useState('');
  const [connConstraint, setConnConstraint] = useState('');
  const [connError, setConnError] = useState<string | null>(null);
  const [isAddingConnection, setIsAddingConnection] = useState(false);
  const [assignCharId, setAssignCharId] = useState('');
  const [customTypeLabel, setCustomTypeLabel] = useState(location.customLocationTypeLabel || '');
  const [parentLocationId, setParentLocationId] = useState<string>(location.parentLocationId || '');
  const [mapId, setMapId] = useState<string>(location.mapId || '');
  const [visualAssetId, setVisualAssetId] = useState<string | null>(location.visualAssetId || null);
  const [visualAssetIds, setVisualAssetIds] = useState<string[]>(location.visualAssetIds || []);
  const [physicalLocationKey, setPhysicalLocationKey] = useState<string | null>(
    location.physicalLocationKey || null
  );
  const [showVisualAssetPicker, setShowVisualAssetPicker] = useState(false);
  const [visibility, setVisibility] = useState<LocationVisibility>(location.visibility);
  const [markerLabelOverride, setMarkerLabelOverride] = useState(
    activeMarker?.labelOverride || ''
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmDeleteLocation, setConfirmDeleteLocation] = useState(false);

  // Sync local form state when switching selected location/marker
  useEffect(() => {
    setName(location.name);
    setDescription(location.description || '');
    setLocationType(location.locationType);
    setCustomTypeLabel(location.customLocationTypeLabel || '');
    setParentLocationId(location.parentLocationId || '');
    setMapId(location.mapId || '');
    setVisualAssetId(location.visualAssetId || null);
    setVisualAssetIds(location.visualAssetIds || []);
    setPhysicalLocationKey(location.physicalLocationKey || null);
    setShowVisualAssetPicker(false);
    setVisibility(location.visibility);
    setMarkerLabelOverride(activeMarker?.labelOverride || '');
    setErrorMessage(null);
    setSaveMessage(null);
    setConfirmDeleteLocation(false);
  }, [location, activeMarker]);

  const bgById = useMemo(
    () => new Map(bookBackgrounds.map((bg) => [bg.id, bg])),
    [bookBackgrounds]
  );

  const resolvedLinkedAsset = useMemo(() => {
    const targetId = mode === 'edit' ? visualAssetId : location.visualAssetId;
    if (targetId && bgById.has(targetId)) {
      return bgById.get(targetId)!;
    }
    const fallbackIds = mode === 'edit' ? visualAssetIds : location.visualAssetIds || [];
    for (const id of fallbackIds) {
      if (bgById.has(id)) return bgById.get(id)!;
    }
    return null;
  }, [mode, visualAssetId, visualAssetIds, location.visualAssetId, location.visualAssetIds, bgById]);

  const resolvedLinkedAssetOrg = useMemo(
    () => (resolvedLinkedAsset ? resolveBackgroundOrganization(resolvedLinkedAsset) : null),
    [resolvedLinkedAsset]
  );

  // Cycle-safe parent candidates: exclude self and all descendants
  const validParentCandidates = useMemo(() => {
    const blocked = getDescendantLocationIds(location.id, allBookLocations);
    blocked.add(location.id);
    return allBookLocations
      .filter((loc) => !blocked.has(loc.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [location.id, allBookLocations]);

  const parentLocation = useMemo(
    () => allBookLocations.find((l) => l.id === location.parentLocationId) || null,
    [allBookLocations, location.parentLocationId]
  );

  const childLocations = useMemo(
    () =>
      getChildLocations(location.id, allBookLocations).sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
    [location.id, allBookLocations]
  );

  const linkedMap = useMemo(() => {
    if (location.mapId) {
      const found = allBookMaps.find((m) => m.id === location.mapId);
      if (found) return found;
    }
    return allBookMaps.find((m) => m.parentLocationId === location.id) || null;
  }, [location.id, location.mapId, allBookMaps]);

  const handleSelectVisualAsset = (asset: BackgroundAsset) => {
    const meta = resolveLocationVisualAssetMeta(asset, bookBackgrounds);
    setVisualAssetId(asset.id);
    setVisualAssetIds(meta.variantAssetIds);
    setPhysicalLocationKey(meta.physicalLocationKey);
    setShowVisualAssetPicker(false);
  };

  const handleUnlinkVisualAsset = () => {
    setVisualAssetId(null);
    setVisualAssetIds([]);
    setPhysicalLocationKey(null);
    setShowVisualAssetPicker(false);
  };

  const handleSave = async () => {
    setErrorMessage(null);
    setSaveMessage(null);
    if (!name.trim()) {
      setErrorMessage('Location name is required.');
      return;
    }
    setIsSaving(true);
    try {
      // Omit associatedSceneIds so any existing scene references stay intact untouched.
      await onUpdateLocation(location.id, {
        name: name.trim(),
        description: description.trim(),
        locationType,
        customLocationTypeLabel: locationType === 'custom' ? customTypeLabel.trim() : undefined,
        parentLocationId: parentLocationId || null,
        mapId: mapId || null,
        visualAssetId: visualAssetId || null,
        visualAssetIds: visualAssetId ? visualAssetIds : [],
        physicalLocationKey: visualAssetId ? physicalLocationKey : null,
        visibility,
      });
      if (activeMarker && markerLabelOverride.trim() !== (activeMarker.labelOverride || '')) {
        await onUpdateMarkerLabel(activeMarker.id, markerLabelOverride.trim());
      }
      setSaveMessage('Saved');
      setTimeout(() => setSaveMessage(null), 1800);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to save location changes.');
    } finally {
      setIsSaving(false);
    }
  };

  const visibilityMeta = LOCATION_VISIBILITY_OPTIONS.find((v) => v.value === location.visibility);
  const linkedAssetThumb = resolvedLinkedAsset ? bgThumbnailUrls[resolvedLinkedAsset.id] : null;
  const linkedVariantCount = (mode === 'edit' ? visualAssetIds : location.visualAssetIds || [])
    .filter((id) => bgById.has(id)).length;

  return (
    <aside className="w-full lg:w-[330px] shrink-0 bg-slate-900/95 border border-slate-800 rounded-xl flex flex-col max-h-[calc(100vh-180px)] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-amber-400 font-medium uppercase tracking-wider">
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{formatLocationTypeLabel(location)}</span>
          </div>
          <h3 className="text-sm font-semibold text-slate-100 truncate mt-0.5">{location.name}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          title="Close inspector"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {errorMessage && (
          <div className="p-2.5 rounded-lg bg-red-950/80 border border-red-800 text-red-200">
            {errorMessage}
          </div>
        )}

        {/* Quick Map Navigation Actions */}
        <div className="flex flex-wrap gap-2">
          {linkedMap ? (
            <button
              type="button"
              onClick={() => onOpenMap(linkedMap.id, location.id)}
              className="flex-1 px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 rounded-lg font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span className="truncate">Open {linkedMap.name}</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          ) : (
            mode === 'edit' && (
              <button
                type="button"
                onClick={() => onCreateMapForLocation(location.id)}
                className="flex-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5 text-amber-400" />
                <span>Add Interior / Child Map</span>
              </button>
            )
          )}
        </div>

        {/* VIEW MODE: Clean Editorial Readout */}
        {mode === 'view' ? (
          <div className="space-y-4">
            {/* Linked Visual Location Asset Preview */}
            {resolvedLinkedAsset && (
              <div className="space-y-1.5">
                <div className="aspect-video w-full rounded-lg overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
                  {linkedAssetThumb ? (
                    <img
                      src={linkedAssetThumb}
                      alt={resolvedLinkedAsset.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-6 h-6 text-slate-700" />
                  )}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  <span className="text-slate-200 font-medium">
                    {resolvedLinkedAssetOrg?.physicalLocation || resolvedLinkedAsset.name}
                  </span>
                  {resolvedLinkedAssetOrg?.category && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>{resolvedLinkedAssetOrg.category}</span>
                    </>
                  )}
                  {linkedVariantCount > 1 && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{linkedVariantCount} variants</span>
                    </>
                  )}
                </div>
              </div>
            )}

            <div>
              <p className="text-[11px] font-medium text-slate-500 mb-1">Description</p>
              <p className="text-slate-300 leading-relaxed whitespace-pre-wrap">
                {location.description || 'No description added yet.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800">
              <div>
                <p className="text-[11px] text-slate-500">Type</p>
                <p className="text-slate-200 font-medium mt-0.5">
                  {formatLocationTypeLabel(location)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Visibility</p>
                <p className="text-slate-200 font-medium mt-0.5 flex items-center gap-1">
                  {location.visibility === 'hidden_until_discovered' ? (
                    <EyeOff className="w-3 h-3 text-slate-400" />
                  ) : (
                    <Eye className="w-3 h-3 text-emerald-400" />
                  )}
                  <span>{visibilityMeta?.label || location.visibility}</span>
                </p>
              </div>
            </div>

            {parentLocation && (
              <div className="pt-2 border-t border-slate-800">
                <p className="text-[11px] font-medium text-slate-500 mb-1.5">Parent Location</p>
                <button
                  type="button"
                  onClick={() => onNavigateToLocation(parentLocation.id)}
                  className="w-full text-left px-2.5 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-200 flex items-center justify-between transition-colors cursor-pointer"
                >
                  <span className="truncate">{parentLocation.name}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>
              </div>
            )}

            {childLocations.length > 0 && (() => {
              const visibleChildren = childLocations.filter((c) =>
                isLocationVisibleToPlayer(c.id, allBookLocations, activeBook?.worldMapState)
              );
              if (visibleChildren.length === 0) return null;
              return (
                <div className="pt-2 border-t border-slate-800">
                  <p className="text-[11px] font-medium text-slate-500 mb-1.5">
                    Child Locations ({visibleChildren.length})
                  </p>
                  <div className="space-y-1">
                    {visibleChildren.map((child) => {
                      const childThumb = child.visualAssetId
                        ? bgThumbnailUrls[child.visualAssetId]
                        : null;
                      return (
                        <button
                          key={child.id}
                          type="button"
                          onClick={() => onNavigateToLocation(child.id)}
                          className="w-full text-left px-2 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-200 flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          {childThumb && (
                            <img
                              src={childThumb}
                              alt={child.name}
                              referrerPolicy="no-referrer"
                              className="w-8 h-5 rounded object-cover shrink-0 border border-slate-800"
                            />
                          )}
                          <span className="truncate flex-1">{child.name}</span>
                          <span className="text-[10px] text-slate-500 shrink-0">
                            {formatLocationTypeLabel(child)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Characters Physically Present (View Mode) */}
            {occupants.length > 0 && (
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Characters Here ({occupants.length})</span>
                </p>
                <div className="space-y-1">
                  {occupants.map((occ) => (
                    <div
                      key={occ.characterId}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                    >
                      <span className={occ.isPlayer ? 'text-emerald-300 font-semibold' : 'text-slate-200'}>
                        {occ.characterName}
                        {occ.isPlayer ? ' (You)' : ''}
                      </span>
                      {occ.rolledUpFromChild && (
                        <span className="text-[10px] text-slate-500 truncate max-w-[130px]">
                          in {occ.exactLocationName}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Visible Connected Routes (View Mode) */}
            {(() => {
              const visibleRoutes = connections.filter((c) => {
                const isFrom = c.fromLocationId === location.id;
                const isTo = c.toLocationId === location.id;
                if (!isFrom && !isTo) return false;
                const otherId = isFrom ? c.toLocationId : c.fromLocationId;
                return isLocationVisibleToPlayer(otherId, allBookLocations, activeBook?.worldMapState);
              });
              if (visibleRoutes.length === 0) return null;
              return (
                <div className="pt-2 border-t border-slate-800 space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                    <Route className="w-3.5 h-3.5 text-amber-400" />
                    <span>Connected Routes ({visibleRoutes.length})</span>
                  </p>
                  <div className="space-y-1">
                    {visibleRoutes.map((conn) => {
                      const isOutgoing = conn.fromLocationId === location.id;
                      const otherId = isOutgoing ? conn.toLocationId : conn.fromLocationId;
                      const otherLoc = allBookLocations.find((l) => l.id === otherId);
                      return (
                        <button
                          key={conn.id}
                          type="button"
                          onClick={() => otherLoc && onNavigateToLocation(otherLoc.id)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                            conn.isBlocked
                              ? 'bg-rose-950/20 border-rose-900/50 text-rose-200'
                              : 'bg-slate-950 hover:bg-slate-800 border-slate-800 text-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate font-medium">
                              {conn.direction === 'bidirectional'
                                ? '↔ '
                                : isOutgoing
                                  ? '→ '
                                  : '← '}
                              {otherLoc?.name || 'Unknown'}
                            </span>
                            {conn.isBlocked && (
                              <Lock className="w-3 h-3 text-rose-400 shrink-0" />
                            )}
                          </div>
                          {(conn.label || conn.travelDescription) && (
                            <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                              {conn.label || conn.travelDescription}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Upcoming Planned Events (View Mode) */}
            {upcomingEvents.length > 0 && (
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Upcoming Planned Events ({upcomingEvents.length})</span>
                </p>
                <div className="space-y-1">
                  {upcomingEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25"
                    >
                      <p className="text-amber-200 font-medium truncate">{ev.title}</p>
                      <p className="text-[10px] text-amber-300/75 mt-0.5">
                        {ev.date || 'Scheduled'}
                        {ev.startTime ? ` · ${ev.startTime}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* EDIT MODE: Full Location & Marker Inspector */
          <div className="space-y-3.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Location Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                placeholder="e.g. Harbor District, North Wing, Study"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Description
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none resize-y"
                placeholder="Geographic notes, atmosphere, or architectural details..."
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Location Type
                </label>
                <select
                  value={locationType}
                  onChange={(e) => setLocationType(e.target.value as LocationType)}
                  className="w-full px-2 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                >
                  {LOCATION_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Visibility
                </label>
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as LocationVisibility)}
                  className="w-full px-2 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                >
                  {LOCATION_VISIBILITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {locationType === 'custom' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Custom Type Label
                </label>
                <input
                  type="text"
                  value={customTypeLabel}
                  onChange={(e) => setCustomTypeLabel(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                  placeholder="e.g. Airship Dock, Sublevel, Courtyard"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Parent Location
              </label>
              <select
                value={parentLocationId}
                onChange={(e) => setParentLocationId(e.target.value)}
                className="w-full px-2 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
              >
                <option value="">None (Top-level location)</option>
                {validParentCandidates.map((cand) => (
                  <option key={cand.id} value={cand.id}>
                    {cand.name} ({formatLocationTypeLabel(cand)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Associated Interior / Detail Map
              </label>
              <select
                value={mapId}
                onChange={(e) => setMapId(e.target.value)}
                className="w-full px-2 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
              >
                <option value="">None (No dedicated map image)</option>
                {allBookMaps.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Linked Visual Location Asset (BackgroundAsset reference) */}
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                  <span>Visual Location Asset</span>
                </label>
                {bookBackgrounds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowVisualAssetPicker((v) => !v)}
                    className="text-[11px] text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
                  >
                    {showVisualAssetPicker
                      ? 'Close Picker'
                      : resolvedLinkedAsset
                        ? 'Change'
                        : 'Link Asset'}
                  </button>
                )}
              </div>

              {resolvedLinkedAsset ? (
                <div className="p-2 bg-slate-950 border border-slate-800 rounded-lg flex items-center gap-2.5">
                  <div className="w-14 h-9 rounded overflow-hidden bg-slate-900 border border-slate-800 shrink-0 flex items-center justify-center">
                    {linkedAssetThumb ? (
                      <img
                        src={linkedAssetThumb}
                        alt={resolvedLinkedAsset.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-slate-600" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-slate-200 truncate">
                      {resolvedLinkedAssetOrg?.physicalLocation || resolvedLinkedAsset.name}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {resolvedLinkedAssetOrg?.category || 'Location Asset'}
                      {linkedVariantCount > 1 ? ` · ${linkedVariantCount} variants` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleUnlinkVisualAsset}
                    className="p-1 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded transition-colors cursor-pointer"
                    title="Unlink visual asset (keeps asset in library)"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  {bookBackgrounds.length > 0
                    ? 'No visual Location Asset linked yet.'
                    : 'No Location Assets in this book library yet.'}
                </p>
              )}

              {showVisualAssetPicker && bookBackgrounds.length > 0 && (
                <div className="pt-1">
                  <LocationAssetPicker
                    backgrounds={bookBackgrounds}
                    activeBook={activeBook}
                    allBookLocations={allBookLocations}
                    mode="link_visual"
                    selectedAssetId={visualAssetId}
                    onSelectAsset={(asset) => handleSelectVisualAsset(asset)}
                    thumbnailUrls={bgThumbnailUrls}
                    maxHeightClass="max-h-52"
                  />
                </div>
              )}
            </div>

            {/* Marker-Specific Settings (when a marker on the active map is selected) */}
            {activeMarker && (
              <div className="pt-3 border-t border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400">
                    Current Map Marker
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    ({activeMarker.x.toFixed(3)}, {activeMarker.y.toFixed(3)})
                  </span>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Marker Label Override (optional)
                  </label>
                  <input
                    type="text"
                    value={markerLabelOverride}
                    onChange={(e) => setMarkerLabelOverride(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-lg text-slate-100 outline-none"
                    placeholder={location.name}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveMarkerOnly(activeMarker.id)}
                  className="w-full px-2.5 py-1.5 bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5 text-slate-400" />
                  <span>Remove Pin from Map (Keep Location)</span>
                </button>
              </div>
            )}

            {/* Save Button */}
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="w-full py-2 px-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              {saveMessage ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>{saveMessage}</span>
                </>
              ) : (
                <span>{isSaving ? 'Saving...' : 'Save Location Changes'}</span>
              )}
            </button>

            {/* Child Locations Section */}
            <div className="pt-3 border-t border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
                  <FolderTree className="w-3.5 h-3.5 text-slate-500" />
                  <span>Child Locations ({childLocations.length})</span>
                </span>
                <button
                  type="button"
                  onClick={() => onCreateChildLocation(location.id)}
                  className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Child</span>
                </button>
              </div>
              {childLocations.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No nested child locations yet. Select from existing Location Assets or create a
                  new child location.
                </p>
              ) : (
                <div className="space-y-1">
                  {childLocations.map((child) => {
                    const childThumb = child.visualAssetId
                      ? bgThumbnailUrls[child.visualAssetId]
                      : null;
                    return (
                      <button
                        key={child.id}
                        type="button"
                        onClick={() => onNavigateToLocation(child.id)}
                        className="w-full text-left px-2 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-200 flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        {childThumb && (
                          <img
                            src={childThumb}
                            alt={child.name}
                            referrerPolicy="no-referrer"
                            className="w-8 h-5 rounded object-cover shrink-0 border border-slate-800"
                          />
                        )}
                        <span className="truncate flex-1">{child.name}</span>
                        <span className="text-[10px] text-slate-500 shrink-0">
                          {formatLocationTypeLabel(child)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Discovery Status Toggle (when location is hidden_until_discovered) */}
            {location.visibility === 'hidden_until_discovered' && onToggleDiscovery && (
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                    {isDiscovered ? (
                      <Eye className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                    )}
                    <span>Discovery: {isDiscovered ? 'Discovered' : 'Hidden'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleDiscovery(location.id, !isDiscovered)}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-amber-300 cursor-pointer"
                  >
                    {isDiscovered ? 'Reset to Hidden' : 'Mark Discovered'}
                  </button>
                </div>
              </div>
            )}

            {/* Connected Locations & Travel Routes */}
            {onAddConnection && (
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                    <Route className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      Connected Routes (
                      {
                        connections.filter(
                          (c) => c.fromLocationId === location.id || c.toLocationId === location.id
                        ).length
                      }
                      )
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingConnection((v) => !v);
                      setConnError(null);
                    }}
                    className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{isAddingConnection ? 'Cancel' : 'Connect'}</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500">
                  Parent &amp; child locations connect automatically via hierarchy. Add explicit routes
                  for hallways, bridges, doors, or regional paths.
                </p>

                {isAddingConnection && (
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
                    <select
                      value={connTargetId}
                      onChange={(e) => setConnTargetId(e.target.value)}
                      className="w-full h-8 px-2 rounded bg-slate-900 border border-slate-700 text-xs text-slate-200 outline-none"
                    >
                      <option value="">Select destination location...</option>
                      {allBookLocations
                        .filter((l) => l.id !== location.id)
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                    </select>
                    <select
                      value={connDirection}
                      onChange={(e) => setConnDirection(e.target.value as MapConnectionDirection)}
                      className="w-full h-8 px-2 rounded bg-slate-900 border border-slate-700 text-xs text-slate-200 outline-none"
                    >
                      <option value="bidirectional">Two-way (Bidirectional)</option>
                      <option value="one_way">One-way ({location.name} → Destination)</option>
                    </select>
                    <input
                      type="text"
                      value={connLabel}
                      onChange={(e) => setConnLabel(e.target.value)}
                      placeholder="Route label (optional, e.g. Stone Bridge)"
                      className="w-full h-8 px-2 rounded bg-slate-900 border border-slate-700 text-xs text-slate-200 outline-none"
                    />
                    <input
                      type="text"
                      value={connDescription}
                      onChange={(e) => setConnDescription(e.target.value)}
                      placeholder="Travel description (optional)"
                      className="w-full h-8 px-2 rounded bg-slate-900 border border-slate-700 text-xs text-slate-200 outline-none"
                    />
                    <input
                      type="text"
                      value={connConstraint}
                      onChange={(e) => setConnConstraint(e.target.value)}
                      placeholder="Constraint / note (optional, e.g. Locked after curfew)"
                      className="w-full h-8 px-2 rounded bg-slate-900 border border-slate-700 text-xs text-slate-200 outline-none"
                    />
                    {connError && <p className="text-[11px] text-rose-400">{connError}</p>}
                    <button
                      type="button"
                      onClick={async () => {
                        setConnError(null);
                        if (!connTargetId) {
                          setConnError('Select a destination location.');
                          return;
                        }
                        try {
                          await onAddConnection({
                            fromLocationId: location.id,
                            toLocationId: connTargetId,
                            direction: connDirection,
                            label: connLabel.trim() || undefined,
                            travelDescription: connDescription.trim() || undefined,
                            travelConstraint: connConstraint.trim() || undefined,
                          });
                          setConnTargetId('');
                          setConnLabel('');
                          setConnDescription('');
                          setConnConstraint('');
                          setIsAddingConnection(false);
                        } catch (err: any) {
                          setConnError(err?.message || 'Could not add connection.');
                        }
                      }}
                      className="w-full h-8 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      Save Route Connection
                    </button>
                  </div>
                )}

                <div className="space-y-1">
                  {connections
                    .filter(
                      (c) => c.fromLocationId === location.id || c.toLocationId === location.id
                    )
                    .map((conn) => {
                      const isOutgoing = conn.fromLocationId === location.id;
                      const otherId = isOutgoing ? conn.toLocationId : conn.fromLocationId;
                      const otherLoc = allBookLocations.find((l) => l.id === otherId);
                      return (
                        <div
                          key={conn.id}
                          className="p-2 rounded-lg bg-slate-950 border border-slate-800 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => otherLoc && onNavigateToLocation(otherLoc.id)}
                              className="text-left text-xs text-slate-200 hover:text-amber-300 truncate flex-1 cursor-pointer"
                            >
                              {conn.direction === 'bidirectional'
                                ? '↔ '
                                : isOutgoing
                                ? '→ '
                                : '← '}
                              {otherLoc?.name || otherId}
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              {onToggleConnectionBlocked && (
                                <button
                                  type="button"
                                  onClick={() => onToggleConnectionBlocked(conn)}
                                  title={conn.isBlocked ? 'Unblock route' : 'Mark route blocked'}
                                  className={`p-1 rounded cursor-pointer ${
                                    conn.isBlocked
                                      ? 'text-rose-400 bg-rose-950/60'
                                      : 'text-slate-500 hover:text-slate-200'
                                  }`}
                                >
                                  <Lock className="w-3 h-3" />
                                </button>
                              )}
                              {onDeleteConnection && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteConnection(conn.id)}
                                  title="Delete connection"
                                  className="p-1 text-slate-500 hover:text-rose-400 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                          {(conn.label || conn.travelConstraint || conn.isBlocked) && (
                            <div className="text-[10px] text-slate-400 truncate">
                              {[
                                conn.isBlocked ? 'Blocked' : null,
                                conn.label,
                                conn.travelConstraint,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Character Physical Positions */}
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Characters Here ({occupants.length})</span>
                </span>
              </div>
              {occupants.length > 0 && (
                <div className="space-y-1">
                  {occupants.map((occ) => (
                    <div
                      key={occ.characterId}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
                    >
                      <span className={occ.isPlayer ? 'text-emerald-300 font-medium' : 'text-slate-200'}>
                        {occ.characterName}
                        {occ.rolledUpFromChild ? ` (${occ.exactLocationName})` : ''}
                      </span>
                      {onClearCharacterPosition && !occ.rolledUpFromChild && (
                        <button
                          type="button"
                          onClick={() => onClearCharacterPosition(occ.characterId)}
                          className="text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Clear character map position"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {onAssignCharacterPosition && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={assignCharId}
                    onChange={(e) => setAssignCharId(e.target.value)}
                    className="flex-1 h-8 px-2 rounded bg-slate-950 border border-slate-800 text-xs text-slate-200 outline-none"
                  >
                    <option value="">Place character here...</option>
                    <option value={PLAYER_MAP_CHARACTER_ID}>Protagonist (Player)</option>
                    {bookCharacters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!assignCharId}
                    onClick={async () => {
                      if (!assignCharId) return;
                      await onAssignCharacterPosition(assignCharId, location.id);
                      setAssignCharId('');
                    }}
                    className="h-8 px-2.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-amber-300 cursor-pointer"
                  >
                    Place
                  </button>
                </div>
              )}
            </div>

            {/* Upcoming Planned Events at this Location */}
            {upcomingEvents.length > 0 && (
              <div className="pt-3 border-t border-slate-800 space-y-1.5">
                <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Upcoming Planned Events ({upcomingEvents.length})</span>
                </span>
                <div className="space-y-1">
                  {upcomingEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-2 rounded-lg bg-slate-950 border border-amber-500/25 text-xs"
                    >
                      <div className="font-medium text-amber-200">{ev.title}</div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {ev.date}
                        {ev.startTime ? ` · ${ev.startTime}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Delete Independent Location */}
            <div className="pt-3 border-t border-slate-800">
              {!confirmDeleteLocation ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteLocation(true)}
                  className="w-full px-2.5 py-1.5 text-red-400 hover:bg-red-950/60 border border-red-900/50 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Location Record</span>
                </button>
              ) : (
                <div className="p-2.5 rounded-lg bg-red-950/60 border border-red-800 space-y-2">
                  <p className="text-[11px] text-red-200 leading-relaxed">
                    Delete &ldquo;{location.name}&rdquo;? Its map markers will be removed. Child
                    locations will be re-parented safely, and linked Location Assets or maps will
                    not be deleted.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onDeleteLocation(location.id)}
                      className="flex-1 py-1.5 bg-red-600 hover:bg-red-500 text-white font-semibold rounded-lg cursor-pointer"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteLocation(false)}
                      className="flex-1 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
