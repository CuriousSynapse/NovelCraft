import { BookRecord, ImportedStoryRecord, StoryBiblePolicy } from '../types/vn';

const INTENTIONAL_EMPTY_TRANSCRIPTS = new Set([
  'empty_transcript.json',
  'sequel_transcript.json',
  'empty.json',
]);

export function isValidStoryBiblePolicy(value: unknown): value is StoryBiblePolicy {
  return value === 'required' || value === 'optional' || value === 'none';
}

/**
 * Resolves the effective Story Bible policy for a book / story pair.
 * - Uses explicit policy stored on BookRecord or ImportedStoryRecord when set.
 * - Defaults to 'optional' so new independent books and imports without a required
 *   policy never raise spurious missing Story Bible warnings.
 */
export function resolveStoryBiblePolicy(
  book?: BookRecord | null,
  story?: ImportedStoryRecord | null
): StoryBiblePolicy {
  if (isValidStoryBiblePolicy(book?.storyBiblePolicy)) {
    return book.storyBiblePolicy;
  }
  if (isValidStoryBiblePolicy(story?.storyBiblePolicy)) {
    return story.storyBiblePolicy;
  }
  return 'optional';
}

/**
 * Returns the raw non-empty Story Bible text attached to a story, respecting explicit
 * cleared/disabled `hasStoryBible === false` state.
 */
export function getUsableStoryBibleText(story?: ImportedStoryRecord | null): string {
  if (!story || story.hasStoryBible === false) {
    return '';
  }
  const text = (story.editedStoryBibleText || story.originalStoryBibleText || '').trim();
  return text;
}

/**
 * Checks whether a usable non-empty Story Bible document is attached.
 */
export function hasUsableStoryBibleText(story?: ImportedStoryRecord | null): boolean {
  return getUsableStoryBibleText(story).length > 0;
}

/**
 * True ONLY when a book explicitly requires a Story Bible (`policy === 'required'`)
 * and its Story Bible text is missing or empty.
 */
export function shouldWarnMissingStoryBible(
  book?: BookRecord | null,
  story?: ImportedStoryRecord | null
): boolean {
  const policy = resolveStoryBiblePolicy(book, story);
  if (policy !== 'required') {
    return false;
  }
  return !hasUsableStoryBibleText(story);
}

/**
 * True ONLY when an imported transcript file was expected to contain messages
 * yet parsed 0 messages. Intentional blank books (Option A) and clean sequels (Option B)
 * start with 0 messages legitimately and never trigger a missing-transcript warning.
 */
export function shouldWarnMissingTranscript(
  story?: ImportedStoryRecord | null
): boolean {
  if (!story) return false;
  if (story.parsedMessages && story.parsedMessages.length > 0) {
    return false;
  }

  const fileName = (story.transcriptFileName || '').trim().toLowerCase();
  if (!fileName || INTENTIONAL_EMPTY_TRANSCRIPTS.has(fileName)) {
    return false;
  }

  const rawTrimmed = (story.originalTranscriptJson || '').replace(/\s+/g, '');
  if (!rawTrimmed || rawTrimmed === '{}' || rawTrimmed === '{"messages":[]}') {
    return false;
  }

  return true;
}

/**
 * True when an attached Story Bible should be loaded and supplied to AI generation prompts.
 * - 'none' -> never injects
 * - 'optional' / 'required' -> injects whenever a non-empty Story Bible is attached
 */
export function shouldInjectStoryBibleIntoPrompt(
  book?: BookRecord | null,
  story?: ImportedStoryRecord | null
): boolean {
  const policy = resolveStoryBiblePolicy(book, story);
  if (policy === 'none') {
    return false;
  }
  return hasUsableStoryBibleText(story);
}

export function getStoryBiblePolicyLabel(policy: StoryBiblePolicy): string {
  switch (policy) {
    case 'required':
      return 'Required';
    case 'none':
      return 'Not Needed';
    case 'optional':
    default:
      return 'Optional';
  }
}
