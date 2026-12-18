import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  MousePointer2,
  MapPinPlus,
  Move,
  EyeOff,
  Layers,
} from 'lucide-react';
import type {
  LocationType,
  MapConnectionRecord,
  PlannedEventRecord,
  WorldMapRecord,
} from '../../types/vn';
import {
  clampNormalizedCoord,
  imagePixelsToNormalized,
  normalizedToImagePixels,
  type ResolvedMapMarker,
} from '../../services/worldMapService';
import type { CharacterMapOccupancyItem } from '../../services/worldMapGameplayService';

interface InteractiveMapCanvasProps {
  map: WorldMapRecord;
  imageUrl: string | null;
  markers: ResolvedMapMarker[];
  mode: 'view' | 'edit';
  selectedMarkerId: string | null;
  selectedLocationId: string | null;
  isPlacingMarker: boolean;
  onTogglePlacingMarker: (active: boolean) => void;
  onSelectMarker: (markerId: string, locationId: string) => void;
  onClearSelection: () => void;
  onRequestPlaceMarker: (coords: { x: number; y: number }) => void;
  onMoveMarker: (markerId: string, coords: { x: number; y: number }) => Promise<void> | void;
  onOpenChildMap: (childMapId: string, locationId: string) => void;
  /** Optional explicit connections to draw between pinned markers on this map */
  connections?: MapConnectionRecord[];
  /** Optional ordered location IDs forming an active/previewed travel route */
  highlightedRouteLocationIds?: string[];
  /** Optional current physical MapLocationRecord.id (or ancestor pinned on this map) */
  currentLocationId?: string | null;
  /** Optional character occupancy per pinned location ID on this map */
  characterOccupancyByLocation?: Record<string, CharacterMapOccupancyItem[]>;
  /** Optional avatar/portrait URLs keyed by characterId (or '__player__') */
  characterThumbnailUrls?: Record<string, string>;
  /** Optional upcoming planned events keyed by pinned location ID */
  plannedEventsByLocation?: Record<string, PlannedEventRecord[]>;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 5;

function getMarkerPalette(locationType: LocationType): {
  fill: string;
  stroke: string;
  text: string;
} {
  switch (locationType) {
    case 'world':
    case 'continent':
    case 'country':
      return { fill: '#d97706', stroke: '#fde68a', text: '#fef3c7' };
    case 'region':
      return { fill: '#0284c7', stroke: '#bae6fd', text: '#e0f2fe' };
    case 'city':
    case 'village':
      return { fill: '#059669', stroke: '#a7f3d0', text: '#d1fae5' };
    case 'outdoor':
      return { fill: '#16a34a', stroke: '#bbf7d0', text: '#dcfce7' };
    case 'building':
      return { fill: '#7c3aed', stroke: '#ddd6fe', text: '#ede9fe' };
    case 'floor':
      return { fill: '#4f46e5', stroke: '#c7d2fe', text: '#e0e7ff' };
    case 'room':
      return { fill: '#e11d48', stroke: '#fecdd3', text: '#ffe4e6' };
    case 'custom':
    default:
      return { fill: '#475569', stroke: '#cbd5e1', text: '#f1f5f9' };
  }
}

function renderMarkerGlyph(locationType: LocationType, r: number) {
  switch (locationType) {
    case 'world':
    case 'continent':
    case 'country':
      // 4-point compass star
      return (
        <polygon
          points={`0,${-r} ${r * 0.35},${-r * 0.35} ${r},0 ${r * 0.35},${r * 0.35} 0,${r} ${-r * 0.35},${r * 0.35} ${-r},0 ${-r * 0.35},${-r * 0.35}`}
        />
      );
    case 'region':
      // Diamond
      return <polygon points={`0,${-r} ${r},0 0,${r} ${-r},0`} />;
    case 'outdoor':
      // Triangle peak
      return <polygon points={`0,${-r} ${r * 0.95},${r * 0.8} ${-r * 0.95},${r * 0.8}`} />;
    case 'building':
      // Architectural square
      return <rect x={-r * 0.8} y={-r * 0.8} width={r * 1.6} height={r * 1.6} rx={r * 0.25} />;
    case 'floor':
      // Isometric stacked diamond/slab
      return <polygon points={`0,${-r * 0.75} ${r},${-r * 0.15} 0,${r * 0.75} ${-r},${-r * 0.15}`} />;
    case 'room':
      // Compact chamfered room node
      return <rect x={-r * 0.75} y={-r * 0.65} width={r * 1.5} height={r * 1.3} rx={r * 0.4} />;
    case 'custom':
      // Hexagon
      return (
        <polygon
          points={`${0},${-r} ${r * 0.86},${-r * 0.5} ${r * 0.86},${r * 0.5} ${0},${r} ${-r * 0.86},${r * 0.5} ${-r * 0.86},${-r * 0.5}`}
        />
      );
    case 'city':
    case 'village':
    default:
      return <circle cx={0} cy={0} r={r * 0.85} />;
  }
}

export const InteractiveMapCanvas: React.FC<InteractiveMapCanvasProps> = ({
  map,
  imageUrl,
  markers,
  mode,
  selectedMarkerId,
  selectedLocationId,
  isPlacingMarker,
  onTogglePlacingMarker,
  onSelectMarker,
  onClearSelection,
  onRequestPlaceMarker,
  onMoveMarker,
  onOpenChildMap,
  connections = [],
  highlightedRouteLocationIds = [],
  currentLocationId = null,
  characterOccupancyByLocation = {},
  characterThumbnailUrls = {},
  plannedEventsByLocation = {},
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const imgW = map.width > 0 ? map.width : 1600;
  const imgH = map.height > 0 ? map.height : 900;

  // Viewport transform expressed in original image pixel units (center + zoom)
  const [zoom, setZoom] = useState<number>(1);
  const [center, setCenter] = useState<{ x: number; y: number }>({ x: imgW / 2, y: imgH / 2 });
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number } | null>(null);

  // Panning state
  const panStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startCenterX: number;
    startCenterY: number;
    moved: boolean;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  // Marker drag state (in Edit mode)
  const dragStateRef = useRef<{
    markerId: string;
    locationId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<{ markerId: string; x: number; y: number } | null>(
    null
  );

  // Reset camera cleanly when switching maps
  useEffect(() => {
    setZoom(1);
    setCenter({ x: imgW / 2, y: imgH / 2 });
    setDragPreview(null);
    panStateRef.current = null;
    dragStateRef.current = null;
  }, [map.id, imgW, imgH]);

  const viewBox = useMemo(() => {
    const vbW = imgW / zoom;
    const vbH = imgH / zoom;
    const vbX = center.x - vbW / 2;
    const vbY = center.y - vbH / 2;
    return { vbX, vbY, vbW, vbH };
  }, [imgW, imgH, zoom, center]);

  /**
   * Projects screen client coordinates onto exact original map image pixel coordinates
   * using SVG's own inverse screen CTM — guaranteed exact under any zoom, pan, or resize.
   */
  const clientToImagePoint = useCallback(
    (clientX: number, clientY: number): { px: number; py: number } | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const ctm = svg.getScreenCTM();
      if (!ctm) return null;
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const svgPt = pt.matrixTransform(ctm.inverse());
      return { px: svgPt.x, py: svgPt.y };
    },
    []
  );

  const handleResetView = useCallback(() => {
    setZoom(1);
    setCenter({ x: imgW / 2, y: imgH / 2 });
  }, [imgW, imgH]);

  const handleZoomBy = useCallback((factor: number) => {
    setZoom((prev) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((prev * factor).toFixed(3)))));
  }, []);

  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const imagePt = clientToImagePoint(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      setZoom((prevZoom) => {
        const nextZoom = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, Number((prevZoom * factor).toFixed(3)))
        );
        if (imagePt && nextZoom !== prevZoom) {
          const ratio = prevZoom / nextZoom;
          setCenter((prevCenter) => ({
            x: imagePt.px - (imagePt.px - prevCenter.x) * ratio,
            y: imagePt.py - (imagePt.py - prevCenter.y) * ratio,
          }));
        }
        return nextZoom;
      });
    },
    [clientToImagePoint]
  );

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    // Ignore if initiated on a marker (marker handler calls stopPropagation)
    if (mode === 'edit' && (isPlacingMarker || e.shiftKey)) {
      const pt = clientToImagePoint(e.clientX, e.clientY);
      if (!pt) return;
      // Only place pins within the image bounds
      if (pt.px >= 0 && pt.px <= imgW && pt.py >= 0 && pt.py <= imgH) {
        const norm = imagePixelsToNormalized(pt.px, pt.py, imgW, imgH);
        onRequestPlaceMarker(norm);
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    panStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCenterX: center.x,
      startCenterY: center.y,
      moved: false,
    };
    setIsPanning(true);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = clientToImagePoint(e.clientX, e.clientY);
    if (pt) {
      if (pt.px >= 0 && pt.px <= imgW && pt.py >= 0 && pt.py <= imgH) {
        setCursorNorm(imagePixelsToNormalized(pt.px, pt.py, imgW, imgH));
      } else {
        setCursorNorm(null);
      }
    }

    // Active marker drag (Edit mode)
    if (dragStateRef.current && pt) {
      const dx = Math.abs(e.clientX - dragStateRef.current.startClientX);
      const dy = Math.abs(e.clientY - dragStateRef.current.startClientY);
      if (dx > 3 || dy > 3) {
        dragStateRef.current.moved = true;
      }
      if (dragStateRef.current.moved) {
        const norm = imagePixelsToNormalized(pt.px, pt.py, imgW, imgH);
        setDragPreview({
          markerId: dragStateRef.current.markerId,
          x: clampNormalizedCoord(norm.x),
          y: clampNormalizedCoord(norm.y),
        });
      }
      return;
    }

    // Active canvas pan
    if (panStateRef.current?.active && svgRef.current) {
      const dxScreen = e.clientX - panStateRef.current.startClientX;
      const dyScreen = e.clientY - panStateRef.current.startClientY;
      if (Math.abs(dxScreen) > 3 || Math.abs(dyScreen) > 3) {
        panStateRef.current.moved = true;
      }
      const ctm = svgRef.current.getScreenCTM();
      if (ctm && ctm.a !== 0 && ctm.d !== 0) {
        const dxSvg = dxScreen / ctm.a;
        const dySvg = dyScreen / ctm.d;
        setCenter({
          x: panStateRef.current.startCenterX - dxSvg,
          y: panStateRef.current.startCenterY - dySvg,
        });
      }
    }
  };

  const handleCanvasPointerUp = async (e: React.PointerEvent<SVGSVGElement>) => {
    // Finish marker drag
    if (dragStateRef.current) {
      const drag = dragStateRef.current;
      dragStateRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (drag.moved) {
        const pt = clientToImagePoint(e.clientX, e.clientY);
        if (pt) {
          const norm = imagePixelsToNormalized(pt.px, pt.py, imgW, imgH);
          setDragPreview(null);
          await onMoveMarker(drag.markerId, norm);
        } else {
          setDragPreview(null);
        }
      } else {
        setDragPreview(null);
        onSelectMarker(drag.markerId, drag.locationId);
      }
      return;
    }

    // Finish pan
    if (panStateRef.current?.active) {
      const wasMoved = panStateRef.current.moved;
      panStateRef.current = null;
      setIsPanning(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (!wasMoved) {
        onClearSelection();
      }
    }
  };

  const handleMarkerPointerDown = (
    e: React.PointerEvent<SVGGElement>,
    resolved: ResolvedMapMarker
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    if (mode !== 'edit' || isPlacingMarker) {
      onSelectMarker(resolved.marker.id, resolved.location.id);
      return;
    }

    svgRef.current?.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      markerId: resolved.marker.id,
      locationId: resolved.location.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
    onSelectMarker(resolved.marker.id, resolved.location.id);
  };

  // Scale marker radii cleanly relative to image base size & current zoom
  const baseUnit = Math.max(imgW, imgH) / 100;
  const markerRadius = Math.max(5, Math.min(26, (baseUnit * 0.95) / Math.pow(zoom, 0.72)));
  const labelFontSize = Math.max(7, Math.min(24, (baseUnit * 0.85) / Math.pow(zoom, 0.72)));
  const strokeUnit = Math.max(1, markerRadius * 0.16);

  return (
    <div className="relative flex flex-col w-full h-full min-h-[460px] bg-slate-950 rounded-xl border border-slate-800 overflow-hidden select-none">
      {/* Top Canvas Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-900/90 border-b border-slate-800">
        <div className="flex items-center gap-1.5">
          {mode === 'edit' ? (
            <>
              <button
                type="button"
                onClick={() => onTogglePlacingMarker(false)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  !isPlacingMarker
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:text-slate-100'
                }`}
                title="Select and drag markers to reposition them"
              >
                <MousePointer2 className="w-3.5 h-3.5" />
                <span>Select / Move</span>
              </button>
              <button
                type="button"
                onClick={() => onTogglePlacingMarker(!isPlacingMarker)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isPlacingMarker
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:text-slate-100'
                }`}
                title="Click anywhere on the map to place a location marker (or Shift+Click)"
              >
                <MapPinPlus className="w-3.5 h-3.5" />
                <span>Place Marker</span>
              </button>
              <span className="hidden xl:inline text-[11px] text-slate-400 pl-2">
                {isPlacingMarker
                  ? 'Click on the map to place a marker'
                  : 'Drag markers to reposition · Shift+Click to add'}
              </span>
            </>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Move className="w-3.5 h-3.5 text-slate-500" />
              <span>Drag to pan · Scroll to zoom · Click a marker to inspect</span>
            </div>
          )}
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => handleZoomBy(1 / 1.25)}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors cursor-pointer"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="px-2 text-[11px] font-mono tabular-nums text-slate-300 min-w-[46px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => handleZoomBy(1.25)}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors cursor-pointer"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors cursor-pointer border-l border-slate-800"
            title="Reset zoom and center map"
            aria-label="Fit map to view"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Interactive SVG Viewport */}
      <div className="relative flex-1 w-full h-full min-h-[420px] bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:20px_20px] bg-slate-950">
        <svg
          ref={svgRef}
          viewBox={`${viewBox.vbX} ${viewBox.vbY} ${viewBox.vbW} ${viewBox.vbH}`}
          preserveAspectRatio="xMidYMid meet"
          onWheel={handleWheel}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          onPointerLeave={() => setCursorNorm(null)}
          className={`w-full h-full block touch-none ${
            mode === 'edit' && isPlacingMarker
              ? 'cursor-crosshair'
              : isPanning
              ? 'cursor-grabbing'
              : 'cursor-grab'
          }`}
        >
          <defs>
            <filter id="nc-map-marker-shadow" x="-50%" y="-50%" width="200%" height="200%">
              <feDropShadow dx="0" dy="1.5" stdDeviation="2" floodColor="#020617" floodOpacity="0.75" />
            </filter>
            <marker
              id="nc-route-arrow"
              viewBox="0 0 10 10"
              refX="7"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#94a3b8" />
            </marker>
            <marker
              id="nc-route-arrow-active"
              viewBox="0 0 10 10"
              refX="7"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#fbbf24" />
            </marker>
          </defs>

          {/* Subtle map boundary frame */}
          <rect
            x={0}
            y={0}
            width={imgW}
            height={imgH}
            fill="#0f172a"
            stroke="#334155"
            strokeWidth={Math.max(1, strokeUnit)}
          />

          {/* Uploaded Map Background Image */}
          {imageUrl ? (
            <image
              href={imageUrl}
              x={0}
              y={0}
              width={imgW}
              height={imgH}
              preserveAspectRatio="none"
            />
          ) : (
            <g>
              <text
                x={imgW / 2}
                y={imgH / 2}
                textAnchor="middle"
                fill="#64748b"
                fontSize={Math.max(14, imgW / 40)}
                fontFamily="sans-serif"
              >
                Loading map image...
              </text>
            </g>
          )}

          {/* Route & Connection Lines Layer (only connecting currently visible markers on this map) */}
          {(() => {
            const markerPosByLocId = new Map<string, { px: number; py: number }>();
            for (const item of markers) {
              const isDraggingThis = dragPreview?.markerId === item.marker.id;
              const normX = isDraggingThis ? dragPreview.x : item.marker.x;
              const normY = isDraggingThis ? dragPreview.y : item.marker.y;
              if (!markerPosByLocId.has(item.location.id)) {
                markerPosByLocId.set(
                  item.location.id,
                  normalizedToImagePixels(normX, normY, imgW, imgH)
                );
              }
            }

            // Build highlighted route edges set for clean styling
            const highlightedPairs: Array<{ from: string; to: string }> = [];
            for (let i = 0; i < highlightedRouteLocationIds.length - 1; i++) {
              highlightedPairs.push({
                from: highlightedRouteLocationIds[i],
                to: highlightedRouteLocationIds[i + 1],
              });
            }

            return (
              <g pointerEvents="none">
                {connections.map((conn) => {
                  const p1 = markerPosByLocId.get(conn.fromLocationId);
                  const p2 = markerPosByLocId.get(conn.toLocationId);
                  if (!p1 || !p2) return null;
                  return (
                    <line
                      key={conn.id}
                      x1={p1.px}
                      y1={p1.py}
                      x2={p2.px}
                      y2={p2.py}
                      stroke={conn.isBlocked ? 'rgba(244, 63, 94, 0.7)' : 'rgba(226, 232, 240, 0.45)'}
                      strokeWidth={strokeUnit * 1.15}
                      strokeDasharray={
                        conn.isBlocked
                          ? `${strokeUnit * 2.5} ${strokeUnit * 2}`
                          : `${strokeUnit * 3.5} ${strokeUnit * 2}`
                      }
                      markerEnd={conn.direction === 'one_way' ? 'url(#nc-route-arrow)' : undefined}
                    />
                  );
                })}

                {highlightedPairs.map((pair, idx) => {
                  const p1 = markerPosByLocId.get(pair.from);
                  const p2 = markerPosByLocId.get(pair.to);
                  if (!p1 || !p2) return null;
                  return (
                    <g key={`hl_${pair.from}_${pair.to}_${idx}`}>
                      <line
                        x1={p1.px}
                        y1={p1.py}
                        x2={p2.px}
                        y2={p2.py}
                        stroke="rgba(251, 191, 36, 0.32)"
                        strokeWidth={strokeUnit * 3.4}
                        strokeLinecap="round"
                      />
                      <line
                        x1={p1.px}
                        y1={p1.py}
                        x2={p2.px}
                        y2={p2.py}
                        stroke="#fbbf24"
                        strokeWidth={strokeUnit * 1.5}
                        strokeLinecap="round"
                        markerEnd="url(#nc-route-arrow-active)"
                      />
                    </g>
                  );
                })}
              </g>
            );
          })()}

          {/* Normalized Location Markers */}
          {markers.map((item) => {
            const isDraggingThis = dragPreview?.markerId === item.marker.id;
            const normX = isDraggingThis ? dragPreview.x : item.marker.x;
            const normY = isDraggingThis ? dragPreview.y : item.marker.y;
            const { px, py } = normalizedToImagePixels(normX, normY, imgW, imgH);
            const isSelected =
              selectedMarkerId === item.marker.id || selectedLocationId === item.location.id;
            const isCurrentHere = currentLocationId === item.location.id;
            const isOnHighlightedRoute = highlightedRouteLocationIds.includes(item.location.id);
            const occupants = characterOccupancyByLocation[item.location.id] || [];
            const upcomingEvents = plannedEventsByLocation[item.location.id] || [];
            const palette = getMarkerPalette(item.location.locationType);
            const approxLabelWidth =
              Math.max(item.displayLabel.length * labelFontSize * 0.56, labelFontSize * 3) +
              labelFontSize * 1.1;
            const labelHeight = labelFontSize * 1.6;
            const labelYOffset = markerRadius + labelFontSize * 0.45;
            const avatarRadius = markerRadius * 0.62;
            const visibleOccupants = occupants.slice(0, 3);
            const extraOccupants = Math.max(0, occupants.length - visibleOccupants.length);

            return (
              <g
                key={item.marker.id}
                transform={`translate(${px}, ${py})`}
                onPointerDown={(e) => handleMarkerPointerDown(e, item)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (item.childMapId) {
                    onOpenChildMap(item.childMapId, item.location.id);
                  }
                }}
                className={mode === 'edit' && !isPlacingMarker ? 'cursor-move' : 'cursor-pointer'}
                opacity={item.isHiddenToPlayers ? 0.78 : 1}
              >
                {/* Current Physical Location Authority Ring */}
                {isCurrentHere && (
                  <circle
                    cx={0}
                    cy={0}
                    r={markerRadius * 1.9}
                    fill="rgba(16, 185, 129, 0.16)"
                    stroke="#34d399"
                    strokeWidth={strokeUnit * 1.3}
                  />
                )}

                {/* Highlighted Route Waypoint Ring */}
                {isOnHighlightedRoute && !isSelected && !isCurrentHere && (
                  <circle
                    cx={0}
                    cy={0}
                    r={markerRadius * 1.5}
                    fill="rgba(251, 191, 36, 0.14)"
                    stroke="#fbbf24"
                    strokeWidth={strokeUnit * 0.95}
                  />
                )}

                {/* Selected outer focus ring */}
                {isSelected && (
                  <circle
                    cx={0}
                    cy={0}
                    r={markerRadius * 1.65}
                    fill="rgba(245, 158, 11, 0.18)"
                    stroke="#f59e0b"
                    strokeWidth={strokeUnit * 1.15}
                  />
                )}

                {/* Hidden-until-discovered dashed outer ring (Edit mode only) */}
                {item.isHiddenToPlayers && (
                  <circle
                    cx={0}
                    cy={0}
                    r={markerRadius * 1.35}
                    fill="none"
                    stroke="#94a3b8"
                    strokeWidth={strokeUnit * 0.9}
                    strokeDasharray={`${strokeUnit * 2} ${strokeUnit * 1.6}`}
                  />
                )}

                {/* Main Marker Glyph */}
                <g
                  fill={palette.fill}
                  stroke={isCurrentHere ? '#6ee7b7' : isSelected ? '#fbbf24' : palette.stroke}
                  strokeWidth={isSelected || isCurrentHere ? strokeUnit * 1.3 : strokeUnit}
                  filter="url(#nc-map-marker-shadow)"
                >
                  {renderMarkerGlyph(item.location.locationType, markerRadius)}
                </g>

                {/* Center dot for crisp precision */}
                <circle cx={0} cy={0} r={markerRadius * 0.22} fill="#f8fafc" />

                {/* Child-map indicator badge (top-right corner) */}
                {item.childMapId && (
                  <g transform={`translate(${markerRadius * 0.8}, ${-markerRadius * 0.8})`}>
                    <circle
                      cx={0}
                      cy={0}
                      r={markerRadius * 0.42}
                      fill="#0f172a"
                      stroke="#f59e0b"
                      strokeWidth={strokeUnit * 0.75}
                    />
                    <circle cx={0} cy={0} r={markerRadius * 0.16} fill="#fbbf24" />
                  </g>
                )}

                {/* Upcoming Planned Events indicator badge (bottom-right corner) */}
                {upcomingEvents.length > 0 && (
                  <g transform={`translate(${markerRadius * 0.85}, ${markerRadius * 0.72})`}>
                    <circle
                      cx={0}
                      cy={0}
                      r={markerRadius * 0.44}
                      fill="#78350f"
                      stroke="#fbbf24"
                      strokeWidth={strokeUnit * 0.75}
                    />
                    <text
                      x={0}
                      y={markerRadius * 0.16}
                      textAnchor="middle"
                      fill="#fef3c7"
                      fontSize={markerRadius * 0.5}
                      fontWeight={700}
                      fontFamily="system-ui, sans-serif"
                    >
                      {upcomingEvents.length > 9 ? '9+' : upcomingEvents.length}
                    </text>
                  </g>
                )}

                {/* Character Presence Avatars (positioned cleanly above marker) */}
                {visibleOccupants.length > 0 && (
                  <g
                    transform={`translate(${
                      -((visibleOccupants.length + (extraOccupants > 0 ? 1 : 0) - 1) * avatarRadius * 1.35) / 2
                    }, ${-markerRadius * 1.75})`}
                  >
                    {visibleOccupants.map((occ, occIdx) => {
                      const cx = occIdx * avatarRadius * 1.35;
                      const thumb = characterThumbnailUrls[occ.characterId];
                      const clipId = `nc_occ_${item.marker.id}_${occIdx}`;
                      const initials = occ.characterName
                        .split(/\s+/)
                        .map((w) => w[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase();
                      return (
                        <g key={occ.characterId} transform={`translate(${cx}, 0)`}>
                          {thumb && (
                            <clipPath id={clipId}>
                              <circle cx={0} cy={0} r={avatarRadius} />
                            </clipPath>
                          )}
                          <circle
                            cx={0}
                            cy={0}
                            r={avatarRadius}
                            fill={occ.isPlayer ? '#065f46' : '#1e293b'}
                            stroke={occ.isPlayer ? '#34d399' : '#e2e8f0'}
                            strokeWidth={strokeUnit * 0.9}
                            filter="url(#nc-map-marker-shadow)"
                          />
                          {thumb ? (
                            <image
                              href={thumb}
                              x={-avatarRadius}
                              y={-avatarRadius}
                              width={avatarRadius * 2}
                              height={avatarRadius * 2}
                              preserveAspectRatio="xMidYMin slice"
                              clipPath={`url(#${clipId})`}
                            />
                          ) : (
                            <text
                              x={0}
                              y={avatarRadius * 0.35}
                              textAnchor="middle"
                              fill="#f8fafc"
                              fontSize={avatarRadius * 0.85}
                              fontWeight={700}
                              fontFamily="system-ui, sans-serif"
                            >
                              {initials}
                            </text>
                          )}
                        </g>
                      );
                    })}
                    {extraOccupants > 0 && (
                      <g transform={`translate(${visibleOccupants.length * avatarRadius * 1.35}, 0)`}>
                        <circle
                          cx={0}
                          cy={0}
                          r={avatarRadius}
                          fill="#0f172a"
                          stroke="#94a3b8"
                          strokeWidth={strokeUnit * 0.8}
                        />
                        <text
                          x={0}
                          y={avatarRadius * 0.34}
                          textAnchor="middle"
                          fill="#e2e8f0"
                          fontSize={avatarRadius * 0.78}
                          fontWeight={700}
                          fontFamily="system-ui, sans-serif"
                        >
                          +{extraOccupants}
                        </text>
                      </g>
                    )}
                  </g>
                )}

                {/* Readable Label Backing & Text */}
                <g transform={`translate(0, ${labelYOffset})`}>
                  <rect
                    x={-approxLabelWidth / 2}
                    y={0}
                    width={approxLabelWidth}
                    height={labelHeight}
                    rx={labelHeight * 0.25}
                    fill={
                      isCurrentHere
                        ? 'rgba(6, 78, 59, 0.94)'
                        : isSelected
                        ? 'rgba(15, 23, 42, 0.94)'
                        : 'rgba(2, 6, 23, 0.84)'
                    }
                    stroke={
                      isCurrentHere
                        ? '#34d399'
                        : isSelected
                        ? '#f59e0b'
                        : 'rgba(148, 163, 184, 0.35)'
                    }
                    strokeWidth={strokeUnit * 0.65}
                  />
                  <text
                    x={0}
                    y={labelHeight * 0.68}
                    textAnchor="middle"
                    fill={isCurrentHere ? '#d1fae5' : isSelected ? '#fde68a' : '#f1f5f9'}
                    fontSize={labelFontSize}
                    fontWeight={isSelected || isCurrentHere ? 600 : 500}
                    fontFamily="system-ui, -apple-system, sans-serif"
                  >
                    {item.displayLabel}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>

        {/* Bottom-left Compact Telemetry HUD */}
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 px-2.5 py-1.5 rounded-lg bg-slate-950/85 border border-slate-800 text-[11px] font-mono tabular-nums text-slate-400">
          <span>
            {imgW} × {imgH}
          </span>
          <span className="text-slate-700">|</span>
          <span>
            {markers.length} {markers.length === 1 ? 'marker' : 'markers'}
          </span>
          {cursorNorm && (
            <>
              <span className="text-slate-700">|</span>
              <span className="text-slate-300">
                X {cursorNorm.x.toFixed(3)} · Y {cursorNorm.y.toFixed(3)}
              </span>
            </>
          )}
        </div>

        {/* Bottom-right Legend Hint */}
        <div className="pointer-events-none absolute bottom-3 right-3 hidden sm:flex items-center gap-3 px-2.5 py-1.5 rounded-lg bg-slate-950/85 border border-slate-800 text-[11px] text-slate-400">
          <span className="flex items-center gap-1">
            <Layers className="w-3 h-3 text-amber-400" />
            <span>Double-click linked marker to enter child map</span>
          </span>
          {mode === 'edit' && (
            <span className="flex items-center gap-1 text-slate-500">
              <EyeOff className="w-3 h-3" />
              <span>Dashed = hidden in View</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
