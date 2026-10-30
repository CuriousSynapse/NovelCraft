import {
  BookRecord,
  BookExportPackage,
  ImportedStoryRecord,
  NarrativeSettings,
  AiProviderConfig,
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';

export interface CreateOptionAParams {
  title: string;
  universe: string;
  genre: string;
  description: string;
  coverGradient?: string;
  narrativeSettings?: NarrativeSettings;
  aiConfiguration?: AiProviderConfig;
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
   * Fresh story context, empty transcript, no inherited Story Bible, default AI config.
   * Never triggers automated generation on creation.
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

    const newStory: ImportedStoryRecord = {
      id: storyId,
      title: `${params.title} (Story Context)`,
      createdAt: timestamp,
      updatedAt: timestamp,
      transcriptFileName: 'empty_transcript.json',
      originalTranscriptJson: JSON.stringify({ messages: [] }),
      parsedMessages: [], // Absolutely empty transcript
      hasStoryBible: false,
      storyBibleFileName: '',
      originalStoryBibleText: '',
      editedStoryBibleText: '',
      editableSummary: '',
      extractedContinuityRules: [],
      extractedCharacterProfiles: [],
      detectedCharacters: [],
      potentialConflicts: [],
      continuationPoint: {
        lastSpeaker: 'Narrator',
        lastDialogue: 'The story begins here...',
        narration: params.description || 'A new tale begins.',
        backgroundId: 'hospital_wing', // Safe fallback seed background
        characters: [],
        choices: [
          {
            id: 'c1',
            text: 'Begin Chapter 1',
            promptHint: 'Set the opening scene and introduce the protagonist.',
          },
        ],
      },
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
      characterIds: [],
      backgroundIds: [],
      narrativeSettings: params.narrativeSettings || {
        pov: 'second_person',
        writingStyle: 'Atmospheric descriptive prose, dynamic choice-driven branching, dialogue-rich',
        tone: 'Immersive',
      },
      aiConfiguration: params.aiConfiguration,
    };

    await repo.saveImportedStory(newStory);
    await repo.saveBook(newBook);

    return { book: newBook, story: newStory };
  }

  /**
   * Option B: Continue an existing universe.
   * Granularly inherits Story Bible, canon rules, character profiles, assets, and narrative settings.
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
      storyBibleFileName: params.inheritStoryBible ? sourceStory.storyBibleFileName : '',
      originalStoryBibleText: params.inheritStoryBible ? sourceStory.originalStoryBibleText : '',
      editedStoryBibleText: params.inheritStoryBible ? sourceStory.editedStoryBibleText : '',
      editableSummary: params.inheritStoryBible ? `Sequel to ${sourceBook.title}. Initial universe context preserved.` : '',
      extractedContinuityRules: params.inheritRules ? [...(sourceStory.extractedContinuityRules || [])] : [],
      extractedCharacterProfiles: inheritedProfiles,
      detectedCharacters: detectedNames.length > 0 ? detectedNames : [...(sourceStory.detectedCharacters || [])],
      potentialConflicts: [],
      continuationPoint: {
        lastSpeaker: 'Narrator',
        lastDialogue: `A new chapter begins in the universe of ${sourceBook.universe || sourceBook.title}...`,
        narration: params.description || `Sequel continuation from ${sourceBook.title}.`,
        backgroundId: sourceStory.continuationPoint?.backgroundId || 'hospital_wing',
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
      characterIds: params.inheritAssets ? [...(sourceBook.characterIds || [])] : [],
      backgroundIds: params.inheritAssets ? [...(sourceBook.backgroundIds || [])] : [],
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
          backgroundId: 'hospital_wing',
          characters: [],
        },
      };
    }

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

    // Gather backgrounds linked to this book
    const allBgs = await repo.getBackgrounds();
    const relevantBgs = allBgs.filter((bg) =>
      book.backgroundIds?.length ? book.backgroundIds.includes(bg.id) : true
    );
    const packagedBgs: (Omit<BackgroundAsset, 'blobId'> & { base64Data: string })[] = [];

    for (const bg of relevantBgs) {
      const blob = await repo.getBlob(bg.blobId);
      if (blob) {
        const base64Data = await blobToBase64Universal(blob);
        const { blobId: _, ...bgMeta } = bg;
        packagedBgs.push({ ...bgMeta, base64Data });
      }
    }

    // Gather characters linked to this book
    const allChars = await repo.getCharacters();
    const relevantChars = allChars.filter((c) =>
      book.characterIds?.length ? book.characterIds.includes(c.id) : true
    );
    const packagedChars: (Omit<CharacterAsset, 'expressions'> & {
      expressions: Record<string, any>;
    })[] = [];

    for (const char of relevantChars) {
      const expressionsMap: Record<string, any> = {};
      for (const [exprKey, exprData] of Object.entries(char.expressions)) {
        const blob = await repo.getBlob(exprData.blobId);
        if (blob) {
          const base64Data = await blobToBase64Universal(blob);
          const { blobId: _, ...exprMeta } = exprData;
          expressionsMap[exprKey] = { ...exprMeta, base64Data };
        }
      }
      const { expressions: _, ...charMeta } = char;
      packagedChars.push({ ...charMeta, expressions: expressionsMap });
    }

    // Gather scenes
    const allScenes = await repo.getScenes();
    const relevantScenes = allScenes.filter((s) =>
      book.sceneIds?.length ? book.sceneIds.includes(s.id) : true
    );

    return {
      version: 1,
      type: 'novelcraft_book_package',
      exportedAt: new Date().toISOString(),
      book,
      story,
      backgrounds: packagedBgs,
      characters: packagedChars,
      scenes: relevantScenes,
    };
  }

  /**
   * Imports a `.novelcraft` book package with optional deduplication protection.
   * If asCopy is true or book already exists, re-keys IDs to avoid overwriting existing books.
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

    // Restore backgrounds if provided
    if (pkg.backgrounds?.length) {
      for (const bg of pkg.backgrounds) {
        const blobId = `bg_${bg.id}_${timestamp}`;
        const blob = base64ToBlobUniversal(bg.base64Data);
        await repo.saveBlob(blobId, blob);
        const { base64Data: _, ...bgMeta } = bg;
        await repo.saveBackground({ ...bgMeta, blobId, updatedAt: timestamp });
      }
    }

    // Restore characters if provided
    if (pkg.characters?.length) {
      for (const char of pkg.characters) {
        const expressions: Record<string, any> = {};
        for (const [exprKey, exprData] of Object.entries(char.expressions)) {
          const blobId = `char_${char.id}_${exprKey}_${timestamp}`;
          const blob = base64ToBlobUniversal((exprData as any).base64Data);
          await repo.saveBlob(blobId, blob);
          const { base64Data: _, ...exprMeta } = exprData as any;
          expressions[exprKey] = { ...exprMeta, blobId, updatedAt: timestamp };
        }
        const { expressions: _, ...charMeta } = char;
        await repo.saveCharacter({
          ...charMeta,
          expressions,
          updatedAt: timestamp,
        });
      }
    }

    // Restore scenes if provided
    if (pkg.scenes?.length) {
      for (const scene of pkg.scenes) {
        await repo.saveScene({ ...scene, updatedAt: timestamp });
      }
    }

    // Prepare restored story
    const restoredStory: ImportedStoryRecord = {
      ...pkg.story,
      id: storyId,
      title: shouldRename ? `${pkg.story.title} (Imported)` : pkg.story.title,
      updatedAt: timestamp,
    };

    // Prepare restored book
    const restoredBook: BookRecord = {
      ...pkg.book,
      id: bookId,
      title: shouldRename ? `${pkg.book.title} (Imported)` : pkg.book.title,
      activeStoryId: storyId,
      createdAt: shouldRename ? timestamp : pkg.book.createdAt || timestamp,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
    };

    await repo.saveImportedStory(restoredStory);
    await repo.saveBook(restoredBook);

    return { book: restoredBook, story: restoredStory };
  }
}

