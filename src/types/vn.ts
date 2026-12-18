/**
 * Core type definitions for NovelCraft Visual Novel Engine & Asset Library
 */

export type ScaleMode = 'cover' | 'contain' | 'fill';

export type CharacterPosition = 'left' | 'center' | 'right' | 'custom';

export type LightingMood = 'day' | 'night' | 'sunset' | 'dim' | 'dungeon';

export type SceneEnvironmentType = 'indoor' | 'outdoor' | 'unknown';

export type AssetInitializationStatus = 'initialized' | 'pending' | 'placeholder';

export interface StoryPlayVisualSettings {
  showInGameClock: boolean;
  dynamicOutdoorLightingEnabled: boolean;
  outdoorLightingIntensity: number; // 0.5 to 1.5 multiplier (default 1.0)
}

export interface BackgroundAsset {
  id: string; // Unique slug identifier e.g. "bedroom_night"
  name: string; // Human-readable name e.g. "Slytherin Dorms - Midnight"
  aliases?: string[]; // Alternative names matched cleanly e.g. ["King's Cross", "Platform 9 3/4"]
  category?: string; // Organizational category e.g. "Hogwarts – Dormitories" or user-defined
  physicalLocation?: string; // Canonical physical place shared across visual variants e.g. "Dormitory Bedroom"
  visualVariant?: string; // Time of day, lighting, or visual variant e.g. "Day", "Midnight", "Morning"
  blobId: string; // IndexedDB blob reference
  description?: string;
  tags: string[]; // e.g. ["interior", "night", "hogwarts"]
  environment?: SceneEnvironmentType; // Explicit indoor/outdoor metadata (unknown/undefined -> no outdoor tint)
  scaleMode: ScaleMode;
  focalPoint: { x: number; y: number }; // 0 to 100 percentage
  zoom: number; // 0.5 to 2.0
  mimeType: string;
  fileSize: number;
  width?: number;
  height?: number;
  initializationStatus?: AssetInitializationStatus;
  bookId?: string; // Owning book ID or undefined/'shared' for shared starter assets
  isShared?: boolean; // Whether explicitly shared across all books
  createdAt?: number;
  updatedAt: number;
}

export interface CharacterExpression {
  expression: string; // e.g. "neutral", "happy", "sad", "angry", "surprised", "uncertain", "affectionate"
  blobId: string; // IndexedDB blob reference
  label: string; // Human readable label
  mimeType: string;
  updatedAt: number;
}

export type AgeProgressionPolicy = 'require_new' | 'keep_previous' | 'ask';

export type AgePendingResolutionStatus =
  | 'none'
  | 'needs_initialization'
  | 'ask_user'
  | 'keep_previous'
  | 'decide_later';

export type OutfitCategory =
  | 'school_uniform'
  | 'quidditch_uniform'
  | 'casual'
  | 'formal'
  | 'sleepwear'
  | 'sports_training'
  | 'custom';

export type StorySeason = 'spring' | 'summer' | 'autumn' | 'winter';

export interface CharacterOuterwearLayerAsset {
  blobId: string;
  label?: string;
  mimeType: string;
  updatedAt: number;
}

export interface CharacterSeasonalOutfitConfig {
  /** Optional outfit ID mapped to each season; omitted seasons fall back to outfit.seasons or default outfit */
  seasonOutfitIds?: Partial<Record<StorySeason, string>>;
  /** Optional winter outdoor overlay layers (layered over active outfit ONLY in winter + outdoor) */
  winterOuterwear?: {
    jacket?: CharacterOuterwearLayerAsset;
    scarf?: CharacterOuterwearLayerAsset;
  };
}

export interface AgeOutfitAsset {
  id: string;
  name: string;
  description?: string;
  category?: OutfitCategory;
  contextTags?: string[];
  seasons?: StorySeason[];
  isDefault?: boolean;
  expressions: Record<string, CharacterExpression>;
  defaultExpression: string;
  createdAt?: number;
  updatedAt: number;
}

export interface AgeAppearanceVariant {
  id: string;
  name: string;
  appearanceDescription?: string;
  expressions: Record<string, CharacterExpression>;
  defaultExpression: string;
  outfits?: Record<string, AgeOutfitAsset>;
  defaultOutfitId?: string;
  activeOutfitId?: string;
  seasonalOutfitConfig?: CharacterSeasonalOutfitConfig;
  createdAt: number;
  updatedAt: number;
}

export interface AgeAppearanceEntry {
  age: number;
  label?: string; // Optional display label e.g. "Year 1 (Hogwarts)", "Fourth Year"
  appearanceDescription?: string;
  expressions: Record<string, CharacterExpression>;
  defaultExpression: string;
  outfits?: Record<string, AgeOutfitAsset>;
  defaultOutfitId?: string;
  activeOutfitId?: string;
  seasonalOutfitConfig?: CharacterSeasonalOutfitConfig;
  defaultVariantId?: string; // Which appearance variant is default for this age
  variants?: Record<string, AgeAppearanceVariant>; // Support multiple appearances per age
  createdAt: number;
  updatedAt: number;
}

export type BookCharacterAgeStatus = 'known' | 'unspecified' | 'ambiguous_review';

export interface BookDetectedAgeSuggestion {
  suggestedAge: number;
  reason: string;
  source?: string;
  detectedAt: number;
}

export type BookOutfitSelectionSource =
  | 'default'
  | 'seasonal'
  | 'contextual'
  | 'ai_validated'
  | 'manual_override';

export interface BookCharacterOutfitState {
  activeOutfitId?: string; // undefined => default base appearance
  category?: OutfitCategory;
  contextReason?: string;
  activityKey?: string;
  location?: string;
  source: BookOutfitSelectionSource;
  sourceTurnId?: string;
  updatedAt: number;
}

export interface BookCharacterAgeState {
  characterId: string;
  currentAge?: number;
  ageStatus?: BookCharacterAgeStatus;
  activeAppearanceId?: string; // Variant ID within currentAge's AgeAppearanceEntry
  activeOutfitId?: string; // Book-specific outfit selection for active age appearance
  outfitState?: BookCharacterOutfitState; // Structured contextual outfit provenance per book
  currentAppearanceAge?: number; // Age represented by displayed sprite in this book
  pendingAppearanceAge?: number;
  pendingAppearanceStatus?: AgePendingResolutionStatus;
  ageProgressionPolicy?: AgeProgressionPolicy;
  detectedAgeSuggestion?: BookDetectedAgeSuggestion;
  updatedAt: number;
}

export interface AgeAppearanceHistoryEntry {
  id: string;
  age: number | null;
  label?: string;
  appearanceDescription?: string;
  expressionsSnapshot: Record<string, CharacterExpression>;
  defaultExpression: string;
  outfitsSnapshot?: Record<string, AgeOutfitAsset>;
  archivedAt: number;
  reason: 'aged_up' | 'replaced' | 'manual_archive';
}

export interface StoryTimelineEvent {
  id: string;
  label: string;
  yearsDelta: number;
  targetStoryYear?: number;
  characterIds?: string[];
  appliedAt: number;
}

export interface StoryTimelineConfig {
  enabled: boolean;
  unitLabel?: string; // e.g. "Year", "School Year", "Act"
  currentYearLabel?: string; // e.g. "Year 2"
  currentStoryYear?: number;
  currentStoryDate?: string; // Optional YYYY-MM-DD or readable date for birthday checks
  currentTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  appliedEvents: StoryTimelineEvent[];
}

export type BookWeekday =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';

export type TimeEngineStatus = 'confirmed' | 'inferred' | 'uncertain';

export type TimelineTransitionSource =
  | 'application'
  | 'user'
  | 'migration'
  | 'ai_proposal_validated';

export type TimelineTransitionDecision = 'accepted' | 'rejected' | 'uncertain' | 'no_op';

export interface TimelineTransitionRecord {
  id: string;
  timestamp: number;
  previousDate?: string;
  previousTime?: string;
  previousTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  newDate?: string;
  newTime?: string;
  newTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  reason: string;
  source: TimelineTransitionSource;
  status: TimelineTransitionDecision;
  sourceTurnId?: string;
  note?: string;
}

export interface BookTimeEngineState {
  bookId: string;
  currentDate?: string; // Canonical ISO YYYY-MM-DD (e.g. "1995-09-02")
  currentTime?: string; // 24-hour HH:mm (e.g. "09:15")
  timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  currentWeekday?: BookWeekday; // Deterministically derived from currentDate
  currentLocation?: string;
  timelineStatus: TimeEngineStatus;
  lastConfirmedUpdate?: {
    currentDate?: string;
    currentTime?: string;
    timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
    timestamp: number;
    sourceTurnId?: string;
  };
  lastUpdatedBy: TimelineTransitionSource;
  sourceTurnId?: string;
  timelineHistory: TimelineTransitionRecord[];
  migrationVersion?: number;
  preMigrationTimelineBackup?: {
    capturedAt: number;
    storyTimeline?: StoryTimelineConfig;
  };
}

export type TimetableRecurrence = 'weekly' | 'biweekly' | 'one_off';

export interface WeeklyTimetableEntry {
  id: string;
  subject: string;
  weekday: BookWeekday;
  startTime: string; // HH:mm 24-hour
  endTime: string; // HH:mm 24-hour
  classroom?: string;
  buildingOrLocation?: string;
  teacher?: string;
  houses: string[]; // e.g. ["Slytherin"] or ["Slytherin", "Gryffindor"] or ["All"]
  yearGroups: number[]; // e.g. [1], [2], [1, 2]
  recurrence: TimetableRecurrence;
  specificDate?: string; // Canonical YYYY-MM-DD for one_off classes/events
  description?: string;
  isActive: boolean;
  needsConfirmation?: boolean;
  source?: 'manual' | 'imported' | 'migrated';
  createdAt?: number;
  updatedAt?: number;
}

export type ScheduleExceptionType = 'cancelled' | 'rescheduled' | 'special_event';

export interface ScheduleExceptionRecord {
  id: string;
  lessonId?: string;
  subject?: string;
  date: string; // Canonical YYYY-MM-DD
  type: ScheduleExceptionType;
  newStartTime?: string;
  newEndTime?: string;
  newClassroom?: string;
  newTeacher?: string;
  newLocation?: string;
  reason?: string;
  affectedHouses?: string[];
  affectedYears?: number[];
  createdAt: number;
}

export interface BookScheduleConfig {
  protagonistHouse?: string;
  protagonistYear?: number;
  includeSunday?: boolean;
  lessons: WeeklyTimetableEntry[];
  exceptions: ScheduleExceptionRecord[];
  needsConfirmation?: boolean;
  updatedAt: number;
}

export type EventLedgerStatus =
  | 'scheduled'
  | 'upcoming'
  | 'in_progress'
  | 'attended'
  | 'missed'
  | 'cancelled'
  | 'rescheduled'
  | 'unknown';

export interface EventLedgerEntry {
  id: string;
  bookId: string;
  eventType:
    | 'class_attendance'
    | 'milestone'
    | 'schedule_exception'
    | 'encounter'
    | 'special_event'
    | 'event';
  subjectOrActivity: string;
  activityKey?: string;
  occurrenceDate?: string; // Canonical YYYY-MM-DD or readable date
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  location?: string;
  participants: string[];
  witnesses: string[];
  sourceTurnIds: string[];
  temporalConfidence: TemporalConfidence;
  status: EventLedgerStatus;
  timetableLessonId?: string;
  occurrenceNumber?: number;
  notes?: string;
  needsReview?: boolean;
  manualOverride?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type PlannedEventStatus = 'planned' | 'completed' | 'cancelled';

export type PlannedEventImportance = 'low' | 'normal' | 'high' | 'critical';

export type PlannedEventReminder = 'none' | 'same_day' | 'day_before' | 'one_hour_before';

export interface PlannedEventRecord {
  id: string;
  bookId: string;
  title: string;
  /** Canonical fictional date in YYYY-MM-DD format anchored to BookTimeEngineState */
  date: string;
  /** Optional 24-hour start time (HH:mm) */
  startTime?: string;
  /** Optional 24-hour end time (HH:mm) */
  endTime?: string;
  /** Optional physical location display text */
  location?: string;
  /** Optional stable MapLocationRecord.id linking this planned event to the book's World Map */
  mapLocationId?: string;
  /** Optional people/characters involved */
  participants?: string[];
  /** Optional description or additional notes */
  description?: string;
  /** Optional importance / priority */
  importance?: PlannedEventImportance;
  /** Optional reminder preference */
  reminderPreference?: PlannedEventReminder;
  /** Explicitly player-managed lifecycle status (never auto-completed by clock or AI) */
  status: PlannedEventStatus;
  /** Timestamp when explicitly marked completed by player */
  completedAt?: number;
  /** Timestamp when explicitly marked cancelled by player */
  cancelledAt?: number;
  /** Linked EventLedgerEntry.id once the player explicitly records a completed event in the Event Ledger */
  recordedLedgerEntryId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TurnTimeProposal {
  action?:
    | 'none'
    | 'advance_minutes'
    | 'advance_hours'
    | 'advance_days'
    | 'set_time_of_day'
    | 'set_time'
    | 'set_period'
    | 'explicit_date'
    | 'ambiguous'
    | 'uncertain';
  minutesDelta?: number;
  hoursDelta?: number;
  daysDelta?: number;
  targetTime?: string;
  targetTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  targetDate?: string;
  narrativeCue?: string;
  confidence?: 'confirmed' | 'explicit' | 'inferred' | 'uncertain' | 'vague';
}

export interface TurnScheduleProposal {
  type: 'attended' | 'missed' | 'cancelled' | 'rescheduled' | 'special_event';
  subject: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  newStartTime?: string;
  newEndTime?: string;
  location?: string;
  participants?: string[];
  reason?: string;
}

export interface CharacterStagingConfig {
  x: number; // Canvas horizontal percentage (-25..125, center anchor; 0..100 inside frame)
  y: number; // Canvas vertical percentage (-25..125, center anchor; 0..100 inside frame)
  scale: number; // Explicit uniform character size multiplier (0.4..1.8; 1.0 = 100%)
  flipped: boolean; // Horizontal mirror
  expression?: string; // Default expression key
  outfitId?: string; // Optional default outfit slug
  updatedAt?: number;
}

export type CharacterStagingField = 'x' | 'y' | 'scale' | 'flipped' | 'expression' | 'outfitId';

export interface ResolvedCharacterStaging {
  config: CharacterStagingConfig;
  hasSceneOverride: boolean;
  overriddenFields: CharacterStagingField[];
}

export interface CharacterAsset {
  id: string; // Unique slug identifier e.g. "draco"
  name: string; // Human-readable name e.g. "Draco Malfoy"
  aliases?: string[]; // Alternative names matched cleanly e.g. ["Draco", "Malfoy"]
  expressions: Record<string, CharacterExpression>; // key is expression slug
  defaultExpression: string; // default expression key
  description?: string;
  appearance?: string; // Physical appearance notes extracted/edited for the character
  age?: string; // Legacy/freeform age string if established in story
  role?: string; // Story role e.g. "Ally", "Rival", "Station Guard"
  tags?: string[];
  defaultScale: number; // Legacy fallback scale (0.4 - 1.8)
  defaultPosition: 'left' | 'center' | 'right';
  defaultStaging?: CharacterStagingConfig; // Global fallback default staging for this character
  initializationStatus?: AssetInitializationStatus;
  bookId?: string; // Owning book ID or undefined/'shared' for shared starter assets
  isShared?: boolean; // Whether explicitly shared across all books

  // Age-based appearance & sprite progression
  currentAge?: number; // Chronological current age (stored separately from currentAppearanceAge)
  birthYear?: number; // Optional birth year for timeline / birthday calculation
  birthDate?: string; // Optional birth date (e.g. "1980-06-05" or "June 5")
  currentAppearanceAge?: number; // Age represented by the currently displayed sprite
  ageProgressionPolicy?: AgeProgressionPolicy; // Default: 'require_new'
  pendingAppearanceAge?: number; // Age awaiting appearance resolution when aged up without sprite
  pendingAppearanceStatus?: AgePendingResolutionStatus;
  ageAppearances?: Record<string, AgeAppearanceEntry>; // Keyed by numeric age string e.g. "11", "12"
  appearanceHistory?: AgeAppearanceHistoryEntry[]; // Archived snapshots (never deletes old sprites)
  seasonalOutfitConfig?: CharacterSeasonalOutfitConfig; // Character-level seasonal & winter outerwear config
  pronounHint?: 'male' | 'female' | 'neutral'; // Optional pronoun for natural age notification text

  createdAt?: number;
  updatedAt: number;
}

export interface PendingSceneAsset {
  id: string; // Canonical normalized slug e.g. "kings_cross_station"
  name: string; // Display name e.g. "King's Cross Station"
  aliases: string[];
  description: string;
  detectedAt: number;
  skipped?: boolean;
}

export interface PendingCharacterAsset {
  id: string; // Canonical normalized slug e.g. "luna_lovegood"
  name: string; // Display name e.g. "Luna Lovegood"
  aliases: string[];
  description: string;
  appearance?: string;
  age?: string;
  role?: string;
  expressionRequested?: string;
  detectedAt: number;
  skipped?: boolean;
}

export interface SceneCharacterPlacement {
  characterId: string;
  characterName?: string; // Optional display name for uninitialized character silhouettes
  expression: string;
  outfitId?: string; // Optional outfit slug scoped to the active age appearance
  position: CharacterPosition;
  x?: number; // Unified center-anchored canvas X percentage (-25..125)
  y?: number; // Unified center-anchored canvas Y percentage (-25..125)
  coordinateVersion?: number; // 2 = unified canvas-percentage center coordinate system
  customX?: number; // Legacy custom X (0 - 100) preserved for backwards compatibility
  customY?: number; // Legacy custom Y (0 - 100) preserved for backwards compatibility
  scale?: number; // Explicit uniform size 0.4 - 1.8 (default 1.0)
  yOffset?: number; // Legacy vertical offset
  flipped?: boolean;
  isSpeaking?: boolean;
}

export interface SceneConfig {
  id: string;
  name: string;
  bookId?: string; // Owning book ID (undefined for shared starter templates)
  sourceSceneId?: string; // Starter scene ID when cloned on write for a specific book
  backgroundId: string;
  characters: SceneCharacterPlacement[];
  // Optional sparse scene-specific overrides keyed by canonical characterId.
  // Only explicitly overridden properties are stored here; all others inherit from global default.
  characterOverrides?: Record<string, Partial<CharacterStagingConfig>>;
  lighting?: LightingMood;
  environment?: SceneEnvironmentType; // Optional scene-level indoor/outdoor override
  dialogue?: {
    speaker: string;
    text: string;
    narration?: string;
  };
  createdAt: number;
  updatedAt: number;
}

export interface StoryChoice {
  id: string;
  text: string;
  promptHint?: string;
}

export type NarrativeMode = 'novel_roleplay' | 'interactive_dialogue' | 'free_flow';

export interface StructuredDialogueLine {
  speaker: string;
  text: string;
  narrative?: string;
  characterId?: string;
  expression?: string;
  emotion?: string;
  vocalDelivery?: string;
  protagonistExpression?: string;
  protagonistEmotion?: string;
}

export interface StructuredStoryBlock {
  type: 'narrative' | 'dialogue';
  text: string;
  speaker?: string;
  characterId?: string;
  expression?: string;
  emotion?: string;
  vocalDelivery?: string;
  protagonistExpression?: string;
  protagonistEmotion?: string;
}

export type SceneTransitionReason =
  | 'physical_arrival'
  | 'within_same_location'
  | 'dialogue_mention'
  | 'memory_recall'
  | 'in_transit'
  | 'uncertain'
  | 'unmatched_destination'
  | 'variant_change'
  | 'manual_override'
  | 'scene_continuity';

export type LocationDetectionStatus =
  | 'no_change'
  | 'transition_detected'
  | 'uncertain'
  | 'unmatched_destination';

export type LocationTransitionStage =
  | 'location_mention'
  | 'travel_intention'
  | 'departure_or_movement'
  | 'arrival'
  | 'established_presence'
  | 'memory_or_hypothetical'
  | 'same_location'
  | 'uncertain';

export type LocationEvidenceSource =
  | 'narration'
  | 'dialogue'
  | 'both'
  | 'context'
  | 'none';

export type LocationRejectionCategory =
  | 'objective_structural_error'
  | 'semantic_non_transition'
  | 'uncertainty_requires_confirmation';

export interface SceneTransitionUpdate {
  transition: boolean;
  location: string;
  previousLocation?: string;
  locationId?: string;
  sceneDescription?: string;
  reason?: SceneTransitionReason;
  arrivalSegmentIndex?: number;
  /** Semantic stage interpreted by the AI across narration, dialogue, and story context */
  transitionStage?: LocationTransitionStage;
  /** Where the supporting transition evidence originated */
  evidenceSource?: LocationEvidenceSource;
  /** Brief quote or factual summary of the story evidence supporting this interpretation */
  supportingEvidence?: string;
  /** Concise explanation of how the AI interpreted the movement/location context */
  interpretation?: string;
  /** Optional confidence signal from the AI */
  confidence?: 'high' | 'medium' | 'low';
}

export interface ExplicitLocationTransitionTarget {
  destinationName: string;
  destinationId?: string;
  backgroundId?: string;
  sceneId?: string;
  description?: string;
  isInitialized: boolean;
  source: 'scene' | 'background' | 'recent' | 'custom' | 'map';
  /** Optional stable MapLocationRecord.id for destination when initiated from or matched to the World Map */
  mapLocationId?: string;
  /** Optional stable MapLocationRecord.id of the departure location */
  originMapLocationId?: string;
  /** Ordered MapLocationRecord.id path for multi-step or direct route travel */
  routeLocationIds?: string[];
  /** Human-readable ordered location names along the selected route */
  routeLocationNames?: string[];
  /** Concise route summary (e.g., "Tower Courtyard -> Grand Staircase -> Observatory") */
  routeSummary?: string;
  /** Travel notes or constraints gathered along the selected route */
  travelConstraints?: string[];
}

export type BeatCharacterPresenceSource =
  | 'ai_beat'
  | 'dialogue_speaker'
  | 'narrative_action'
  | 'carried_same_location'
  | 'accompanying_traveler';

export interface BeatSceneCharacterState extends SceneCharacterPlacement {
  emotion?: string;
  presenceSource: BeatCharacterPresenceSource;
  actionCue?: string;
}

export interface BeatSceneState {
  beatId: string;
  segmentIndex: number;
  locationId: string;
  locationName?: string;
  locationDescription?: string;
  sceneId?: string;
  didTransition: boolean;
  transitionReason?: SceneTransitionReason;
  previousLocationId?: string;
  previousLocationName?: string;
  presentCharacters: BeatSceneCharacterState[];
  enteringCharacterIds: string[];
  leavingCharacterIds: string[];
  mentionedOnlyCharacterIds: string[];
  activeInteractionId: string | null;
}

export type AuthoritativeLocationSource =
  | 'initialization'
  | 'automatic_transition'
  | 'manual_override';

export interface LocationTransitionDecisionRecord {
  timestamp: number;
  aiProposedLocationId?: string;
  aiProposedLocationName?: string;
  aiProposedTransition: boolean;
  aiProposedReason?: string;
  /** AI's semantic interpretation of the proposed transition */
  aiInterpretation?: string;
  /** Classified semantic transition stage (mention, intention, departure, arrival, established presence, etc.) */
  transitionStage?: LocationTransitionStage;
  /** Whether supporting story evidence came from dialogue, narration, both, or broader context */
  evidenceSource?: LocationEvidenceSource;
  /** Concrete story excerpt/summary used to evaluate the proposal */
  supportingEvidence?: string;
  /** Exact application validation rule that accepted, held, or rejected the proposal */
  validationRule?: string;
  /** Distinguishes objective structural errors, semantic non-transitions, and genuine uncertainty */
  rejectionCategory?: LocationRejectionCategory;
  /** True when arrival is genuinely uncertain and the user should be offered confirmation */
  requiresUserConfirmation?: boolean;
  /** Objective check: whether the proposed destination exists in the active book */
  destinationExistsInBook?: boolean;
  /** Objective check: whether the proposed destination is consistent with the active book's location hierarchy */
  hierarchyConsistent?: boolean;
  acceptedLocationId: string;
  acceptedLocationName: string;
  accepted: boolean;
  didTransition: boolean;
  journeyPending?: boolean;
  pendingDestinationName?: string;
  detectionStatus?: LocationDetectionStatus;
  detectedDestinationId?: string;
  detectedDestinationName?: string;
  detectedDestinationDescription?: string;
  physicalLocationName?: string;
  physicalLocationKey?: string;
  selectedBackgroundId?: string;
  selectedVisualVariant?: string;
  backgroundMatched?: boolean;
  unmatchedDestination?: boolean;
  blockedByManualOverride?: boolean;
  locationSource: AuthoritativeLocationSource;
  overrideActive: boolean;
  decisionReason: string;
}

export interface BookAuthoritativeLocationState {
  locationId: string;
  locationName: string;
  physicalLocationName?: string;
  physicalLocationKey?: string;
  backgroundId?: string;
  visualVariant?: string;
  category?: string;
  locationDescription?: string;
  sceneId?: string;
  /** Optional stable MapLocationRecord.id linked to the current authoritative physical location */
  mapLocationId?: string;
  source: AuthoritativeLocationSource;
  overrideActive: boolean;
  version: number;
  updatedAt: number;
  lastConfirmedTransition?: {
    fromLocationId?: string;
    fromLocationName?: string;
    toLocationId: string;
    toLocationName: string;
    backgroundId?: string;
    visualVariant?: string;
    source: AuthoritativeLocationSource;
    reason: string;
    timestamp: number;
    turnId?: string;
  };
  pendingJourney?: {
    destinationId?: string;
    destinationName: string;
    startedAt: number;
  } | null;
  pendingConfirmation?: {
    locationId: string;
    locationName: string;
    backgroundId?: string;
    sceneId?: string;
    locationDescription?: string;
    interpretation?: string;
    aiInterpretation?: string;
    supportingEvidence?: string;
    evidenceSource?: LocationEvidenceSource;
    validationRule?: string;
    reason?: string;
    detectedAt: number;
  } | null;
  unmatchedDestination?: {
    locationId: string;
    locationName: string;
    locationDescription?: string;
    detectedAt: number;
    reason?: string;
  } | null;
  lastDecision?: LocationTransitionDecisionRecord;
}

export interface SceneSyncDiagnostics {
  beatId: string;
  segmentIndex: number;
  totalSegments: number;
  locationId: string;
  locationName: string;
  authoritativeLocationId?: string;
  authoritativeLocationName?: string;
  locationSource?: AuthoritativeLocationSource;
  overrideActive?: boolean;
  lastConfirmedTransition?: BookAuthoritativeLocationState['lastConfirmedTransition'];
  aiProposedLocationId?: string;
  aiProposedLocationName?: string;
  acceptedLocationId?: string;
  acceptedLocationName?: string;
  transitionDecisionReason?: string;
  journeyPending?: boolean;
  pendingDestinationName?: string;
  expectedBackgroundId: string;
  expectedBackgroundName: string;
  expectedBackgroundResolved: boolean;
  renderedBackgroundId: string | null;
  renderedBackgroundStatus: 'image' | 'full_scene_interaction' | 'fallback_placeholder' | 'loading';
  backgroundMatch: boolean;
  expectedCharacters: Array<{
    characterId: string;
    characterName: string;
    expression: string;
    position: CharacterPosition;
    x?: number;
    isSpeaking: boolean;
  }>;
  renderedCharacters: Array<{
    characterId: string;
    characterName: string;
    expression: string;
    x: number;
    y: number;
    isSpeaking: boolean;
    spriteStatus: 'resolved' | 'silhouette' | 'interaction_replaced';
  }>;
  charactersMatch: boolean;
  enteringCharacterIds: string[];
  leavingCharacterIds: string[];
  mentionedOnlyCharacterIds: string[];
  activeInteractionId: string | null;
  activeInteractionType: InteractionAssetType | null;
  skippedOrFailedUpdates: string[];
}

export interface StoryBeatSegment {
  id: string;
  speaker: string;
  text: string;
  narration?: string;
  characterId?: string;
  expression?: string;
  emotion?: string;
  vocalDelivery?: string;
  protagonistExpression?: string;
  protagonistEmotion?: string;
  sceneId?: string;
  backgroundId?: string;
  locationName?: string;
  locationDescription?: string;
  sceneUpdate?: SceneTransitionUpdate;
  locationDecision?: LocationTransitionDecisionRecord;
  characters?: Array<
    SceneCharacterPlacement & {
      emotion?: string;
      presenceSource?: BeatCharacterPresenceSource;
      actionCue?: string;
    }
  >;
  enteringCharacterIds?: string[];
  leavingCharacterIds?: string[];
  beatSceneState?: BeatSceneState;
  interactionUpdate?: TurnInteractionProposal;
  activeInteraction?: ActiveInteractionState | null;
  interactionDecision?: TurnInteractionDecisionRecord;
}

export interface StoryTurn {
  sceneId?: string;
  backgroundId: string;
  lighting?: LightingMood;
  locationName?: string;
  locationDescription?: string;
  sceneUpdate?: SceneTransitionUpdate;
  manualLocationOverride?: boolean;
  locationSource?: AuthoritativeLocationSource;
  locationVersion?: number;
  locationDecision?: LocationTransitionDecisionRecord;
  authoritativeLocation?: BookAuthoritativeLocationState;
  characters: {
    characterId: string;
    characterName?: string;
    expression: string;
    emotion?: string;
    outfitId?: string;
    position: CharacterPosition;
    customX?: number;
    customY?: number;
    scale?: number;
    yOffset?: number;
    flipped?: boolean;
    isSpeaking?: boolean;
  }[];
  speaker: string;
  dialogue: string;
  narration?: string;
  emotion?: string;
  vocalDelivery?: string;
  protagonistExpression?: string;
  protagonistEmotion?: string;
  choices?: StoryChoice[];
  soundCue?: string;
  fallbackWarnings?: string[];
  diagnostics?: AiRequestDiagnostics;
  // Extended narrative features
  segments?: StoryBeatSegment[];
  currentSegmentIndex?: number;
  narrativeMode?: NarrativeMode;
  isDecisionPoint?: boolean;
  // Turn/request idempotency tracking
  turnId?: string;
  requestId?: string;
  playerActionId?: string;
  providerResponseId?: string;
  // Structured continuity updates extracted from this beat
  memoryUpdates?: TurnMemoryUpdatePayload;
  // Optional AI-proposed time/schedule transitions (validated & committed by app only)
  timeProposal?: TurnTimeProposal;
  scheduleProposals?: TurnScheduleProposal[];
  // Optional AI-proposed outfit updates and application-validated outfit decisions
  outfitUpdates?: TurnOutfitProposal[];
  outfitDecisions?: TurnOutfitDecisionRecord[];
  // Optional AI-proposed interaction update and validated active interaction lifecycle state
  interactionUpdate?: TurnInteractionProposal;
  activeInteraction?: ActiveInteractionState | null;
  interactionDecision?: TurnInteractionDecisionRecord;
  beatSceneState?: BeatSceneState;
}

export type InteractionAssetType = 'character_sprite' | 'full_scene';

export type InteractionLifecycleAction = 'start' | 'continue' | 'end' | 'none';

export interface InteractionPositioning {
  x?: number; // Canvas horizontal percentage (0..100, default 50)
  y?: number; // Canvas vertical percentage (0..100, default 56)
  scale?: number; // Uniform scale multiplier (0.4..1.8, default 1.0)
  flipped?: boolean;
  scaleMode?: ScaleMode; // Optional for Type B full_scene ('cover' | 'contain' | 'fill')
}

export interface InteractionAsset {
  id: string;
  name: string;
  type: InteractionAssetType;
  blobId: string;
  description: string;
  location?: string; // Optional setting / location metadata (e.g. "Common Room", "Great Hall")
  participantIds: string[]; // 2+ stable character IDs (supports canonical 'protagonist' or CharacterAsset.id)
  triggerTags: string[]; // Optional keywords / contextual conditions
  positioning?: InteractionPositioning;
  enabled: boolean;
  mimeType?: string;
  fileSize?: number;
  width?: number;
  height?: number;
  bookId?: string;
  isShared?: boolean;
  environment?: SceneEnvironmentType;
  receiveEnvironmentalLighting?: boolean; // Only applies outdoor time-of-day lighting if true AND environment === 'outdoor'
  createdAt: number;
  updatedAt: number;
}

export interface SerializedInteractionAssetExport extends Omit<InteractionAsset, 'blobId'> {
  base64Data: string;
}

export interface InteractionPreviousSceneSnapshot {
  sceneId?: string;
  backgroundId: string;
  locationName?: string;
  locationDescription?: string;
  lighting?: LightingMood;
  characters: SceneCharacterPlacement[];
}

export interface ActiveInteractionState {
  interactionId: string;
  interactionName: string;
  interactionType: InteractionAssetType;
  participantIds: string[];
  lifecycleState: 'active';
  startedAtTurnId?: string;
  startedAt?: number;
  lastContinuedTurnId?: string;
  reason?: string;
  source?: 'automatic' | 'ai_redetect' | 'manual_override';
  previousSceneState?: InteractionPreviousSceneSnapshot;
}

export interface ManualInteractionOverrideState {
  bookId: string;
  storyId?: string;
  mode: 'asset' | 'none';
  interactionId?: string;
  interactionName?: string;
  interactionType?: InteractionAssetType;
  participantIds?: string[];
  sceneKey: string;
  sceneId?: string;
  backgroundId?: string;
  locationName?: string;
  previousSceneState?: InteractionPreviousSceneSnapshot;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export interface TurnInteractionProposal {
  action: InteractionLifecycleAction;
  interactionId?: string;
  participantIds?: string[];
  activeParticipantIds?: string[];
  mentionedOnlyCharacterIds?: string[];
  observerCharacterIds?: string[];
  sceneInterpretation?: string;
  locationAssessment?: string;
  confidence?: 'high' | 'medium' | 'low';
  startSegmentIndex?: number;
  endSegmentIndex?: number;
  reason?: string;
}

export interface InteractionCandidateDiagnostic {
  interactionId: string;
  interactionName: string;
  interactionType: InteractionAssetType;
  description: string;
  location?: string;
  assetParticipantIds: string[];
  score: number;
  accepted: boolean;
  rejectionReason?: string;
  evidence: string[];
  participantMatchOk: boolean;
  timingMatchOk: boolean;
  locationMatchOk?: boolean;
}

export interface TurnInteractionDecisionRecord {
  action: InteractionLifecycleAction;
  interactionId?: string;
  interactionName?: string;
  interactionType?: InteractionAssetType;
  participantIds?: string[];
  source:
    | 'ai_validated'
    | 'ai_redetect'
    | 'manual_override'
    | 'manual_suppressed'
    | 'contextual'
    | 'lifecycle_continue'
    | 'lifecycle_end'
    | 'none';
  reason: string;
  aiProposedAction?: string;
  aiProposedInteractionId?: string;
  aiProposalAccepted?: boolean;
  aiProposalRejectionReason?: string;
  aiSceneInterpretation?: string;
  aiConfidence?: 'high' | 'medium' | 'low';
  aiDirectionConsidered?: string;
  currentSceneLocation?: string;
  currentBeatText?: string;
  detectedAction?: string;
  detectedParticipantIds?: string[];
  passiveParticipantIds?: string[];
  mentionedCharacterIds?: string[];
  matchedAssetDescription?: string;
  matchScore?: number;
  matchingEvidence?: string[];
  candidateEvaluations?: InteractionCandidateDiagnostic[];
  activationSucceeded?: boolean;
  overrideActive?: boolean;
  overrideMode?: 'asset' | 'none';
  overrideReleaseCondition?: string;
}

export interface TurnOutfitProposal {
  characterId: string;
  characterName?: string;
  outfitId: string; // 'default' | '__default_base__' | named outfit id
  reason?: string;
}

export interface TurnOutfitDecisionRecord {
  characterId: string;
  characterName?: string;
  previousOutfitId?: string;
  resolvedOutfitId?: string; // undefined => base default appearance
  resolvedOutfitName: string;
  category?: OutfitCategory;
  source: BookOutfitSelectionSource;
  reason: string;
  activityKey?: string;
  aiProposedOutfitId?: string;
  aiProposalAccepted?: boolean;
  aiProposalRejectionReason?: string;
  season?: StorySeason | null;
  locationEnvironment?: 'indoor' | 'outdoor';
  winterOuterwear?: {
    active: boolean;
    jacket: boolean;
    scarf: boolean;
  };
}

export type MemoryConfidenceStatus = 'confirmed' | 'inferred' | 'needs_review';
export type HistoricalMemoryBackfillStatus = 'not_started' | 'in_progress' | 'completed' | 'paused';

export type MemoryAgreementStatus = 'proposed' | 'active' | 'fulfilled' | 'broken' | 'rejected';

export interface MemoryAgreementHistoryEntry {
  status: MemoryAgreementStatus;
  reason?: string;
  turnId?: string;
  timestamp: number;
}

export type MemoryProvenance =
  | 'player_input'
  | 'verified_story_event'
  | 'imported_canon'
  | 'ai_claim_unverified'
  | 'speculative';

export type MemoryEpistemicStatus =
  | 'occurred'
  | 'character_belief'
  | 'character_claim'
  | 'uncertain';

export interface StoryAgreementMemory {
  id: string;
  participants: string[];
  proposer?: string;
  accepter?: string;
  summary: string;
  conditions: string[];
  obligations: string[];
  consequences?: string;
  status: MemoryAgreementStatus;
  statusHistory: MemoryAgreementHistoryEntry[];
  sourceTurnIds: string[];
  sourceMessageIds: string[];
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  extractedFromLegacy?: boolean;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  occurredAt?: MemoryTemporalRecord;
  recordedAt?: number;
  temporalConfidence?: TemporalConfidence;
  needsReview?: boolean;
  manualOverride?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type StoryFactCategory =
  | 'revealed_info'
  | 'secret'
  | 'discovery'
  | 'decision'
  | 'settled_fact';

export interface StoryFactMemory {
  id: string;
  category: StoryFactCategory;
  summary: string;
  details?: string;
  subjects: string[];
  knownBy: string[];
  unawareCharacters?: string[];
  doNotRequestion?: boolean;
  sourceTurnIds: string[];
  sourceMessageIds: string[];
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  extractedFromLegacy?: boolean;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  occurredAt?: MemoryTemporalRecord;
  recordedAt?: number;
  temporalConfidence?: TemporalConfidence;
  needsReview?: boolean;
  manualOverride?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type StoryEventCategory =
  | 'event'
  | 'consequence'
  | 'conflict'
  | 'unresolved_task'
  | 'class_attendance'
  | 'milestone';

export type ChronologicalEventSubType =
  | 'first_day'
  | 'class_attendance'
  | 'milestone'
  | 'encounter'
  | 'location_transition'
  | 'task'
  | 'event';

export type TemporalConfidence = 'confirmed' | 'inferred' | 'unknown';
export type EventTemporalStatus = 'historical' | 'ongoing' | 'recurring' | 'current';

export interface MemoryTemporalRecord {
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  schoolDayLabel?: string;
  temporalConfidence: TemporalConfidence;
  note?: string;
}

export interface MemoryRecallRecord {
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  turnId?: string;
  recalledBy?: string;
  recordedAt: number;
  note?: string;
}

export interface StoryEventMemory {
  id: string;
  occurrenceId?: string;
  category: StoryEventCategory;
  chronologicalEventType?: ChronologicalEventSubType;
  summary: string;
  consequences?: string[];
  participants: string[];
  witnessedBy: string[];
  resolved: boolean;
  resolutionNote?: string;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  schoolDayLabel?: string;
  location?: string;
  chapterLabel?: string;
  activityKey?: string;
  subjectName?: string;
  occurrenceNumber?: number;
  occurredAt?: MemoryTemporalRecord;
  recordedAt?: number;
  recalledAt?: MemoryRecallRecord[];
  temporalConfidence?: TemporalConfidence;
  temporalStatus?: EventTemporalStatus;
  sourceTurnIds: string[];
  sourceMessageIds: string[];
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  extractedFromLegacy?: boolean;
  needsReview?: boolean;
  manualOverride?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type CharacterKnowledgeAcquisition = 'witnessed' | 'told' | 'inferred' | 'experienced';

export interface CharacterKnowledgeItem {
  id: string;
  factId?: string;
  summary: string;
  acquisition: CharacterKnowledgeAcquisition;
  sourceCharacter?: string;
  turnId?: string;
  sourceMessageIds?: string[];
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  occurredAt?: MemoryTemporalRecord;
  recordedAt?: number;
  recalledAt?: MemoryRecallRecord[];
  temporalConfidence?: TemporalConfidence;
  temporalStatus?: EventTemporalStatus;
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
  chronologicalOrder?: number;
  extractedFromLegacy?: boolean;
  needsReview?: boolean;
  manualOverride?: boolean;
  timestamp: number;
}

export interface CharacterKnowledgeState {
  characterKey: string;
  characterId?: string;
  /** Optional stable reference to BookCanonCodex character ID (avoids duplicating static canon profile) */
  canonCharacterId?: string;
  characterName: string;
  knownFacts: CharacterKnowledgeItem[];
  beliefs: string[];
  unawareOf: string[];
  obligations: string[];
  updatedAt: number;
}

export interface CharacterDynamicStateRecord {
  canonCharacterId: string;
  characterName: string;
  currentEmotionalState?: string;
  psychologicalShift?: string;
  activeGoals?: string[];
  recentDevelopments?: string[];
  lastUpdatedTurnId?: string;
  updatedAt: number;
}

export type RelationshipDevelopmentType =
  | 'trust'
  | 'conflict'
  | 'alliance'
  | 'betrayal'
  | 'romantic'
  | 'shared_experience'
  | 'other';

export type RelationshipStateKind =
  | 'romantic_feeling'
  | 'romantic_pursuit'
  | 'established_relationship'
  | 'rejected_advance'
  | 'relationship_decision'
  | 'unresolved_conflict'
  | 'general';

export interface RelationshipDevelopmentMemory {
  id: string;
  participants: [string, string];
  /** Optional stable references to BookCanonCodex character & relationship IDs */
  characterAId?: string;
  characterBId?: string;
  canonRelationshipId?: string;
  type: RelationshipDevelopmentType;
  /** Structured facet distinguishing feelings, pursuit, established relationships, rejections, decisions, and conflicts */
  stateKind?: RelationshipStateKind;
  /** Optional lifecycle status (active, superseded by later decision, resolved, or background) */
  relationshipStatus?: 'active' | 'superseded' | 'resolved' | 'background';
  summary: string;
  impact?: string;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  occurredAt?: MemoryTemporalRecord;
  recordedAt?: number;
  temporalConfidence?: TemporalConfidence;
  sourceTurnIds: string[];
  sourceMessageIds: string[];
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  extractedFromLegacy?: boolean;
  needsReview?: boolean;
  manualOverride?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TurnMemoryAgreementUpdateInput {
  participants?: string[];
  proposer?: string;
  accepter?: string;
  summary: string;
  conditions?: string[];
  obligations?: string[];
  consequences?: string;
  status: MemoryAgreementStatus;
  reason?: string;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  temporalConfidence?: TemporalConfidence;
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
}

export interface TurnMemoryFactUpdateInput {
  category?: StoryFactCategory;
  summary: string;
  details?: string;
  subjects?: string[];
  knownBy?: string[];
  unawareCharacters?: string[];
  doNotRequestion?: boolean;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  temporalConfidence?: TemporalConfidence;
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
}

export interface TurnMemoryEventUpdateInput {
  category?: StoryEventCategory;
  chronologicalEventType?: ChronologicalEventSubType;
  summary: string;
  consequences?: string[];
  participants?: string[];
  witnessedBy?: string[];
  resolved?: boolean;
  resolutionNote?: string;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  schoolDayLabel?: string;
  location?: string;
  chapterLabel?: string;
  activityKey?: string;
  subjectName?: string;
  occurrenceNumber?: number;
  temporalConfidence?: TemporalConfidence;
  temporalStatus?: EventTemporalStatus;
  isRecallOnly?: boolean;
  recalledBy?: string;
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
}

export interface TurnMemoryCharacterKnowledgeInput {
  character: string;
  knownFact?: string;
  acquisition?: CharacterKnowledgeAcquisition;
  sourceCharacter?: string;
  belief?: string;
  unawareOf?: string;
  obligation?: string;
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
}

export interface TurnMemoryRelationshipUpdateInput {
  participants: string[];
  type?: RelationshipDevelopmentType;
  stateKind?: RelationshipStateKind;
  relationshipStatus?: 'active' | 'superseded' | 'resolved' | 'background';
  summary: string;
  impact?: string;
  confidence?: MemoryConfidenceStatus;
  provenance?: MemoryProvenance;
  epistemicStatus?: MemoryEpistemicStatus;
  evidenceQuote?: string;
}

export interface TurnMemoryUpdatePayload {
  agreements?: TurnMemoryAgreementUpdateInput[];
  facts?: TurnMemoryFactUpdateInput[];
  events?: TurnMemoryEventUpdateInput[];
  characterKnowledge?: TurnMemoryCharacterKnowledgeInput[];
  relationships?: TurnMemoryRelationshipUpdateInput[];
}

export interface StoryLocationTransitionEntry {
  location: string;
  locationId?: string;
  physicalLocation?: string;
  backgroundId?: string;
  visualVariant?: string;
  previousLocation?: string;
  source?: 'automatic' | 'manual' | 'initialization';
  cause?: string;
  inBookDate?: string;
  inBookTime?: string;
  timeOfDay?: string;
  turnId: string;
  timestamp: number;
}

export interface HistoricalMemoryBackfillState {
  status: HistoricalMemoryBackfillStatus;
  mode?: 'conservative' | 'ai_assisted';
  totalEligibleMessages: number;
  totalTurnGroups?: number;
  processedMessageIds: string[];
  lastProcessedIndex: number;
  batchSize: number;
  recoveredCount: number;
  needsReviewCount: number;
  lastBatchAt?: number;
  completedAt?: number;
  preBackfillSnapshotSavedAt?: number;
  lastError?: string;
}

export interface StoryTimelineSnapshot {
  currentYearLabel?: string;
  currentStoryYear?: number;
  currentStoryDate?: string;
  currentTime?: string;
  weekday?: string;
  currentTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  timelineStatus?: TimeEngineStatus;
  schoolDayNumber?: number;
  schoolDayLabel?: string;
  chapterLabel?: string;
  firstDayCompleted?: boolean;
  source?: string;
  sourceTurnId?: string;
  updatedAt: number;
}

export interface CompletedActivityOccurrenceRecord {
  occurrenceId: string;
  occurrenceNumber: number;
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  temporalConfidence: TemporalConfidence;
  location?: string;
  participants?: string[];
  sourceTurnIds: string[];
  summary?: string;
}

export interface CompletedStoryActivityRecord {
  activityKey: string;
  displayName: string;
  category: 'class' | 'milestone' | 'event';
  occurrenceCount: number;
  firstTurnId?: string;
  lastTurnId?: string;
  firstDate?: string;
  lastDate?: string;
  participants: string[];
  occurrences?: CompletedActivityOccurrenceRecord[];
}

export interface StoryMemoryState {
  version: number;
  chronologyVersion?: number;
  temporalVersion?: number;
  lastProcessedMessageId?: string;
  lastProcessedTurnId?: string;
  updatedAt: number;
  currentLocation?: string;
  currentLocationId?: string;
  timelineSnapshot?: StoryTimelineSnapshot;
  completedActivities?: Record<string, CompletedStoryActivityRecord>;
  eventLedger?: EventLedgerEntry[];
  locationHistory?: StoryLocationTransitionEntry[];
  agreements: StoryAgreementMemory[];
  facts: StoryFactMemory[];
  events: StoryEventMemory[];
  characterKnowledge: Record<string, CharacterKnowledgeState>;
  /** Dynamic per-character emotional/psychological/goal state keyed by canonCharacterId */
  characterDynamicStates?: Record<string, CharacterDynamicStateRecord>;
  relationships: RelationshipDevelopmentMemory[];
  historicalBackfill?: HistoricalMemoryBackfillState;
  preBackfillBackup?: Omit<StoryMemoryState, 'preBackfillBackup'>;
}

// =========================================================================
// Canon Knowledge & Universe Reference Architecture
// (Strictly separated from Book-Specific Story Memory & AU Overrides)
// =========================================================================

export type CanonEntityCategory =
  | 'character'
  | 'house'
  | 'family'
  | 'location'
  | 'object_spell'
  | 'historical_event'
  | 'timeline';

export type CanonVerificationStatus =
  | 'verified_canon'
  | 'external_cached'
  | 'user_custom'
  | 'uncertain_needs_review';

export type CanonSourceType =
  | 'curated_canon'
  | 'wizarding_world'
  | 'hp_lexicon'
  | 'web_search'
  | 'user_imported';

export interface CanonSourceReference {
  title: string;
  url?: string;
  publisher?: string;
  sourceType: CanonSourceType;
  reliability: 'authoritative' | 'secondary' | 'community_uncertain';
  retrievedAt?: number;
}

export interface CanonEntityRelationship {
  targetId?: string;
  targetName: string;
  relation: string;
}

export interface CanonEntityEntry {
  id: string;
  universeId: string;
  category: CanonEntityCategory;
  canonicalName: string;
  aliases: string[];
  attributes: Record<string, string>;
  description: string;
  keyTraits?: string[];
  relationships?: CanonEntityRelationship[];
  timePeriod?: string;
  sourceReferences: CanonSourceReference[];
  verificationStatus: CanonVerificationStatus;
  isCustomOrEdited?: boolean;
  importBatchId?: string;
  importSourceLabel?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CanonCollection {
  id: string;
  name: string;
  universeSlug: string;
  description: string;
  authoritativeSources: string[];
  entries: CanonEntityEntry[];
  isBuiltInSeed?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CanonImportValidationResult {
  ok: boolean;
  format?: 'json' | 'line_notes';
  batchId?: string;
  sourceLabel: string;
  entries: CanonEntityEntry[];
  errors: string[];
  error?: string;
  requiresConfirmation: boolean;
  totalLinesChecked: number;
}

export interface CanonImportBatchSummary {
  batchKey: string;
  collectionId: string;
  collectionName: string;
  createdAt: number;
  sourceLabel: string;
  entryCount: number;
  preExistingCount: number;
  plainTextPlaceholderCount: number;
  looksLikePlainTextMisparse: boolean;
  entryIds: string[];
  sampleEntries: Array<{
    id: string;
    canonicalName: string;
    category: CanonEntityCategory;
    description: string;
    hasAttributes: boolean;
  }>;
  allEntriesPreview: Array<{
    id: string;
    canonicalName: string;
    category: CanonEntityCategory;
    description: string;
  }>;
}

export interface CanonImportRollbackBackup {
  backupId: string;
  createdAt: number;
  collectionId: string;
  collectionName: string;
  batchKey: string;
  sourceLabel: string;
  deletedCount: number;
  deletedEntries: CanonEntityEntry[];
}

export type CanonAdherenceMode = 'strict_canon' | 'flexible_canon' | 'disabled';

export type CanonDeviationProvenance =
  | 'player_manual'
  | 'explicit_source_doc'
  | 'ai_suggested_unconfirmed'
  | 'imported_book'
  | 'legacy_unverified';

export type CanonEvidenceSourceType =
  | 'manual_ui'
  | 'canon_review_confirmation'
  | 'story_bible'
  | 'game_bible'
  | 'story_memory_fact'
  | 'story_memory_event'
  | 'imported_book_package'
  | 'unknown';

export type CanonEvidenceClassification =
  | 'explicit_instruction'
  | 'ordinary_narrative'
  | 'character_description'
  | 'dialogue'
  | 'inference'
  | 'auto_generated_memory'
  | 'manual_override'
  | 'unsupported_inference';

export interface BookCanonDeviation {
  id: string;
  entityId?: string;
  entityName: string;
  attributeKey: string;
  canonicalValue?: string;
  bookOverrideValue: string;
  reason?: string;
  createdAt: number;
  /** Trustworthy provenance showing how this override was authorized */
  provenance?: CanonDeviationProvenance;
  /** Specific origin type (manual UI, Story Bible, Game Bible, imported book, etc.) */
  sourceType?: CanonEvidenceSourceType;
  /** Human-readable source document or record label */
  sourceLabel?: string;
  /** Optional record ID (e.g. Story Memory fact/event ID) */
  sourceRecordId?: string;
  /** Exact supporting instruction or quote that established this override */
  sourceExcerpt?: string;
  /** Classification of the source text */
  sourceClassification?: CanonEvidenceClassification;
  /** Whether explicitly stored on BookCanonConfig or dynamically verified from a source document */
  storageKind?: 'explicitly_stored' | 'inferred_from_document';
}

export interface CanonAuSuggestion {
  id: string;
  entityId: string;
  entityName: string;
  attributeKey: string;
  canonicalValue: string;
  suggestedValue: string;
  sourceType: CanonEvidenceSourceType;
  sourceLabel: string;
  sourceRecordId?: string;
  sourceExcerpt: string;
  sourceClassification: CanonEvidenceClassification;
  confidence: 'ambiguous_suggestion' | 'unsupported_legacy_match';
  explanation: string;
  wouldHaveTriggeredLegacyDetector?: boolean;
}

export interface RejectedAuSuggestionRecord {
  entityName: string;
  attributeKey: string;
  suggestedValue: string;
  rejectedAt: number;
}

// =========================================================================
// Book Canon: Structured Character & Relationship Codex
// (Persistent entity-based per-book canon cleanly separated from dynamic StoryMemoryState)
// =========================================================================

export type CodexCharacterNarrativeRole =
  | 'protagonist'
  | 'deuteragonist'
  | 'antagonist'
  | 'mentor'
  | 'ally'
  | 'rival'
  | 'supporting'
  | 'recurring'
  | 'minor'
  | 'other';

export type CodexRecordProvenance =
  | 'manual'
  | 'migrated_asset'
  | 'migrated_story_bible'
  | 'migrated_canon_collection'
  | 'migrated_continuity_rule'
  | 'migrated_memory';

export interface CodexCharacterRecord {
  id: string;
  name: string;
  aliases: string[];
  /** Optional link to book-scoped CharacterAsset.id */
  linkedAssetId?: string;
  age?: string;
  demographicDetails?: string;
  narrativeRole: CodexCharacterNarrativeRole;
  affiliations: string[];
  backgroundHistory?: string;
  corePersonality?: string;
  valuesAndBeliefs?: string;
  motivationsAndAmbitions?: string;
  strengths: string[];
  weaknesses: string[];
  fearsAndInsecurities: string[];
  speechPatternsAndVocabulary?: string;
  behaviouralTendencies?: string;
  /** Established character boundaries, hard constraints, and behavioural limits */
  boundariesAndConstraints: string[];
  /** Extensible custom key-value attributes (e.g. House, Blood Status, Wand, Title) */
  customAttributes: Record<string, string>;
  tags: string[];
  notes?: string;
  provenance?: CodexRecordProvenance;
  createdAt: number;
  updatedAt: number;
}

export interface CodexRelationshipRecord {
  id: string;
  /** Stable reference to CodexCharacterRecord.id for Character A */
  characterAId: string;
  /** Stable reference to CodexCharacterRecord.id for Character B */
  characterBId: string;
  /** Supports overlapping / multi-type relationships (e.g. ["Sibling", "Rival", "Reluctant Ally"]) */
  relationshipTypes: string[];
  /** Established canonical relationship summary */
  description: string;
  /** Asymmetric perspective: how Character A views, feels about, and treats Character B */
  perspectiveAtoB?: string;
  /** Asymmetric perspective: how Character B views, feels about, and treats Character A */
  perspectiveBtoA?: string;
  /** Shared canonical history prior to or established in this book */
  sharedHistory?: string;
  /** Recurring interaction patterns and established power/emotional dynamics */
  establishedDynamics?: string;
  /** Boundaries, tensions, secrets, or taboo topics between A and B */
  boundariesAndTensions?: string;
  tags: string[];
  notes?: string;
  provenance?: CodexRecordProvenance;
  createdAt: number;
  updatedAt: number;
}

export type CodexWorldLoreCategory =
  | 'world'
  | 'setting'
  | 'faction'
  | 'location'
  | 'magic_system'
  | 'object'
  | 'culture'
  | 'rule'
  | 'other';

export interface CodexWorldLoreRecord {
  id: string;
  title: string;
  category: CodexWorldLoreCategory;
  summary: string;
  details?: string;
  /** Stable references to related CodexCharacterRecord.id values */
  relatedCharacterIds: string[];
  customAttributes: Record<string, string>;
  tags: string[];
  provenance?: CodexRecordProvenance;
  createdAt: number;
  updatedAt: number;
}

export interface CodexTimelineEventRecord {
  id: string;
  title: string;
  eraOrDate?: string;
  chronologicalOrder?: number;
  summary: string;
  details?: string;
  /** Stable references to participating CodexCharacterRecord.id values */
  participantCharacterIds: string[];
  locationName?: string;
  consequences?: string;
  tags: string[];
  provenance?: CodexRecordProvenance;
  createdAt: number;
  updatedAt: number;
}

export type CodexGeneralFactScope =
  | 'world'
  | 'character'
  | 'relationship'
  | 'plot'
  | 'rule';

export interface CodexGeneralFactRecord {
  id: string;
  statement: string;
  scope: CodexGeneralFactScope;
  priority: 'authoritative' | 'standard';
  /** Optional stable references to CodexCharacterRecord.id values */
  relatedCharacterIds: string[];
  /** Optional stable references to CodexRelationshipRecord.id values */
  relatedRelationshipIds: string[];
  sourceLabel?: string;
  tags: string[];
  provenance?: CodexRecordProvenance;
  createdAt: number;
  updatedAt: number;
}

export interface CodexMigrationAuditRecord {
  migratedAt: number;
  sources: string[];
  addedCharacters: number;
  addedRelationships: number;
  addedWorldLore: number;
  addedTimelineEvents: number;
  addedGeneralFacts: number;
  linkedMemoryRecords: number;
}

export interface BookCanonCodex {
  version: number;
  characters: CodexCharacterRecord[];
  relationships: CodexRelationshipRecord[];
  worldLore: CodexWorldLoreRecord[];
  timelineEvents: CodexTimelineEventRecord[];
  generalFacts: CodexGeneralFactRecord[];
  migrationHistory?: CodexMigrationAuditRecord[];
  updatedAt: number;
}

export interface BookCanonConfig {
  enabled: boolean;
  collectionId?: string;
  adherenceMode: CanonAdherenceMode;
  enableExternalSearch?: boolean;
  deviations: BookCanonDeviation[];
  /** Player-rejected AU suggestions or suppressed document matches so they never reappear */
  rejectedAuSuggestions?: RejectedAuSuggestionRecord[];
  /** Book-specific structured Character & Relationship Codex (5 sections) */
  codex?: BookCanonCodex;
  updatedAt?: number;
}

export type CanonFactSourceKind =
  | 'book_canon_rule'
  | 'book_au_override'
  | 'universe_canon_entry'
  | 'story_bible_extracted'
  | 'codex_character'
  | 'codex_relationship'
  | 'codex_world_lore'
  | 'codex_timeline_event'
  | 'codex_general_fact';

export type CanonAuthorityTier = 1 | 2 | 3 | 4 | 5;

export interface CanonFactAuditItem {
  id: string;
  label: string;
  factText: string;
  sourceKind: CanonFactSourceKind;
  authorityTier: CanonAuthorityTier;
  included: boolean;
  inclusionReason?: string;
  exclusionReason?: string;
  truncated?: boolean;
  originalChars?: number;
  sentChars?: number;
  matchedEntities?: string[];
  attributeKey?: string;
  provenance?: string;
}

export type CanonConflictSourceKind =
  | 'story_memory_fact'
  | 'story_memory_relationship'
  | 'story_memory_event'
  | 'conversation_history'
  | 'character_profile'
  | 'story_summary';

export interface CanonFactConflictItem {
  id: string;
  canonFactId: string;
  canonFactLabel: string;
  canonFactText: string;
  conflictSource: CanonConflictSourceKind;
  conflictSourceLabel: string;
  conflictSourceId?: string;
  conflictExcerpt: string;
  explanation: string;
  resolutionDirective: string;
}

export interface CanonFactsAssemblyReport {
  assembledAt: number;
  bookId?: string;
  collectionName?: string;
  adherenceMode: CanonAdherenceMode;
  totalLoadedCount: number;
  loadedCounts: {
    bookCanonRules: number;
    bookAuOverrides: number;
    universeEntries: number;
    codexCharacters?: number;
    codexRelationships?: number;
    codexWorldLore?: number;
    codexTimelineEvents?: number;
    codexGeneralFacts?: number;
  };
  includedCount: number;
  excludedCount: number;
  included: CanonFactAuditItem[];
  excluded: CanonFactAuditItem[];
  anyTruncated: boolean;
  anySummarized: boolean;
  truncationNotes: string[];
  conflicts: CanonFactConflictItem[];
  promptSectionChars: number;
  estimatedTokens: number;
  promptSectionText: string;
  authorityHierarchyApplied: boolean;
  providerParitySignature: string;
}

export interface CanonContradictionItem {
  id: string;
  entityId: string;
  entityName: string;
  category: CanonEntityCategory;
  attributeKey: string;
  canonicalValue: string;
  detectedValue: string;
  detectedExcerpt: string;
  severity: 'unambiguous_error' | 'ambiguous_review';
  isIntentionalAuOverride: boolean;
  autoCorrected: boolean;
  reason: string;
  sourceReference?: string;
}

export interface CanonValidationReport {
  checkedAt: number;
  adherenceMode: CanonAdherenceMode;
  contradictions: CanonContradictionItem[];
  autoCorrectedCount: number;
  unresolvedAmbiguousCount: number;
  auOverridesRespectedCount: number;
}

export interface CanonExternalLookupCacheEntry {
  cacheKey: string;
  universeSlug: string;
  query: string;
  summary: string;
  attributes: Record<string, string>;
  category: CanonEntityCategory;
  canonicalName: string;
  sourceReferences: CanonSourceReference[];
  verificationStatus: CanonVerificationStatus;
  uncertainNotes?: string;
  cachedAt: number;
}

export interface SerializedCharacterExpression extends Omit<CharacterExpression, 'blobId'> {
  base64Data: string;
}

export interface SerializedCharacterOuterwearLayerAsset
  extends Omit<CharacterOuterwearLayerAsset, 'blobId'> {
  base64Data: string;
}

export interface SerializedCharacterSeasonalOutfitConfig {
  seasonOutfitIds?: Partial<Record<StorySeason, string>>;
  winterOuterwear?: {
    jacket?: SerializedCharacterOuterwearLayerAsset;
    scarf?: SerializedCharacterOuterwearLayerAsset;
  };
}

export interface SerializedAgeOutfitAsset {
  id: string;
  name: string;
  description?: string;
  category?: OutfitCategory;
  contextTags?: string[];
  seasons?: StorySeason[];
  isDefault?: boolean;
  expressions: Record<string, SerializedCharacterExpression>;
  defaultExpression: string;
  createdAt?: number;
  updatedAt: number;
}

export interface SerializedAgeAppearanceVariant {
  id: string;
  name: string;
  appearanceDescription?: string;
  expressions: Record<string, SerializedCharacterExpression>;
  defaultExpression: string;
  outfits?: Record<string, SerializedAgeOutfitAsset>;
  defaultOutfitId?: string;
  activeOutfitId?: string;
  seasonalOutfitConfig?: SerializedCharacterSeasonalOutfitConfig;
  createdAt: number;
  updatedAt: number;
}

export interface SerializedAgeAppearanceEntry {
  age: number;
  label?: string;
  appearanceDescription?: string;
  expressions: Record<string, SerializedCharacterExpression>;
  defaultExpression: string;
  outfits?: Record<string, SerializedAgeOutfitAsset>;
  defaultOutfitId?: string;
  activeOutfitId?: string;
  seasonalOutfitConfig?: SerializedCharacterSeasonalOutfitConfig;
  defaultVariantId?: string;
  variants?: Record<string, SerializedAgeAppearanceVariant>;
  createdAt: number;
  updatedAt: number;
}

export interface SerializedAgeAppearanceHistoryEntry {
  id: string;
  age: number | null;
  label?: string;
  appearanceDescription?: string;
  expressionsSnapshot: Record<string, SerializedCharacterExpression>;
  defaultExpression: string;
  outfitsSnapshot?: Record<string, SerializedAgeOutfitAsset>;
  archivedAt: number;
  reason: 'aged_up' | 'replaced' | 'manual_archive';
}

export interface SerializedCharacterExport
  extends Omit<
    CharacterAsset,
    'expressions' | 'ageAppearances' | 'appearanceHistory' | 'seasonalOutfitConfig'
  > {
  expressions: Record<string, SerializedCharacterExpression>;
  ageAppearances?: Record<string, SerializedAgeAppearanceEntry>;
  appearanceHistory?: SerializedAgeAppearanceHistoryEntry[];
  seasonalOutfitConfig?: SerializedCharacterSeasonalOutfitConfig;
}

export interface ExportPackage {
  version: number;
  exportedAt: string;
  backgrounds: (Omit<BackgroundAsset, 'blobId'> & { base64Data: string })[];
  characters: SerializedCharacterExport[];
  scenes: SceneConfig[];
}

export interface AiProviderConfig {
  provider: 'gemini' | 'deepseek';
  model?: string;
  geminiModel?: 'auto' | 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
  deepseekApiKey?: string;
  deepseekBaseUrl?: string;
  deepseekModel?: string;
  fishAudioApiKey?: string;
  storyPremise?: string;
  // DeepSeek Thinking Mode
  thinkingMode?: boolean; // Enabled / Disabled
  reasoningEffort?: 'high' | 'max'; // Reasoning Effort: High / Max
  narrativeMode?: NarrativeMode; // Novel-style Roleplay (default), Interactive Dialogue, Free-flowing Roleplay
  maxOutputTokens?: number; // Configurable max output tokens for long narrative responses
  requestTimeoutSeconds?: number; // Configurable total timeout ceiling for long-form generation (default: 180s)
  streamInactivityTimeoutSeconds?: number; // Configurable stream stall/inactivity timeout (default: 60s)
  preferNonStreamingFallback?: boolean; // Controlled opt-out to buffered non-streaming requests if streaming stalls
}

export type MessageClassification =
  | 'dialogue'
  | 'action'
  | 'narration'
  | 'system_instruction'
  | 'story_bible'
  | 'prompt_context';

export interface ImportedMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | string;
  speaker: string;
  content: string;
  narrative?: string;
  dialogueLines?: StructuredDialogueLine[];
  timestamp?: number | string;
  classification?: MessageClassification;
  sourceId?: string; // Tracks the imported source origin for selective deletion
  choices?: StoryChoice[];
  requestId?: string;
  playerActionId?: string;
  turnId?: string;
  providerResponseId?: string;
  /** Optional read-only presentation snapshot captured at commit time for faithful beat history review */
  presentationSnapshot?: {
    backgroundId?: string;
    locationName?: string;
    locationDescription?: string;
    characters?: SceneCharacterPlacement[];
    expression?: string;
    emotion?: string;
    vocalDelivery?: string;
    protagonistExpression?: string;
    protagonistEmotion?: string;
  };
}

export type SourceType = 'transcript' | 'story_bible' | 'combined';

export interface ImportedSourceRecord {
  id: string;
  bookId: string;
  fileName: string;
  importedAt: number;
  sourceType: SourceType;
  rawContent: string;
  messageCount: number;
  isIncorporated: boolean;
  importedMessageIds: string[];
  summary?: string;
  storyBibleExtracted?: boolean;
}

export interface CharacterFact {
  name: string;
  role?: string;
  facts: string[];
  relationships?: string[];
  personality?: string;
}

export interface StoryContinuationPoint {
  sceneId?: string;
  lastSpeaker: string;
  lastDialogue: string;
  narration?: string;
  protagonistExpression?: string;
  segments?: StoryBeatSegment[];
  backgroundId: string;
  lighting?: LightingMood;
  locationName?: string;
  locationDescription?: string;
  sceneUpdate?: SceneTransitionUpdate;
  manualLocationOverride?: boolean;
  locationSource?: AuthoritativeLocationSource;
  locationVersion?: number;
  locationDecision?: LocationTransitionDecisionRecord;
  authoritativeLocation?: BookAuthoritativeLocationState;
  characters: {
    characterId: string;
    characterName?: string;
    expression: string;
    outfitId?: string;
    position: CharacterPosition;
    customX?: number;
    customY?: number;
    scale?: number;
    yOffset?: number;
    flipped?: boolean;
    isSpeaking?: boolean;
  }[];
  choices?: StoryChoice[];
  activeInteraction?: ActiveInteractionState | null;
  interactionDecision?: TurnInteractionDecisionRecord;
  beatSceneState?: BeatSceneState;
  turnId?: string;
  lastRequestId?: string;
  lastPlayerActionId?: string;
  lastProviderResponseId?: string;
}

export type AiFailureCategory =
  | 'connection_timeout'
  | 'response_timeout'
  | 'processing_timeout'
  | 'network_error'
  | 'provider_error'
  | 'persistence_error';

/**
 * Explicit 5-state lifecycle failure classification:
 * A: not_submitted       — Request never submitted (config/network/pre-flight)
 * B: no_first_chunk      — Request submitted, 0 model chunks received (no-first-token timeout / upstream reject)
 * C: stream_stalled      — Response started (>0 chunks received), stream stalled or disconnected mid-stream
 * D: parsing_failed      — Stream/response completed, JSON or narrative/dialogue parsing failed
 * E: persistence_failed  — Valid response parsed, local persistence (IndexedDB) failed
 */
export type AiFailureState =
  | 'not_submitted'
  | 'no_first_chunk'
  | 'stream_stalled'
  | 'parsing_failed'
  | 'persistence_failed';

export interface PromptSizeBreakdown {
  systemChars: number;
  gameBibleChars: number;
  storyBibleChars: number;
  playerProfileChars: number;
  characterProfilesChars: number;
  summaryChars: number;
  historyChars: number;
  sceneChars: number;
  playerActionChars: number;
  aiDirectionChars?: number;
  aiDirectionCoreChars?: number;
  aiDirectionDynamicChars?: number;
  storyMemoryChars?: number;
  canonKnowledgeChars?: number;
  continuityContextChars?: number;
  interactionAssetsChars?: number;
  totalPromptChars: number;
  estimatedTotalPromptTokens?: number;
  estimatedAiDirectionTokens?: number;
}

export interface ChunkTimingMetrics {
  minGapMs: number;
  maxGapMs: number;
  avgGapMs: number;
  lastGapMs: number;
  sampleCount: number;
}

export interface MinimalDiagnosticResult {
  success: boolean;
  provider: 'gemini' | 'deepseek';
  model: string;
  requestedModel?: string;
  streamingActive: boolean;
  fallbackUsed?: boolean;
  samplePrompt: string;
  sampleResponseText?: string;
  requestPrepDurationMs?: number;
  submittedAt?: number;
  responseEstablishedMs?: number;
  timeToFirstChunkMs?: number;
  chunksReceived: number;
  thoughtChunksReceived?: number;
  chunkTimings?: ChunkTimingMetrics;
  totalDurationMs: number;
  failureState?: AiFailureState;
  failureCategory?: AiFailureCategory;
  error?: string;
}

export interface LiveGenerationTelemetry {
  requestId: string;
  provider: 'gemini' | 'deepseek';
  model: string;
  startedAt: number;
  elapsedMs: number;
  timeoutLimitMs: number;
  inactivityLimitMs: number;
  streamingActive: boolean;
  chunksReceived: number;
  thoughtChunksReceived?: number;
  charsReceived: number;
  phase: 'connecting' | 'generating' | 'thinking' | 'streaming' | 'parsing' | 'saving';
  lastActivityAt: number;
  promptChars?: number;
  requestPrepDurationMs?: number;
  submittedAt?: number;
  responseEstablishedMs?: number;
  timeToFirstChunkMs?: number;
  chunkTimings?: ChunkTimingMetrics;
  statusNote?: string;
}

export interface RetrievedMemoryDiagnosticItem {
  id: string;
  kind: 'agreement' | 'fact' | 'event' | 'relationship';
  summary: string;
  confidence: MemoryConfidenceStatus;
  sourceTurnIds: string[];
  inBookDate?: string;
  inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  location?: string;
  occurredAtLabel?: string;
  recordedAt?: number;
  recalledAtLabels?: string[];
  temporalConfidence?: TemporalConfidence;
  temporalStatus?: EventTemporalStatus;
  retrievalScope?: 'historical' | 'current' | 'ongoing' | 'recurring';
  occurrenceDates?: Array<{
    occurrenceId: string;
    occurrenceNumber: number;
    dateLabel: string;
    timeOfDay?: string;
    temporalConfidence: TemporalConfidence;
    sourceTurnIds: string[];
    location?: string;
  }>;
}

export interface OmittedMemoryDiagnosticItem {
  id: string;
  kind: 'agreement' | 'fact' | 'event' | 'relationship';
  summary: string;
  reason: string;
  sourceTurnIds: string[];
}

export interface DialogueSuggestionContextDiagnostic {
  protagonistName?: string;
  house?: string;
  bloodStatus?: string;
  yearLabel?: string;
  personalitySummary?: string;
  location?: string;
  participants?: string[];
  knownRelationshipsCount?: number;
  settledFactsCount?: number;
  activeAgreementsCount?: number;
}

export interface AiRequestDiagnostics {
  timestamp: number;
  provider: string;
  model: string;
  includedStoryBible: boolean;
  storyBibleLength: number;
  includedSummary: boolean;
  includedRulesCount: number;
  includedCharacterProfilesCount: number;
  includedRecentTurnsCount: number;
  lastPlayerAction: string;
  promptPreview: string; // Safe preview without secret keys or raw internal thinking

  // Real Generation, First-Token & Stream Performance Diagnostics (Section 3, 5 & 6)
  requestId?: string;
  playerActionId?: string;
  providerResponseId?: string;
  isRetry?: boolean;
  bookId?: string;
  realApiCalled?: boolean;
  apiStatus?: number | string;
  isMock?: boolean;
  isFallback?: boolean;
  isCached?: boolean;
  messagesSentCount?: number;
  historyTurnsCount?: number;
  includedTurnIds?: string[];
  responseCommitted?: boolean;
  duplicateDetected?: boolean;
  duplicateReason?: string;
  redactedRequestPreview?: {
    model: string;
    messageCount: number;
    messages: { role: string; content: string }[];
  };
  rawResponsePreview?: string;
  providerResponsePreview?: string; // First 100 characters of the actual provider response
  startedAt?: number;
  submittedAt?: number;
  completedAt?: number;
  elapsedMs?: number;
  totalGenerationDurationMs?: number;
  requestPrepDurationMs?: number;
  responseEstablishedMs?: number;
  timeToFirstChunkMs?: number;
  timeoutLimitMs?: number;
  inactivityLimitMs?: number;
  streamingActive?: boolean;
  chunksReceived?: number;
  thoughtChunksReceived?: number;
  charsReceived?: number;
  chunkTimings?: ChunkTimingMetrics;
  promptChars?: number;
  promptBreakdown?: PromptSizeBreakdown;
  retrievedMemoryCount?: number;
  memoryCharactersScoped?: string[];
  memorySectionChars?: number;
  memorySummaryPreview?: string;
  memoryUpdatesAppliedCount?: number;
  retrievedMemoryItems?: RetrievedMemoryDiagnosticItem[];
  omittedMemories?: OmittedMemoryDiagnosticItem[];
  omittedMemoriesCount?: number;
  continuityTimelineSnapshot?: StoryTimelineSnapshot;
  dialogueSuggestionContext?: DialogueSuggestionContextDiagnostic;
  continuityValidation?: {
    passed: boolean;
    issues: string[];
    regenerated: boolean;
  };
  repetitionGuard?: {
    detected: boolean;
    regenerated: boolean;
    attempts: number;
    initialSimilarityScore: number;
    resolvedSimilarityScore: number;
    blocked?: boolean;
    reason?: string;
  };
  canonicalPlayerActionKind?: 'choice' | 'continue_scene' | 'manual_input' | 'location_transition';
  timeAndScheduleDiagnostics?: TimeAndScheduleDiagnostics;
  continuityContextChars?: number;
  retrievedCanonCount?: number;
  canonEntitiesRetrieved?: string[];
  canonSectionChars?: number;
  canonContradictionsDetected?: number;
  canonAutoCorrectedCount?: number;
  canonAuOverridesAppliedCount?: number;
  canonFactsReport?: CanonFactsAssemblyReport;
  activeInteractionId?: string;
  interactionDecision?: TurnInteractionDecisionRecord;
  aiDirectionReport?: AiDirectionAssemblyReport;
  providerUsage?: ProviderUsageMetrics;
  assembledPromptSnapshot?: AssembledPromptSnapshot;
  failureCategory?: AiFailureCategory;
  failureState?: AiFailureState;
  errorDetails?: string; // Safe, key-redacted error explanation
}

export interface TimeAndScheduleDiagnostics {
  authoritativeClock: {
    currentDate?: string;
    displayDate?: string;
    currentWeekday?: string;
    currentTime?: string;
    timeOfDay?: string;
    currentLocation?: string;
    timelineStatus: TimeEngineStatus;
    lastUpdatedBy?: string;
    sourceTurnId?: string;
  };
  scheduleSummary: {
    protagonistHouse?: string;
    protagonistYear?: number;
    currentLessonLabel?: string;
    nextLessonTodayLabel?: string;
    nextChronologicalLessonLabel?: string;
    minutesUntilNextLesson?: number;
    todaysRemainingCount: number;
    tomorrowsCount: number;
    otherCharacterScheduleNotice?: string;
  };
  eventLedgerSummary: {
    totalEntries: number;
    attendedCount: number;
    missedCount: number;
    cancelledCount: number;
    recentEntries: Array<{
      id: string;
      subjectOrActivity: string;
      status: EventLedgerStatus;
      occurrenceDate?: string;
      startTime?: string;
      temporalConfidence: TemporalConfidence;
      sourceTurnIds: string[];
    }>;
  };
  aiRequestTemporalContext: string;
  timelineChanges: TimelineTransitionRecord[];
}

export interface GenerationFailureInfo {
  message: string;
  category: AiFailureCategory;
  failureState: AiFailureState;
  diagnostics: AiRequestDiagnostics;
  isInsufficientBalance?: boolean;
  pendingAction: string;
  pendingPlayerActionId?: string;
  pendingAiDirection?: AiDirectionConfig | null;
}

export interface PendingAssetsRegistry {
  scenes: PendingSceneAsset[];
  characters: PendingCharacterAsset[];
  dismissedSceneIds?: string[];
  dismissedCharacterIds?: string[];
}

export interface ImportedStoryRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;

  // Transcript
  transcriptFileName: string;
  originalTranscriptJson: string;
  parsedMessages: ImportedMessage[];

  // Story Bible
  hasStoryBible: boolean;
  storyBiblePolicy?: StoryBiblePolicy;
  storyBibleFileName?: string;
  originalStoryBibleText: string;
  editedStoryBibleText: string;
  storyBibleUpdatedAt?: number;

  // Summary & Extracted Rules
  editableSummary: string;
  extractedContinuityRules: string[];
  extractedCharacterProfiles: CharacterFact[];
  detectedCharacters: string[];
  potentialConflicts: string[];

  // Continuation Point & Current Scene
  continuationPoint: StoryContinuationPoint;

  // Rolling Summary for context management
  rollingSummary?: string;

  // Tracked imported source records belonging to this continuous storyline
  importedSourceIds?: string[];

  // Game Bible / Game Instructions (Part 2: Separated from Story Bible)
  hasGameBible?: boolean;
  gameBibleFileName?: string;
  originalGameBibleText?: string;
  gameBibleText?: string;
  gameBibleConfig?: GameBibleConfig;

  // Persistent per-book initialization workflow & player character profile
  initializationWorkflow?: BookInitializationWorkflow;
  playerCharacterProfile?: PlayerCharacterProfile;

  // Dynamic missing/pending assets tracked per story/book
  pendingAssets?: PendingAssetsRegistry;

  // Persistence of active continuation session
  lastPlayerAction?: string;
  lastAiRequestDiagnostics?: AiRequestDiagnostics;
  committedRequestIds?: string[];
  committedPlayerActionIds?: string[];
  committedProviderResponseIds?: string[];

  // Structured persistent story memory (scoped strictly to this story/book)
  storyMemory?: StoryMemoryState;

  // Book-specific canon adherence & alternate-universe overrides (fallback when no BookRecord exists)
  canonSettings?: BookCanonConfig;
}

export interface GameBibleConfig {
  fileName?: string;
  rawText: string;
  title?: string;
  hasCharacterCreation: boolean;
  creationMethods?: ('random' | 'manual')[];
  requiredAttributes?: string[];
  initialFavorability?: Record<string, number>;
  startingSceneName?: string;
  startingScenePrompt?: string;
  operationalRules?: string[];
}

export type BookInitializationState =
  | 'ready_to_start'
  | 'awaiting_character_creation_method'
  | 'awaiting_character_details'
  | 'awaiting_character_confirmation'
  | 'initializing_game'
  | 'story_in_progress';

export interface PlayerCharacterProfile {
  name: string;
  characterId?: string;
  creationMethod?: 'random' | 'manual' | 'text_file';
  attributes: Record<string, string>;
  rawProfileText?: string;
  sourceFileName?: string;
  personality?: string;
  background?: string;
  startingScene?: string;
  startingFavorability?: Record<string, number>;
  confirmedAt: number;
}

export interface BookInitializationWorkflow {
  state: BookInitializationState;
  selectedMethod?: 'random' | 'manual';
  creationMethod?: 'random' | 'manual';
  requiredAttributes?: string[];
  currentAttributeIndex?: number;
  collectedAttributes?: Record<string, string>;
  isConfirmed?: boolean;
  characterDraft?: {
    name?: string;
    attributes?: Record<string, string>;
    personality?: string;
    background?: string;
    customNotes?: string;
  };
  confirmedAt?: number;
  startingScene?: {
    title: string;
    backgroundId?: string;
    dialogue?: string;
    narration?: string;
    speaker?: string;
  };
}

export type StoryBiblePolicy = 'required' | 'optional' | 'none';

export type BookStatus = 'draft' | 'in_progress' | 'completed' | 'archived';

export interface NarrativeSettings {
  systemPromptNotes?: string;
  writingStyle?: string;
  pov?: 'first_person' | 'second_person' | 'third_person';
  tone?: string;
}

export type AiDirectionScope = 'this_turn' | 'until_disabled';

export type AiDirectionCategory =
  | 'story_narrative'
  | 'character_behavior'
  | 'world_continuity'
  | 'writing_preferences'
  | 'custom_instructions'
  | 'temporary_directions';

export type AiDirectionPriority = 'normal' | 'important' | 'critical';

export type AiDirectionInstructionScope = 'book_global' | 'characters' | 'temporary';

export type AiDirectionAssemblyLayer = 'core' | 'contextual' | 'temporary';

export type AiDirectionExclusionReason =
  | 'disabled'
  | 'persistent_paused'
  | 'character_not_in_scene'
  | 'context_not_matched'
  | 'expired_turns'
  | 'expired_time'
  | 'empty_content'
  | 'duplicate_content';

export interface AiDirectionInstruction {
  id: string;
  title: string;
  content: string;
  category: AiDirectionCategory;
  enabled: boolean;
  priority: AiDirectionPriority;
  scope: AiDirectionInstructionScope;
  characterIds?: string[];
  characterNames?: string[];
  contextKeywords?: string[];
  turnLimit?: number | null;
  remainingTurns?: number | null;
  expiresAt?: number | null;
  order: number;
  createdAt: number;
  updatedAt: number;
  migratedFromLegacy?: boolean;
}

export interface AiDirectionPreset {
  id: string;
  label: string;
  instruction: string;
  category?: AiDirectionCategory;
  priority?: AiDirectionPriority;
}

export interface AiDirectionIncludedItem {
  id: string;
  title: string;
  content: string;
  category: AiDirectionCategory;
  priority: AiDirectionPriority;
  scope: AiDirectionInstructionScope;
  layer: AiDirectionAssemblyLayer;
  source: 'preset' | 'structured' | 'legacy_custom';
  reason: string;
  estimatedTokens: number;
  remainingTurns?: number | null;
  expiresAt?: number | null;
  matchedCharacters?: string[];
  matchedKeywords?: string[];
}

export interface AiDirectionExcludedItem {
  id: string;
  title: string;
  contentPreview: string;
  category: AiDirectionCategory;
  priority: AiDirectionPriority;
  scope: AiDirectionInstructionScope;
  source: 'preset' | 'structured' | 'legacy_custom';
  reasonCode: AiDirectionExclusionReason;
  reason: string;
  estimatedTokens: number;
  characterNames?: string[];
  remainingTurns?: number | null;
  expiresAt?: number | null;
}

export interface AiDirectionAssemblyReport {
  assembledAt: number;
  coreBlock: string;
  dynamicBlock: string;
  combinedBlock: string;
  included: AiDirectionIncludedItem[];
  excluded: AiDirectionExcludedItem[];
  layerCounts: {
    core: number;
    contextual: number;
    temporary: number;
  };
  estimatedTokens: {
    core: number;
    contextual: number;
    temporary: number;
    activeTotal: number;
    fullSetTotal: number;
    legacyDuplicatedTotal: number;
    tokensSavedVsFull: number;
    percentSavedVsFull: number;
    tokensSavedVsLegacy: number;
    percentSavedVsLegacy: number;
  };
  chars: {
    core: number;
    dynamic: number;
    activeTotal: number;
    fullSetTotal: number;
  };
  sceneContextUsed: {
    locationName?: string;
    presentCharacters: string[];
    mentionedCharacters: string[];
  };
}

export interface ProviderUsageMetrics {
  provider: 'gemini' | 'deepseek';
  model: string;
  promptTokens?: number;
  cachedPromptTokens?: number;
  uncachedPromptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cacheSupported: boolean;
  cacheHit: boolean;
  cacheStatusLabel: string;
  measuredByProvider: boolean;
}

export interface PromptSectionSnapshot {
  key: string;
  label: string;
  chars: number;
  estimatedTokens: number;
  placement: 'system' | 'history' | 'user';
}

export interface AssembledPromptSnapshot {
  provider: 'gemini' | 'deepseek';
  model: string;
  systemPromptChars: number;
  systemPromptTokensEst: number;
  userPromptChars: number;
  userPromptTokensEst: number;
  historyChars: number;
  historyTokensEst: number;
  totalPromptChars: number;
  totalPromptTokensEst: number;
  sections: PromptSectionSnapshot[];
  aiDirectionCorePlacedInSystem: boolean;
  aiDirectionDynamicPlacedInUser: boolean;
  aiDirectionDuplicatedInPrompt: boolean;
  systemPrefixStableForCaching: boolean;
}

export interface TemporaryAiDirectionState {
  selectedPresetIds: string[];
  customInstruction: string;
  instructions?: AiDirectionInstruction[];
  schemaVersion?: number;
  updatedAt?: number;
}

export interface PersistentAiDirectionState {
  enabled: boolean;
  selectedPresetIds: string[];
  customInstruction: string;
  instructions?: AiDirectionInstruction[];
  schemaVersion?: number;
  updatedAt?: number;
}

export interface AiDirectionConfig {
  persistent: PersistentAiDirectionState;
  temporary: TemporaryAiDirectionState;
  updatedAt?: number;
  // Optional legacy flat fields kept solely for non-destructive backward-compatible migration
  scope?: AiDirectionScope;
  selectedPresetIds?: string[];
  customInstruction?: string;
}

export interface BookRecord {
  id: string;
  title: string;
  description: string;
  coverImageId?: string;
  coverGradient?: string;
  genre: string;
  universe: string;
  status: BookStatus;
  createdAt: number;
  updatedAt: number;
  lastPlayedAt: number;
  currentChapter?: string;

  // Active Story & Story Bible linkage
  activeStoryId: string;
  storyId?: string;
  storyBibleId?: string;
  hasStoryBible?: boolean;
  storyBiblePolicy?: StoryBiblePolicy;
  storyBibleSummary?: string;
  storyBibleUpdatedAt?: number;

  // Character & Asset links
  characterIds: string[];
  backgroundIds?: string[];
  sceneIds?: string[];
  interactionIds?: string[];
  lastEditedSceneId?: string;

  // Global per-character staging defaults stored per book (used in all scenes without overrides)
  characterStagingDefaults?: Record<string, CharacterStagingConfig>;
  stagingMigrationVersion?: number;

  // Game Bible / Game Instructions (Part 2: Separated from Story Bible)
  hasGameBible?: boolean;
  gameBibleFileName?: string;
  gameBibleText?: string;
  gameBibleConfig?: GameBibleConfig;

  // Persistent per-book initialization workflow & player character profile
  initializationWorkflow?: BookInitializationWorkflow;
  playerCharacterProfile?: PlayerCharacterProfile;

  // Dynamic missing/pending assets tracked per book
  pendingAssets?: PendingAssetsRegistry;

  // Independent AI & narrative configuration
  aiConfiguration?: AiProviderConfig;
  narrativeSettings?: NarrativeSettings;
  // Persistent per-book AI Direction preference ('Until disabled' mode only; temporary instructions are never stored here)
  aiDirection?: AiDirectionConfig;

  // Optional Story Timeline configuration for age-based character progression
  storyTimeline?: StoryTimelineConfig;

  // Authoritative Time Engine clock & Schedule Engine weekly timetable (per book)
  timeEngine?: BookTimeEngineState;
  scheduleConfig?: BookScheduleConfig;
  // Player-managed book-specific planned future events (strictly separate from weekly timetable and Event Ledger)
  plannedEvents?: PlannedEventRecord[];

  // Book-specific character age & appearance resolution states (strictly isolated per book)
  characterAgeStates?: Record<string, BookCharacterAgeState>;

  // Book-specific canon knowledge enforcement & AU override settings
  canonSettings?: BookCanonConfig;

  // Book-specific Personal Diary font & page settings
  diarySettings?: BookDiarySettings;

  // Persistent book-scoped authoritative physical location & override state
  authoritativeLocation?: BookAuthoritativeLocationState;

  // Book-scoped purely visual preference: whether to display the player (protagonist) sprite on stage (defaults to true)
  displayPlayerSprite?: boolean;

  // Book-scoped selective TTS model routing (Standard TTS vs Fish Audio Drama 3 vs No Voice per character)
  voiceRouting?: BookVoiceRoutingConfig;

  // Book-scoped World Map gameplay state: connections, character physical positions, and discovery/visibility state
  worldMapState?: BookWorldMapState;
}

export type CharacterVoiceModelTier = 's3_pro' | 'standard' | 'drama_3' | 'none';

export type CharacterVoicePerformanceMode = 'natural' | 'minimal_direction';

export interface BookVoiceRoutingConfig {
  /** Per-character voice model selection keyed by stable characterId (or normalized speaker key for custom speakers) */
  characterModelTiers: Record<string, CharacterVoiceModelTier>;
  /** Optional per-character performance mode ('natural' | 'minimal_direction'); defaults to 'natural' for S3 Pro */
  characterPerformanceModes?: Record<string, CharacterVoicePerformanceMode>;
  /** Explicit opt-in: allow falling back to Standard TTS if Drama 3 fails (defaults strictly to false) */
  allowDrama3FallbackToStandard?: boolean;
  /** Optional player/protagonist voice tier (defaults strictly to 'none' = No Voice) */
  playerVoiceTier?: CharacterVoiceModelTier;
  /** Optional player/protagonist performance mode when voiced */
  playerPerformanceMode?: CharacterVoicePerformanceMode;
  updatedAt?: number;
}

export type CustomFontFormat = 'ttf' | 'otf' | 'woff2';

export interface CustomFontAsset {
  id: string;
  familyName: string; // CSS FontFace family identifier
  displayName: string; // Human-readable font name
  fileName: string;
  format: CustomFontFormat;
  mimeType: string;
  blobId: string; // Persistent IndexedDB blob ID
  sha256: string; // Content hash for deduplication
  sizeBytes: number;
  createdAt: number;
  updatedAt: number;
}

export interface SerializedCustomFontExport extends Omit<CustomFontAsset, 'blobId'> {
  base64Data: string;
}

export interface BookDiarySettings {
  selectedFontId?: string | null;
  fontSizePx?: number;
  lineHeight?: number;
  backgroundBlobId?: string | null;
  backgroundMimeType?: string;
}

export interface DiaryEntry {
  id: string;
  bookId: string;
  title?: string;
  content: string;
  inBookDateTime?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookExportPackage {
  version: number;
  exportedAt: string;
  type: 'novelcraft_book_package';
  book: BookRecord;
  story: ImportedStoryRecord;
  scenes?: SceneConfig[];
  backgrounds?: (Omit<BackgroundAsset, 'blobId'> & { base64Data: string })[];
  characters?: SerializedCharacterExport[];
  interactions?: SerializedInteractionAssetExport[];
  diaryEntries?: DiaryEntry[];
  customFonts?: SerializedCustomFontExport[];
  diaryBackgroundBase64?: string;
  /** Explicit top-level copy of book-specific planned events for export/import resilience */
  plannedEvents?: PlannedEventRecord[];
  /** Book-scoped hierarchical world maps, independent locations, and normalized map markers */
  worldMaps?: SerializedWorldMapExport[];
  mapLocations?: MapLocationRecord[];
  mapMarkers?: MapMarkerRecord[];
}

export interface WorkspaceBackupCounts {
  books: number;
  stories: number;
  importedSources: number;
  backgrounds: number;
  characters: number;
  scenes: number;
  interactions?: number;
  blobs: number;
  settingsKeys: number;
  localStorageKeys: number;
  diaryEntries?: number;
  customFonts?: number;
  worldMaps?: number;
  mapLocations?: number;
  mapMarkers?: number;
}

export interface EncryptedWorkspaceCredentials {
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

export interface WorkspaceBackupCredentialPayload {
  global?: {
    deepseekApiKey?: string;
    fishAudioApiKey?: string;
  };
  books?: Record<
    string,
    {
      deepseekApiKey?: string;
      fishAudioApiKey?: string;
    }
  >;
}

export interface WorkspaceBackupHeader {
  format: 'novelcraft_workspace_backup';
  type: 'novelcraft_workspace_backup';
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  includesCredentials: boolean;
  hasEncryptedCredentials: boolean;
  counts: WorkspaceBackupCounts;
  bookTitles: string[];
  excludedItems: string[];
}

export interface WorkspaceBackupBlobRecord {
  blobId: string;
  mimeType: string;
  size: number;
  sha256: string;
  base64Data: string;
}

export interface WorkspaceBackupFooter {
  recordType: 'checksum';
  algorithm: 'SHA-256';
  payloadSha256: string;
  recordCount: number;
}

export interface WorkspaceBackupPreview {
  fileName?: string;
  fileSize: number;
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  counts: WorkspaceBackupCounts;
  bookTitles: string[];
  checksumValid: boolean;
  includesCredentials: boolean;
  hasEncryptedCredentials: boolean;
  warnings: string[];
}

export interface WorkspaceBackupProgress {
  phase:
    | 'preparing'
    | 'reading'
    | 'exporting_blobs'
    | 'hashing'
    | 'validating'
    | 'snapshotting'
    | 'restoring_records'
    | 'restoring_blobs'
    | 'rolling_back'
    | 'complete';
  percent: number;
  message: string;
  current?: number;
  total?: number;
}

export interface WorkspaceRestoreCategoryCounts {
  books: number;
  stories: number;
  importedSources: number;
  backgrounds: number;
  characters: number;
  scenes: number;
  interactions?: number;
  blobs: number;
  settingsKeys: number;
  localStorageKeys: number;
  diaryEntries?: number;
  customFonts?: number;
  worldMaps?: number;
  mapLocations?: number;
  mapMarkers?: number;
}

export interface WorkspaceRestoreResult {
  mode: 'merge' | 'replace';
  imported: WorkspaceRestoreCategoryCounts;
  merged: WorkspaceRestoreCategoryCounts;
  duplicated: WorkspaceRestoreCategoryCounts;
  skipped: WorkspaceRestoreCategoryCounts;
  credentialsRestored: boolean;
  safetyBackupCreated: boolean;
  warnings: string[];
}

export interface WorkspaceBackupMetadata {
  lastExportedAt: string;
  fileName: string;
  fileSize: number;
  counts: WorkspaceBackupCounts;
  hasEncryptedCredentials: boolean;
}

// ============================================================================
// Hierarchical World Map System (Milestone 1 — Book-Scoped Map & Location Foundation)
// ============================================================================

export type MapLevelType =
  | 'world'
  | 'continent'
  | 'region'
  | 'city'
  | 'building'
  | 'floor'
  | 'room'
  | 'custom';

export type LocationType =
  | 'world'
  | 'continent'
  | 'country'
  | 'region'
  | 'city'
  | 'village'
  | 'outdoor'
  | 'building'
  | 'floor'
  | 'room'
  | 'custom';

export type LocationVisibility =
  | 'always_visible'
  | 'discovered'
  | 'hidden_until_discovered';

/**
 * Book-scoped visual map record (geographic map, city plan, building floor plan, room layout).
 * Binary image bytes live in IndexedDB `blobs` (and cloud `asset_blobs`), never embedded as base64 here.
 */
export interface WorldMapRecord {
  id: string;
  bookId: string;
  name: string;
  description?: string;
  blobId: string;
  mimeType: string;
  fileSize: number;
  width: number;
  height: number;
  mapLevel: MapLevelType;
  customMapLevelLabel?: string;
  parentMapId?: string | null;
  parentLocationId?: string | null;
  metadata?: Record<string, any>;
  createdAt: number;
  updatedAt: number;
}

/**
 * Independent book-scoped location record with a stable ID and flexible arbitrary hierarchy.
 * Markers reference locations rather than defining them; deleting or replacing a map never deletes locations.
 */
export interface MapLocationRecord {
  id: string;
  bookId: string;
  name: string;
  description: string;
  parentLocationId?: string | null;
  locationType: LocationType;
  customLocationTypeLabel?: string;
  /** Optional map representing the visual layout/interior of this location */
  mapId?: string | null;
  /** Optional primary NovelCraft Location Asset (BackgroundAsset ID) linked to this physical location */
  visualAssetId?: string | null;
  /** Optional list of linked visual variant BackgroundAsset IDs representing this same physical location */
  visualAssetIds?: string[];
  /** Optional normalized physical location key grouping visual variants from NovelCraft's Location Assets */
  physicalLocationKey?: string | null;
  visibility: LocationVisibility;
  /** Legacy/future references to existing SceneConfig IDs in the same book (preserved untouched in storage) */
  associatedSceneIds: string[];
  metadata?: Record<string, any>;
  createdAt: number;
  updatedAt: number;
}

/**
 * Spatial pin placing an independent location onto a specific map using normalized (0..1) image coordinates.
 */
export interface MapMarkerRecord {
  id: string;
  bookId: string;
  mapId: string;
  locationId: string;
  /** Normalized horizontal coordinate [0, 1] relative to the original map image width */
  x: number;
  /** Normalized vertical coordinate [0, 1] relative to the original map image height */
  y: number;
  labelOverride?: string;
  styleOverride?: string;
  metadata?: Record<string, any>;
  createdAt: number;
  updatedAt: number;
}

export interface SerializedWorldMapExport extends Omit<WorldMapRecord, 'blobId'> {
  base64Data: string;
  originalBlobId?: string;
}

export type MapConnectionDirection = 'bidirectional' | 'one_way';

/**
 * Explicit navigable connection or travel route between two book-scoped MapLocationRecords.
 * Parent-child hierarchical containment automatically provides implicit traversal without needing manual connections.
 */
export interface MapConnectionRecord {
  id: string;
  bookId: string;
  fromLocationId: string;
  toLocationId: string;
  direction: MapConnectionDirection;
  /** Optional short label (e.g., "Stone Bridge", "Hidden Staircase", "Main Gate") */
  label?: string;
  /** Optional narrative description of the path or journey */
  travelDescription?: string;
  /** Optional travel constraint or requirement (e.g., "Locked after curfew", "Requires ferry") */
  travelConstraint?: string;
  /** Optional blocked flag — route exists structurally but is currently impassable */
  isBlocked?: boolean;
  /** Explanation shown when a route is blocked */
  blockedReason?: string;
  createdAt: number;
  updatedAt: number;
}

export type CharacterMapPositionSource =
  | 'travel'
  | 'scene_arrival'
  | 'manual'
  | 'initial';

/**
 * Persistent physical position of a character (or the protagonist) in a book's location hierarchy.
 * Always keyed by stable characterId and linked to a stable MapLocationRecord.id.
 * Physical position is distinct from active scene participation: a character may physically be in a room
 * or nearby wing without currently being staged in the active visual beat.
 */
export interface CharacterMapPositionRecord {
  characterId: string;
  locationId: string;
  updatedAt: number;
  source: CharacterMapPositionSource;
  /** Optional last turn ID where this physical position was established */
  turnId?: string;
  /** Optional note about why/how the character is here */
  note?: string;
}

export type MapDiscoverySource =
  | 'arrival'
  | 'story_event'
  | 'user_action'
  | 'initial';

export interface MapDiscoveryEventRecord {
  locationId: string;
  discoveredAt: number;
  source: MapDiscoverySource;
  note?: string;
}

/**
 * Additive book-scoped gameplay state for the World Map System.
 * Stored on BookRecord so it persists seamlessly across IndexedDB, .novelcraft export/import,
 * workspace backup/restore, and cloud sync without altering existing world_maps / map_locations stores.
 */
export interface BookWorldMapState {
  connections: MapConnectionRecord[];
  /** Physical positions keyed by stable characterId (including '__player__' for protagonist) */
  characterPositions: Record<string, CharacterMapPositionRecord>;
  /** Stable MapLocationRecord.id values explicitly discovered by the player in this book */
  discoveredLocationIds: string[];
  /** Chronological discovery audit trail (arrival, story_event, user_action, initial) */
  discoveryHistory?: MapDiscoveryEventRecord[];
  updatedAt: number;
}


