import {
  BookRecord,
  BookStatus,
  BookExportPackage,
  ImportedStoryRecord,
  NarrativeSettings,
  AiProviderConfig,
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  GameBibleConfig,
  BookInitializationWorkflow,
  SerializedCharacterExport,
  StoryBiblePolicy,
  SerializedCustomFontExport,
  SerializedInteractionAssetExport,
  SerializedWorldMapExport,
  DiaryEntry,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import { sanitizeBookForCloud } from './syncSecretSanitizer';
import { StoryImporterService } from './storyImporter';
import {
  isBackgroundAccessibleToBook,
  isCharacterAccessibleToBook,
  resolveBackgroundAsset,
  resolveCharacterAsset,
  normalizeAssetSlug,
} from './assetMatcher';
import {
  serializeCharacterForExport,
  deserializeCharacterFromImport,
} from './characterAgeService';
import { remapBookCanonCodex } from './bookCanonCodexService';
import {
  deleteBookPrivateInteractions,
  deserializeInteractionFromImport,
  isInteractionAccessibleToBook,
  listAllInteractionAssets,
  remapInteractionParticipantIds,
  serializeInteractionForExport,
} from './interactionAssetService';
import {
  deleteAllMapDataForBook,
  importBookMapBundle,
  listMapLocationsForBook,
  listMapMarkersForBook,
  listWorldMapsForBook,
  serializeWorldMapForExport,
} from './worldMapService';
import { remapBookWorldMapState } from './worldMapGameplayService';
import { filterScenesForBook } from './scenePersistenceService';
import {
  deleteAllDiaryEntriesForBook,
  ensureDefaultParchmentBlob,
  getBookDiaryEntries,
  saveDiaryEntryRecord,
} from './diaryService';
import { remapBookVoiceRouting } from '../config/characterVoices';
import {
  importSerializedCustomFont,
  listCustomFonts,
  serializeCustomFontForExport,
} from './customFontService';
import { DEFAULT_PARCHMENT_BLOB_ID } from './diaryTimelineService';
import {
  getPlannedEventsForBook,
  normalizePlannedEventsForBook,
} from './plannedEventsService';

export interface CreateOptionAParams {
  title: string;
  universe: string;
  genre: string;
  description: string;
  coverGradient?: string;
  narrativeSettings?: NarrativeSettings;
  aiConfiguration?: AiProviderConfig;
  // Optional materials:
  gameBibleText?: string;
  gameBibleFileName?: string;
  storyBibleText?: string;
  storyBibleFileName?: string;
  storyBiblePolicy?: StoryBiblePolicy;
  conversationTranscriptJson?: string;
  conversationFileName?: string;
}

export interface CreateOptionBParams {
  sourceBook: BookRecord;
  sourceStory: ImportedStoryRecord;
  title: string;
  universe?: string;
  genre?: string;
  description?: string;
  coverGradient?: string;
  inheritStoryBible: boolean;
  inheritGameBible?: boolean;
  inheritRules: boolean;
  selectedCharacterProfiles?: string[];
  inheritAssets: boolean;
  inheritNarrativeSettings: boolean;
}

// Universal helpers for Browser and Node.js
export const blobToBase64Universal = async (blob: Blob): Promise<string> => {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  const arrayBuffer = await blob.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  return `data:${blob.type || 'image/png'};base64,${buffer.toString('base64')}`;
};

export const base64ToBlobUniversal = (dataUri: string): Blob => {
  const parts = dataUri.split(';base64,');
  const contentType = parts[0]?.split(':')[1] || 'image/png';
  const encoded = parts[1] || '';
  if (typeof Buffer !== 'undefined') {
    const buffer = Buffer.from(encoded, 'base64');
    return new Blob([buffer], { type: contentType });
  }
  const atobFn = typeof window !== 'undefined' ? window.atob : (globalThis as any).atob;
  const raw = atobFn(encoded);
  const rawLength = raw.length;
  const uInt8Array = new Uint8Array(rawLength);
  for (let i = 0; i < rawLength; ++i) {
    uInt8Array[i] = raw.charCodeAt(i);
  }
  return new Blob([uInt8Array], { type: contentType });
};

export class BookManagerService {
  /**
   * Option A: Creates a completely new, empty, and independent book.
   * Supports optional Game Bible / Instructions, optional Story Bible / Lore,
   * and optional Conversation Transcript.
   * If no conversation transcript is uploaded, conversation history is completely empty.
   */
  static async createOptionABook(
    params: CreateOptionAParams,
    repo: IAssetRepository = assetRepository
  ): Promise<{
    book: BookRecord;
    story: ImportedStoryRecord;
  }> {
    const timestamp = Date.now();
    const slug = params.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 20);
    const bookId = `book_${slug}_${timestamp}`;
    const storyId = `story_${bookId}`;

    const existingBgs = await repo.getBackgrounds();
    const defaultBg = existingBgs[0]?.id || 'default_bg';

    // 1. Process Game Bible if provided
    let gameBibleConfig: GameBibleConfig | undefined = undefined;
    const hasGameBible = !!(params.gameBibleText && params.gameBibleText.trim());
    if (hasGameBible && params.gameBibleText) {
      gameBibleConfig = StoryImporterService.parseGameBible(params.gameBibleText, params.gameBibleFileName);
    }

    // 2. Process Story Bible if provided
    let storyBibleCharacters: any[] = [];
    let storyBibleRules: string[] = [];
    const hasStoryBible = !!(params.storyBibleText && params.storyBibleText.trim());
    if (hasStoryBible && params.storyBibleText) {
      const parsedStoryBible = StoryImporterService.parseStoryBible(params.storyBibleText, params.storyBibleFileName);
      storyBibleCharacters = parsedStoryBible.characters || [];
      storyBibleRules = parsedStoryBible.continuityRules || [];
    }

    // 3. Process Conversation Transcript if provided (STRICTLY OPTIONAL)
    let parsedMessages: any[] = [];
    let transcriptFileName = 'empty_transcript.json';
    let originalTranscriptJson = JSON.stringify({ messages: [] });
    let detectedCharacters: string[] = [];
    let transcriptContinuationPoint: any = null;

    if (params.conversationTranscriptJson && params.conversationTranscriptJson.trim()) {
      try {
        const transcriptResult = StoryImporterService.parseConversationTranscript(
          params.conversationTranscriptJson,
          params.conversationFileName || 'transcript.json'
        );
        parsedMessages = transcriptResult.messages || [];
        transcriptFileName = params.conversationFileName || 'transcript.json';
        originalTranscriptJson = params.conversationTranscriptJson;
        detectedCharacters = transcriptResult.detectedCharacters || [];
        transcriptContinuationPoint = transcriptResult.continuationPoint;
      } catch (err) {
        console.warn('Failed to parse optional conversation transcript, initializing empty history:', err);
      }
    }

    // 4. Determine initialization workflow state
    let initializationWorkflow: BookInitializationWorkflow;
    if (parsedMessages.length > 0) {
      initializationWorkflow = {
        state: 'story_in_progress',
        isConfirmed: true,
      };
    } else if (gameBibleConfig && gameBibleConfig.hasCharacterCreation) {
      initializationWorkflow = {
        state: 'awaiting_character_creation_method',
        creationMethod: undefined,
        requiredAttributes: gameBibleConfig.requiredAttributes,
        currentAttributeIndex: 0,
        collectedAttributes: {},
        isConfirmed: false,
      };
    } else {
      initializationWorkflow = {
        state: 'ready_to_start',
        isConfirmed: true,
      };
    }

    // 5. Build starting continuation point
    let continuationPoint: any;
    if (transcriptContinuationPoint) {
      continuationPoint = transcriptContinuationPoint;
    } else if (gameBibleConfig?.startingSceneName) {
      continuationPoint = {
        lastSpeaker: 'Narrator',
        lastDialogue: gameBibleConfig.startingSceneName,
        narration: params.description ? `${gameBibleConfig.startingSceneName} — ${params.description}` : gameBibleConfig.startingSceneName,
        backgroundId: defaultBg,
        characters: [],
        choices: [
          {
            id: 'c1',
            text: 'Begin Scene',
            promptHint: `Start the opening scene: ${gameBibleConfig.startingSceneName}`,
          },
        ],
      };
    } else {
      continuationPoint = {
        lastSpeaker: 'Narrator',
        lastDialogue: params.description ? `${params.description}` : `The journey of "${params.title}" begins here...`,
        narration: params.description || `Opening scene of ${params.title}.`,
        backgroundId: defaultBg,
        characters: [],
        choices: [
          {
            id: 'c1',
            text: 'Begin Chapter 1',
            promptHint: 'Set the opening scene and introduce the protagonist.',
          },
        ],
      };
    }

    const newStory: ImportedStoryRecord = {
      id: storyId,
      title: `${params.title} (Story Context)`,
      createdAt: timestamp,
      updatedAt: timestamp,
      transcriptFileName,
      originalTranscriptJson,
      parsedMessages, // Completely empty if no transcript uploaded
      hasStoryBible,
      storyBiblePolicy: params.storyBiblePolicy || 'optional',
      storyBibleFileName: params.storyBibleFileName || '',
      originalStoryBibleText: params.storyBibleText || '',
      editedStoryBibleText: params.storyBibleText || '',
      editableSummary: params.description || '',
      extractedContinuityRules: storyBibleRules,
      extractedCharacterProfiles: storyBibleCharacters,
      detectedCharacters,
      potentialConflicts: [],
      continuationPoint,
      hasGameBible,
      gameBibleFileName: params.gameBibleFileName || '',
      originalGameBibleText: params.gameBibleText || '',
      gameBibleText: params.gameBibleText || '',
      gameBibleConfig,
      initializationWorkflow,
    };

    const newBook: BookRecord = {
      id: bookId,
      title: params.title.trim() || 'Untitled Book',
      universe: params.universe.trim() || 'Original',
      genre: params.genre.trim() || 'Fantasy',
      description: params.description.trim() || 'A new visual novel adventure.',
      status: 'draft',
      coverGradient:
        params.coverGradient || 'from-indigo-950 via-slate-900 to-purple-950',
      createdAt: timestamp,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
      currentChapter: 'Prologue',
      activeStoryId: newStory.id,
      hasStoryBible,
      storyBiblePolicy: params.storyBiblePolicy || 'optional',
      characterIds: [],
      backgroundIds: [],
      hasGameBible,
      gameBibleFileName: params.gameBibleFileName || '',
      gameBibleConfig,
      initializationWorkflow,
      narrativeSettings: params.narrativeSettings || {
        pov: 'second_person',
        writingStyle: 'Atmospheric descriptive prose, dynamic choice-driven branching, dialogue-rich',
        tone: 'Immersive',
      },
      aiConfiguration: params.aiConfiguration || {
        provider: 'deepseek',
        model: 'deepseek-chat',
        deepseekApiKey: '',
        deepseekBaseUrl: 'https://api.deepseek.com',
        narrativeMode: 'novel_roleplay',
        thinkingMode: false,
        reasoningEffort: 'high',
        maxOutputTokens: 4096,
      },
    };

    await repo.saveImportedStory(newStory);
    await repo.saveBook(newBook);

    return { book: newBook, story: newStory };
  }

  /**
   * Option B: Continue an existing universe.
   * Granularly inherits Story Bible, Game Bible, canon rules, character profiles, assets, and narrative settings.
   * CRITICAL: Source conversation transcript is NEVER copied!
   * Source book remains 100% untouched and independent.
   */
  static async createOptionBBook(
    params: CreateOptionBParams,
    repo: IAssetRepository = assetRepository
  ): Promise<{
    book: BookRecord;
    story: ImportedStoryRecord;
  }> {
    const timestamp = Date.now();
    const slug = params.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 20);
    const bookId = `book_${slug}_${timestamp}`;
    const storyId = `story_${bookId}`;

    const { sourceBook, sourceStory } = params;

    // Filter character profiles if a subset was chosen
    const inheritedProfiles = params.selectedCharacterProfiles
      ? (sourceStory.extractedCharacterProfiles || []).filter((cp) =>
          params.selectedCharacterProfiles?.includes(cp.name)
        )
      : [...(sourceStory.extractedCharacterProfiles || [])];

    const detectedNames = inheritedProfiles.map((cp) => cp.name);

    const hasGameBible = !!params.inheritGameBible && !!sourceStory.hasGameBible;

    // Build the independent story context with inherited lore, but empty transcript
    const newStory: ImportedStoryRecord = {
      id: storyId,
      title: `${params.title} (Story Context)`,
      createdAt: timestamp,
      updatedAt: timestamp,
      transcriptFileName: 'sequel_transcript.json',
      originalTranscriptJson: JSON.stringify({ messages: [] }),
      parsedMessages: [], // STRICT REQUIREMENT: Clean empty transcript, source conversation NEVER copied!
      hasStoryBible: params.inheritStoryBible && sourceStory.hasStoryBible,
      storyBiblePolicy: params.inheritStoryBible
        ? sourceBook.storyBiblePolicy || sourceStory.storyBiblePolicy || 'optional'
        : 'optional',
      storyBibleFileName: params.inheritStoryBible ? sourceStory.storyBibleFileName : '',
      originalStoryBibleText: params.inheritStoryBible ? sourceStory.originalStoryBibleText : '',
      editedStoryBibleText: params.inheritStoryBible ? sourceStory.editedStoryBibleText : '',
      editableSummary: params.inheritStoryBible ? `Sequel to ${sourceBook.title}. Initial universe context preserved.` : '',
      extractedContinuityRules: params.inheritRules ? [...(sourceStory.extractedContinuityRules || [])] : [],
      extractedCharacterProfiles: inheritedProfiles,
      detectedCharacters: detectedNames.length > 0 ? detectedNames : [...(sourceStory.detectedCharacters || [])],
      potentialConflicts: [],
      hasGameBible,
      gameBibleFileName: hasGameBible ? sourceStory.gameBibleFileName : '',
      originalGameBibleText: hasGameBible ? sourceStory.originalGameBibleText : '',
      gameBibleText: hasGameBible ? sourceStory.gameBibleText : '',
      gameBibleConfig: hasGameBible ? sourceStory.gameBibleConfig : undefined,
      initializationWorkflow: {
        state: 'ready_to_start',
        isConfirmed: true,
      },
      continuationPoint: {
        lastSpeaker: 'Narrator',
        lastDialogue: `A new chapter begins in the universe of ${sourceBook.universe || sourceBook.title}...`,
        narration: params.description || `Sequel continuation from ${sourceBook.title}.`,
        backgroundId: sourceStory.continuationPoint?.backgroundId || (await repo.getBackgrounds())[0]?.id || 'default_bg',
        characters: [],
        choices: [
          {
            id: 'c1',
            text: 'Begin New Arc',
            promptHint: `Open a new chapter building upon the established lore of ${sourceBook.title}.`,
          },
        ],
      },
    };

    const newBook: BookRecord = {
      id: bookId,
      title: params.title.trim() || `${sourceBook.title} - Next Arc`,
      universe: params.universe?.trim() || sourceBook.universe || 'Original',
      genre: params.genre?.trim() || sourceBook.genre || 'Fantasy',
      description:
        params.description?.trim() ||
        `Continuation sequel within the ${sourceBook.universe} universe, expanding upon ${sourceBook.title}.`,
      status: 'in_progress',
      coverGradient:
        params.coverGradient ||
        sourceBook.coverGradient ||
        'from-amber-950 via-slate-900 to-emerald-950',
      createdAt: timestamp,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
      currentChapter: 'Chapter 1',
      activeStoryId: newStory.id,
      hasStoryBible: Boolean(params.inheritStoryBible && sourceStory.hasStoryBible),
      storyBiblePolicy: params.inheritStoryBible
        ? sourceBook.storyBiblePolicy || sourceStory.storyBiblePolicy || 'optional'
        : 'optional',
      characterIds: params.inheritAssets ? [...(sourceBook.characterIds || [])] : [],
      backgroundIds: params.inheritAssets ? [...(sourceBook.backgroundIds || [])] : [],
      characterAgeStates:
        params.inheritAssets && sourceBook.characterAgeStates
          ? JSON.parse(JSON.stringify(sourceBook.characterAgeStates))
          : undefined,
      hasGameBible,
      gameBibleFileName: hasGameBible ? sourceStory.gameBibleFileName : '',
      gameBibleConfig: hasGameBible ? sourceStory.gameBibleConfig : undefined,
      initializationWorkflow: {
        state: 'ready_to_start',
        isConfirmed: true,
      },
      narrativeSettings: params.inheritNarrativeSettings
        ? { ...(sourceBook.narrativeSettings || {}) }
        : {
            pov: 'second_person',
            writingStyle: 'Gothic fantasy, atmospheric sensory descriptions, tense emotional dialogue',
            tone: 'Immersive',
          },
      aiConfiguration: params.inheritNarrativeSettings && sourceBook.aiConfiguration
        ? { ...sourceBook.aiConfiguration }
        : undefined,
    };

    await repo.saveImportedStory(newStory);
    await repo.saveBook(newBook);

    return { book: newBook, story: newStory };
  }

  /**
   * Duplicates a book producing a completely independent clone.
   * Clones story record with a new ID and title "(Copy)".
   * Source book remains untouched.
   */
  static async duplicateBook(
    bookId: string,
    repo: IAssetRepository = assetRepository
  ): Promise<{
    book: BookRecord;
    story: ImportedStoryRecord;
  }> {
    const sourceBook = await repo.getBook(bookId);
    if (!sourceBook) {
      throw new Error(`Source book not found: ${bookId}`);
    }

    const sourceStory = await repo.getImportedStory(sourceBook.activeStoryId);
    const timestamp = Date.now();
    const newBookId = `book_copy_${timestamp}_${Math.random().toString(36).substring(2, 6)}`;
    const newStoryId = `story_${newBookId}`;

    let newStory: ImportedStoryRecord;
    if (sourceStory) {
      newStory = {
        ...sourceStory,
        id: newStoryId,
        title: `${sourceStory.title} (Copy)`,
        createdAt: timestamp,
        updatedAt: timestamp,
        parsedMessages: JSON.parse(JSON.stringify(sourceStory.parsedMessages || [])),
        extractedContinuityRules: [...(sourceStory.extractedContinuityRules || [])],
        extractedCharacterProfiles: JSON.parse(JSON.stringify(sourceStory.extractedCharacterProfiles || [])),
        continuationPoint: JSON.parse(JSON.stringify(sourceStory.continuationPoint || {})),
        ...(sourceStory.storyMemory
          ? { storyMemory: JSON.parse(JSON.stringify(sourceStory.storyMemory)) }
          : {}),
      };
    } else {
      // Fallback if story missing
      newStory = {
        id: newStoryId,
        title: `${sourceBook.title} (Story Context)`,
        createdAt: timestamp,
        updatedAt: timestamp,
        transcriptFileName: 'empty.json',
        originalTranscriptJson: '{}',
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
          lastDialogue: 'Resumed story...',
          backgroundId: sourceBook.backgroundIds?.[0] || '',
          characters: [],
        },
      };
    }

    // Duplicate book-scoped World Maps, Independent Locations, and Markers with fresh IDs
    let duplicatedLocationIdMap: Record<string, string> = {};
    const [sourceMaps, sourceLocations, sourceMarkers] = await Promise.all([
      listWorldMapsForBook(sourceBook.id, repo),
      listMapLocationsForBook(sourceBook.id, repo),
      listMapMarkersForBook(sourceBook.id, repo),
    ]);
    if (sourceMaps.length > 0 || sourceLocations.length > 0 || sourceMarkers.length > 0) {
      const serializedMaps: SerializedWorldMapExport[] = [];
      for (const wm of sourceMaps) {
        const serialized = await serializeWorldMapForExport(wm, repo);
        if (serialized) serializedMaps.push(serialized);
      }
      const dupMapResult = await importBookMapBundle({
        targetBookId: newBookId,
        shouldRemapIds: true,
        worldMaps: serializedMaps,
        mapLocations: sourceLocations,
        mapMarkers: sourceMarkers,
        sceneIdMap: {},
        bgIdMap: {},
        timestamp,
        repo,
      });
      duplicatedLocationIdMap = dupMapResult.locationIdMap;
    }

    const remappedDupWorldMapState = remapBookWorldMapState(sourceBook.worldMapState, {
      targetBookId: newBookId,
      locationIdMap: duplicatedLocationIdMap,
      regenerateConnectionIds: true,
    });
    const remappedDupPlannedEvents = sourceBook.plannedEvents?.length
      ? normalizePlannedEventsForBook(
          sourceBook.plannedEvents.map((ev) => ({
            ...ev,
            ...(ev.mapLocationId
              ? { mapLocationId: duplicatedLocationIdMap[ev.mapLocationId] || ev.mapLocationId }
              : {}),
          })),
          newBookId,
          sourceBook.storyTimeline?.currentStoryYear
        )
      : undefined;
    const remappedDupAuthLocation = sourceBook.authoritativeLocation
      ? {
          ...sourceBook.authoritativeLocation,
          ...(sourceBook.authoritativeLocation.mapLocationId
            ? {
                mapLocationId:
                  duplicatedLocationIdMap[sourceBook.authoritativeLocation.mapLocationId] ||
                  sourceBook.authoritativeLocation.mapLocationId,
              }
            : {}),
        }
      : undefined;

    const newBook: BookRecord = {
      ...sourceBook,
      id: newBookId,
      title: `${sourceBook.title} (Copy)`,
      activeStoryId: newStoryId,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
      characterIds: [...(sourceBook.characterIds || [])],
      backgroundIds: [...(sourceBook.backgroundIds || [])],
      sceneIds: [...(sourceBook.sceneIds || [])],
      ...(sourceBook.interactionIds?.length
        ? { interactionIds: [...sourceBook.interactionIds] }
        : {}),
      characterStagingDefaults: sourceBook.characterStagingDefaults
        ? JSON.parse(JSON.stringify(sourceBook.characterStagingDefaults))
        : undefined,
      characterAgeStates: sourceBook.characterAgeStates
        ? JSON.parse(JSON.stringify(sourceBook.characterAgeStates))
        : undefined,
      ...(sourceBook.canonSettings
        ? {
            canonSettings: JSON.parse(JSON.stringify(sourceBook.canonSettings)),
          }
        : {}),
      ...(remappedDupPlannedEvents ? { plannedEvents: remappedDupPlannedEvents } : {}),
      ...(remappedDupWorldMapState ? { worldMapState: remappedDupWorldMapState } : {}),
      ...(remappedDupAuthLocation ? { authoritativeLocation: remappedDupAuthLocation } : {}),
    };

    await repo.saveImportedStory(newStory);
    await repo.saveBook(newBook);

    return { book: newBook, story: newStory };
  }

  /**
   * Exports an individual book as a standalone `.novelcraft` package.
   */
  static async exportBookPackage(
    bookId: string,
    repo: IAssetRepository = assetRepository
  ): Promise<BookExportPackage> {
    const book = await repo.getBook(bookId);
    if (!book) {
      throw new Error(`Book not found: ${bookId}`);
    }

    const story = await repo.getImportedStory(book.activeStoryId);
    if (!story) {
      throw new Error(`Linked story record not found for book: ${bookId}`);
    }

    // Gather book-scoped Hierarchical World Maps, Independent Locations, and Normalized Markers
    // first so any Location Assets linked from map locations are guaranteed to be packaged.
    const [bookMaps, bookLocations, bookMarkers] = await Promise.all([
      listWorldMapsForBook(book.id, repo),
      listMapLocationsForBook(book.id, repo),
      listMapMarkersForBook(book.id, repo),
    ]);
    const mapReferencedBgIds = new Set<string>();
    for (const loc of bookLocations) {
      if (loc.visualAssetId) mapReferencedBgIds.add(loc.visualAssetId);
      for (const vid of loc.visualAssetIds || []) {
        if (vid) mapReferencedBgIds.add(vid);
      }
    }

    // Gather backgrounds linked to or owned by this book
    const allBgs = await repo.getBackgrounds();
    const relevantBgs = allBgs.filter((bg) => {
      if (bg.bookId === book.id) return true;
      if (mapReferencedBgIds.has(bg.id)) return true;
      if (book.backgroundIds?.length) return book.backgroundIds.includes(bg.id);
      return isBackgroundAccessibleToBook(bg, book);
    });
    const packagedBgs: (Omit<BackgroundAsset, 'blobId'> & { base64Data: string })[] = [];

    for (const bg of relevantBgs) {
      const blob = await repo.getBlob(bg.blobId);
      if (blob) {
        const base64Data = await blobToBase64Universal(blob);
        const { blobId: _, ...bgMeta } = bg;
        packagedBgs.push({ ...bgMeta, base64Data });
      }
    }

    // Gather characters linked to or owned by this book
    const allChars = await repo.getCharacters();
    const relevantChars = allChars.filter((c) => {
      if (c.bookId === book.id) return true;
      if (book.characterIds?.length) return book.characterIds.includes(c.id);
      return isCharacterAccessibleToBook(c, book);
    });
    const packagedChars: SerializedCharacterExport[] = [];
    for (const char of relevantChars) {
      const serialized = await serializeCharacterForExport(
        char,
        repo,
        blobToBase64Universal
      );
      packagedChars.push(serialized);
    }

    // Gather scenes scoped to this book (preserving all customX/customY placements)
    const allScenes = await repo.getScenes();
    const relevantScenes = filterScenesForBook(allScenes, book);

    // Gather book-scoped & shared interaction assets used by this book
    const allInteractions = await listAllInteractionAssets(repo);
    const relevantInteractions = allInteractions.filter((item) =>
      isInteractionAccessibleToBook(item, book)
    );
    const packagedInteractions: SerializedInteractionAssetExport[] = [];
    for (const item of relevantInteractions) {
      const serialized = await serializeInteractionForExport(item, repo);
      if (serialized) {
        packagedInteractions.push(serialized);
      }
    }

    // Gather book-specific Personal Diary entries, selected custom font, and parchment background
    const diaryEntries = await getBookDiaryEntries(book.id, repo);
    const customFonts: SerializedCustomFontExport[] = [];
    const selectedFontId = book.diarySettings?.selectedFontId;
    if (selectedFontId) {
      const allFonts = await listCustomFonts(repo);
      const selectedFont = allFonts.find((f) => f.id === selectedFontId);
      if (selectedFont) {
        const serializedFont = await serializeCustomFontForExport(selectedFont, repo);
        if (serializedFont) {
          customFonts.push(serializedFont);
        }
      }
    }

    let diaryBackgroundBase64: string | undefined;
    const bgBlobId = book.diarySettings?.backgroundBlobId;
    const bgBlob = bgBlobId
      ? await repo.getBlob(bgBlobId)
      : (await repo.getBlob(DEFAULT_PARCHMENT_BLOB_ID)) || (await ensureDefaultParchmentBlob(repo));
    if (bgBlob) {
      diaryBackgroundBase64 = await blobToBase64Universal(bgBlob);
    }

    const plannedEvents = getPlannedEventsForBook(book);
    const bookWithEvents: BookRecord =
      plannedEvents.length > 0 ? { ...book, plannedEvents } : book;
    const exportedBook: BookRecord = sanitizeBookForCloud(bookWithEvents);

    const packagedWorldMaps: SerializedWorldMapExport[] = [];
    for (const wm of bookMaps) {
      const serializedMap = await serializeWorldMapForExport(wm, repo);
      if (serializedMap) {
        packagedWorldMaps.push(serializedMap);
      }
    }

    return {
      version: 1,
      type: 'novelcraft_book_package',
      exportedAt: new Date().toISOString(),
      book: exportedBook,
      story,
      backgrounds: packagedBgs,
      characters: packagedChars,
      scenes: relevantScenes,
      ...(packagedInteractions.length > 0 ? { interactions: packagedInteractions } : {}),
      ...(diaryEntries.length > 0 ? { diaryEntries } : {}),
      ...(customFonts.length > 0 ? { customFonts } : {}),
      ...(diaryBackgroundBase64 ? { diaryBackgroundBase64 } : {}),
      ...(plannedEvents.length > 0 ? { plannedEvents } : {}),
      ...(packagedWorldMaps.length > 0 ? { worldMaps: packagedWorldMaps } : {}),
      ...(bookLocations.length > 0 ? { mapLocations: bookLocations } : {}),
      ...(bookMarkers.length > 0 ? { mapMarkers: bookMarkers } : {}),
    };
  }

  /**
   * Imports a `.novelcraft` book package with deduplication & book isolation protection.
   * Deduplicates existing shared assets by canonical ID/aliases and isolates book-private assets cleanly.
   */
  static async importBookPackage(
    pkg: BookExportPackage,
    asCopy: boolean = true,
    repo: IAssetRepository = assetRepository
  ): Promise<{ book: BookRecord; story: ImportedStoryRecord }> {
    if (!pkg || !pkg.book || !pkg.story) {
      throw new Error('Invalid book package format: Missing book or story manifest.');
    }

    const timestamp = Date.now();
    const existingBook = await repo.getBook(pkg.book.id);
    const shouldRename = asCopy || !!existingBook;

    const bookId = shouldRename
      ? `book_imp_${timestamp}_${Math.random().toString(36).substring(2, 6)}`
      : pkg.book.id;
    const storyId = shouldRename ? `story_${bookId}` : pkg.story.id;

    const existingBgs = await repo.getBackgrounds();
    const existingChars = await repo.getCharacters();
    const bgIdMap: Record<string, string> = {};
    const charIdMap: Record<string, string> = {};

    // Restore backgrounds with deduplication & book scoping
    if (pkg.backgrounds?.length) {
      for (const bg of pkg.backgrounds) {
        const matchedExisting = resolveBackgroundAsset(bg.id, bg.name, existingBgs);
        const { base64Data: _, ...bgMeta } = bg;

        // If a shared or identical-book asset already exists by canonical ID or alias, deduplicate & merge aliases
        if (
          matchedExisting &&
          (matchedExisting.isShared !== false || matchedExisting.bookId === bookId)
        ) {
          bgIdMap[bg.id] = matchedExisting.id;
          const mergedAliases = Array.from(
            new Set([
              ...(matchedExisting.aliases || []),
              ...(bg.aliases || []),
              bg.name,
            ])
          );
          await repo.saveBackground({
            ...matchedExisting,
            aliases: mergedAliases,
            updatedAt: timestamp,
          });
          continue;
        }

        // If book-private asset collides in ID with an unrelated book, scope the ID cleanly
        const needsScopedId =
          Boolean(matchedExisting) && matchedExisting?.bookId !== bookId;
        const targetBgId = needsScopedId
          ? `${normalizeAssetSlug(bg.id)}_${normalizeAssetSlug(bookId).slice(-8)}`
          : bg.id;
        bgIdMap[bg.id] = targetBgId;

        const blobId = `bg_${targetBgId}_${timestamp}`;
        const blob = base64ToBlobUniversal(bg.base64Data);
        await repo.saveBlob(blobId, blob);
        await repo.saveBackground({
          ...bgMeta,
          id: targetBgId,
          blobId,
          bookId: bgMeta.isShared ? undefined : bookId,
          isShared: Boolean(bgMeta.isShared),
          initializationStatus: bgMeta.initializationStatus || 'initialized',
          createdAt: bgMeta.createdAt || timestamp,
          updatedAt: timestamp,
        });
      }
    }

    // Restore characters with deduplication & book scoping (preserving ageAppearances & history)
    if (pkg.characters?.length) {
      for (const char of pkg.characters) {
        const matchedExisting = resolveCharacterAsset(char.id, char.name, existingChars);

        if (
          matchedExisting &&
          (matchedExisting.isShared !== false || matchedExisting.bookId === bookId)
        ) {
          charIdMap[char.id] = matchedExisting.id;
          const mergedAliases = Array.from(
            new Set([
              ...(matchedExisting.aliases || []),
              ...(char.aliases || []),
              char.name,
            ])
          );

          // Non-destructively deserialize missing ageAppearances/variants & seasonal config into matchedExisting
          let mergedAgeAppearances = matchedExisting.ageAppearances
            ? { ...matchedExisting.ageAppearances }
            : undefined;
          let mergedSeasonalConfig = matchedExisting.seasonalOutfitConfig;
          if (
            (char.ageAppearances && Object.keys(char.ageAppearances).length > 0) ||
            char.seasonalOutfitConfig
          ) {
            const incomingDeserialized = await deserializeCharacterFromImport(
              char,
              matchedExisting.id,
              timestamp,
              repo,
              base64ToBlobUniversal
            );
            if (incomingDeserialized.seasonalOutfitConfig) {
              mergedSeasonalConfig = {
                seasonOutfitIds: {
                  ...(incomingDeserialized.seasonalOutfitConfig.seasonOutfitIds || {}),
                  ...(matchedExisting.seasonalOutfitConfig?.seasonOutfitIds || {}),
                },
                winterOuterwear: {
                  ...(incomingDeserialized.seasonalOutfitConfig.winterOuterwear || {}),
                  ...(matchedExisting.seasonalOutfitConfig?.winterOuterwear || {}),
                },
              };
            }
            mergedAgeAppearances = mergedAgeAppearances || {};
            for (const [ageKey, incomingEntry] of Object.entries(
              incomingDeserialized.ageAppearances || {}
            )) {
              const existingEntry = mergedAgeAppearances[ageKey];
              if (!existingEntry) {
                mergedAgeAppearances[ageKey] = incomingEntry;
              } else {
                const nextVariants = { ...(existingEntry.variants || {}) };
                if (incomingEntry.variants) {
                  for (const [varId, variant] of Object.entries(incomingEntry.variants)) {
                    if (!nextVariants[varId]) {
                      nextVariants[varId] = variant;
                    }
                  }
                }
                mergedAgeAppearances[ageKey] = {
                  ...existingEntry,
                  ...(Object.keys(nextVariants).length > 0 ? { variants: nextVariants } : {}),
                  ...(incomingEntry.seasonalOutfitConfig && !existingEntry.seasonalOutfitConfig
                    ? { seasonalOutfitConfig: incomingEntry.seasonalOutfitConfig }
                    : {}),
                };
              }
            }
          }

          await repo.saveCharacter({
            ...matchedExisting,
            aliases: mergedAliases,
            ...(mergedAgeAppearances ? { ageAppearances: mergedAgeAppearances } : {}),
            ...(mergedSeasonalConfig ? { seasonalOutfitConfig: mergedSeasonalConfig } : {}),
            updatedAt: timestamp,
          });
          continue;
        }

        const needsScopedId =
          Boolean(matchedExisting) && matchedExisting?.bookId !== bookId;
        const targetCharId = needsScopedId
          ? `${normalizeAssetSlug(char.id)}_${normalizeAssetSlug(bookId).slice(-8)}`
          : char.id;
        charIdMap[char.id] = targetCharId;

        const restoredChar = await deserializeCharacterFromImport(
          char,
          targetCharId,
          timestamp,
          repo,
          base64ToBlobUniversal,
          {
            bookId: char.isShared ? undefined : bookId,
            isShared: Boolean(char.isShared),
            initializationStatus: char.initializationStatus || 'initialized',
            createdAt: char.createdAt || timestamp,
          }
        );
        await repo.saveCharacter(restoredChar);
      }
    }

    // Restore scenes with book scoping & collision protection while preserving customX/customY
    const sceneIdMap: Record<string, string> = {};
    const existingScenes = await repo.getScenes();
    if (pkg.scenes?.length) {
      for (const scene of pkg.scenes) {
        const existingScene = existingScenes.find((s) => s.id === scene.id);
        const collidesWithOtherBook =
          Boolean(existingScene) &&
          ((existingScene?.bookId && existingScene.bookId !== bookId) || shouldRename);
        const baseSceneSlug = normalizeAssetSlug(scene.sourceSceneId || scene.id) || scene.id;
        const targetSceneId = collidesWithOtherBook
          ? `${baseSceneSlug}_${normalizeAssetSlug(bookId).slice(-12)}`
          : scene.id;
        sceneIdMap[scene.id] = targetSceneId;

        const remappedSceneOverrides = scene.characterOverrides
          ? Object.fromEntries(
              Object.entries(scene.characterOverrides).map(([k, v]) => {
                const targetKey = normalizeAssetSlug(charIdMap[k] || k) || charIdMap[k] || k;
                return [targetKey, { ...v }];
              })
            )
          : undefined;

        await repo.saveScene({
          ...scene,
          id: targetSceneId,
          bookId,
          backgroundId: bgIdMap[scene.backgroundId] || scene.backgroundId,
          characters: (scene.characters || []).map((c) => ({
            ...c,
            characterId: charIdMap[c.characterId] || c.characterId,
          })),
          ...(remappedSceneOverrides !== undefined
            ? { characterOverrides: remappedSceneOverrides }
            : {}),
          updatedAt: timestamp,
        });
      }
    }

    // Restore interaction assets with deduplication & book scoping
    const interactionIdMap: Record<string, string> = {};
    const existingInteractions = await listAllInteractionAssets(repo);
    if (pkg.interactions?.length) {
      for (const inter of pkg.interactions) {
        const existingMatch = existingInteractions.find((item) => item.id === inter.id);
        if (
          existingMatch &&
          (existingMatch.isShared === true || existingMatch.bookId === bookId)
        ) {
          interactionIdMap[inter.id] = existingMatch.id;
          continue;
        }

        const collides = Boolean(existingMatch) && existingMatch?.bookId !== bookId;
        const targetInteractionId = collides
          ? `${normalizeAssetSlug(inter.id) || inter.id}_${normalizeAssetSlug(bookId).slice(-8)}`
          : inter.id;
        interactionIdMap[inter.id] = targetInteractionId;

        await deserializeInteractionFromImport(
          inter,
          {
            targetBookId: bookId,
            targetId: targetInteractionId,
            charIdMap,
            timestamp,
          },
          repo
        );
      }
    }

    // Restore book-scoped hierarchical world maps, independent locations, and normalized markers
    let importedMapLocationIdMap: Record<string, string> = {};
    if (pkg.worldMaps?.length || pkg.mapLocations?.length || pkg.mapMarkers?.length) {
      const importedMapResult = await importBookMapBundle({
        targetBookId: bookId,
        shouldRemapIds: shouldRename,
        worldMaps: pkg.worldMaps,
        mapLocations: pkg.mapLocations,
        mapMarkers: pkg.mapMarkers,
        sceneIdMap,
        bgIdMap,
        timestamp,
        repo,
      });
      importedMapLocationIdMap = importedMapResult.locationIdMap;
    }

    // Remap continuationPoint references if any asset IDs were deduplicated or re-scoped
    const remappedContinuationBg =
      bgIdMap[pkg.story.continuationPoint?.backgroundId] ||
      pkg.story.continuationPoint?.backgroundId;
    const remappedContinuationChars = (pkg.story.continuationPoint?.characters || []).map(
      (c) => ({
        ...c,
        characterId: charIdMap[c.characterId] || c.characterId,
      })
    );
    const origActiveInteraction = pkg.story.continuationPoint?.activeInteraction;
    const remappedActiveInteraction = origActiveInteraction
      ? {
          ...origActiveInteraction,
          interactionId:
            interactionIdMap[origActiveInteraction.interactionId] ||
            origActiveInteraction.interactionId,
          participantIds: remapInteractionParticipantIds(
            origActiveInteraction.participantIds || [],
            charIdMap
          ),
          ...(origActiveInteraction.previousSceneState
            ? {
                previousSceneState: {
                  ...origActiveInteraction.previousSceneState,
                  backgroundId:
                    bgIdMap[origActiveInteraction.previousSceneState.backgroundId] ||
                    origActiveInteraction.previousSceneState.backgroundId,
                  characters: (origActiveInteraction.previousSceneState.characters || []).map(
                    (c) => ({
                      ...c,
                      characterId: charIdMap[c.characterId] || c.characterId,
                    })
                  ),
                },
              }
            : {}),
        }
      : origActiveInteraction;

    // Prepare restored story
    const restoredStory: ImportedStoryRecord = {
      ...pkg.story,
      id: storyId,
      title: shouldRename ? `${pkg.story.title} (Imported)` : pkg.story.title,
      continuationPoint: {
        ...pkg.story.continuationPoint,
        backgroundId: remappedContinuationBg,
        characters: remappedContinuationChars,
        ...(remappedActiveInteraction !== undefined
          ? { activeInteraction: remappedActiveInteraction }
          : {}),
      },
      updatedAt: timestamp,
    };

    const nextBackgroundIds = Array.from(
      new Set(
        (pkg.book.backgroundIds || []).map((id) => bgIdMap[id] || id)
      )
    );
    const nextCharacterIds = Array.from(
      new Set(
        (pkg.book.characterIds || []).map((id) => charIdMap[id] || id)
      )
    );
    const nextSceneIds = Array.from(
      new Set([
        ...(pkg.book.sceneIds || []).map((id) => sceneIdMap[id] || id),
        ...Object.values(sceneIdMap),
      ])
    );
    const nextInteractionIds = Array.from(
      new Set([
        ...(pkg.book.interactionIds || []).map((id) => interactionIdMap[id] || id),
        ...Object.values(interactionIdMap),
      ])
    );
    const nextLastEditedSceneId = pkg.book.lastEditedSceneId
      ? sceneIdMap[pkg.book.lastEditedSceneId] || pkg.book.lastEditedSceneId
      : nextSceneIds[0];

    const remappedStagingDefaults = pkg.book.characterStagingDefaults
      ? Object.fromEntries(
          Object.entries(pkg.book.characterStagingDefaults).map(([k, v]) => {
            const targetKey = normalizeAssetSlug(charIdMap[k] || k) || charIdMap[k] || k;
            return [targetKey, { ...v }];
          })
        )
      : undefined;

    const remappedAgeStates = pkg.book.characterAgeStates
      ? Object.fromEntries(
          Object.entries(pkg.book.characterAgeStates).map(([k, state]) => {
            const mappedCharId = charIdMap[state.characterId] || charIdMap[k] || state.characterId || k;
            const targetKey = charIdMap[k] || mappedCharId;
            return [
              targetKey,
              {
                ...state,
                characterId: mappedCharId,
              },
            ];
          })
        )
      : undefined;

    // Restore any packaged Custom Fonts (SHA-256 deduplicated across workspace)
    const fontIdMap: Record<string, string> = {};
    if (pkg.customFonts?.length) {
      for (const fontPkg of pkg.customFonts) {
        const restoredFont = await importSerializedCustomFont(fontPkg, repo);
        fontIdMap[fontPkg.id] = restoredFont.id;
      }
    }

    // Restore packaged Diary parchment background if present
    let restoredDiaryBgBlobId = pkg.book.diarySettings?.backgroundBlobId || null;
    if (pkg.diaryBackgroundBase64) {
      const bgBlob = base64ToBlobUniversal(pkg.diaryBackgroundBase64);
      if (pkg.book.diarySettings?.backgroundBlobId) {
        restoredDiaryBgBlobId = `diary_bg_${bookId}_${timestamp}`;
        await repo.saveBlob(restoredDiaryBgBlobId, bgBlob);
      } else {
        const existingDefault = await repo.getBlob(DEFAULT_PARCHMENT_BLOB_ID);
        if (!existingDefault) {
          await repo.saveBlob(DEFAULT_PARCHMENT_BLOB_ID, bgBlob);
        }
      }
    }

    const remappedDiarySettings = pkg.book.diarySettings
      ? {
          ...pkg.book.diarySettings,
          ...(pkg.book.diarySettings.selectedFontId
            ? {
                selectedFontId:
                  fontIdMap[pkg.book.diarySettings.selectedFontId] ||
                  pkg.book.diarySettings.selectedFontId,
              }
            : {}),
          backgroundBlobId: restoredDiaryBgBlobId,
        }
      : undefined;

    const rawImportedPlannedEvents =
      Array.isArray(pkg.plannedEvents) && pkg.plannedEvents.length > 0
        ? pkg.plannedEvents
        : pkg.book.plannedEvents;
    const restoredPlannedEvents =
      Array.isArray(rawImportedPlannedEvents) && rawImportedPlannedEvents.length > 0
        ? normalizePlannedEventsForBook(
            rawImportedPlannedEvents.map((ev) => ({
              ...ev,
              ...(ev.mapLocationId
                ? {
                    mapLocationId:
                      importedMapLocationIdMap[ev.mapLocationId] || ev.mapLocationId,
                  }
                : {}),
            })),
            bookId,
            pkg.book.storyTimeline?.currentStoryYear
          )
        : undefined;

    const restoredCanonSettings = pkg.book.canonSettings
      ? {
          ...pkg.book.canonSettings,
          deviations: (pkg.book.canonSettings.deviations || []).map((dev) => {
            const isLegacyUnverified = dev.provenance === 'legacy_unverified';
            return {
              ...dev,
              provenance: isLegacyUnverified
                ? ('legacy_unverified' as const)
                : ('imported_book' as const),
              sourceType: isLegacyUnverified
                ? dev.sourceType || ('unknown' as const)
                : ('imported_book_package' as const),
              sourceLabel: isLegacyUnverified
                ? dev.sourceLabel || 'Legacy auto-detected entry (unverified)'
                : `Imported from "${pkg.book.title || 'existing book'}"`,
              storageKind: dev.storageKind || ('explicitly_stored' as const),
            };
          }),
          ...(Array.isArray(pkg.book.canonSettings.rejectedAuSuggestions) &&
          pkg.book.canonSettings.rejectedAuSuggestions.length > 0
            ? {
                rejectedAuSuggestions: pkg.book.canonSettings.rejectedAuSuggestions.map((r) => ({
                  ...r,
                })),
              }
            : {}),
          ...(pkg.book.canonSettings.codex
            ? {
                codex: remapBookCanonCodex(pkg.book.canonSettings.codex, charIdMap),
              }
            : {}),
        }
      : undefined;

    const remappedAiDirection = pkg.book.aiDirection
      ? {
          ...pkg.book.aiDirection,
          ...(pkg.book.aiDirection.persistent
            ? {
                persistent: {
                  ...pkg.book.aiDirection.persistent,
                  ...(Array.isArray(pkg.book.aiDirection.persistent.instructions)
                    ? {
                        instructions: pkg.book.aiDirection.persistent.instructions.map((inst) => ({
                          ...inst,
                          ...(Array.isArray(inst.characterIds) && inst.characterIds.length > 0
                            ? {
                                characterIds: inst.characterIds.map((cid) => charIdMap[cid] || cid),
                              }
                            : {}),
                        })),
                      }
                    : {}),
                },
              }
            : {}),
        }
      : undefined;

    const remappedVoiceRouting = remapBookVoiceRouting(
      pkg.book.voiceRouting,
      charIdMap
    );

    const remappedWorldMapState = remapBookWorldMapState(pkg.book.worldMapState, {
      targetBookId: bookId,
      locationIdMap: importedMapLocationIdMap,
      characterIdMap: charIdMap,
      regenerateConnectionIds: shouldRename,
    });

    const remappedAuthoritativeLocation = pkg.book.authoritativeLocation
      ? {
          ...pkg.book.authoritativeLocation,
          locationId:
            bgIdMap[pkg.book.authoritativeLocation.locationId] ||
            pkg.book.authoritativeLocation.locationId,
          ...(pkg.book.authoritativeLocation.backgroundId
            ? {
                backgroundId:
                  bgIdMap[pkg.book.authoritativeLocation.backgroundId] ||
                  pkg.book.authoritativeLocation.backgroundId,
              }
            : {}),
          ...(pkg.book.authoritativeLocation.sceneId
            ? {
                sceneId:
                  sceneIdMap[pkg.book.authoritativeLocation.sceneId] ||
                  pkg.book.authoritativeLocation.sceneId,
              }
            : {}),
          ...(pkg.book.authoritativeLocation.mapLocationId
            ? {
                mapLocationId:
                  importedMapLocationIdMap[pkg.book.authoritativeLocation.mapLocationId] ||
                  pkg.book.authoritativeLocation.mapLocationId,
              }
            : {}),
        }
      : undefined;

    // Prepare restored book
    const restoredBook: BookRecord = {
      ...pkg.book,
      id: bookId,
      title: shouldRename ? `${pkg.book.title} (Imported)` : pkg.book.title,
      activeStoryId: storyId,
      backgroundIds: nextBackgroundIds,
      characterIds: nextCharacterIds,
      sceneIds: nextSceneIds,
      ...(nextInteractionIds.length > 0 ? { interactionIds: nextInteractionIds } : {}),
      lastEditedSceneId: nextLastEditedSceneId,
      ...(remappedStagingDefaults !== undefined
        ? { characterStagingDefaults: remappedStagingDefaults }
        : {}),
      ...(remappedAgeStates !== undefined
        ? { characterAgeStates: remappedAgeStates }
        : {}),
      ...(remappedDiarySettings !== undefined
        ? { diarySettings: remappedDiarySettings }
        : {}),
      ...(restoredPlannedEvents !== undefined
        ? { plannedEvents: restoredPlannedEvents }
        : {}),
      ...(restoredCanonSettings !== undefined
        ? { canonSettings: restoredCanonSettings }
        : {}),
      ...(remappedAiDirection !== undefined ? { aiDirection: remappedAiDirection } : {}),
      ...(remappedVoiceRouting !== undefined ? { voiceRouting: remappedVoiceRouting } : {}),
      ...(remappedWorldMapState !== undefined ? { worldMapState: remappedWorldMapState } : {}),
      ...(remappedAuthoritativeLocation !== undefined
        ? { authoritativeLocation: remappedAuthoritativeLocation }
        : {}),
      ...(typeof pkg.book.displayPlayerSprite === 'boolean'
        ? { displayPlayerSprite: pkg.book.displayPlayerSprite }
        : {}),
      createdAt: shouldRename ? timestamp : pkg.book.createdAt || timestamp,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
    };

    await repo.saveImportedStory(restoredStory);
    await repo.saveBook(restoredBook);

    // Restore book-specific Personal Diary entries cleanly scoped to `bookId`
    if (pkg.diaryEntries?.length) {
      const existingEntries = await getBookDiaryEntries(bookId, repo);
      const existingIds = new Set(existingEntries.map((e) => e.id));
      for (let i = 0; i < pkg.diaryEntries.length; i++) {
        const entry = pkg.diaryEntries[i];
        const nextEntryId =
          shouldRename || existingIds.has(entry.id)
            ? `diary_${bookId}_${timestamp}_${i}_${Math.random().toString(36).slice(2, 6)}`
            : entry.id;
        existingIds.add(nextEntryId);
        const restoredEntry: DiaryEntry = {
          ...entry,
          id: nextEntryId,
          bookId,
        };
        await saveDiaryEntryRecord(restoredEntry, repo);
      }
    }

    return { book: restoredBook, story: restoredStory };
  }

  /**
   * Updates a book's status (e.g. 'completed', 'in_progress', 'archived')
   * Persists the change in storage and updates updatedAt.
   */
  static async updateBookStatus(
    bookId: string,
    status: BookStatus,
    repo: IAssetRepository = assetRepository
  ): Promise<BookRecord> {
    const book = await repo.getBook(bookId);
    if (!book) {
      throw new Error(`Book not found: ${bookId}`);
    }
    const updated: BookRecord = {
      ...book,
      status,
      updatedAt: Date.now(),
    };
    await repo.saveBook(updated);
    return updated;
  }

  /**
   * Safely deletes a book and its isolated context data from storage.
   * - Deletes ONLY the selected book.
   * - Safely cleans up the book's dedicated story record (if not referenced by another book).
   * - Never deletes shared assets or other books.
   * - If the deleted book was the currently active book, safely switches active pointers
   *   to the most recently played remaining book and updates storage.
   */
  static async deleteBook(
    bookId: string,
    repo: IAssetRepository = assetRepository
  ): Promise<{ success: boolean; fallbackBookId: string | null }> {
    const book = await repo.getBook(bookId);
    if (!book) {
      throw new Error(`Book not found: ${bookId}`);
    }

    const allBooks = await repo.getBooks();
    const remainingBooks = allBooks.filter((b) => b.id !== bookId);

    // 1. Safe cascade of dedicated story context (only if no other book references it)
    if (book.activeStoryId) {
      const isSharedStory = remainingBooks.some((b) => b.activeStoryId === book.activeStoryId);
      if (!isSharedStory) {
        try {
          await repo.deleteImportedStory(book.activeStoryId);
        } catch (storyErr) {
          console.warn(`Could not delete linked story ${book.activeStoryId}:`, storyErr);
        }
      }
    }

    // 2. Check if this was the active book and update pointers
    const currentActiveBookId = await repo.getActiveBookId();
    let fallbackBookId: string | null = null;

    if (currentActiveBookId === bookId) {
      if (remainingBooks.length > 0) {
        // Choose the most recently played/updated remaining book
        const fallback = [...remainingBooks].sort(
          (a, b) => (b.lastPlayedAt || b.updatedAt || 0) - (a.lastPlayedAt || a.updatedAt || 0)
        )[0];
        fallbackBookId = fallback.id;
        await repo.setActiveBookId(fallback.id);
        if (fallback.activeStoryId) {
          await repo.setActiveStoryId(fallback.activeStoryId);
        }
      } else {
        await repo.setActiveBookId(null);
        await repo.setActiveStoryId(null);
      }
    }

    // 3. Delete book-specific Personal Diary entries (leaving shared custom fonts intact)
    try {
      await deleteAllDiaryEntriesForBook(bookId, repo);
    } catch (diaryErr) {
      console.warn(`Could not delete diary entries for book ${bookId}:`, diaryErr);
    }

    // 4. Delete book-private interaction assets (never deletes shared assets or ordinary character sprites)
    try {
      await deleteBookPrivateInteractions(bookId, repo);
    } catch (interErr) {
      console.warn(`Could not delete book-private interactions for book ${bookId}:`, interErr);
    }

    // 4b. Delete book-scoped world maps, locations, and markers (preserving other books & shared blobs)
    try {
      await deleteAllMapDataForBook(bookId, repo);
    } catch (mapErr) {
      console.warn(`Could not delete world map records for book ${bookId}:`, mapErr);
    }

    // 5. Delete the book record from storage
    await repo.deleteBook(bookId);

    return { success: true, fallbackBookId };
  }
}


