import {
  BackgroundAsset,
  BookRecord,
  ImportedStoryRecord,
  InteractionAsset,
  SceneEnvironmentType,
  StoryPlayVisualSettings,
  StoryTimelineSnapshot,
} from '../types/vn';
import { InBookTimeOfDay } from './diaryTimelineService';
import {
  deriveTimeOfDayFromTime,
  deriveWeekdayFromDate,
  normalizeTime24,
} from './timeEngineService';

export const STORYPLAY_VISUAL_SETTINGS_STORAGE_KEY =
  'novelcraft_storyplay_visual_settings_v1';

export const DEFAULT_STORYPLAY_VISUAL_SETTINGS: StoryPlayVisualSettings = {
  showInGameClock: true,
  dynamicOutdoorLightingEnabled: true,
  outdoorLightingIntensity: 1.0,
};

export interface StoryPlayClockDisplay {
  weekday?: string;
  time?: string;
  timeOfDay?: InBookTimeOfDay;
  currentDate?: string;
  formattedLabel: string | null;
  isAuthoritative: boolean;
}

export interface ResolvedSceneEnvironment {
  environment: SceneEnvironmentType;
  source:
    | 'full_scene_interaction'
    | 'scene_metadata'
    | 'background_metadata'
    | 'background_tags'
    | 'unknown';
  allowDynamicLighting: boolean;
}

export interface DynamicOutdoorLightingEffect {
  active: boolean;
  timeOfDay?: InBookTimeOfDay;
  environment: SceneEnvironmentType;
  intensity: number;
  imageCssFilter: string;
  overlayColor: string;
  overlayBlendMode: 'normal' | 'soft-light' | 'multiply' | 'overlay';
  overlayOpacity: number;
}

const OUTDOOR_METADATA_TOKENS = new Set(['outdoor', 'outdoors', 'exterior']);
const INDOOR_METADATA_TOKENS = new Set(['indoor', 'indoors', 'interior', 'interiors']);

export function clampLightingIntensity(val?: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 1.0;
  return Math.max(0.5, Math.min(1.5, Math.round(val * 100) / 100));
}

export function normalizeStoryPlayVisualSettings(
  raw?: Partial<StoryPlayVisualSettings> | null
): StoryPlayVisualSettings {
  return {
    showInGameClock:
      typeof raw?.showInGameClock === 'boolean'
        ? raw.showInGameClock
        : DEFAULT_STORYPLAY_VISUAL_SETTINGS.showInGameClock,
    dynamicOutdoorLightingEnabled:
      typeof raw?.dynamicOutdoorLightingEnabled === 'boolean'
        ? raw.dynamicOutdoorLightingEnabled
        : DEFAULT_STORYPLAY_VISUAL_SETTINGS.dynamicOutdoorLightingEnabled,
    outdoorLightingIntensity: clampLightingIntensity(raw?.outdoorLightingIntensity),
  };
}

export function loadStoryPlayVisualSettings(): StoryPlayVisualSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_STORYPLAY_VISUAL_SETTINGS };
    }
    const raw = window.localStorage.getItem(STORYPLAY_VISUAL_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STORYPLAY_VISUAL_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<StoryPlayVisualSettings>;
    return normalizeStoryPlayVisualSettings(parsed);
  } catch {
    return { ...DEFAULT_STORYPLAY_VISUAL_SETTINGS };
  }
}

export function saveStoryPlayVisualSettings(
  settings: Partial<StoryPlayVisualSettings>
): StoryPlayVisualSettings {
  const normalized = normalizeStoryPlayVisualSettings(settings);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        STORYPLAY_VISUAL_SETTINGS_STORAGE_KEY,
        JSON.stringify(normalized)
      );
    }
  } catch {
    // ignore quota / SSR errors
  }
  return normalized;
}

/**
 * Resolves the StoryPlay corner clock directly from the authoritative fictional Time Engine.
 * Displays ONLY the fictional day and time (e.g. "Thursday · 14:35").
 * NEVER falls back to the computer's real-world Date/clock.
 */
export function resolveStoryPlayClock(params: {
  book?: BookRecord | null;
  story?: ImportedStoryRecord | null;
  timelineSnapshot?: StoryTimelineSnapshot | null;
}): StoryPlayClockDisplay {
  const { book, story, timelineSnapshot } = params;
  const te = book?.timeEngine;
  const snapshot = timelineSnapshot ?? story?.storyMemory?.timelineSnapshot ?? null;
  const fallbackYear = book?.storyTimeline?.currentStoryYear ?? snapshot?.currentStoryYear;

  const rawDate =
    te?.currentDate || snapshot?.currentStoryDate || book?.storyTimeline?.currentStoryDate;

  const weekday =
    te?.currentWeekday ||
    (te?.currentDate ? deriveWeekdayFromDate(te.currentDate, fallbackYear) : undefined) ||
    snapshot?.weekday ||
    (rawDate ? deriveWeekdayFromDate(rawDate, fallbackYear) : undefined);

  const normalizedTime = te?.currentTime
    ? normalizeTime24(te.currentTime)
    : snapshot?.currentTime
    ? normalizeTime24(snapshot.currentTime)
    : undefined;

  const resolvedTimeOfDay: InBookTimeOfDay | undefined =
    te?.timeOfDay ||
    (normalizedTime ? deriveTimeOfDayFromTime(normalizedTime) : undefined) ||
    snapshot?.currentTimeOfDay ||
    book?.storyTimeline?.currentTimeOfDay;

  let formattedLabel: string | null = null;
  if (weekday && normalizedTime) {
    formattedLabel = `${weekday} · ${normalizedTime}`;
  } else if (weekday) {
    formattedLabel = weekday;
  } else if (normalizedTime) {
    formattedLabel = normalizedTime;
  }

  return {
    ...(weekday ? { weekday } : {}),
    ...(normalizedTime ? { time: normalizedTime } : {}),
    ...(resolvedTimeOfDay ? { timeOfDay: resolvedTimeOfDay } : {}),
    ...(rawDate ? { currentDate: rawDate } : {}),
    formattedLabel,
    isAuthoritative: Boolean(te && (te.currentWeekday || te.currentDate || te.currentTime)),
  };
}

/**
 * Determines strictly from existing metadata whether the rendered stage is outdoor or indoor.
 * Never guesses from scene names or prose descriptions; if unknown, defaults to no outdoor filter.
 */
export function resolveSceneEnvironment(params: {
  background?: BackgroundAsset | null;
  sceneEnvironment?: SceneEnvironmentType;
  activeInteraction?: InteractionAsset | null;
}): ResolvedSceneEnvironment {
  const { background, sceneEnvironment, activeInteraction } = params;

  // Type B full_scene interaction artwork replaces the background and follows strict opt-in metadata rules:
  // Only apply outdoor lighting if explicitly marked outdoor AND opted in to environmental lighting.
  if (activeInteraction?.type === 'full_scene') {
    const interEnv: SceneEnvironmentType = activeInteraction.environment || 'unknown';
    const allowDynamicLighting =
      interEnv === 'outdoor' && activeInteraction.receiveEnvironmentalLighting === true;
    return {
      environment: interEnv,
      source: 'full_scene_interaction',
      allowDynamicLighting,
    };
  }

  // 1. Explicit scene-level override (if indoor or outdoor)
  if (sceneEnvironment === 'indoor' || sceneEnvironment === 'outdoor') {
    return {
      environment: sceneEnvironment,
      source: 'scene_metadata',
      allowDynamicLighting: sceneEnvironment === 'outdoor',
    };
  }

  // 2. Explicit BackgroundAsset environment metadata
  if (background?.environment === 'indoor' || background?.environment === 'outdoor') {
    return {
      environment: background.environment,
      source: 'background_metadata',
      allowDynamicLighting: background.environment === 'outdoor',
    };
  }

  // 3. Explicit environment tags already stored on the BackgroundAsset (e.g. 'exterior' / 'interior')
  const normalizedTags = (background?.tags || [])
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  if (normalizedTags.length > 0) {
    const hasOutdoorTag = normalizedTags.some((t) => OUTDOOR_METADATA_TOKENS.has(t));
    const hasIndoorTag = normalizedTags.some((t) => INDOOR_METADATA_TOKENS.has(t));

    if (hasOutdoorTag && !hasIndoorTag) {
      return {
        environment: 'outdoor',
        source: 'background_tags',
        allowDynamicLighting: true,
      };
    }
    if (hasIndoorTag && !hasOutdoorTag) {
      return {
        environment: 'indoor',
        source: 'background_tags',
        allowDynamicLighting: false,
      };
    }
  }

  // Default: unknown -> never guess -> no filter
  return {
    environment: 'unknown',
    source: 'unknown',
    allowDynamicLighting: false,
  };
}

/**
 * Computes subtle, non-destructive CSS filter & overlay parameters for outdoor backgrounds
 * based solely on the authoritative Time Engine `timeOfDay`.
 * Returns inactive ('none' / transparent) for indoor scenes, unknown environments, or disabled settings.
 */
export function computeDynamicOutdoorLighting(params: {
  timeOfDay?: InBookTimeOfDay | null;
  environmentResult: ResolvedSceneEnvironment;
  settings?: StoryPlayVisualSettings | null;
}): DynamicOutdoorLightingEffect {
  const settings = normalizeStoryPlayVisualSettings(params.settings);
  const { timeOfDay, environmentResult } = params;
  const intensity = clampLightingIntensity(settings.outdoorLightingIntensity);

  if (
    !settings.dynamicOutdoorLightingEnabled ||
    !environmentResult.allowDynamicLighting ||
    !timeOfDay
  ) {
    return {
      active: false,
      ...(timeOfDay ? { timeOfDay } : {}),
      environment: environmentResult.environment,
      intensity,
      imageCssFilter: 'none',
      overlayColor: 'transparent',
      overlayBlendMode: 'normal',
      overlayOpacity: 0,
    };
  }

  const fmt = (n: number) => Number(n.toFixed(3));

  switch (timeOfDay) {
    case 'morning': {
      // Soft, slightly warm daylight
      const brightness = 1 + 0.03 * intensity;
      const saturate = 1 + 0.04 * intensity;
      const sepia = Math.min(0.14, 0.07 * intensity);
      const overlayOpacity = Math.min(0.24, fmt(0.11 * intensity));
      return {
        active: true,
        timeOfDay,
        environment: environmentResult.environment,
        intensity,
        imageCssFilter: `brightness(${fmt(brightness)}) saturate(${fmt(saturate)}) sepia(${fmt(sepia)})`,
        overlayColor: 'rgba(255, 224, 178, 1)',
        overlayBlendMode: 'soft-light',
        overlayOpacity,
      };
    }

    case 'afternoon': {
      // Natural, neutral daylight
      const brightness = 1 + 0.02 * intensity;
      const contrast = 1 + 0.02 * intensity;
      const overlayOpacity = Math.min(0.1, fmt(0.04 * intensity));
      return {
        active: true,
        timeOfDay,
        environment: environmentResult.environment,
        intensity,
        imageCssFilter: `brightness(${fmt(brightness)}) contrast(${fmt(contrast)})`,
        overlayColor: 'rgba(255, 250, 240, 1)',
        overlayBlendMode: 'soft-light',
        overlayOpacity,
      };
    }

    case 'evening': {
      // Warm golden / orange dusk lighting
      const brightness = Math.max(0.84, 1 - 0.06 * intensity);
      const saturate = 1 + 0.1 * intensity;
      const sepia = Math.min(0.28, 0.16 * intensity);
      const overlayOpacity = Math.min(0.36, fmt(0.2 * intensity));
      return {
        active: true,
        timeOfDay,
        environment: environmentResult.environment,
        intensity,
        imageCssFilter: `brightness(${fmt(brightness)}) saturate(${fmt(saturate)}) sepia(${fmt(sepia)})`,
        overlayColor: 'rgba(245, 140, 50, 1)',
        overlayBlendMode: 'soft-light',
        overlayOpacity,
      };
    }

    case 'night': {
      // Subtle cool blue tint and reduced brightness
      const brightness = Math.max(0.55, 1 - 0.28 * intensity);
      const contrast = 1 + 0.05 * intensity;
      const saturate = Math.max(0.72, 1 - 0.12 * intensity);
      const hueRotate = fmt(-8 * intensity);
      const overlayOpacity = Math.min(0.45, fmt(0.28 * intensity));
      return {
        active: true,
        timeOfDay,
        environment: environmentResult.environment,
        intensity,
        imageCssFilter: `brightness(${fmt(brightness)}) contrast(${fmt(contrast)}) saturate(${fmt(saturate)}) hue-rotate(${hueRotate}deg)`,
        overlayColor: 'rgba(22, 48, 108, 1)',
        overlayBlendMode: 'multiply',
        overlayOpacity,
      };
    }
  }
}
