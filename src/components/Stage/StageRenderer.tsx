import React, { useState, useEffect, useRef } from 'react';
import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  InteractionAsset,
  SceneCharacterPlacement,
  SceneEnvironmentType,
  StoryPlayVisualSettings,
  LightingMood,
} from '../../types/vn';
import {
  computeDynamicOutdoorLighting,
  resolveSceneEnvironment,
} from '../../services/storyVisualEnvironmentService';
import { assetRepository } from '../../services/storage/assetRepository';
import { resolveCharacterAsset } from '../../services/assetMatcher';
import {
  DEFAULT_OUTFIT_SENTINEL,
  getBookCharacterAgeState,
  resolveCharacterSpriteForStage,
  ResolvedCharacterSprite,
} from '../../services/characterAgeService';
import {
  detectSceneOutfitContext,
  shouldIgnoreLegacyStaleOutfit,
} from '../../services/characterOutfitService';
import {
  classifyLocationIndoorOutdoor,
  resolveBookSeason,
  resolveSeasonalOutfitAndOuterwear,
} from '../../services/seasonalOutfitService';
import type { StageRenderSnapshot } from '../../services/beatSceneSyncService';
import { FallbackBackground } from '../common/FallbackBackground';
import { FallbackSprite } from '../common/FallbackSprite';
import {
  getCharacterStageLayout,
  resolveCanvasCoordinates,
  clampStageCoordinate,
  clampStageScale,
} from '../../services/stagePositioning';

export { getCharacterStageLayout };

export interface InteractionRenderStatus {
  interactionId: string | null;
  interactionType: 'character_sprite' | 'full_scene' | null;
  status: 'rendered' | 'loading' | 'failed' | 'none';
  reason?: string;
}

interface StageRendererProps {
  background?: BackgroundAsset | null;
  backgroundId?: string;
  locationName?: string;
  locationDescription?: string;
  characters: SceneCharacterPlacement[];
  allCharacters: CharacterAsset[];
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  lighting?: LightingMood;
  interactiveSelect?: (charIndex: number) => void;
  selectedCharIndex?: number | null;
  aspectRatioClass?: string;
  showGrid?: boolean;
  editable?: boolean;
  onUpdateCharacterPlacement?: (
    charIndex: number,
    updates: Partial<SceneCharacterPlacement>
  ) => void;
  onInteractionEnd?: () => void;
  onDeselect?: () => void;
  onInitializeBackground?: () => void;
  onInitializeCharacter?: (placement: SceneCharacterPlacement) => void;
  activeInteractionRender?: {
    interaction: InteractionAsset;
    isSpeaking?: boolean;
  } | null;
  sceneEnvironment?: SceneEnvironmentType;
  timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  visualSettings?: StoryPlayVisualSettings;
  onRenderSnapshotChange?: (snapshot: StageRenderSnapshot) => void;
  onInteractionRenderStatusChange?: (status: InteractionRenderStatus) => void;
}

type ActiveInteraction =
  | {
      mode: 'move';
      charIndex: number;
      startClientX: number;
      startClientY: number;
      startX: number;
      startY: number;
      stageWidth: number;
      stageHeight: number;
      didMove: boolean;
    }
  | {
      mode: 'resize';
      charIndex: number;
      centerX: number;
      centerY: number;
      startDist: number;
      startScale: number;
      didResize: boolean;
    };

export const StageRenderer: React.FC<StageRendererProps> = ({
  background,
  backgroundId,
  locationName,
  locationDescription,
  characters,
  allCharacters,
  activeBook,
  allBooks,
  lighting = 'day',
  interactiveSelect,
  selectedCharIndex,
  aspectRatioClass = 'aspect-[16/9]',
  showGrid = false,
  editable = false,
  onUpdateCharacterPlacement,
  onInteractionEnd,
  onDeselect,
  onInitializeBackground,
  onInitializeCharacter,
  activeInteractionRender = null,
  sceneEnvironment,
  timeOfDay,
  visualSettings,
  onRenderSnapshotChange,
  onInteractionRenderStatusChange,
}) => {
  const [bgState, setBgState] = useState<{
    blobId: string | null;
    url: string | null;
    failed: boolean;
  }>({ blobId: null, url: null, failed: false });
  const [interactionState, setInteractionState] = useState<{
    blobId: string | null;
    url: string | null;
    failed: boolean;
  }>({ blobId: null, url: null, failed: false });
  const [interactionImgDecodeError, setInteractionImgDecodeError] = useState<boolean>(false);
  const [spriteUrls, setSpriteUrls] = useState<Record<string, string>>({});
  const [failedSpriteNotes, setFailedSpriteNotes] = useState<string[]>([]);
  const [activeInteractionIndex, setActiveInteractionIndex] = useState<number | null>(null);
  const [liveHudText, setLiveHudText] = useState<string | null>(null);

  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const interactionRef = useRef<ActiveInteraction | null>(null);
  const suppressNextBackgroundClickRef = useRef(false);

  const onUpdateRef = useRef(onUpdateCharacterPlacement);
  onUpdateRef.current = onUpdateCharacterPlacement;
  const onInteractionEndRef = useRef(onInteractionEnd);
  onInteractionEndRef.current = onInteractionEnd;
  const onRenderSnapshotRef = useRef(onRenderSnapshotChange);
  onRenderSnapshotRef.current = onRenderSnapshotChange;
  const onInteractionRenderStatusRef = useRef(onInteractionRenderStatusChange);
  onInteractionRenderStatusRef.current = onInteractionRenderStatusChange;
  const lastSnapshotSignatureRef = useRef<string>('');
  const lastInteractionStatusSigRef = useRef<string>('');

  const bgUrl =
    background?.blobId && bgState.blobId === background.blobId ? bgState.url : null;
  const interactionUrl =
    activeInteractionRender?.interaction?.blobId &&
    interactionState.blobId === activeInteractionRender.interaction.blobId
      ? interactionState.url
      : null;

  // Load background image URL without flashing stale previous-location background
  useEffect(() => {
    let isMounted = true;
    const targetBlobId = background?.blobId || null;
    if (targetBlobId) {
      setBgState((prev) =>
        prev.blobId === targetBlobId ? prev : { blobId: targetBlobId, url: null, failed: false }
      );
      assetRepository
        .getBlobUrl(targetBlobId)
        .then((url) => {
          if (isMounted) {
            setBgState({
              blobId: targetBlobId,
              url: url || null,
              failed: !url,
            });
          }
        })
        .catch(() => {
          if (isMounted) {
            setBgState({ blobId: targetBlobId, url: null, failed: true });
          }
        });
    } else {
      setBgState((prev) =>
        prev.blobId === null && prev.url === null && !prev.failed
          ? prev
          : { blobId: null, url: null, failed: false }
      );
    }
    return () => {
      isMounted = false;
    };
  }, [background?.blobId]);

  // Load active interaction asset image URL (Type A or Type B) without flashing prior interaction
  useEffect(() => {
    let isMounted = true;
    setInteractionImgDecodeError(false);
    const blobId = activeInteractionRender?.interaction?.blobId || null;
    if (blobId) {
      setInteractionState((prev) =>
        prev.blobId === blobId ? prev : { blobId, url: null, failed: false }
      );
      assetRepository
        .getBlobUrl(blobId)
        .then((url) => {
          if (!isMounted) return;
          if (!url) {
            setInteractionState({ blobId, url: null, failed: true });
            return;
          }
          setInteractionState({ blobId, url, failed: false });
          if (typeof Image !== 'undefined') {
            const probe = new Image();
            probe.onerror = () => {
              if (isMounted) setInteractionImgDecodeError(true);
            };
            probe.onload = () => {
              if (isMounted) setInteractionImgDecodeError(false);
            };
            probe.src = url;
          }
        })
        .catch(() => {
          if (isMounted) {
            setInteractionState({ blobId, url: null, failed: true });
          }
        });
    } else {
      setInteractionState((prev) =>
        prev.blobId === null && prev.url === null && !prev.failed
          ? prev
          : { blobId: null, url: null, failed: false }
      );
    }
    return () => {
      isMounted = false;
    };
  }, [activeInteractionRender?.interaction?.blobId]);

  // Stable string key of character placements + book-specific age/appearance state
  const characterKey = (characters || [])
    .map((c) => `${c.characterId}_${c.characterName || ''}_${c.expression}_${c.outfitId || ''}`)
    .join('|');

  const stageSeasonInfo = resolveBookSeason({ book: activeBook });
  const stageLocationEnv = classifyLocationIndoorOutdoor({
    background,
    sceneEnvironment,
    locationName,
    locationDescription,
    backgroundId: background?.id || backgroundId,
  });

  const ageStateKey = `${activeBook?.id || 'global'}:${stageSeasonInfo.season || 'none'}:${stageLocationEnv.environment}:${(characters || [])
    .map((c) => {
      const charDef = resolveCharacterAsset(c.characterId, c.characterName, allCharacters);
      if (!charDef) return `${c.characterId}:missing`;
      const bookState = getBookCharacterAgeState(activeBook, charDef, allBooks);
      return `${charDef.id}:${bookState.ageStatus}:${bookState.currentAge ?? 'na'}:${bookState.currentAppearanceAge ?? 'na'}:${bookState.activeAppearanceId || ''}:${bookState.activeOutfitId || ''}:${bookState.outfitState?.source || ''}:${bookState.ageProgressionPolicy}`;
    })
    .join('|')}`;

  const stageOutfitSignals = detectSceneOutfitContext({
    backgroundId: background?.id || backgroundId,
    locationName: locationName || background?.name,
    locationDescription,
    timeOfDay:
      activeBook?.timeEngine?.timeOfDay || activeBook?.storyTimeline?.currentTimeOfDay,
    weekday: activeBook?.timeEngine?.currentWeekday,
  });

  const resolvePlacementSeasonalAndSprite = (
    charDef: CharacterAsset | null | undefined,
    charPlacement: SceneCharacterPlacement
  ) => {
    if (!charDef) {
      return {
        seasonal: null,
        resolved: resolveCharacterSpriteForStage(
          charDef,
          charPlacement.expression,
          charPlacement.outfitId,
          { book: activeBook, allBooks }
        ),
      };
    }

    const bookState = getBookCharacterAgeState(activeBook, charDef, allBooks);
    const ignoreLegacyStale = shouldIgnoreLegacyStaleOutfit(
      charDef,
      activeBook,
      stageOutfitSignals,
      allBooks
    );

    let currentOutfitId: string | undefined;
    let currentOutfitSource: BookRecord['characterAgeStates'] extends infer _
      ? typeof bookState.outfitState extends infer O
        ? O extends { source: infer S }
          ? S
          : undefined
        : undefined
      : undefined;

    if (charPlacement.outfitId && charPlacement.outfitId !== DEFAULT_OUTFIT_SENTINEL) {
      currentOutfitId = charPlacement.outfitId;
      if (bookState.activeOutfitId === charPlacement.outfitId && bookState.outfitState?.source) {
        currentOutfitSource = bookState.outfitState.source;
      } else {
        currentOutfitSource = 'contextual';
      }
    } else if (
      charPlacement.outfitId !== DEFAULT_OUTFIT_SENTINEL &&
      !ignoreLegacyStale &&
      bookState.activeOutfitId
    ) {
      currentOutfitId = bookState.activeOutfitId;
      currentOutfitSource = bookState.outfitState?.source || 'contextual';
    } else {
      currentOutfitId = undefined;
      currentOutfitSource = 'default';
    }

    const seasonal = resolveSeasonalOutfitAndOuterwear({
      character: charDef,
      activeBook,
      allBooks,
      season: stageSeasonInfo.season,
      locationEnvironment: stageLocationEnv.environment,
      currentOutfitId,
      currentOutfitSource,
    });

    const effectiveOutfitReq = seasonal.effectiveOutfitId ?? DEFAULT_OUTFIT_SENTINEL;
    const resolved: ResolvedCharacterSprite = resolveCharacterSpriteForStage(
      charDef,
      charPlacement.expression,
      effectiveOutfitReq,
      { book: activeBook, allBooks }
    );

    return { seasonal, resolved };
  };

  // Load character sprite URLs and optional winter outdoor outerwear overlay URLs
  useEffect(() => {
    let isMounted = true;
    const loadSprites = async () => {
      const urls: Record<string, string> = {};
      const failed: string[] = [];
      for (const charPlacement of characters) {
        const charDef = resolveCharacterAsset(
          charPlacement.characterId,
          charPlacement.characterName,
          allCharacters
        );
        if (!charDef) continue;

        const { seasonal, resolved } = resolvePlacementSeasonalAndSprite(charDef, charPlacement);

        if (resolved.status === 'resolved' && resolved.imageBlobId) {
          try {
            const url = await assetRepository.getBlobUrl(resolved.imageBlobId);
            if (url) {
              const key = `${charPlacement.characterId}_${charPlacement.expression}_${resolved.outfitUsed || ''}_${resolved.displayAppearanceAge ?? ''}_${resolved.displayAppearanceVariantId || ''}`;
              urls[key] = url;
            } else {
              failed.push(
                `Missing sprite blob "${resolved.imageBlobId}" for ${charDef.name} (${resolved.expressionUsed || charPlacement.expression}).`
              );
            }
          } catch {
            failed.push(
              `Failed to load sprite blob "${resolved.imageBlobId}" for ${charDef.name}.`
            );
          }
        }

        // Load optional layered winter outdoor outerwear blobs (ONLY active in winter + outdoor)
        if (seasonal?.winterOuterwear.active) {
          const { jacketBlobId, scarfBlobId } = seasonal.winterOuterwear;
          if (jacketBlobId) {
            try {
              const jacketUrl = await assetRepository.getBlobUrl(jacketBlobId);
              if (jacketUrl) {
                urls[`outerwear_jacket_${jacketBlobId}`] = jacketUrl;
              }
            } catch {
              // Optional overlay — never break base sprite
            }
          }
          if (scarfBlobId) {
            try {
              const scarfUrl = await assetRepository.getBlobUrl(scarfBlobId);
              if (scarfUrl) {
                urls[`outerwear_scarf_${scarfBlobId}`] = scarfUrl;
              }
            } catch {
              // Optional overlay — never break base sprite
            }
          }
        }
      }
      if (isMounted) {
        setSpriteUrls((prev) => {
          const prevKeys = Object.keys(prev);
          const newKeys = Object.keys(urls);
          if (prevKeys.length === newKeys.length && newKeys.every((k) => prev[k] === urls[k])) {
            return prev;
          }
          return urls;
        });
        setFailedSpriteNotes((prev) =>
          prev.length === failed.length && prev.every((v, i) => v === failed[i]) ? prev : failed
        );
      }
    };

    loadSprites();
    return () => {
      isMounted = false;
    };
  }, [
    characterKey,
    ageStateKey,
    allCharacters,
    activeBook,
    allBooks,
    background?.id,
    background?.environment,
    backgroundId,
    locationName,
    sceneEnvironment,
    stageSeasonInfo.season,
    stageLocationEnv.environment,
  ]);

  // Window-level pointer move/up listeners:
  // - Move ONLY updates { x, y } canvas coordinates (scale is untouched)
  // - Resize ONLY updates { scale } uniformly around sprite center (x, y are untouched)
  useEffect(() => {
    if (!editable) return;

    const handlePointerMove = (e: PointerEvent) => {
      const active = interactionRef.current;
      if (!active) return;

      if (active.mode === 'move') {
        const dx = e.clientX - active.startClientX;
        const dy = e.clientY - active.startClientY;
        if (!active.didMove && Math.hypot(dx, dy) < 2) {
          return;
        }
        active.didMove = true;
        suppressNextBackgroundClickRef.current = true;

        const nextX = clampStageCoordinate(active.startX + (dx / active.stageWidth) * 100);
        const nextY = clampStageCoordinate(active.startY + (dy / active.stageHeight) * 100);

        onUpdateRef.current?.(active.charIndex, {
          position: 'custom',
          coordinateVersion: 2,
          x: nextX,
          y: nextY,
        });
        setLiveHudText(`X: ${nextX.toFixed(0)}% · Y: ${nextY.toFixed(0)}%`);
      } else if (active.mode === 'resize') {
        const currentDist = Math.hypot(e.clientX - active.centerX, e.clientY - active.centerY);
        const ratio = currentDist / active.startDist;
        const nextScale = clampStageScale(active.startScale * ratio);
        active.didResize = true;
        suppressNextBackgroundClickRef.current = true;

        onUpdateRef.current?.(active.charIndex, {
          scale: nextScale,
        });
        setLiveHudText(`Scale: ${Math.round(nextScale * 100)}%`);
      }
    };

    const finishInteraction = () => {
      const active = interactionRef.current;
      if (!active) return;
      const shouldCommit =
        (active.mode === 'move' && active.didMove) ||
        (active.mode === 'resize' && active.didResize);

      interactionRef.current = null;
      setActiveInteractionIndex(null);
      setLiveHudText(null);

      if (shouldCommit) {
        onInteractionEndRef.current?.();
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishInteraction);
    window.addEventListener('pointercancel', finishInteraction);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishInteraction);
      window.removeEventListener('pointercancel', finishInteraction);
    };
  }, [editable]);

  const handleSpritePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    index: number,
    placement: SceneCharacterPlacement
  ) => {
    if (!editable || e.button !== 0) return;
    if ((e.target as HTMLElement)?.closest('[data-resize-handle="true"]')) {
      return;
    }

    e.stopPropagation();
    e.preventDefault();
    interactiveSelect?.(index);

    const stageEl = stageContainerRef.current;
    if (!stageEl) return;

    const stageRect = stageEl.getBoundingClientRect();
    const { x: startX, y: startY } = resolveCanvasCoordinates(placement);

    interactionRef.current = {
      mode: 'move',
      charIndex: index,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX,
      startY,
      stageWidth: Math.max(100, stageRect.width),
      stageHeight: Math.max(100, stageRect.height),
      didMove: false,
    };
    setActiveInteractionIndex(index);
  };

  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    index: number,
    placement: SceneCharacterPlacement
  ) => {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    interactiveSelect?.(index);

    const slotEl = slotRefs.current[index];
    if (!slotEl) return;

    const rect = slotEl.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const startDist = Math.max(16, Math.hypot(e.clientX - centerX, e.clientY - centerY));

    interactionRef.current = {
      mode: 'resize',
      charIndex: index,
      centerX,
      centerY,
      startDist,
      startScale: clampStageScale(placement.scale ?? 1.0),
      didResize: false,
    };
    setActiveInteractionIndex(index);
  };

  const isFullSceneInteractionMode =
    activeInteractionRender?.interaction.type === 'full_scene';
  const isFullSceneInteractionActive = Boolean(
    isFullSceneInteractionMode && interactionUrl
  );

  // Emit render-verification snapshot whenever visible background, cast, or asset state updates
  useEffect(() => {
    if (!onRenderSnapshotRef.current) return;
    const backgroundStatus: StageRenderSnapshot['backgroundStatus'] = isFullSceneInteractionMode
      ? interactionUrl
        ? 'full_scene_interaction'
        : 'loading'
      : background?.blobId
      ? bgUrl
        ? 'image'
        : bgState.failed
        ? 'fallback_placeholder'
        : 'loading'
      : 'fallback_placeholder';

    const renderedCharsSnapshot: StageRenderSnapshot['renderedCharacters'] =
      isFullSceneInteractionMode
        ? []
        : (characters || []).map((placement) => {
            const charDef = resolveCharacterAsset(
              placement.characterId,
              placement.characterName,
              allCharacters
            );
            const { seasonal, resolved: resolvedAgeInfo } = resolvePlacementSeasonalAndSprite(
              charDef,
              placement
            );
            const scale = clampStageScale(placement.scale ?? 1.0);
            const stageLayout = getCharacterStageLayout(placement, scale);
            const spriteKey = `${placement.characterId}_${placement.expression}_${resolvedAgeInfo.outfitUsed || ''}_${resolvedAgeInfo.displayAppearanceAge ?? ''}_${resolvedAgeInfo.displayAppearanceVariantId || ''}`;
            const hasSpriteUrl = Boolean(charDef && spriteUrls[spriteKey] && resolvedAgeInfo.status === 'resolved');
            return {
              characterId: placement.characterId,
              characterName: charDef?.name || placement.characterName || placement.characterId,
              expression: resolvedAgeInfo.expressionUsed || placement.expression,
              x: stageLayout.x,
              y: stageLayout.y,
              isSpeaking: Boolean(placement.isSpeaking),
              spriteStatus: hasSpriteUrl ? 'resolved' : 'silhouette',
              outfitId: resolvedAgeInfo.outfitUsed,
              outfitSource: seasonal?.effectiveSource,
              season: stageSeasonInfo.season,
              locationEnvironment: stageLocationEnv.environment,
              winterOuterwear: seasonal
                ? {
                    active: seasonal.winterOuterwear.active,
                    jacket: Boolean(seasonal.winterOuterwear.jacketBlobId),
                    scarf: Boolean(seasonal.winterOuterwear.scarfBlobId),
                  }
                : undefined,
            };
          });

    const failedAssets: string[] = [...failedSpriteNotes];
    if (background?.blobId && bgState.failed) {
      failedAssets.push(`Background blob "${background.blobId}" failed to load.`);
    }
    if (
      activeInteractionRender?.interaction?.blobId &&
      (interactionState.failed || interactionImgDecodeError)
    ) {
      failedAssets.push(
        `Interaction blob "${activeInteractionRender.interaction.blobId}" failed to load.`
      );
    }

    const snapshot: StageRenderSnapshot = {
      backgroundId: background?.id || backgroundId || null,
      backgroundStatus,
      renderedCharacters: renderedCharsSnapshot,
      failedAssets,
    };
    const sig = JSON.stringify(snapshot);
    if (lastSnapshotSignatureRef.current !== sig) {
      lastSnapshotSignatureRef.current = sig;
      onRenderSnapshotRef.current(snapshot);
    }
  }, [
    background?.id,
    background?.blobId,
    background?.environment,
    backgroundId,
    bgUrl,
    bgState.failed,
    interactionUrl,
    interactionState.failed,
    interactionImgDecodeError,
    isFullSceneInteractionMode,
    activeInteractionRender?.interaction?.blobId,
    characters,
    allCharacters,
    activeBook,
    allBooks,
    spriteUrls,
    failedSpriteNotes,
    sceneEnvironment,
    stageSeasonInfo.season,
    stageLocationEnv.environment,
  ]);

  useEffect(() => {
    if (!onInteractionRenderStatusRef.current) return;
    const inter = activeInteractionRender?.interaction || null;
    let nextStatus: InteractionRenderStatus;
    if (!inter) {
      nextStatus = { interactionId: null, interactionType: null, status: 'none' };
    } else if (!inter.blobId) {
      nextStatus = {
        interactionId: inter.id,
        interactionType: inter.type,
        status: 'failed',
        reason: 'Interaction asset is missing an image blob ID.',
      };
    } else if (interactionState.failed || interactionImgDecodeError) {
      nextStatus = {
        interactionId: inter.id,
        interactionType: inter.type,
        status: 'failed',
        reason: `Interaction image blob "${inter.blobId}" failed to load or decode.`,
      };
    } else if (interactionUrl) {
      nextStatus = {
        interactionId: inter.id,
        interactionType: inter.type,
        status: 'rendered',
        reason:
          inter.type === 'full_scene'
            ? 'Type B full-scene composition rendered.'
            : 'Type A character interaction sprite rendered.',
      };
    } else {
      nextStatus = {
        interactionId: inter.id,
        interactionType: inter.type,
        status: 'loading',
        reason: 'Loading interaction image blob...',
      };
    }
    const sig = JSON.stringify(nextStatus);
    if (lastInteractionStatusSigRef.current !== sig) {
      lastInteractionStatusSigRef.current = sig;
      onInteractionRenderStatusRef.current(nextStatus);
    }
  }, [
    activeInteractionRender?.interaction?.id,
    activeInteractionRender?.interaction?.type,
    activeInteractionRender?.interaction?.blobId,
    interactionUrl,
    interactionState.failed,
    interactionImgDecodeError,
  ]);

  const resolvedSceneEnv = resolveSceneEnvironment({
    background,
    sceneEnvironment,
    activeInteraction: isFullSceneInteractionMode
      ? activeInteractionRender?.interaction || null
      : null,
  });

  const dynamicOutdoorLighting = computeDynamicOutdoorLighting({
    timeOfDay,
    environmentResult: resolvedSceneEnv,
    settings: visualSettings,
  });

  const getLightingOverlay = () => {
    switch (lighting) {
      case 'night':
        return 'bg-indigo-950/40 mix-blend-multiply';
      case 'sunset':
        return 'bg-amber-600/25 mix-blend-color-burn';
      case 'dim':
        return 'bg-black/45';
      case 'dungeon':
        return 'bg-emerald-950/35 mix-blend-multiply';
      case 'day':
      default:
        return 'bg-transparent';
    }
  };

  return (
    <div
      ref={stageContainerRef}
      onClick={() => {
        if (!editable) return;
        if (suppressNextBackgroundClickRef.current) {
          suppressNextBackgroundClickRef.current = false;
          return;
        }
        onDeselect?.();
      }}
      className={`relative isolate w-full ${aspectRatioClass} overflow-hidden rounded-xl bg-slate-950 select-none shadow-2xl border border-slate-800/80 group`}
    >
      {/* Layer 1 (z-0): Background Image Layer (or Type B Full Scene Interaction composition) */}
      {isFullSceneInteractionMode && activeInteractionRender ? (
        interactionUrl ? (
          <div
            data-interaction-id={activeInteractionRender.interaction.id}
            data-interaction-type="full_scene"
            className="absolute inset-0 z-0 w-full h-full transition-[opacity,filter] duration-500 ease-out"
            style={{
              backgroundImage: `url(${interactionUrl})`,
              backgroundPosition: '50% 50%',
              backgroundSize:
                activeInteractionRender.interaction.positioning?.scaleMode === 'contain'
                  ? 'contain'
                  : activeInteractionRender.interaction.positioning?.scaleMode === 'fill'
                  ? '100% 100%'
                  : 'cover',
              backgroundRepeat: 'no-repeat',
              ...(dynamicOutdoorLighting.active &&
              dynamicOutdoorLighting.imageCssFilter !== 'none'
                ? { filter: dynamicOutdoorLighting.imageCssFilter }
                : {}),
            }}
          />
        ) : (
          <div
            data-interaction-id={activeInteractionRender.interaction.id}
            data-interaction-type="full_scene"
            className="absolute inset-0 z-0 w-full h-full bg-slate-950"
          />
        )
      ) : bgUrl ? (
        <div
          data-testid="stage-background-image"
          className="absolute inset-0 z-0 w-full h-full transition-[transform,filter] duration-700 ease-out"
          style={{
            backgroundImage: `url(${bgUrl})`,
            backgroundPosition: `${background?.focalPoint?.x ?? 50}% ${background?.focalPoint?.y ?? 50}%`,
            backgroundSize:
              background?.scaleMode === 'contain'
                ? 'contain'
                : background?.scaleMode === 'fill'
                ? '100% 100%'
                : background?.zoom && background.zoom !== 1
                ? `${background.zoom * 100}% auto`
                : 'cover',
            backgroundRepeat: 'no-repeat',
            ...(dynamicOutdoorLighting.active &&
            dynamicOutdoorLighting.imageCssFilter !== 'none'
              ? { filter: dynamicOutdoorLighting.imageCssFilter }
              : {}),
          }}
        />
      ) : (
        <div className="absolute inset-0 z-0">
          <FallbackBackground
            id={backgroundId || background?.id}
            name={locationName || background?.name}
            description={locationDescription || background?.description}
            onInitializeClick={onInitializeBackground}
          />
        </div>
      )}

      {/* Layer 1b (z-[3]): Dynamic Outdoor Time-of-Day Overlay (Strictly outdoor scenes; never applied twice or on sprites) */}
      <div
        data-testid="dynamic-outdoor-lighting-overlay"
        data-active={dynamicOutdoorLighting.active ? 'true' : 'false'}
        data-environment={resolvedSceneEnv.environment}
        data-time-of-day={dynamicOutdoorLighting.timeOfDay || ''}
        className="absolute inset-0 z-[3] pointer-events-none transition-[background-color,opacity] duration-700 ease-out"
        style={{
          backgroundColor: dynamicOutdoorLighting.overlayColor,
          opacity: dynamicOutdoorLighting.overlayOpacity,
          mixBlendMode: dynamicOutdoorLighting.overlayBlendMode,
        }}
      />

      {/* Layer 2 (z-[5]): Static Lighting Mood Overlay (skipped when Dynamic Outdoor Lighting or Type B Full Scene handles lighting) */}
      <div
        className={`absolute inset-0 z-[5] pointer-events-none transition-colors duration-500 ${
          isFullSceneInteractionMode || dynamicOutdoorLighting.active
            ? 'bg-transparent'
            : getLightingOverlay()
        }`}
      />

      {/* Composition Grid (Editor only, behind sprites or light overlay) */}
      {showGrid && (
        <div className="absolute inset-0 z-[8] pointer-events-none border border-cyan-500/20 grid grid-cols-3 grid-rows-3">
          <div className="border-r border-b border-cyan-500/20" />
          <div className="border-r border-b border-cyan-500/20" />
          <div className="border-b border-cyan-500/20" />
          <div className="border-r border-b border-cyan-500/20" />
          <div className="border-r border-b border-cyan-500/20" />
          <div className="border-b border-cyan-500/20" />
          <div className="border-r border-cyan-500/20" />
          <div className="border-r border-cyan-500/20" />
          <div />
        </div>
      )}

      {/* Live drag / resize HUD badge in top-right when manipulating canvas (Editor only) */}
      {editable && liveHudText && (
        <div className="absolute top-3 right-3 z-30 pointer-events-none px-2.5 py-1 rounded-md bg-slate-950/90 border border-amber-400/70 text-[11px] font-mono font-semibold text-amber-300 shadow-lg">
          {liveHudText}
        </div>
      )}

      {/* Layer 3 (z-10 isolated layer): Character Sprites */}
      <div className="absolute inset-0 z-10 pointer-events-none">
        {!isFullSceneInteractionMode &&
          characters.map((placement, index) => {
          const charDef = resolveCharacterAsset(
            placement.characterId,
            placement.characterName,
            allCharacters
          );
          const { seasonal, resolved: resolvedAgeInfo } = resolvePlacementSeasonalAndSprite(
            charDef,
            placement
          );
          const scale = clampStageScale(placement.scale ?? 1.0);
          const stageLayout = getCharacterStageLayout(placement, scale);
          const spriteKey = `${placement.characterId}_${placement.expression}_${resolvedAgeInfo.outfitUsed || ''}_${resolvedAgeInfo.displayAppearanceAge ?? ''}_${resolvedAgeInfo.displayAppearanceVariantId || ''}`;
          const spriteUrl = spriteUrls[spriteKey];
          const winterJacketUrl =
            seasonal?.winterOuterwear.active && seasonal.winterOuterwear.jacketBlobId
              ? spriteUrls[`outerwear_jacket_${seasonal.winterOuterwear.jacketBlobId}`] || null
              : null;
          const winterScarfUrl =
            seasonal?.winterOuterwear.active && seasonal.winterOuterwear.scarfBlobId
              ? spriteUrls[`outerwear_scarf_${seasonal.winterOuterwear.scarfBlobId}`] || null
              : null;
          const isSelected = selectedCharIndex === index;
          const isSpeaking = placement.isSpeaking;
          const isActivelyInteracting = activeInteractionIndex === index;
          const isFlipped = Boolean(placement.flipped);
          const displayName = charDef?.name || placement.characterName || placement.characterId;

          const isAmbiguousAge =
            Boolean(charDef) && resolvedAgeInfo.reason === 'ambiguous_review';
          const isMissingAgedSprite =
            Boolean(charDef) &&
            resolvedAgeInfo.status === 'silhouette' &&
            resolvedAgeInfo.targetCurrentAge !== null;

          const handleInverseScale = scale > 0.2 ? 1 / scale : 1;

          return (
            <div
              key={placement.characterId}
              className={`absolute inset-0 pointer-events-none ${
                isActivelyInteracting ? 'transition-none' : 'transition-transform duration-300 ease-out'
              }`}
              style={{
                zIndex: isSpeaking ? 20 + index : 10 + index,
                transform: `translate(${stageLayout.x}%, ${stageLayout.y}%)`,
              }}
            >
              <div
                ref={(el) => {
                  slotRefs.current[index] = el;
                }}
                onPointerDown={(e) => handleSpritePointerDown(e, index, placement)}
                onClick={(e) => {
                  if (interactiveSelect) {
                    e.stopPropagation();
                    interactiveSelect(index);
                  }
                }}
                data-char-id={placement.characterId}
                data-char-x={stageLayout.x}
                data-char-y={stageLayout.y}
                data-char-scale={scale}
                data-season={stageSeasonInfo.season || ''}
                data-location-env={stageLocationEnv.environment}
                data-outfit-source={seasonal?.effectiveSource || ''}
                data-winter-jacket={winterJacketUrl ? 'true' : 'false'}
                data-winter-scarf={winterScarfUrl ? 'true' : 'false'}
                className={`absolute top-0 left-0 h-[78%] w-auto max-w-none flex items-end justify-center ${
                  isActivelyInteracting
                    ? 'transition-none'
                    : 'transition-[transform,filter] duration-300 ease-out'
                } pointer-events-auto ${editable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${
                  editable && isSelected
                    ? 'ring-2 ring-amber-400 bg-amber-400/[0.03]'
                    : isSelected
                    ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-black/50 rounded-lg'
                    : editable
                    ? 'hover:ring-1 hover:ring-amber-300/60'
                    : ''
                }`}
                style={{
                  transformOrigin: '50% 50%',
                  transform: `translate(-50%, -50%) scale(${scale})${isFlipped ? ' scaleX(-1)' : ''}`,
                  filter: isSpeaking
                    ? 'drop-shadow(0 0 16px rgba(var(--accent-primary-rgb), 0.4))'
                    : 'drop-shadow(0 10px 20px rgba(0, 0, 0, 0.6))',
                  opacity: 1,
                  touchAction: editable ? 'none' : undefined,
                }}
              >
                {charDef && spriteUrl && resolvedAgeInfo.status === 'resolved' ? (
                  <div className="relative h-full w-auto flex items-end justify-center select-none pointer-events-none">
                    <img
                      src={spriteUrl}
                      alt={`${displayName} - ${resolvedAgeInfo.expressionUsed || placement.expression}`}
                      className="h-full max-h-full w-auto max-w-none shrink-0 object-contain select-none pointer-events-none drop-shadow-xl"
                      draggable={false}
                    />
                    {winterJacketUrl && (
                      <img
                        src={winterJacketUrl}
                        alt={`${displayName} - ${seasonal?.winterOuterwear.jacket?.label || 'Winter Jacket'}`}
                        data-outerwear-layer="jacket"
                        className="absolute inset-0 h-full w-full object-contain select-none pointer-events-none z-[1]"
                        draggable={false}
                      />
                    )}
                    {winterScarfUrl && (
                      <img
                        src={winterScarfUrl}
                        alt={`${displayName} - ${seasonal?.winterOuterwear.scarf?.label || 'Winter Scarf'}`}
                        data-outerwear-layer="scarf"
                        className="absolute inset-0 h-full w-full object-contain select-none pointer-events-none z-[2]"
                        draggable={false}
                      />
                    )}
                  </div>
                ) : (
                  <FallbackSprite
                    characterId={placement.characterId}
                    characterName={displayName}
                    expression={placement.expression}
                    currentAge={resolvedAgeInfo.targetCurrentAge}
                    appearanceAge={resolvedAgeInfo.displayAppearanceAge}
                    subtitle={
                      isAmbiguousAge
                        ? 'Shared character needs age confirmation for this book'
                        : undefined
                    }
                    actionLabel={
                      isAmbiguousAge
                        ? 'Confirm Age for Book'
                        : isMissingAgedSprite
                        ? 'Initialize New Appearance'
                        : 'Initialize Character'
                    }
                    onInitializeClick={
                      onInitializeCharacter
                        ? () => onInitializeCharacter(placement)
                        : undefined
                    }
                  />
                )}

              {/* Photoshop-Style Corner Resize Handles on Selected Sprite (Editor only) */}
              {editable && isSelected && (
                <>
                  <button
                    type="button"
                    data-resize-handle="true"
                    aria-label={`Resize ${displayName} top-left`}
                    onPointerDown={(e) => handleResizePointerDown(e, index, placement)}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute -top-2 -left-2 w-4 h-4 bg-white border-2 border-amber-500 rounded-[3px] shadow-md z-30 ${
                      isFlipped ? 'cursor-nesw-resize' : 'cursor-nwse-resize'
                    }`}
                    style={{
                      transform: `scale(${handleInverseScale})`,
                      transformOrigin: 'center',
                    }}
                  />
                  <button
                    type="button"
                    data-resize-handle="true"
                    aria-label={`Resize ${displayName} top-right`}
                    onPointerDown={(e) => handleResizePointerDown(e, index, placement)}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute -top-2 -right-2 w-4 h-4 bg-white border-2 border-amber-500 rounded-[3px] shadow-md z-30 ${
                      isFlipped ? 'cursor-nwse-resize' : 'cursor-nesw-resize'
                    }`}
                    style={{
                      transform: `scale(${handleInverseScale})`,
                      transformOrigin: 'center',
                    }}
                  />
                  <button
                    type="button"
                    data-resize-handle="true"
                    aria-label={`Resize ${displayName} bottom-left`}
                    onPointerDown={(e) => handleResizePointerDown(e, index, placement)}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute -bottom-2 -left-2 w-4 h-4 bg-white border-2 border-amber-500 rounded-[3px] shadow-md z-30 ${
                      isFlipped ? 'cursor-nwse-resize' : 'cursor-nesw-resize'
                    }`}
                    style={{
                      transform: `scale(${handleInverseScale})`,
                      transformOrigin: 'center',
                    }}
                  />
                  <button
                    type="button"
                    data-resize-handle="true"
                    aria-label={`Resize ${displayName} bottom-right`}
                    onPointerDown={(e) => handleResizePointerDown(e, index, placement)}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute -bottom-2 -right-2 w-4 h-4 bg-white border-2 border-amber-500 rounded-[3px] shadow-md z-30 ${
                      isFlipped ? 'cursor-nesw-resize' : 'cursor-nwse-resize'
                    }`}
                    style={{
                      transform: `scale(${handleInverseScale})`,
                      transformOrigin: 'center',
                    }}
                  />
                </>
              )}

              {/* Name & Expression Tag on hover or select */}
              <div
                className={`absolute bottom-2 left-1/2 px-2.5 py-0.5 rounded-full bg-black/80 backdrop-blur-md border border-slate-700 text-[10px] whitespace-nowrap text-slate-200 pointer-events-none transition-opacity ${
                  isSelected || showGrid ? 'opacity-100' : 'opacity-0 group-hover:opacity-80'
                }`}
                style={{
                  transform: isFlipped
                    ? `translateX(-50%) scaleX(-1) scale(${handleInverseScale})`
                    : `translateX(-50%) scale(${handleInverseScale})`,
                  transformOrigin: 'bottom center',
                }}
              >
                <span className="font-semibold text-amber-300">{displayName}</span>
                {resolvedAgeInfo.displayAppearanceAge !== null && (
                  <>
                    <span className="mx-1 text-slate-500">·</span>
                    <span className="text-indigo-300">Age {resolvedAgeInfo.displayAppearanceAge}</span>
                  </>
                )}
                <span className="mx-1 text-slate-500">·</span>
                <span className="text-slate-300">
                  {resolvedAgeInfo.expressionUsed || placement.expression}
                </span>
              </div>
              </div>
            </div>
          );
        })}

        {/* Type A Character Interaction Sprite Overlay (keeps unrelated sprites & background intact) */}
        {!isFullSceneInteractionMode &&
          activeInteractionRender?.interaction.type === 'character_sprite' &&
          interactionUrl &&
          (() => {
            const pos = activeInteractionRender.interaction.positioning;
            const interX = clampStageCoordinate(pos?.x ?? 50, 50);
            const interY = clampStageCoordinate(pos?.y ?? 56, 56);
            const interScale = clampStageScale(pos?.scale ?? 1.0);
            const interFlipped = Boolean(pos?.flipped);
            return (
              <div
                key={`interaction_${activeInteractionRender.interaction.id}`}
                data-interaction-id={activeInteractionRender.interaction.id}
                data-interaction-type="character_sprite"
                className="absolute inset-0 pointer-events-none transition-all duration-300 ease-out"
                style={{
                  zIndex: activeInteractionRender.isSpeaking ? 24 : 18,
                  transform: `translate(${interX}%, ${interY}%)`,
                }}
              >
                <div
                  className="absolute top-0 left-0 h-[82%] w-auto max-w-none flex items-end justify-center transition-[transform,filter] duration-300 ease-out"
                  style={{
                    transformOrigin: '50% 50%',
                    transform: `translate(-50%, -50%) scale(${interScale})${
                      interFlipped ? ' scaleX(-1)' : ''
                    }`,
                    filter: activeInteractionRender.isSpeaking
                      ? 'drop-shadow(0 0 18px rgba(var(--accent-primary-rgb), 0.42))'
                      : 'drop-shadow(0 12px 24px rgba(0, 0, 0, 0.65))',
                  }}
                >
                  <img
                    src={interactionUrl}
                    alt={activeInteractionRender.interaction.name}
                    onError={() => setInteractionImgDecodeError(true)}
                    onLoad={() => setInteractionImgDecodeError(false)}
                    className="h-full max-h-full w-auto max-w-none shrink-0 object-contain select-none pointer-events-none drop-shadow-xl"
                    draggable={false}
                  />
                </div>
              </div>
            );
          })()}
      </div>

      {/* Layer 4 (z-[25]): Subtle Vignette Foreground Tint */}
      <div className="absolute inset-0 z-[25] pointer-events-none shadow-[inset_0_0_80px_rgba(0,0,0,0.6)]" />
    </div>
  );
};
