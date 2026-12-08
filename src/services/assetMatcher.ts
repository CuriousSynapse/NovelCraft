import {
  BackgroundAsset,
  CharacterAsset,
  BookRecord,
  ImportedStoryRecord,
  StoryTurn,
  PendingSceneAsset,
  PendingCharacterAsset,
  PendingAssetsRegistry,
} from '../types/vn';

const NON_SPRITE_SPEAKERS = new Set([
  'narrator',
  'narration',
  'narrative',
  'narrate',
  'player',
  'system',
  'unspecified',
  'storyteller',
  'assistant',
  'user',
  'model',
  'deepseek',
  'ai',
  'bot',
  'you',
  'your',
  'yours',
  'yourself',
  'speaker',
  'unknown',
  'unknown_speaker',
  'voice',
  'voices',
  'protagonist',
  // Pronouns & reflexives (must NEVER be registered as uninitialized character records)
  'he',
  'she',
  'they',
  'it',
  'him',
  'her',
  'them',
  'his',
  'hers',
  'theirs',
  'its',
  'himself',
  'herself',
  'themselves',
  'myself',
  'ourselves',
  'i',
  'me',
  'my',
  'mine',
  'we',
  'us',
  'our',
  'ours',
  'who',
  'whom',
  'whose',
  'which',
  'what',
  'this',
  'that',
  'these',
  'those',
  'one',
  'oneself',
  // Indefinite / generic pronouns & collective descriptors
  'someone',
  'somebody',
  'anyone',
  'anybody',
  'everyone',
  'everybody',
  'all',
  'nobody',
  'no_one',
  'noone',
  'nothing',
  'something',
  'anything',
  'everything',
  'other',
  'others',
  'another',
  'each',
  'both',
  'neither',
  'either',
  'few',
  'many',
  'several',
  // Common narrative fragments / headings / non-character labels
  'scene',
  'note',
  'chapter',
  'prologue',
  'epilogue',
  'action',
  'choices',
  'options',
  'context',
  'stage_direction',
  'meanwhile',
  'suddenly',
  'later',
  'earlier',
  'afterward',
  'afterwards',
  'before',
  'after',
  'then',
  'there',
  'here',
  'however',
  'nevertheless',
  'nonetheless',
  'instead',
  'otherwise',
  'finally',
  'eventually',
  'perhaps',
  'maybe',
  'actually',
  'really',
  'apparently',
  'evidently',
  'unfortunately',
  'fortunately',
  'inside',
  'outside',
  'above',
  'below',
  'beyond',
  'crowd',
  'whisper',
  'whispers',
  'echo',
  'echoes',
  'silence',
  'wind',
  'rain',
  'thunder',
  'shadow',
  'shadows',
  'silhouette',
  'null',
  'undefined',
  'none',
  'na',
  'n_a',
]);

const GENERIC_PLACEHOLDER_BG_IDS = new Set(['', 'default_bg', 'none', 'unknown', 'unknown_location']);

/**
 * Normalizes an arbitrary name or ID into a stable snake_case identifier.
 * Example: "King's Cross Station" -> "kings_cross_station"
 */
function replaceFractionSymbols(input: string): string {
  return input
    .replace(/¾/g, ' 3 4 ')
    .replace(/½/g, ' 1 2 ')
    .replace(/¼/g, ' 1 4 ');
}

export function normalizeAssetSlug(input?: string | null): string {
  if (!input || typeof input !== 'string') return '';
  return replaceFractionSymbols(input)
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Normalizes a human-readable comparison key by stripping leading articles and punctuation.
 * Note: Used for canonical alias matching without conflating unrelated locations.
 */
export function normalizeComparisonKey(input?: string | null): string {
  if (!input || typeof input !== 'string') return '';
  return replaceFractionSymbols(input)
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Converts a slug or raw label into a readable Title Case display name if needed.
 */
export function prettifyAssetName(slugOrName?: string | null): string {
  if (!slugOrName || typeof slugOrName !== 'string') return 'Unknown';
  const trimmed = slugOrName.trim();
  if (!trimmed) return 'Unknown';
  // If already contains spaces or uppercase letters (human-formatted), preserve it cleanly
  if (trimmed.includes(' ') && /[A-Z]/.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Returns true if a string is a pronoun, meta-label, or narrative sentence fragment
 * rather than a character name or ID.
 */
export function isPronounOrNarrativeFragment(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (NON_SPRITE_SPEAKERS.has(lower)) return true;

  const slug = normalizeAssetSlug(trimmed);
  if (!slug || NON_SPRITE_SPEAKERS.has(slug)) return true;

  // Multi-word sentence fragments / quoted snippets are prose, not character names
  if (/[?!\n\r"“”]/.test(trimmed)) return true;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length > 6 || trimmed.length > 60) return true;

  // Reject single/leading-pronoun fragments like "she said" or "he whispered"
  if (
    words.length >= 2 &&
    /^(?:he|she|they|it|i|we|you|her|his|their|someone|anyone|everyone|nobody)$/i.test(words[0])
  ) {
    return true;
  }

  return false;
}

/**
 * Determines whether a speaker name represents narration/player/pronoun rather than an NPC character sprite.
 */
export function isNonSpriteSpeaker(
  speaker?: string | null,
  playerCharacterName?: string | null
): boolean {
  if (!speaker || typeof speaker !== 'string') return true;
  const trimmed = speaker.trim().toLowerCase();
  if (!trimmed) return true;
  if (isPronounOrNarrativeFragment(speaker)) return true;

  const slug = normalizeAssetSlug(speaker);

  if (playerCharacterName) {
    const pSlug = normalizeAssetSlug(playerCharacterName);
    const pKey = normalizeComparisonKey(playerCharacterName);
    if (pSlug && (slug === pSlug || normalizeComparisonKey(speaker) === pKey)) {
      return true;
    }
    const pFirst = pKey.split(' ')[0];
    if (pFirst && pFirst.length >= 3 && normalizeComparisonKey(speaker) === pFirst) {
      return true;
    }
  }
  return false;
}

/**
 * Determines if an asset (background or character) belongs to / is accessible from a given book.
 * - Assets created inside another book (`asset.bookId && asset.bookId !== book.id`) are excluded
 *   UNLESS `asset.isShared === true` OR explicitly listed in `book.backgroundIds` / `book.characterIds`.
 * - Legacy starter assets without a `bookId` remain accessible unless `asset.isShared === false`.
 */
export function isBackgroundAccessibleToBook(
  bg: BackgroundAsset,
  book?: BookRecord | null
): boolean {
  if (!book) return true;
  if (bg.isShared === true) return true;
  if (bg.bookId === book.id) return true;
  if (book.backgroundIds && book.backgroundIds.includes(bg.id)) return true;
  if (!bg.bookId && bg.isShared !== false) return true;
  return false;
}

export function isCharacterAccessibleToBook(
  char: CharacterAsset,
  book?: BookRecord | null
): boolean {
  if (!book) return true;
  if (char.isShared === true) return true;
  if (char.bookId === book.id) return true;
  if (book.characterIds && book.characterIds.includes(char.id)) return true;
  if (!char.bookId && char.isShared !== false) return true;
  return false;
}

export function filterBackgroundsForBook(
  allBackgrounds: BackgroundAsset[],
  book?: BookRecord | null
): BackgroundAsset[] {
  return allBackgrounds.filter((bg) => isBackgroundAccessibleToBook(bg, book));
}

export function filterCharactersForBook(
  allCharacters: CharacterAsset[],
  book?: BookRecord | null
): CharacterAsset[] {
  return allCharacters.filter((char) => isCharacterAccessibleToBook(char, book));
}

/**
 * Resolves a location ID or name against the accessible backgrounds using canonical ID,
 * normalized slug, exact display name (with article/parenthetical stripping), and explicit aliases.
 * NEVER substitutes an unrelated location when missing.
 */
export function resolveBackgroundAsset(
  locationIdOrName?: string | null,
  locationName?: string | null,
  accessibleBackgrounds: BackgroundAsset[] = []
): BackgroundAsset | null {
  const candidates = [locationIdOrName, locationName]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  if (candidates.length === 0 || accessibleBackgrounds.length === 0) return null;

  for (const candidate of candidates) {
    const candidateLower = candidate.toLowerCase();
    const candidateSlug = normalizeAssetSlug(candidate);
    const candidateKey = normalizeComparisonKey(candidate);

    // 1. Exact ID match
    const exactId = accessibleBackgrounds.find((b) => b.id.toLowerCase() === candidateLower);
    if (exactId) return exactId;

    // 2. Canonical slug match against ID or name (e.g. "King's Cross Station" -> kings_cross_station)
    const slugMatch = accessibleBackgrounds.find((b) => {
      const bIdSlug = normalizeAssetSlug(b.id);
      const bNameNoParen = b.name.replace(/\([^)]*\)/g, '').trim();
      const bNameSlug = normalizeAssetSlug(bNameNoParen);
      return (
        (candidateSlug && bIdSlug === candidateSlug) ||
        (candidateSlug && bNameSlug === candidateSlug)
      );
    });
    if (slugMatch) return slugMatch;

    // 3. Normalized comparison key against name (ignoring leading "the" and parenthetical mood tags) or aliases
    const aliasMatch = accessibleBackgrounds.find((b) => {
      const cleanName = b.name.replace(/\([^)]*\)/g, '').trim();
      const bKey = normalizeComparisonKey(cleanName);
      const bIdKey = normalizeComparisonKey(b.id);
      if (candidateKey && (bKey === candidateKey || bIdKey === candidateKey)) {
        return true;
      }
      if (b.aliases && b.aliases.length > 0) {
        return b.aliases.some((alias) => {
          const aSlug = normalizeAssetSlug(alias);
          const aKey = normalizeComparisonKey(alias);
          return (
            (candidateSlug && aSlug === candidateSlug) ||
            (candidateKey && aKey === candidateKey)
          );
        });
      }
      return false;
    });
    if (aliasMatch) return aliasMatch;
  }

  return null;
}

/**
 * Resolves a character ID or display name against accessible characters using ID, slug,
 * full name, explicit aliases, or unambiguous single-token first/last name match.
 * NEVER substitutes an unrelated character or narrator.
 */
export function resolveCharacterAsset(
  charIdOrName?: string | null,
  characterName?: string | null,
  accessibleCharacters: CharacterAsset[] = []
): CharacterAsset | null {
  const candidates = [charIdOrName, characterName]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  if (candidates.length === 0 || accessibleCharacters.length === 0) return null;

  for (const candidate of candidates) {
    const candidateLower = candidate.toLowerCase();
    const candidateSlug = normalizeAssetSlug(candidate);
    const candidateKey = normalizeComparisonKey(candidate);

    // 1. Exact ID match
    const exactId = accessibleCharacters.find((c) => c.id.toLowerCase() === candidateLower);
    if (exactId) return exactId;

    // 2. Canonical slug or full name match
    const exactNameOrSlug = accessibleCharacters.find((c) => {
      return (
        normalizeAssetSlug(c.id) === candidateSlug ||
        normalizeAssetSlug(c.name) === candidateSlug ||
        normalizeComparisonKey(c.name) === candidateKey
      );
    });
    if (exactNameOrSlug) return exactNameOrSlug;

    // 3. Explicit aliases match
    const aliasMatch = accessibleCharacters.find((c) =>
      (c.aliases || []).some((alias) => {
        const aSlug = normalizeAssetSlug(alias);
        const aKey = normalizeComparisonKey(alias);
        return (
          (candidateSlug && aSlug === candidateSlug) ||
          (candidateKey && aKey === candidateKey)
        );
      })
    );
    if (aliasMatch) return aliasMatch;

    // 4. Safe unambiguous name-token match (e.g. "Draco" -> "Draco Malfoy", "Malfoy" -> "Draco Malfoy")
    if (candidateKey && candidateKey.length >= 3) {
      const tokenMatches = accessibleCharacters.filter((c) => {
        const nameTokens = normalizeComparisonKey(c.name).split(' ').filter(Boolean);
        return nameTokens.includes(candidateKey) || normalizeAssetSlug(c.name).startsWith(`${candidateSlug}_`);
      });
      if (tokenMatches.length === 1) {
        return tokenMatches[0];
      }
    }
  }

  return null;
}

/**
 * Generates clean initial aliases for a newly created scene or character without polluting duplicates.
 */
export function buildDefaultAliases(primaryName: string, idSlug: string): string[] {
  const aliases = new Set<string>();
  const trimmed = primaryName.trim();
  if (trimmed) aliases.add(trimmed);

  const withoutArticle = trimmed.replace(/^(?:the|a|an)\s+/i, '').trim();
  if (withoutArticle && withoutArticle !== trimmed) {
    aliases.add(withoutArticle);
  }
  if (idSlug && idSlug !== normalizeAssetSlug(trimmed)) {
    aliases.add(idSlug);
  }
  return Array.from(aliases);
}

/**
 * Extracts established location description strictly from the active turn and story context.
 * Never fabricates unrelated lore.
 */
export function extractLocationContextFromStory(
  locationName: string,
  turn?: StoryTurn | null,
  story?: ImportedStoryRecord | null
): string {
  if (turn?.locationDescription && turn.locationDescription.trim()) {
    return turn.locationDescription.trim();
  }

  const lines: string[] = [];
  if (turn?.narration && turn.narration.trim()) {
    lines.push(turn.narration.trim());
  }

  // Search Story Bible or recent dialogue for sentences specifically mentioning this location
  const normalizedTarget = normalizeComparisonKey(locationName);
  const firstWord = normalizedTarget.split(' ')[0];
  const searchKey = normalizedTarget.length >= 4 ? normalizedTarget : firstWord;

  if (searchKey && story) {
    const bibleText = story.editedStoryBibleText || story.originalStoryBibleText || '';
    if (bibleText) {
      const sentences = bibleText.split(/(?<=[.!?])\s+|\n+/);
      for (const s of sentences) {
        if (s.trim().length > 12 && normalizeComparisonKey(s).includes(searchKey)) {
          lines.push(s.trim());
          if (lines.length >= 3) break;
        }
      }
    }
  }

  if (lines.length === 0 && turn?.dialogue) {
    const sentences = turn.dialogue.split(/(?<=[.!?])\s+/);
    for (const s of sentences) {
      if (s.trim().length > 10 && searchKey && normalizeComparisonKey(s).includes(searchKey)) {
        lines.push(s.trim());
        break;
      }
    }
  }

  return lines.slice(0, 2).join(' ').trim();
}

/**
 * Extracts established character metadata (description, physical appearance, age, role)
 * strictly from Story Bible profiles, current turn prose, and recent story history.
 * Never invents unestablished facts (leaves unknown fields blank).
 */
export function extractCharacterContextFromStory(
  charName: string,
  turn?: StoryTurn | null,
  story?: ImportedStoryRecord | null
): {
  description: string;
  appearance: string;
  age: string;
  role: string;
} {
  const result = {
    description: '',
    appearance: '',
    age: '',
    role: '',
  };

  const normChar = normalizeComparisonKey(charName);
  const firstToken = normChar.split(' ')[0] || normChar;

  // 1. Check Story Bible character profiles first
  const profiles = story?.extractedCharacterProfiles || [];
  const matchedProfile = profiles.find((p) => {
    const pKey = normalizeComparisonKey(p.name);
    return (
      pKey === normChar ||
      (firstToken.length >= 3 && pKey.split(' ').includes(firstToken))
    );
  });

  if (matchedProfile) {
    if (matchedProfile.role) result.role = matchedProfile.role;
    const descParts: string[] = [];
    if (matchedProfile.personality) descParts.push(matchedProfile.personality);
    if (matchedProfile.facts?.length) descParts.push(matchedProfile.facts.slice(0, 3).join('; '));
    result.description = descParts.join(' — ');
  }

  // 2. Scan Story Bible, current turn, and recent messages for explicit age & visual description
  const textPool: string[] = [];
  if (turn?.narration) textPool.push(turn.narration);
  if (turn?.dialogue) textPool.push(turn.dialogue);
  if (story?.editedStoryBibleText || story?.originalStoryBibleText) {
    textPool.push(story.editedStoryBibleText || story.originalStoryBibleText);
  }
  if (story?.parsedMessages?.length) {
    textPool.push(...story.parsedMessages.slice(-6).map((m) => m.content));
  }

  const combinedSentences = textPool
    .join('\n')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 8);

  const relevantSentences = combinedSentences.filter((s) => {
    const sk = normalizeComparisonKey(s);
    return (normChar && sk.includes(normChar)) || (firstToken.length >= 3 && new RegExp(`\\b${firstToken}\\b`, 'i').test(s));
  });

  if (!result.description && relevantSentences.length > 0) {
    result.description = relevantSentences.slice(0, 2).join(' ').slice(0, 320);
  }

  // Extract explicit age ONLY if mentioned alongside character
  for (const sentence of relevantSentences) {
    const ageMatch =
      sentence.match(/\b(\d{1,2})\s*-?\s*years?\s*-?\s*old\b/i) ||
      sentence.match(/\bage\s*(?:is|of|:)\s*(\d{1,2})\b/i);
    if (ageMatch && ageMatch[1]) {
      result.age = `${ageMatch[1]} years old`;
      break;
    }
  }

  // Extract physical appearance clues ONLY from relevant sentences containing visual descriptors
  const appearancePattern =
    /\b(hair|eyes|tall|short|wore|wearing|dressed|robes|cloak|coat|scar|freckles|glasses|blonde|silver|dark|pale|smile|expression|earrings|uniform)\b/i;
  const appearanceSentences = relevantSentences.filter((s) => appearancePattern.test(s));
  if (appearanceSentences.length > 0) {
    result.appearance = appearanceSentences.slice(0, 2).join(' ').slice(0, 280);
  }

  return result;
}

export interface DetectedMissingAssets {
  missingScene: PendingSceneAsset | null;
  missingCharacters: PendingCharacterAsset[];
}

/**
 * Inspects a rendered or newly generated StoryTurn against the active book's accessible assets
 * and returns any missing Scene Background or Character Sprites.
 */
export function detectMissingAssetsForTurn(
  turn: StoryTurn | null | undefined,
  accessibleBackgrounds: BackgroundAsset[],
  accessibleCharacters: CharacterAsset[],
  book?: BookRecord | null,
  story?: ImportedStoryRecord | null
): DetectedMissingAssets {
  if (!turn) {
    return { missingScene: null, missingCharacters: [] };
  }

  const now = Date.now();
  const playerName =
    story?.playerCharacterProfile?.name || book?.playerCharacterProfile?.name || null;

  // 1. Check Scene Background
  let missingScene: PendingSceneAsset | null = null;
  const rawBgId = (turn.backgroundId || '').trim();
  const rawLocName = (turn.locationName || '').trim();

  if (
    (rawBgId && !GENERIC_PLACEHOLDER_BG_IDS.has(rawBgId.toLowerCase())) ||
    rawLocName
  ) {
    const matchedBg = resolveBackgroundAsset(rawBgId, rawLocName, accessibleBackgrounds);
    if (!matchedBg) {
      const displayName = rawLocName || prettifyAssetName(rawBgId);
      const canonicalId = normalizeAssetSlug(rawBgId || rawLocName);
      if (canonicalId) {
        missingScene = {
          id: canonicalId,
          name: displayName,
          aliases: buildDefaultAliases(displayName, canonicalId),
          description: extractLocationContextFromStory(displayName, turn, story),
          detectedAt: now,
        };
      }
    }
  }

  // 1b. Also surface an automatically detected unmatched destination when the current
  // background was safely preserved so the user can initialize/register artwork for it.
  if (!missingScene && turn.authoritativeLocation?.unmatchedDestination) {
    const unmatched = turn.authoritativeLocation.unmatchedDestination;
    const matchedUnmatched = resolveBackgroundAsset(
      unmatched.locationId,
      unmatched.locationName,
      accessibleBackgrounds
    );
    if (!matchedUnmatched) {
      const displayName = unmatched.locationName || prettifyAssetName(unmatched.locationId);
      const canonicalId = normalizeAssetSlug(unmatched.locationId || unmatched.locationName);
      if (canonicalId) {
        missingScene = {
          id: canonicalId,
          name: displayName,
          aliases: buildDefaultAliases(displayName, canonicalId),
          description:
            unmatched.locationDescription ||
            extractLocationContextFromStory(displayName, turn, story),
          detectedAt: unmatched.detectedAt || now,
        };
      }
    }
  }

  // 2. Check Characters on stage + Speakers
  const missingCharsMap = new Map<string, PendingCharacterAsset>();

  const registerIfMissing = (
    charIdOrName?: string | null,
    explicitName?: string | null,
    expression?: string
  ) => {
    const candidateName = (explicitName || charIdOrName || '').trim();
    if (!candidateName) return;
    if (isNonSpriteSpeaker(candidateName, playerName)) return;
    if (charIdOrName && isNonSpriteSpeaker(charIdOrName, playerName)) return;

    const matchedChar = resolveCharacterAsset(charIdOrName, explicitName, accessibleCharacters);
    if (matchedChar) return;

    const displayName =
      explicitName && explicitName.trim()
        ? explicitName.trim()
        : prettifyAssetName(charIdOrName);
    if (isNonSpriteSpeaker(displayName, playerName)) return;
    const canonicalId = normalizeAssetSlug(charIdOrName || displayName);
    if (!canonicalId || isNonSpriteSpeaker(canonicalId, playerName) || missingCharsMap.has(canonicalId)) {
      return;
    }

    const extracted = extractCharacterContextFromStory(displayName, turn, story);

    missingCharsMap.set(canonicalId, {
      id: canonicalId,
      name: displayName,
      aliases: buildDefaultAliases(displayName, canonicalId),
      description: extracted.description,
      appearance: extracted.appearance,
      age: extracted.age,
      role: extracted.role,
      expressionRequested: expression || 'neutral',
      detectedAt: now,
    });
  };

  for (const placed of turn.characters || []) {
    registerIfMissing(placed.characterId, placed.characterName, placed.expression);
  }

  if (turn.speaker && !isNonSpriteSpeaker(turn.speaker, playerName)) {
    registerIfMissing(turn.speaker, turn.speaker, 'neutral');
  }

  for (const seg of turn.segments || []) {
    if (seg.characterId || (seg.speaker && !isNonSpriteSpeaker(seg.speaker, playerName))) {
      registerIfMissing(seg.characterId || seg.speaker, seg.speaker, seg.expression);
    }
  }

  return {
    missingScene,
    missingCharacters: Array.from(missingCharsMap.values()),
  };
}

function buildPendingEntryKey(entry: { id?: string | null; name?: string | null }, fallbackPrefix: string, index: number): string {
  const slug = normalizeAssetSlug(entry.id || entry.name);
  if (slug) return slug;
  const rawId = typeof entry.id === 'string' ? entry.id.trim() : '';
  const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
  return `__malformed_${fallbackPrefix}_${rawId}_${rawName}_${index}`;
}

function buildDismissalKeySet(ids?: string[]): Set<string> {
  const set = new Set<string>();
  for (const raw of ids || []) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed) set.add(trimmed.toLowerCase());
    const slug = normalizeAssetSlug(trimmed);
    if (slug) set.add(slug);
  }
  return set;
}

export function isSceneDismissedInPending(
  registry: PendingAssetsRegistry | undefined | null,
  sceneIdOrName?: string | null,
  sceneName?: string | null
): boolean {
  const dismissed = buildDismissalKeySet(registry?.dismissedSceneIds);
  if (dismissed.size === 0) return false;
  for (const candidate of [sceneIdOrName, sceneName]) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim().toLowerCase();
    const slug = normalizeAssetSlug(candidate);
    if ((trimmed && dismissed.has(trimmed)) || (slug && dismissed.has(slug))) {
      return true;
    }
  }
  return false;
}

export function isCharacterDismissedInPending(
  registry: PendingAssetsRegistry | undefined | null,
  charIdOrName?: string | null,
  charName?: string | null
): boolean {
  const dismissed = buildDismissalKeySet(registry?.dismissedCharacterIds);
  if (dismissed.size === 0) return false;
  for (const candidate of [charIdOrName, charName]) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim().toLowerCase();
    const slug = normalizeAssetSlug(candidate);
    if ((trimmed && dismissed.has(trimmed)) || (slug && dismissed.has(slug))) {
      return true;
    }
  }
  return false;
}

export function matchesPendingEntry(
  entry: { id?: string | null; name?: string | null },
  targetIdOrName?: string | null,
  targetName?: string | null
): boolean {
  const entryId = typeof entry.id === 'string' ? entry.id : '';
  const entryName = typeof entry.name === 'string' ? entry.name : '';
  const hasTargetId = typeof targetIdOrName === 'string';
  const targetId = hasTargetId ? targetIdOrName : '';
  const hasTargetName = typeof targetName === 'string' && targetName.trim().length > 0;
  const cleanTargetName = hasTargetName ? targetName!.trim() : '';

  // 1. Exact ID match (including malformed/empty IDs when matched against exact name)
  if (hasTargetId && targetId.length > 0 && entryId === targetId) {
    return true;
  }
  if (hasTargetId && targetId.length === 0 && entryId === '') {
    if (!hasTargetName || entryName.trim() === cleanTargetName) {
      return true;
    }
  }

  // 2. Non-empty canonical slug match across ID or name
  const targetSlug = normalizeAssetSlug(targetId || cleanTargetName);
  if (targetSlug) {
    const entryIdSlug = normalizeAssetSlug(entryId);
    const entryNameSlug = normalizeAssetSlug(entryName);
    if ((entryIdSlug && entryIdSlug === targetSlug) || (!entryIdSlug && entryNameSlug === targetSlug)) {
      return true;
    }
  }

  // 3. Exact name match fallback (helpful for malformed punctuation-only IDs like "???")
  if (cleanTargetName && entryName.trim().toLowerCase() === cleanTargetName.toLowerCase()) {
    return true;
  }

  return false;
}

/**
 * Merges newly detected missing assets into a book/story's pendingAssets registry,
 * deduplicating by canonical ID/aliases, preserving skipped & dismissed status, and pruning already-initialized items.
 */
export function syncPendingAssetsRegistry(
  current: PendingAssetsRegistry | undefined,
  detected: DetectedMissingAssets,
  accessibleBackgrounds: BackgroundAsset[],
  accessibleCharacters: CharacterAsset[]
): PendingAssetsRegistry {
  const dismissedSceneIds = Array.from(new Set((current?.dismissedSceneIds || []).filter(Boolean)));
  const dismissedCharacterIds = Array.from(new Set((current?.dismissedCharacterIds || []).filter(Boolean)));

  // Prune any existing pending items that are now initialized in the accessible library
  const existingScenes = (current?.scenes || []).filter(
    (s) => !resolveBackgroundAsset(s.id, s.name, accessibleBackgrounds)
  );
  const existingChars = (current?.characters || []).filter(
    (c) => !resolveCharacterAsset(c.id, c.name, accessibleCharacters)
  );

  const sceneMap = new Map<string, PendingSceneAsset>();
  existingScenes.forEach((s, idx) => sceneMap.set(buildPendingEntryKey(s, 'scene', idx), s));

  if (
    detected.missingScene &&
    !isSceneDismissedInPending(current, detected.missingScene.id, detected.missingScene.name)
  ) {
    const key = normalizeAssetSlug(detected.missingScene.id || detected.missingScene.name);
    if (key) {
      const prev = sceneMap.get(key);
      if (prev) {
        sceneMap.set(key, {
          ...prev,
          aliases: Array.from(new Set([...(prev.aliases || []), ...detected.missingScene.aliases])),
          description: prev.description || detected.missingScene.description,
        });
      } else {
        sceneMap.set(key, detected.missingScene);
      }
    }
  }

  const charMap = new Map<string, PendingCharacterAsset>();
  existingChars.forEach((c, idx) => charMap.set(buildPendingEntryKey(c, 'char', idx), c));

  for (const mc of detected.missingCharacters) {
    if (isCharacterDismissedInPending(current, mc.id, mc.name)) continue;
    const key = normalizeAssetSlug(mc.id || mc.name);
    if (!key) continue;
    const prev = charMap.get(key);
    if (prev) {
      charMap.set(key, {
        ...prev,
        aliases: Array.from(new Set([...(prev.aliases || []), ...mc.aliases])),
        description: prev.description || mc.description,
        appearance: prev.appearance || mc.appearance,
        age: prev.age || mc.age,
        role: prev.role || mc.role,
      });
    } else {
      charMap.set(key, mc);
    }
  }

  return {
    scenes: Array.from(sceneMap.values()),
    characters: Array.from(charMap.values()),
    ...(dismissedSceneIds.length > 0 ? { dismissedSceneIds } : {}),
    ...(dismissedCharacterIds.length > 0 ? { dismissedCharacterIds } : {}),
  };
}

export function markPendingSceneSkipped(
  registry: PendingAssetsRegistry | undefined,
  sceneIdOrName: string
): PendingAssetsRegistry {
  return {
    scenes: (registry?.scenes || []).map((s) =>
      matchesPendingEntry(s, sceneIdOrName) ? { ...s, skipped: true } : s
    ),
    characters: [...(registry?.characters || [])],
    ...(registry?.dismissedSceneIds?.length ? { dismissedSceneIds: [...registry.dismissedSceneIds] } : {}),
    ...(registry?.dismissedCharacterIds?.length
      ? { dismissedCharacterIds: [...registry.dismissedCharacterIds] }
      : {}),
  };
}

export function markPendingCharacterSkipped(
  registry: PendingAssetsRegistry | undefined,
  charIdOrName: string
): PendingAssetsRegistry {
  return {
    scenes: [...(registry?.scenes || [])],
    characters: (registry?.characters || []).map((c) =>
      matchesPendingEntry(c, charIdOrName) ? { ...c, skipped: true } : c
    ),
    ...(registry?.dismissedSceneIds?.length ? { dismissedSceneIds: [...registry.dismissedSceneIds] } : {}),
    ...(registry?.dismissedCharacterIds?.length
      ? { dismissedCharacterIds: [...registry.dismissedCharacterIds] }
      : {}),
  };
}

export function removeInitializedSceneFromPending(
  registry: PendingAssetsRegistry | undefined,
  sceneIdOrName: string,
  sceneName?: string | null
): PendingAssetsRegistry {
  const key = normalizeAssetSlug(sceneIdOrName || sceneName);
  const rawLower = typeof sceneIdOrName === 'string' ? sceneIdOrName.trim().toLowerCase() : '';
  const nextDismissedScenes = (registry?.dismissedSceneIds || []).filter((id) => {
    const s = normalizeAssetSlug(id);
    return (!key || s !== key) && (!rawLower || id.trim().toLowerCase() !== rawLower);
  });
  return {
    scenes: (registry?.scenes || []).filter((s) => !matchesPendingEntry(s, sceneIdOrName, sceneName)),
    characters: [...(registry?.characters || [])],
    ...(nextDismissedScenes.length > 0 ? { dismissedSceneIds: nextDismissedScenes } : {}),
    ...(registry?.dismissedCharacterIds?.length
      ? { dismissedCharacterIds: [...registry.dismissedCharacterIds] }
      : {}),
  };
}

export function removeInitializedCharacterFromPending(
  registry: PendingAssetsRegistry | undefined,
  charIdOrName: string,
  charName?: string | null
): PendingAssetsRegistry {
  const key = normalizeAssetSlug(charIdOrName || charName);
  const rawLower = typeof charIdOrName === 'string' ? charIdOrName.trim().toLowerCase() : '';
  const nextDismissedChars = (registry?.dismissedCharacterIds || []).filter((id) => {
    const s = normalizeAssetSlug(id);
    return (!key || s !== key) && (!rawLower || id.trim().toLowerCase() !== rawLower);
  });
  return {
    scenes: [...(registry?.scenes || [])],
    characters: (registry?.characters || []).filter(
      (c) => !matchesPendingEntry(c, charIdOrName, charName)
    ),
    ...(registry?.dismissedSceneIds?.length ? { dismissedSceneIds: [...registry.dismissedSceneIds] } : {}),
    ...(nextDismissedChars.length > 0 ? { dismissedCharacterIds: nextDismissedChars } : {}),
  };
}

export function dismissPendingSceneFromRegistry(
  registry: PendingAssetsRegistry | undefined,
  sceneIdOrName: string,
  sceneName?: string | null
): PendingAssetsRegistry {
  const dismissedSet = new Set<string>(registry?.dismissedSceneIds || []);
  for (const cand of [sceneIdOrName, sceneName]) {
    if (typeof cand !== 'string') continue;
    const trimmed = cand.trim();
    if (trimmed) dismissedSet.add(trimmed);
    const slug = normalizeAssetSlug(trimmed);
    if (slug) dismissedSet.add(slug);
  }
  const dismissedSceneIds = Array.from(dismissedSet);
  return {
    scenes: (registry?.scenes || []).filter((s) => !matchesPendingEntry(s, sceneIdOrName, sceneName)),
    characters: [...(registry?.characters || [])],
    ...(dismissedSceneIds.length > 0 ? { dismissedSceneIds } : {}),
    ...(registry?.dismissedCharacterIds?.length
      ? { dismissedCharacterIds: [...registry.dismissedCharacterIds] }
      : {}),
  };
}

export function dismissPendingCharacterFromRegistry(
  registry: PendingAssetsRegistry | undefined,
  charIdOrName: string,
  charName?: string | null
): PendingAssetsRegistry {
  const dismissedSet = new Set<string>(registry?.dismissedCharacterIds || []);
  for (const cand of [charIdOrName, charName]) {
    if (typeof cand !== 'string') continue;
    const trimmed = cand.trim();
    if (trimmed) dismissedSet.add(trimmed);
    const slug = normalizeAssetSlug(trimmed);
    if (slug) dismissedSet.add(slug);
  }
  const dismissedCharacterIds = Array.from(dismissedSet);
  return {
    scenes: [...(registry?.scenes || [])],
    characters: (registry?.characters || []).filter(
      (c) => !matchesPendingEntry(c, charIdOrName, charName)
    ),
    ...(registry?.dismissedSceneIds?.length ? { dismissedSceneIds: [...registry.dismissedSceneIds] } : {}),
    ...(dismissedCharacterIds.length > 0 ? { dismissedCharacterIds } : {}),
  };
}

export function countPendingAssets(registry?: PendingAssetsRegistry | null): {
  scenesCount: number;
  charactersCount: number;
  total: number;
} {
  const scenesCount = registry?.scenes?.length || 0;
  const charactersCount = registry?.characters?.length || 0;
  return {
    scenesCount,
    charactersCount,
    total: scenesCount + charactersCount,
  };
}
