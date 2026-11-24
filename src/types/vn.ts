/**
 * Core type definitions for NovelCraft Visual Novel Engine & Asset Library
 */

export type ScaleMode = 'cover' | 'contain' | 'fill';

export type CharacterPosition = 'left' | 'center' | 'right' | 'custom';

export type LightingMood = 'day' | 'night' | 'sunset' | 'dim' | 'dungeon';

export type AssetInitializationStatus = 'initialized' | 'pending' | 'placeholder';

export interface BackgroundAsset {
  id: string; // Unique slug identifier e.g. "bedroom_night"
  name: string; // Human-readable name e.g. "Slytherin Dorms - Midnight"
  aliases?: string[]; // Alternative names matched cleanly e.g. ["King's Cross", "Platform 9 3/4"]
  blobId: string; // IndexedDB blob reference
  description?: string;
  tags: string[]; // e.g. ["interior", "night", "hogwarts"]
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

export interface AgeOutfitAsset {
  id: string;
  name: string;
  description?: string;
  expressions: Record<string, CharacterExpression>;
  defaultExpression: string;
  updatedAt: number;
}

export interface AgeAppearanceVariant {
  id: string;
  name: string;
  appearanceDescription?: string;
  expressions: Record<string, CharacterExpression>;
  defaultExpression: string;
  outfits?: Record<string, AgeOutfitAsset>;
  activeOutfitId?: string;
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
  activeOutfitId?: string;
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

export interface BookCharacterAgeState {
  characterId: string;
  currentAge?: number;
  ageStatus?: BookCharacterAgeStatus;
  activeAppearanceId?: string; // Variant ID within currentAge's AgeAppearanceEntry
  activeOutfitId?: string; // Book-specific outfit selection for active age appearance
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
  appliedEvents: StoryTimelineEvent[];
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
  protagonistExpression?: string;
  protagonistEmotion?: string;
}

export type SceneTransitionReason =
  | 'physical_arrival'
  | 'within_same_location'
  | 'dialogue_mention'
  | 'memory_recall'
  | 'manual_override'
  | 'scene_continuity';

export interface SceneTransitionUpdate {
  transition: boolean;
  location: string;
  previousLocation?: string;
  locationId?: string;
  sceneDescription?: string;
  reason?: SceneTransitionReason;
  arrivalSegmentIndex?: number;
}

export interface StoryBeatSegment {
  id: string;
  speaker: string;
  text: string;
  narration?: string;
  characterId?: string;
  expression?: string;
  emotion?: string;
  protagonistExpression?: string;
  protagonistEmotion?: string;
  sceneId?: string;
  backgroundId?: string;
  locationName?: string;
  locationDescription?: string;
  sceneUpdate?: SceneTransitionUpdate;
}

export interface StoryTurn {
  sceneId?: string;
  backgroundId: string;
  lighting?: LightingMood;
  locationName?: string;
  locationDescription?: string;
  sceneUpdate?: SceneTransitionUpdate;
  manualLocationOverride?: boolean;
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
  evidenceQuote?: string;
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  extractedFromLegacy?: boolean;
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
  evidenceQuote?: string;
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  extractedFromLegacy?: boolean;
  needsReview?: boolean;
  manualOverride?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type StoryEventCategory = 'event' | 'consequence' | 'conflict' | 'unresolved_task';

export interface StoryEventMemory {
  id: string;
  category: StoryEventCategory;
  summary: string;
  consequences?: string[];
  participants: string[];
  witnessedBy: string[];
  resolved: boolean;
  resolutionNote?: string;
  sourceTurnIds: string[];
  sourceMessageIds: string[];
  confidence?: MemoryConfidenceStatus;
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
  confidence?: MemoryConfidenceStatus;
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
  characterName: string;
  knownFacts: CharacterKnowledgeItem[];
  beliefs: string[];
  unawareOf: string[];
  obligations: string[];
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

export interface RelationshipDevelopmentMemory {
  id: string;
  participants: [string, string];
  type: RelationshipDevelopmentType;
  summary: string;
  impact?: string;
  sourceTurnIds: string[];
  sourceMessageIds: string[];
  confidence?: MemoryConfidenceStatus;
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
  confidence?: MemoryConfidenceStatus;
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
  confidence?: MemoryConfidenceStatus;
  evidenceQuote?: string;
}

export interface TurnMemoryEventUpdateInput {
  category?: StoryEventCategory;
  summary: string;
  consequences?: string[];
  participants?: string[];
  witnessedBy?: string[];
  resolved?: boolean;
  resolutionNote?: string;
  confidence?: MemoryConfidenceStatus;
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
  evidenceQuote?: string;
}

export interface TurnMemoryRelationshipUpdateInput {
  participants: string[];
  type?: RelationshipDevelopmentType;
  summary: string;
  impact?: string;
  confidence?: MemoryConfidenceStatus;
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
  previousLocation?: string;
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

export interface StoryMemoryState {
  version: number;
  lastProcessedMessageId?: string;
  lastProcessedTurnId?: string;
  updatedAt: number;
  currentLocation?: string;
  currentLocationId?: string;
  locationHistory?: StoryLocationTransitionEntry[];
  agreements: StoryAgreementMemory[];
  facts: StoryFactMemory[];
  events: StoryEventMemory[];
  characterKnowledge: Record<string, CharacterKnowledgeState>;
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

export type CanonAdherenceMode = 'strict_canon' | 'flexible_canon' | 'disabled';

export interface BookCanonDeviation {
  id: string;
  entityId?: string;
  entityName: string;
  attributeKey: string;
  canonicalValue?: string;
  bookOverrideValue: string;
  reason?: string;
  createdAt: number;
}

export interface BookCanonConfig {
  enabled: boolean;
  collectionId?: string;
  adherenceMode: CanonAdherenceMode;
  enableExternalSearch?: boolean;
  deviations: BookCanonDeviation[];
  updatedAt?: number;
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

export interface SerializedAgeOutfitAsset {
  id: string;
  name: string;
  description?: string;
  expressions: Record<string, SerializedCharacterExpression>;
  defaultExpression: string;
  updatedAt: number;
}

export interface SerializedAgeAppearanceVariant {
  id: string;
  name: string;
  appearanceDescription?: string;
  expressions: Record<string, SerializedCharacterExpression>;
  defaultExpression: string;
  outfits?: Record<string, SerializedAgeOutfitAsset>;
  activeOutfitId?: string;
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
  activeOutfitId?: string;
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
  extends Omit<CharacterAsset, 'expressions' | 'ageAppearances' | 'appearanceHistory'> {
  expressions: Record<string, SerializedCharacterExpression>;
  ageAppearances?: Record<string, SerializedAgeAppearanceEntry>;
  appearanceHistory?: SerializedAgeAppearanceHistoryEntry[];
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
  storyMemoryChars?: number;
  canonKnowledgeChars?: number;
  totalPromptChars: number;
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
  retrievedCanonCount?: number;
  canonEntitiesRetrieved?: string[];
  canonSectionChars?: number;
  canonContradictionsDetected?: number;
  canonAutoCorrectedCount?: number;
  canonAuOverridesAppliedCount?: number;
  failureCategory?: AiFailureCategory;
  failureState?: AiFailureState;
  errorDetails?: string; // Safe, key-redacted error explanation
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

export interface AiDirectionPreset {
  id: string;
  label: string;
  instruction: string;
}

export interface AiDirectionConfig {
  scope: AiDirectionScope;
  selectedPresetIds: string[];
  customInstruction: string;
  updatedAt?: number;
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
  // Persistent per-book AI Direction preference (ONLY saved when scope === 'until_disabled')
  aiDirection?: AiDirectionConfig;

  // Optional Story Timeline configuration for age-based character progression
  storyTimeline?: StoryTimelineConfig;

  // Book-specific character age & appearance resolution states (strictly isolated per book)
  characterAgeStates?: Record<string, BookCharacterAgeState>;

  // Book-specific canon knowledge enforcement & AU override settings
  canonSettings?: BookCanonConfig;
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
}

export interface WorkspaceBackupCounts {
  books: number;
  stories: number;
  importedSources: number;
  backgrounds: number;
  characters: number;
  scenes: number;
  blobs: number;
  settingsKeys: number;
  localStorageKeys: number;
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
  blobs: number;
  settingsKeys: number;
  localStorageKeys: number;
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
