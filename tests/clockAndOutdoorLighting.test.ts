import {
  clampLightingIntensity,
  computeDynamicOutdoorLighting,
  DEFAULT_STORYPLAY_VISUAL_SETTINGS,
  loadStoryPlayVisualSettings,
  normalizeStoryPlayVisualSettings,
  resolveSceneEnvironment,
  resolveStoryPlayClock,
  saveStoryPlayVisualSettings,
  STORYPLAY_VISUAL_SETTINGS_STORAGE_KEY,
} from '../src/services/storyVisualEnvironmentService';
import {
  advanceBookDays,
  advanceBookTimeByMinutes,
  createInitialTimeEngineState,
} from '../src/services/timeEngineService';
import { resolveCurrentInBookTimeline } from '../src/services/diaryTimelineService';
import {
  BackgroundAsset,
  BookRecord,
  ImportedStoryRecord,
  InteractionAsset,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

function makeMemoryLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, val: string) => {
      store.set(key, String(val));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
}

function makeBook(overrides?: Partial<BookRecord>): BookRecord {
  const te = createInitialTimeEngineState({
    bookId: 'book_clock_test',
    currentDate: '1995-09-07', // Thursday
    currentTime: '14:35',
    currentLocation: 'Black Lake',
  });

  return {
    id: 'book_clock_test',
    title: 'Clock & Lighting Test',
    description: 'Verifies fictional clock and dynamic outdoor lighting.',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    activeStoryId: 'story_clock_test',
    characterIds: [],
    backgroundIds: [],
    timeEngine: te,
    scheduleConfig: {
      includeSunday: false,
      lessons: [
        {
          id: 'potions_thu',
          subject: 'Potions',
          weekday: 'Thursday',
          startTime: '14:00',
          endTime: '15:30',
          classroom: 'Dungeons',
          teacher: 'Professor Snape',
          houses: ['Slytherin'],
          yearGroups: [5],
          recurrence: 'weekly',
          isActive: true,
        },
      ],
      exceptions: [],
      updatedAt: 1000,
    },
    ...overrides,
  };
}

function makeStory(overrides?: Partial<ImportedStoryRecord>): ImportedStoryRecord {
  return {
    id: 'story_clock_test',
    title: 'Clock Test Story',
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: 'empty.json',
    originalTranscriptJson: '[]',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: 'Calm afternoon breeze.',
      backgroundId: 'black_lake',
      characters: [],
    },
    ...overrides,
  };
}

async function runTests() {
  console.log('🧪 Running In-Game Clock & Dynamic Outdoor Lighting Tests...');

  // ---------------------------------------------------------------------------
  // 1. In-Game Clock Accuracy, Formatting, & Isolation from Real-World Clock
  // ---------------------------------------------------------------------------
  const book = makeBook();
  const story = makeStory();

  const clock1 = resolveStoryPlayClock({ book, story });
  assert(
    clock1.formattedLabel === 'Thursday · 14:35' && clock1.isAuthoritative === true,
    `Clock must render exact authoritative day and time "Thursday · 14:35" (got "${clock1.formattedLabel}")`
  );
  assert(
    clock1.formattedLabel !== null &&
      clock1.timeOfDay === 'afternoon' &&
      !clock1.formattedLabel.includes('Potions') &&
      !clock1.formattedLabel.includes('Dungeons'),
    'Clock label must contain ONLY weekday and time (no subjects, classes, or schedule items)'
  );

  // Synchronized identically with Diary timeline resolution
  const diaryTimeline1 = resolveCurrentInBookTimeline(book, story);
  assert(
    diaryTimeline1.weekday === clock1.weekday &&
      diaryTimeline1.currentTime === clock1.time &&
      diaryTimeline1.timeOfDay === clock1.timeOfDay,
    'In-Game Clock must stay synchronized with Diary timeline'
  );

  // Advance fictional time -> clock & period update automatically (afternoon -> evening -> next day morning)
  const teEvening = advanceBookTimeByMinutes(book.timeEngine!, 240, {
    reason: 'Evening walk',
    source: 'application',
  });
  const clockEvening = resolveStoryPlayClock({
    book: { ...book, timeEngine: teEvening },
    story,
  });
  assert(
    clockEvening.formattedLabel === 'Thursday · 18:35' && clockEvening.timeOfDay === 'evening',
    `Clock must update to "Thursday · 18:35" / evening (got "${clockEvening.formattedLabel}")`
  );

  const teNextDay = advanceBookDays(teEvening, 1, {
    targetTime: '08:15',
    reason: 'Next morning',
    source: 'application',
  });
  const clockNextDay = resolveStoryPlayClock({
    book: { ...book, timeEngine: teNextDay },
    story,
  });
  assert(
    clockNextDay.formattedLabel === 'Friday · 08:15' && clockNextDay.timeOfDay === 'morning',
    `Day skip must advance weekday & time cleanly to "Friday · 08:15" (got "${clockNextDay.formattedLabel}")`
  );

  // Uninitialized Time Engine NEVER falls back to real-world computer clock!
  const uninitializedClock = resolveStoryPlayClock({
    book: { ...book, timeEngine: undefined, storyTimeline: undefined },
    story,
  });
  assert(
    uninitializedClock.formattedLabel === null && uninitializedClock.isAuthoritative === false,
    'Uninitialized fictional clock must return null instead of reading computer Date/time'
  );

  // ---------------------------------------------------------------------------
  // 2. Scene Environment Detection (No Guessing!)
  // ---------------------------------------------------------------------------
  const bgExplicitOutdoor: BackgroundAsset = {
    id: 'quidditch_pitch',
    name: 'Quidditch Pitch',
    blobId: 'blob_pitch',
    tags: ['quidditch'],
    environment: 'outdoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 128,
    updatedAt: 1000,
  };
  const bgTagOutdoor: BackgroundAsset = {
    id: 'forbidden_forest',
    name: 'Forbidden Forest',
    blobId: 'blob_forest',
    tags: ['forest', 'exterior', 'night', 'nature'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 128,
    updatedAt: 1000,
  };
  const bgExplicitIndoor: BackgroundAsset = {
    id: 'potions_dungeon',
    name: 'Potions Dungeon',
    blobId: 'blob_dungeon',
    tags: ['classroom'],
    environment: 'indoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 128,
    updatedAt: 1000,
  };
  const bgTagIndoor: BackgroundAsset = {
    id: 'hospital_wing',
    name: 'Hospital Wing',
    blobId: 'blob_hospital',
    tags: ['hospital', 'interior'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 128,
    updatedAt: 1000,
  };
  const bgUnknownHall: BackgroundAsset = {
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'blob_hall',
    tags: ['hall', 'night', 'feast', 'hogwarts'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 128,
    updatedAt: 1000,
  };
  const bgAmbiguousTags: BackgroundAsset = {
    id: 'courtyard_arch',
    name: 'Courtyard Arch',
    blobId: 'blob_arch',
    tags: ['interior', 'exterior'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 128,
    updatedAt: 1000,
  };

  assert(
    resolveSceneEnvironment({ background: bgExplicitOutdoor }).allowDynamicLighting === true &&
      resolveSceneEnvironment({ background: bgTagOutdoor }).allowDynamicLighting === true,
    'Explicit outdoor metadata and explicit exterior tag must allow dynamic outdoor lighting'
  );
  assert(
    resolveSceneEnvironment({ background: bgExplicitIndoor }).allowDynamicLighting === false &&
      resolveSceneEnvironment({ background: bgTagIndoor }).allowDynamicLighting === false,
    'Indoor metadata and interior tag must block dynamic outdoor lighting'
  );
  assert(
    resolveSceneEnvironment({ background: bgUnknownHall }).environment === 'unknown' &&
      resolveSceneEnvironment({ background: bgUnknownHall }).allowDynamicLighting === false,
    'Unknown metadata (e.g. Great Hall without indoor/outdoor tag) must return unknown and NEVER guess'
  );
  assert(
    resolveSceneEnvironment({ background: bgAmbiguousTags }).environment === 'unknown' &&
      resolveSceneEnvironment({ background: bgAmbiguousTags }).allowDynamicLighting === false,
    'Conflicting tags must fall back safely to unknown / no filter'
  );
  assert(
    resolveSceneEnvironment({ background: bgExplicitOutdoor, sceneEnvironment: 'indoor' }).allowDynamicLighting === false,
    'Explicit sceneEnvironment=indoor must override outdoor background metadata'
  );

  // ---------------------------------------------------------------------------
  // 3. Dynamic Lighting Filters by Time of Day + Intensity + Zero Mutation
  // ---------------------------------------------------------------------------
  const outdoorEnv = resolveSceneEnvironment({ background: bgExplicitOutdoor });
  const morningFx = computeDynamicOutdoorLighting({ timeOfDay: 'morning', environmentResult: outdoorEnv });
  const afternoonFx = computeDynamicOutdoorLighting({ timeOfDay: 'afternoon', environmentResult: outdoorEnv });
  const eveningFx = computeDynamicOutdoorLighting({ timeOfDay: 'evening', environmentResult: outdoorEnv });
  const nightFx = computeDynamicOutdoorLighting({ timeOfDay: 'night', environmentResult: outdoorEnv });

  assert(
    morningFx.active &&
      afternoonFx.active &&
      eveningFx.active &&
      nightFx.active &&
      new Set([
        morningFx.imageCssFilter,
        afternoonFx.imageCssFilter,
        eveningFx.imageCssFilter,
        nightFx.imageCssFilter,
      ]).size === 4,
    'Each of morning, afternoon, evening, night must produce distinct non-empty outdoor CSS filters'
  );
  assert(
    nightFx.imageCssFilter.includes('brightness(0.72)') &&
      nightFx.overlayColor.includes('22, 48, 108') &&
      eveningFx.overlayColor.includes('245, 140, 50'),
    'Night must apply subtle cool blue darkness and evening warm amber glow'
  );

  // Determinism (no stacking / accumulation when called repeatedly)
  const nightFxRepeat = computeDynamicOutdoorLighting({ timeOfDay: 'night', environmentResult: outdoorEnv });
  assert(
    nightFx.imageCssFilter === nightFxRepeat.imageCssFilter &&
      nightFx.overlayOpacity === nightFxRepeat.overlayOpacity,
    'Lighting computation must be pure and deterministic across repeated renders'
  );

  // Intensity scaling & clamping
  assert(clampLightingIntensity(2.5) === 1.5 && clampLightingIntensity(0.1) === 0.5, 'Intensity clamps cleanly to 0.5–1.5');
  const nightIntense = computeDynamicOutdoorLighting({
    timeOfDay: 'night',
    environmentResult: outdoorEnv,
    settings: { showInGameClock: true, dynamicOutdoorLightingEnabled: true, outdoorLightingIntensity: 1.5 },
  });
  const nightSubtle = computeDynamicOutdoorLighting({
    timeOfDay: 'night',
    environmentResult: outdoorEnv,
    settings: { showInGameClock: true, dynamicOutdoorLightingEnabled: true, outdoorLightingIntensity: 0.5 },
  });
  assert(
    nightIntense.overlayOpacity > nightFx.overlayOpacity &&
      nightSubtle.overlayOpacity < nightFx.overlayOpacity,
    'Lighting intensity slider scales filter strength proportionally'
  );

  // Indoor & unknown remain completely unchanged regardless of time of day
  const indoorEnv = resolveSceneEnvironment({ background: bgExplicitIndoor });
  const unknownEnv = resolveSceneEnvironment({ background: bgUnknownHall });
  for (const period of ['morning', 'afternoon', 'evening', 'night'] as const) {
    const indoorFx = computeDynamicOutdoorLighting({ timeOfDay: period, environmentResult: indoorEnv });
    const unknownFx = computeDynamicOutdoorLighting({ timeOfDay: period, environmentResult: unknownEnv });
    assert(
      !indoorFx.active &&
        indoorFx.imageCssFilter === 'none' &&
        indoorFx.overlayOpacity === 0 &&
        !unknownFx.active &&
        unknownFx.imageCssFilter === 'none' &&
        unknownFx.overlayOpacity === 0,
      `Indoor and unknown scenes must apply zero filter during ${period}`
    );
  }

  // ---------------------------------------------------------------------------
  // 4. Type B Full Scene Interaction Opt-In Rule
  // ---------------------------------------------------------------------------
  const fullSceneOptIn: InteractionAsset = {
    id: 'inter_lake_opt_in',
    name: 'Lake Outdoor Opt-In',
    type: 'full_scene',
    blobId: 'blob_lake_1',
    description: 'Outdoor lake interaction',
    participantIds: ['protagonist', 'draco_malfoy'],
    triggerTags: ['lake'],
    environment: 'outdoor',
    receiveEnvironmentalLighting: true,
    enabled: true,
    createdAt: 1000,
    updatedAt: 1000,
  };
  const fullSceneOptOut: InteractionAsset = {
    ...fullSceneOptIn,
    id: 'inter_lake_opt_out',
    receiveEnvironmentalLighting: false,
  };
  const fullSceneIndoor: InteractionAsset = {
    ...fullSceneOptIn,
    id: 'inter_sofa_indoor',
    environment: 'indoor',
    receiveEnvironmentalLighting: true,
  };

  assert(
    resolveSceneEnvironment({
      background: bgExplicitIndoor,
      activeInteraction: fullSceneOptIn,
    }).allowDynamicLighting === true,
    'Type B full_scene interaction opted into outdoor lighting applies outdoor filter'
  );
  assert(
    resolveSceneEnvironment({
      background: bgExplicitOutdoor,
      activeInteraction: fullSceneOptOut,
    }).allowDynamicLighting === false,
    'Type B full_scene without opt-in must NOT apply outdoor filter even if underlying background is outdoor'
  );
  assert(
    resolveSceneEnvironment({
      background: bgExplicitOutdoor,
      activeInteraction: fullSceneIndoor,
    }).allowDynamicLighting === false,
    'Type B full_scene marked indoor must never apply outdoor filter'
  );

  // ---------------------------------------------------------------------------
  // 5. Visual Settings Persistence, Toggles, and Non-Mutation Verification
  // ---------------------------------------------------------------------------
  (globalThis as any).window = { localStorage: makeMemoryLocalStorage() };
  assert(
    loadStoryPlayVisualSettings().showInGameClock === DEFAULT_STORYPLAY_VISUAL_SETTINGS.showInGameClock,
    'Default visual settings load cleanly'
  );
  const savedSettings = saveStoryPlayVisualSettings({
    showInGameClock: false,
    dynamicOutdoorLightingEnabled: false,
    outdoorLightingIntensity: 1.3,
  });
  const loadedSettings = loadStoryPlayVisualSettings();
  assert(
    loadedSettings.showInGameClock === false &&
      loadedSettings.dynamicOutdoorLightingEnabled === false &&
      loadedSettings.outdoorLightingIntensity === 1.3 &&
      (globalThis as any).window.localStorage.getItem(STORYPLAY_VISUAL_SETTINGS_STORAGE_KEY) !== null,
    'Visual settings save and load faithfully via localStorage'
  );

  const disabledOutdoorFx = computeDynamicOutdoorLighting({
    timeOfDay: 'evening',
    environmentResult: outdoorEnv,
    settings: savedSettings,
  });
  assert(
    !disabledOutdoorFx.active && disabledOutdoorFx.imageCssFilter === 'none',
    'Disabling Dynamic Outdoor Lighting immediately clears all outdoor CSS filters'
  );

  const normalizedFallback = normalizeStoryPlayVisualSettings({ outdoorLightingIntensity: NaN });
  assert(normalizedFallback.outdoorLightingIntensity === 1.0, 'Invalid intensity normalizes cleanly to 1.0');

  // Verify original background object was never mutated
  assert(
    bgExplicitOutdoor.environment === 'outdoor' &&
      bgExplicitOutdoor.blobId === 'blob_pitch' &&
      bgUnknownHall.environment === undefined,
    'Original BackgroundAsset metadata remains 100% untouched'
  );

  console.log('✅ All In-Game Clock & Dynamic Outdoor Lighting tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Clock & Outdoor Lighting tests failed:', err);
  process.exit(1);
});
