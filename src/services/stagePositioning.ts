import type { CSSProperties } from 'react';
import { SceneCharacterPlacement } from '../types/vn';

export const STAGE_COORD_MIN = -25;
export const STAGE_COORD_MAX = 125;
export const STAGE_SCALE_MIN = 0.4;
export const STAGE_SCALE_MAX = 1.8;
export const DEFAULT_CHARACTER_POSITION = 'right' as const;
export const DEFAULT_CHARACTER_X = 78;
export const DEFAULT_CHARACTER_Y = 61;
export const DEFAULT_CHARACTER_SCALE = 1.0;

export const DEFAULT_CHARACTER_STAGING = {
  position: DEFAULT_CHARACTER_POSITION,
  x: DEFAULT_CHARACTER_X,
  y: DEFAULT_CHARACTER_Y,
  scale: DEFAULT_CHARACTER_SCALE,
  flipped: false,
} as const;

export function getPositionPresetX(position?: 'left' | 'center' | 'right'): number {
  if (position === 'left') return 22;
  if (position === 'center') return 50;
  if (position === 'right') return 78;
  return DEFAULT_CHARACTER_X;
}

export function clampStagePercentage(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CHARACTER_X;
  return Math.max(0, Math.min(100, value));
}

export function clampStageCoordinate(
  value: number,
  min: number = STAGE_COORD_MIN,
  max: number = STAGE_COORD_MAX
): number {
  if (!Number.isFinite(value)) return DEFAULT_CHARACTER_X;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 10) / 10;
}

export function clampStageScale(
  value: number,
  min: number = STAGE_SCALE_MIN,
  max: number = STAGE_SCALE_MAX
): number {
  if (!Number.isFinite(value)) return DEFAULT_CHARACTER_SCALE;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * Resolves unified center-anchored canvas percentages { x, y } from either
 * modern (x, y) fields or legacy (position, customX, customY, yOffset) fields.
 * Unpositioned characters default to right-side placement (DEFAULT_CHARACTER_X = 78%).
 */
export function resolveCanvasCoordinates(
  placement: Pick<
    SceneCharacterPlacement,
    'x' | 'y' | 'coordinateVersion' | 'position' | 'customX' | 'customY' | 'yOffset'
  >
): { x: number; y: number } {
  if (typeof placement.x === 'number' && typeof placement.y === 'number') {
    return {
      x: clampStageCoordinate(placement.x),
      y: clampStageCoordinate(placement.y),
    };
  }

  if (typeof placement.x === 'number' || typeof placement.y === 'number') {
    return {
      x: clampStageCoordinate(placement.x ?? DEFAULT_CHARACTER_X),
      y: clampStageCoordinate(placement.y ?? DEFAULT_CHARACTER_Y),
    };
  }

  if (placement.position === 'custom') {
    const rawX = placement.customX ?? DEFAULT_CHARACTER_X;
    const rawY = placement.customY ?? 100;
    const legacyX =
      rawX >= 0 && rawX <= 100 ? 12 + (rawX / 100) * 76 : rawX;
    const legacyY =
      rawY >= 0 && rawY <= 100 ? 39 + (rawY / 100) * 22 : rawY;
    return {
      x: clampStageCoordinate(legacyX),
      y: clampStageCoordinate(legacyY),
    };
  }

  const x = getPositionPresetX(
    placement.position === 'left' ||
      placement.position === 'center' ||
      placement.position === 'right'
      ? placement.position
      : undefined
  );

  const yOffset = placement.yOffset ?? 0;
  const y = DEFAULT_CHARACTER_Y + yOffset * 0.78;

  return {
    x: clampStageCoordinate(x),
    y: clampStageCoordinate(y),
  };
}

export interface CharacterStageLayout {
  x: number;
  y: number;
  scale: number;
  positionClasses: string;
  transformStyle: CSSProperties;
}

/**
 * Single authoritative stage layout calculator shared identically between
 * Scene Editor and StoryPlay.
 *
 * Position (x, y) and size (scale) are strictly independent:
 * - left: x% and top: y% place the character's center anchor in stage canvas percentages
 * - translate(-50%, -50%) centers the character sprite cleanly on (x%, y%)
 * - scale(scale) uniformly sizes the sprite around its own center (50% 50%) with ZERO position-based scaling
 * - maxWidth: 'none' prevents shrink-to-fit / Tailwind img max-width clamping when placed near edges
 */
export function getCharacterStageLayout(
  placement: SceneCharacterPlacement,
  explicitScale?: number
): CharacterStageLayout {
  const { x, y } = resolveCanvasCoordinates(placement);
  const scale = clampStageScale(explicitScale ?? placement.scale ?? DEFAULT_CHARACTER_SCALE);
  const flipTransform = placement.flipped ? ' scaleX(-1)' : '';

  return {
    x,
    y,
    scale,
    positionClasses: 'h-[78%] flex items-end justify-center max-w-none',
    transformStyle: {
      left: `${x}%`,
      top: `${y}%`,
      bottom: 'auto',
      maxWidth: 'none',
      transformOrigin: '50% 50%',
      transform: `translate(-50%, -50%) scale(${scale})${flipTransform}`,
    },
  };
}
