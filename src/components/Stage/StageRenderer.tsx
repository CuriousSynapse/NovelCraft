import React, { useState, useEffect } from 'react';
import {
  BackgroundAsset,
  CharacterAsset,
  SceneCharacterPlacement,
  LightingMood,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { resolveCharacterAsset } from '../../services/assetMatcher';
import { FallbackBackground } from '../common/FallbackBackground';
import { FallbackSprite } from '../common/FallbackSprite';

interface StageRendererProps {
  background?: BackgroundAsset | null;
  backgroundId?: string;
  locationName?: string;
  locationDescription?: string;
  characters: SceneCharacterPlacement[];
  allCharacters: CharacterAsset[];
  lighting?: LightingMood;
  interactiveSelect?: (charIndex: number) => void;
  selectedCharIndex?: number | null;
  aspectRatioClass?: string;
  showGrid?: boolean;
  onInitializeBackground?: () => void;
  onInitializeCharacter?: (placement: SceneCharacterPlacement) => void;
}

export const StageRenderer: React.FC<StageRendererProps> = ({
  background,
  backgroundId,
  locationName,
  locationDescription,
  characters,
  allCharacters,
  lighting = 'day',
  interactiveSelect,
  selectedCharIndex,
  aspectRatioClass = 'aspect-[16/9]',
  showGrid = false,
  onInitializeBackground,
  onInitializeCharacter,
}) => {
  const [bgUrl, setBgUrl] = useState<string | null>(null);
  const [spriteUrls, setSpriteUrls] = useState<Record<string, string>>({});

  // Load background image URL
  useEffect(() => {
    let isMounted = true;
    if (background?.blobId) {
      assetRepository.getBlobUrl(background.blobId).then((url) => {
        if (isMounted) {
          setBgUrl((prev) => (prev === url ? prev : url));
        }
      });
    } else {
      setBgUrl((prev) => (prev === null ? prev : null));
    }
    return () => {
      isMounted = false;
    };
  }, [background?.blobId]);

  // Stable string key of character placements to avoid re-running on new array reference
  const characterKey = (characters || [])
    .map((c) => `${c.characterId}_${c.characterName || ''}_${c.expression}`)
    .join('|');

  // Load character sprite URLs using canonical ID + alias matching
  useEffect(() => {
    let isMounted = true;
    const loadSprites = async () => {
      const urls: Record<string, string> = {};
      for (const charPlacement of characters) {
        const charDef = resolveCharacterAsset(
          charPlacement.characterId,
          charPlacement.characterName,
          allCharacters
        );
        if (!charDef) continue;

        const expr =
          charDef.expressions[charPlacement.expression] ||
          charDef.expressions[charDef.defaultExpression] ||
          Object.values(charDef.expressions)[0];

        if (expr?.blobId) {
          const url = await assetRepository.getBlobUrl(expr.blobId);
          if (url) {
            urls[`${charPlacement.characterId}_${charPlacement.expression}`] = url;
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
      }
    };

    loadSprites();
    return () => {
      isMounted = false;
    };
  }, [characterKey, allCharacters]);

  // Determine lighting tint overlay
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

  // Convert placement position to X percentage
  const getPositionX = (placement: SceneCharacterPlacement): number => {
    if (placement.position === 'custom' && placement.customX !== undefined) {
      return placement.customX;
    }
    switch (placement.position) {
      case 'left':
        return 22;
      case 'right':
        return 78;
      case 'center':
      default:
        return 50;
    }
  };

  return (
    <div
      className={`relative w-full ${aspectRatioClass} overflow-hidden rounded-xl bg-slate-950 select-none shadow-2xl border border-slate-800/80 group`}
    >
      {/* 1. Background Layer (never substitutes unrelated location when missing) */}
      {bgUrl ? (
        <div
          className="absolute inset-0 w-full h-full transition-transform duration-700 ease-out"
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
          }}
        />
      ) : (
        <FallbackBackground
          id={backgroundId || background?.id}
          name={locationName || background?.name}
          description={locationDescription || background?.description}
          onInitializeClick={onInitializeBackground}
        />
      )}

      {/* 2. Lighting Mood Overlay */}
      <div className={`absolute inset-0 pointer-events-none transition-colors duration-500 ${getLightingOverlay()}`} />

      {/* 3. Composition Grid (when enabled in editor) */}
      {showGrid && (
        <div className="absolute inset-0 pointer-events-none border border-cyan-500/20 grid grid-cols-3 grid-rows-3 z-10">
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

      {/* 4. Character Sprites Layer */}
      <div className="absolute inset-0 pointer-events-none">
        {characters.map((placement, index) => {
          const charDef = resolveCharacterAsset(
            placement.characterId,
            placement.characterName,
            allCharacters
          );
          const posX = getPositionX(placement);
          const scale = (placement.scale ?? 1.0) * (charDef?.defaultScale ?? 1.0);
          const yOffset = placement.yOffset ?? 0;
          const spriteKey = `${placement.characterId}_${placement.expression}`;
          const spriteUrl = spriteUrls[spriteKey];
          const isSelected = selectedCharIndex === index;
          const isSpeaking = placement.isSpeaking;
          const displayName = charDef?.name || placement.characterName || placement.characterId;

          return (
            <div
              key={`${placement.characterId}-${index}`}
              onClick={(e) => {
                if (interactiveSelect) {
                  e.stopPropagation();
                  interactiveSelect(index);
                }
              }}
              className={`absolute bottom-0 h-[78%] flex items-end justify-center transition-all duration-300 ease-out origin-bottom pointer-events-auto cursor-pointer ${
                isSelected ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-black/50 rounded-lg' : ''
              }`}
              style={{
                left: `${posX}%`,
                transform: `translateX(-50%) translateY(${yOffset}%) scale(${scale}) ${
                  placement.flipped ? 'scaleX(-1)' : ''
                }`,
                zIndex: isSpeaking ? 30 : 20 + index,
                filter: isSpeaking
                  ? 'drop-shadow(0 0 16px rgba(251, 191, 36, 0.4))'
                  : 'drop-shadow(0 10px 20px rgba(0, 0, 0, 0.6))',
                opacity: isSpeaking ? 1 : 0.92,
              }}
            >
              {charDef && spriteUrl ? (
                <img
                  src={spriteUrl}
                  alt={`${displayName} - ${placement.expression}`}
                  className="max-h-full w-auto object-contain select-none pointer-events-none drop-shadow-xl"
                  draggable={false}
                />
              ) : (
                <FallbackSprite
                  characterId={placement.characterId}
                  characterName={displayName}
                  expression={placement.expression}
                  onInitializeClick={
                    onInitializeCharacter
                      ? () => onInitializeCharacter(placement)
                      : undefined
                  }
                />
              )}

              {/* Name & Expression Tag on hover or select */}
              <div
                className={`absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-black/80 backdrop-blur-md border border-slate-700 text-[10px] whitespace-nowrap text-slate-200 pointer-events-none transition-opacity ${
                  isSelected || showGrid ? 'opacity-100' : 'opacity-0 group-hover:opacity-80'
                }`}
                style={{ transform: placement.flipped ? 'translateX(-50%) scaleX(-1)' : 'translateX(-50%)' }}
              >
                <span className="font-semibold text-amber-300">{displayName}</span>
                <span className="mx-1 text-slate-500">·</span>
                <span className="text-slate-300">{placement.expression}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* 5. Subtle Vignette Border */}
      <div className="absolute inset-0 pointer-events-none shadow-[inset_0_0_80px_rgba(0,0,0,0.6)]" />
    </div>
  );
};
