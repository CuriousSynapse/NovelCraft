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

export interface CharacterAsset {
  id: string; // Unique slug identifier e.g. "draco"
  name: string; // Human-readable name e.g. "Draco Malfoy"
  aliases?: string[]; // Alternative names matched cleanly e.g. ["Draco", "Malfoy"]
  expressions: Record<string, CharacterExpression>; // key is expression slug
  defaultExpression: string; // default expression key
  description?: string;
  appearance?: string; // Physical appearance notes extracted/edited for the character
  age?: string; // Optional age or approximate age if established in story
  role?: string; // Story role e.g. "Ally", "Rival", "Station Guard"
  tags?: string[];
  defaultScale: number; // 0.8 - 1.2
  defaultPosition: 'left' | 'center' | 'right';
  initializationStatus?: AssetInitializationStatus;
  bookId?: string; // Owning book ID or undefined/'shared' for shared starter assets
  isShared?: boolean; // Whether explicitly shared across all books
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
  position: CharacterPosition;
  customX?: number; // 0 - 100 percentage
  scale?: number; // 0.5 - 1.5
  yOffset?: number; // -40 to 40 percentage
  flipped?: boolean;
  isSpeaking?: boolean;
}

export interface SceneConfig {
  id: string;
  name: string;
  backgroundId: string;
  characters: SceneCharacterPlacement[];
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

export interface StoryBeatSegment {
  id: string;
  speaker: string;
  text: string;
  narration?: string;
  characterId?: string;
  expression?: string;
}

export interface StoryTurn {
  backgroundId: string;
  locationName?: string;
  locationDescription?: string;
  characters: {
    characterId: string;
    characterName?: string;
    expression: string;
    position: 'left' | 'center' | 'right';
    isSpeaking?: boolean;
  }[];
  speaker: string;
  dialogue: string;
  narration?: string;
  choices?: StoryChoice[];
  soundCue?: string;
  fallbackWarnings?: string[];
  diagnostics?: AiRequestDiagnostics;
  // Extended narrative features
  segments?: StoryBeatSegment[];
  currentSegmentIndex?: number;
  narrativeMode?: NarrativeMode;
  isDecisionPoint?: boolean;
}

export interface ExportPackage {
  version: number;
  exportedAt: string;
  backgrounds: (Omit<BackgroundAsset, 'blobId'> & { base64Data: string })[];
  characters: (Omit<CharacterAsset, 'expressions'> & {
    expressions: Record<string, Omit<CharacterExpression, 'blobId'> & { base64Data: string }>;
  })[];
  scenes: SceneConfig[];
}

export interface AiProviderConfig {
  provider: 'gemini' | 'deepseek';
  model?: string;
  deepseekApiKey?: string;
  deepseekBaseUrl?: string;
  deepseekModel?: string;
  storyPremise?: string;
  // DeepSeek Thinking Mode
  thinkingMode?: boolean; // Enabled / Disabled
  reasoningEffort?: 'high' | 'max'; // Reasoning Effort: High / Max
  narrativeMode?: NarrativeMode; // Novel-style Roleplay (default), Interactive Dialogue, Free-flowing Roleplay
  maxOutputTokens?: number; // Configurable max output tokens for long narrative responses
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
  timestamp?: number | string;
  classification?: MessageClassification;
  sourceId?: string; // Tracks the imported source origin for selective deletion
  choices?: StoryChoice[];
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
  lastSpeaker: string;
  lastDialogue: string;
  narration?: string;
  backgroundId: string;
  locationName?: string;
  locationDescription?: string;
  characters: {
    characterId: string;
    characterName?: string;
    expression: string;
    position: 'left' | 'center' | 'right';
    isSpeaking?: boolean;
  }[];
  choices?: StoryChoice[];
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

  // Real Generation Diagnostics (Section 6)
  requestId?: string;
  bookId?: string;
  realApiCalled?: boolean;
  apiStatus?: number | string;
  isMock?: boolean;
  isFallback?: boolean;
  isCached?: boolean;
  providerResponsePreview?: string; // First 100 characters of the actual provider response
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
  creationMethod?: 'random' | 'manual';
  attributes: Record<string, string>;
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

export type BookStatus = 'draft' | 'in_progress' | 'completed' | 'archived';

export interface NarrativeSettings {
  systemPromptNotes?: string;
  writingStyle?: string;
  pov?: 'first_person' | 'second_person' | 'third_person';
  tone?: string;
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
  storyBibleSummary?: string;
  storyBibleUpdatedAt?: number;

  // Character & Asset links
  characterIds: string[];
  backgroundIds?: string[];
  sceneIds?: string[];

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
}

export interface BookExportPackage {
  version: number;
  exportedAt: string;
  type: 'novelcraft_book_package';
  book: BookRecord;
  story: ImportedStoryRecord;
  scenes?: SceneConfig[];
  backgrounds?: (Omit<BackgroundAsset, 'blobId'> & { base64Data: string })[];
  characters?: (Omit<CharacterAsset, 'expressions'> & {
    expressions: Record<string, Omit<CharacterExpression, 'blobId'> & { base64Data: string }>;
  })[];
}


