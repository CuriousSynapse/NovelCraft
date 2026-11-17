import type { CSSProperties } from 'react';
import { SceneCharacterPlacement } from '../types/vn';

export const STAGE_COORD_MIN = -25;
export const STAGE_COORD_MAX = 125;
export const STAGE_SCALE_MIN = 0.4;
export const STAGE_SCALE_MAX = 1.8;
export const DEFAULT_CHARACTER_Y = 61;

export function clampStagePercentage(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, value));
}

export function clampStageCoordinate(
  value: number,
  min: number = STAGE_COORD_MIN,
  max: number = STAGE_COORD_MAX
): number {
  if (!Number.isFinite(value)) return 50;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 10) / 10;
}

export function clampStageScale(
  value: number,
  min: number = STAGE_SCALE_MIN,
  max: number = STAGE_SCALE_MAX
): number {
  if (!Number.isFinite(value)) return 1.0;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * Resolves unified center-anchored canvas percentages { x, y } from either
 * modern (x, y) fields or legacy (position, customX, customY, yOffset) fields.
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
      x: clampStageCoordinate(placement.x ?? 50),
      y: clampStageCoordinate(placement.y ?? DEFAULT_CHARACTER_Y),
    };
  }

  if (placement.position === 'custom') {
    const rawX = placement.customX ?? 50;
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

  let x = 50;
  if (placement.position === 'left') x = 22;
  else if (placement.position === 'right') x = 78;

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
 */
export function getCharacterStageLayout(
  placement: SceneCharacterPlacement,
  explicitScale?: number
): CharacterStageLayout {
  const { x, y } = resolveCanvasCoordinates(placement);
  const scale = clampStageScale(explicitScale ?? placement.scale ?? 1.0);
  const flipTransform = placement.flipped ? ' scaleX(-1)' : '';

  return {
    x,
    y,
    scale,
    positionClasses: 'h-[78%] flex items-end justify-center',
    transformStyle: {
      left: `${x}%`,
      top: `${y}%`,
      bottom: 'auto',
      transformOrigin: '50% 50%',
      transform: `translate(-50%, -50%) scale(${scale})${flipTransform}`,
    },
  };
}
