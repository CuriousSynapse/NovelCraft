import {
  ImportedSourceRecord,
  ImportedStoryRecord,
  ImportedMessage,
  BookRecord,
  StoryContinuationPoint,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import { StoryImporterService } from './storyImporter';
import { DeepSeekParser } from './deepseekParser';

export interface IntegrateTranscriptParams {
  bookId: string;
  fileName: string;
  rawJson: string;
  storyBibleFileName?: string;
  storyBibleText?: string;
}

export interface DeleteSourceParams {
  sourceId: string;
  bookId: string;
  removeDialogue: boolean;
}

export interface IntegrateStoryBibleParams {
  bookId: string;
  fileName: string;
  bibleText: string;
  replaceOriginal?: boolean;
}

export class SourceManagerService {
  /**
   * Validates that the uploaded Story Bible document contains readable, meaningful text.
   */
  static validateStoryBibleText(text: string): { isValid: boolean; error?: string } {
    if (!text || typeof text !== 'string') {
      return { isValid: false, error: 'The Story Bible file is empty or missing.' };
    }

    const clean = text.replace(/^\uFEFF/, '').trim();
    if (clean.length < 15) {
      return {
        isValid: false,
        error: 'The Story Bible file is too short (fewer than 15 characters). Please provide a valid canon document.',
      };
    }

    // Check for null bytes or binary data
    const nonPrintableCount = (clean.match(/[\x00-\x08\x0E-\x1F]/g) || []).length;
    if (nonPrintableCount > 5) {
      return {
        isValid: false,
        error: 'The uploaded file appears to be a binary format. Please upload a plain text (.txt, .md, or readable .json) file.',
      };
    }

    return { isValid: true };
  }

  /**
   * Integrates an uploaded Story Bible directly into the active book's storyline as authoritative canon.
   * - Validates readable text.
   * - Preserves the original file while updating active canon rules and character facts.
   * - Persists changes immediately to IndexedDB.
   * - Makes canon rules available to all subsequent DeepSeek/AI generation calls.
   */
  static async integrateStoryBibleIntoBook(
    params: IntegrateStoryBibleParams,
    repo: IAssetRepository = assetRepository
  ): Promise<{
    updatedStory: ImportedStoryRecord;
    newSource: ImportedSourceRecord;
    extractedRulesCount: number;
    extractedProfilesCount: number;
  }> {
    const { bookId, fileName, bibleText, replaceOriginal = false } = params;

    // 1. Identify active book
    const book = await repo.getBook(bookId);
    if (!book) {
      throw new Error(`Active book not found: ${bookId}`);
    }

    const targetStoryId = book.activeStoryId || (book as any).storyId;
    const story = targetStoryId ? await repo.getImportedStory(targetStoryId) : null;
    if (!story) {
      throw new Error(`Active storyline not found for book: ${bookId}`);
    }

    // 2. Validate readable text
    const validation = this.validateStoryBibleText(bibleText);
    if (!validation.isValid) {
      throw new Error(validation.error || 'Invalid Story Bible content.');
    }

    const timestamp = Date.now();
    const sourceId = `bible_${timestamp}_${Math.random().toString(36).substring(2, 7)}`;

    // 3. Parse canon continuity rules & character profiles
    const parsedBible = StoryImporterService.parseStoryBible(bibleText);

    // Merge or replace rules and characters
    let continuityRules: string[] = [];
    let characterProfiles: any[] = [];

    if (replaceOriginal) {
      continuityRules = parsedBible.continuityRules;
      characterProfiles = parsedBible.characters;
    } else {
      continuityRules = Array.from(
        new Set([...(story.extractedContinuityRules || []), ...parsedBible.continuityRules])
      );

      const existingProfiles = [...(story.extractedCharacterProfiles || [])];
      parsedBible.characters.forEach((char) => {
        const existingIdx = existingProfiles.findIndex(
          (c) => c.name.toLowerCase() === char.name.toLowerCase()
        );
        if (existingIdx >= 0) {
          existingProfiles[existingIdx] = {
            ...existingProfiles[existingIdx],
            facts: Array.from(new Set([...existingProfiles[existingIdx].facts, ...char.facts])),
          };
        } else {
          existingProfiles.push(char);
        }
      });
      characterProfiles = existingProfiles;
    }

    // 4. Update story record with authoritative canon
    const originalStoryBibleText =
      replaceOriginal || !story.originalStoryBibleText
        ? bibleText
        : story.originalStoryBibleText;

    const nextPolicy =
      book.storyBiblePolicy === 'required' || story.storyBiblePolicy === 'required'
        ? 'required'
        : 'optional';

    const updatedStory: ImportedStoryRecord = {
      ...story,
      updatedAt: timestamp,
      hasStoryBible: true,
      storyBiblePolicy: nextPolicy,
      storyBibleFileName: fileName || story.storyBibleFileName || 'Story_Bible.txt',
      storyBibleUpdatedAt: timestamp,
      originalStoryBibleText,
      editedStoryBibleText: bibleText,
      extractedContinuityRules: continuityRules,
      extractedCharacterProfiles: characterProfiles,
      importedSourceIds: Array.from(new Set([...(story.importedSourceIds || []), sourceId])),
    };

    // 5. Create source record for provenance tracking & inspection
    const newSource: ImportedSourceRecord = {
      id: sourceId,
      bookId,
      fileName: fileName || 'Story_Bible.txt',
      importedAt: timestamp,
      sourceType: 'story_bible',
      rawContent: bibleText,
      messageCount: 0,
      isIncorporated: true,
      importedMessageIds: [],
      summary: `Authoritative Story Bible (${continuityRules.length} canon rules, ${characterProfiles.length} character profiles)`,
      storyBibleExtracted: true,
    };

    await repo.saveImportedSource(newSource);
    await repo.saveImportedStory(updatedStory);

    // 6. Update book timestamps and Story Bible flags
    const updatedBook: BookRecord = {
      ...book,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
      storyBibleId: sourceId,
      hasStoryBible: true,
      storyBiblePolicy: nextPolicy,
      storyBibleSummary: `Authoritative Story Bible (${continuityRules.length} rules, ${characterProfiles.length} characters)`,
      storyBibleUpdatedAt: timestamp,
    };
    await repo.saveBook(updatedBook);

    return {
      updatedStory,
      newSource,
      extractedRulesCount: continuityRules.length,
      extractedProfilesCount: characterProfiles.length,
    };
  }
  /**
   * Retrieves all imported sources associated with a specific book.
   */
  static async getSourcesForBook(
    bookId: string,
    repo: IAssetRepository = assetRepository
  ): Promise<ImportedSourceRecord[]> {
    return repo.getImportedSources(bookId);
  }

  /**
   * Integrates an imported DeepSeek transcript into a book's single continuous storyline.
   * - Parses user and assistant messages, excluding internal THINK/REASONING blocks.
   * - Preserves actual narrative text and chronological order.
   * - Tags every imported message with sourceId for provenance tracking.
   * - Integrates messages into the book's single continuous history.
   * - Updates the continuation point to the latest valid scene.
   * - Stores the raw file as an independent ImportedSourceRecord for backup/inspection.
   */
  static async integrateTranscriptIntoBook(
    params: IntegrateTranscriptParams,
    repo: IAssetRepository = assetRepository
  ): Promise<{
    updatedStory: ImportedStoryRecord;
    newSource: ImportedSourceRecord;
    newMessagesCount: number;
  }> {
    const { bookId, fileName, rawJson, storyBibleFileName, storyBibleText } = params;

    const book = await repo.getBook(bookId);
    if (!book) {
      throw new Error(`Book not found: ${bookId}`);
    }

    const story = await repo.getImportedStory(book.activeStoryId);
    if (!story) {
      throw new Error(`Active storyline not found for book: ${bookId}`);
    }

    // 1. Parse transcript via StoryImporterService
    const parsed = StoryImporterService.parseTranscript(rawJson, fileName);
    if (!parsed.messages || parsed.messages.length === 0) {
      throw new Error(`No valid dialogue or narrative messages found in transcript "${fileName}".`);
    }

    const timestamp = Date.now();
    const sourceId = `source_${timestamp}_${Math.random().toString(36).substring(2, 7)}`;

    // 2. Tag every extracted message with this source ID and clean prose
    const taggedMessages: ImportedMessage[] = parsed.messages.map((m, idx) => ({
      ...m,
      id: `msg_${sourceId}_${idx}`,
      sourceId,
      content: DeepSeekParser.cleanProse(m.content),
    }));

    // 3. Integrate into the book's single continuous history
    const existingMessages = story.parsedMessages || [];
    const integratedMessages = [...existingMessages, ...taggedMessages];

    // 4. Update the book's single continuation point to the latest scene from the imported transcript
    let nextContinuationPoint: StoryContinuationPoint;
    if (parsed.continuationPoint && parsed.continuationPoint.lastDialogue) {
      nextContinuationPoint = {
        ...parsed.continuationPoint,
        backgroundId:
          parsed.continuationPoint.backgroundId ||
          story.continuationPoint?.backgroundId ||
          'hospital_wing',
        lastDialogue: DeepSeekParser.cleanProse(parsed.continuationPoint.lastDialogue),
      };
    } else {
      const lastMsg = taggedMessages[taggedMessages.length - 1];
      nextContinuationPoint = {
        lastSpeaker: lastMsg.speaker || 'Draco',
        lastDialogue: lastMsg.content,
        backgroundId: story.continuationPoint?.backgroundId || 'hospital_wing',
        characters: story.continuationPoint?.characters || [],
        choices: [
          { id: 'c1', text: 'Respond directly', promptHint: 'Continue the conversation' },
          { id: 'c2', text: 'Take a cautious action', promptHint: 'Observe your surroundings' },
        ],
      };
    }

    // 5. Integrate Story Bible if provided
    let hasStoryBible = story.hasStoryBible;
    let originalStoryBibleText = story.originalStoryBibleText || '';
    let editedStoryBibleText = story.editedStoryBibleText || '';
    let extractedContinuityRules = [...(story.extractedContinuityRules || [])];
    let extractedCharacterProfiles = [...(story.extractedCharacterProfiles || [])];

    if (storyBibleText && storyBibleText.trim().length > 0) {
      hasStoryBible = true;
      const parsedBible = StoryImporterService.parseStoryBible(storyBibleText);

      // Merge continuity rules (deduplicating)
      parsedBible.continuityRules.forEach((rule) => {
        if (!extractedContinuityRules.includes(rule)) {
          extractedContinuityRules.push(rule);
        }
      });

      // Merge character profiles
      parsedBible.characters.forEach((char) => {
        const existingIdx = extractedCharacterProfiles.findIndex((c) => c.name.toLowerCase() === char.name.toLowerCase());
        if (existingIdx >= 0) {
          extractedCharacterProfiles[existingIdx] = {
            ...extractedCharacterProfiles[existingIdx],
            facts: Array.from(new Set([...extractedCharacterProfiles[existingIdx].facts, ...char.facts])),
          };
        } else {
          extractedCharacterProfiles.push(char);
        }
      });

      if (!originalStoryBibleText) {
        originalStoryBibleText = storyBibleText;
        editedStoryBibleText = storyBibleText;
      } else {
        editedStoryBibleText = `${editedStoryBibleText}\n\n--- Appended Lore from ${storyBibleFileName || 'Import'} ---\n${storyBibleText}`;
      }
    }

    // 6. Build updated story record
    const updatedStory: ImportedStoryRecord = {
      ...story,
      updatedAt: timestamp,
      parsedMessages: integratedMessages,
      continuationPoint: nextContinuationPoint,
      hasStoryBible,
      storyBibleFileName: storyBibleFileName || story.storyBibleFileName,
      originalStoryBibleText,
      editedStoryBibleText,
      extractedContinuityRules,
      extractedCharacterProfiles,
      editableSummary: story.editableSummary
        ? `${story.editableSummary} ${parsed.summary || ''}`.trim()
        : parsed.summary || story.editableSummary,
      importedSourceIds: Array.from(new Set([...(story.importedSourceIds || []), sourceId])),
    };

    // 7. Create and persist the ImportedSourceRecord for backup and management
    const newSource: ImportedSourceRecord = {
      id: sourceId,
      bookId,
      fileName: fileName.trim() || 'imported_transcript.json',
      importedAt: timestamp,
      sourceType: storyBibleText ? 'combined' : 'transcript',
      rawContent: rawJson,
      messageCount: taggedMessages.length,
      isIncorporated: true,
      importedMessageIds: taggedMessages.map((m) => m.id),
      summary: parsed.summary,
      storyBibleExtracted: Boolean(storyBibleText),
    };

    await repo.saveImportedSource(newSource);
    await repo.saveImportedStory(updatedStory);

    // 8. Update book's timestamp
    const updatedBook: BookRecord = {
      ...book,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
    };
    await repo.saveBook(updatedBook);

    return {
      updatedStory,
      newSource,
      newMessagesCount: taggedMessages.length,
    };
  }

  /**
   * Deletes an imported source with user-chosen cascade behavior:
   * Option A: removeDialogue = false (Delete source file record only, keep incorporated dialogue).
   * Option B: removeDialogue = true (Delete source file AND remove its dialogue entries).
   *
   * Crucial safety:
   * - NEVER deletes the Story Bible.
   * - NEVER deletes the book.
   * - If continuation point is affected, safely rolls back to last remaining dialogue.
   */
  static async deleteSource(
    params: DeleteSourceParams,
    repo: IAssetRepository = assetRepository
  ): Promise<{
    success: boolean;
    removedDialogueCount: number;
    remainingDialogueCount: number;
  }> {
    const { sourceId, bookId, removeDialogue } = params;

    const source = await repo.getImportedSource(sourceId);
    if (!source) {
      throw new Error(`Imported source not found: ${sourceId}`);
    }

    const book = await repo.getBook(bookId);
    if (!book) {
      throw new Error(`Book not found: ${bookId}`);
    }

    const story = await repo.getImportedStory(book.activeStoryId);
    let removedDialogueCount = 0;
    let remainingDialogueCount = 0;

    if (story) {
      const existingMessages = story.parsedMessages || [];
      const affectedIds = new Set(source.importedMessageIds || []);

      if (removeDialogue) {
        // Option B: Remove messages belonging to this source
        const remaining = existingMessages.filter(
          (m) => m.sourceId !== sourceId && !affectedIds.has(m.id)
        );
        removedDialogueCount = existingMessages.length - remaining.length;
        remainingDialogueCount = remaining.length;

        // If continuation point matches a removed turn, update to latest remaining turn
        let updatedCp = story.continuationPoint;
        if (remaining.length > 0) {
          const lastRemaining = remaining[remaining.length - 1];
          updatedCp = {
            ...story.continuationPoint,
            lastSpeaker: lastRemaining.speaker || 'Narrator',
            lastDialogue: DeepSeekParser.cleanProse(lastRemaining.content),
          };
        } else {
          updatedCp = {
            lastSpeaker: 'Narrator',
            lastDialogue: 'The story continues from here...',
            backgroundId: story.continuationPoint?.backgroundId || 'hospital_wing',
            characters: [],
          };
        }

        const updatedStory: ImportedStoryRecord = {
          ...story,
          updatedAt: Date.now(),
          parsedMessages: remaining,
          continuationPoint: updatedCp,
          importedSourceIds: (story.importedSourceIds || []).filter((id) => id !== sourceId),
        };
        await repo.saveImportedStory(updatedStory);
      } else {
        // Option A: Keep dialogue intact, just unlink sourceId reference
        remainingDialogueCount = existingMessages.length;
        const updatedStory: ImportedStoryRecord = {
          ...story,
          updatedAt: Date.now(),
          importedSourceIds: (story.importedSourceIds || []).filter((id) => id !== sourceId),
        };
        await repo.saveImportedStory(updatedStory);
      }
    }

    // Delete the source file record
    await repo.deleteImportedSource(sourceId);

    // Update book timestamp
    await repo.saveBook({
      ...book,
      updatedAt: Date.now(),
    });

    return {
      success: true,
      removedDialogueCount,
      remainingDialogueCount,
    };
  }

  /**
   * Replaces an imported source's file content.
   */
  static async replaceSource(
    sourceId: string,
    bookId: string,
    newFileName: string,
    newRawJson: string,
    repo: IAssetRepository = assetRepository
  ): Promise<{ updatedSource: ImportedSourceRecord }> {
    const existingSource = await repo.getImportedSource(sourceId);
    if (!existingSource) {
      throw new Error(`Source not found: ${sourceId}`);
    }

    const parsed = StoryImporterService.parseTranscript(newRawJson);
    const updatedSource: ImportedSourceRecord = {
      ...existingSource,
      fileName: newFileName,
      importedAt: Date.now(),
      rawContent: newRawJson,
      messageCount: parsed.messages?.length || 0,
      summary: parsed.summary,
    };

    await repo.saveImportedSource(updatedSource);
    return { updatedSource };
  }

  /**
   * Recovers an existing Story Bible from the story record's own stored text or
   * from an incorporated `story_bible` record in `imported_sources` for that exact book.
   * Never invents or synthesizes a Story Bible if none actually exists.
   */
  static async recoverLinkedStoryBible(
    book: BookRecord | null,
    story: ImportedStoryRecord | null,
    repo: IAssetRepository = assetRepository
  ): Promise<{ story: ImportedStoryRecord | null; book: BookRecord | null; recovered: boolean }> {
    if (!story) {
      return { story, book, recovered: false };
    }

    const existingText = (story.editedStoryBibleText || story.originalStoryBibleText || '').trim();
    if (existingText.length > 0) {
      const needsFlagSync =
        !story.hasStoryBible ||
        !story.editedStoryBibleText?.trim() ||
        (book && !book.hasStoryBible);

      if (!needsFlagSync) {
        return { story, book, recovered: false };
      }

      const parsed =
        !story.extractedContinuityRules?.length || !story.extractedCharacterProfiles?.length
          ? StoryImporterService.parseStoryBible(existingText)
          : null;

      const timestamp = Date.now();
      const updatedStory: ImportedStoryRecord = {
        ...story,
        hasStoryBible: true,
        editedStoryBibleText: story.editedStoryBibleText?.trim()
          ? story.editedStoryBibleText
          : existingText,
        originalStoryBibleText: story.originalStoryBibleText?.trim()
          ? story.originalStoryBibleText
          : existingText,
        extractedContinuityRules:
          story.extractedContinuityRules && story.extractedContinuityRules.length > 0
            ? story.extractedContinuityRules
            : parsed?.continuityRules || [],
        extractedCharacterProfiles:
          story.extractedCharacterProfiles && story.extractedCharacterProfiles.length > 0
            ? story.extractedCharacterProfiles
            : parsed?.characters || [],
        storyBibleUpdatedAt: story.storyBibleUpdatedAt || timestamp,
      };
      await repo.saveImportedStory(updatedStory);

      let updatedBook = book;
      if (book && !book.hasStoryBible) {
        updatedBook = {
          ...book,
          hasStoryBible: true,
          storyBibleUpdatedAt: updatedStory.storyBibleUpdatedAt || timestamp,
        };
        await repo.saveBook(updatedBook);
      }

      return { story: updatedStory, book: updatedBook, recovered: true };
    }

    if (!book) {
      return { story, book, recovered: false };
    }

    const sources = await repo.getImportedSources(book.id);
    const matchingBibleSource = sources.find(
      (s) =>
        (s.sourceType === 'story_bible' || s.id === book.storyBibleId) &&
        s.isIncorporated !== false &&
        this.validateStoryBibleText(s.rawContent).isValid
    );

    if (!matchingBibleSource) {
      return { story, book, recovered: false };
    }

    const bibleText = matchingBibleSource.rawContent;
    const parsed = StoryImporterService.parseStoryBible(bibleText);
    const timestamp = Date.now();

    const updatedStory: ImportedStoryRecord = {
      ...story,
      hasStoryBible: true,
      storyBibleFileName: matchingBibleSource.fileName || story.storyBibleFileName || 'Story_Bible.txt',
      originalStoryBibleText: bibleText,
      editedStoryBibleText: bibleText,
      storyBibleUpdatedAt: matchingBibleSource.importedAt || timestamp,
      extractedContinuityRules:
        story.extractedContinuityRules && story.extractedContinuityRules.length > 0
          ? story.extractedContinuityRules
          : parsed.continuityRules,
      extractedCharacterProfiles:
        story.extractedCharacterProfiles && story.extractedCharacterProfiles.length > 0
          ? story.extractedCharacterProfiles
          : parsed.characters,
      importedSourceIds: Array.from(
        new Set([...(story.importedSourceIds || []), matchingBibleSource.id])
      ),
    };
    await repo.saveImportedStory(updatedStory);

    const updatedBook: BookRecord = {
      ...book,
      hasStoryBible: true,
      storyBibleId: matchingBibleSource.id,
      storyBibleUpdatedAt: updatedStory.storyBibleUpdatedAt,
    };
    await repo.saveBook(updatedBook);

    return { story: updatedStory, book: updatedBook, recovered: true };
  }
}
