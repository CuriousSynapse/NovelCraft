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
  'speaker',
  'unknown',
  'unknown_speaker',
  'voice',
  'protagonist',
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
 * Determines whether a speaker name represents narration/player rather than an NPC character sprite.
 */
export function isNonSpriteSpeaker(
  speaker?: string | null,
  playerCharacterName?: string | null
): boolean {
  if (!speaker || typeof speaker !== 'string') return true;
  const trimmed = speaker.trim().toLowerCase();
  if (!trimmed) return true;
  if (NON_SPRITE_SPEAKERS.has(trimmed)) return true;

  const slug = normalizeAssetSlug(speaker);
  if (NON_SPRITE_SPEAKERS.has(slug)) return true;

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
    const canonicalId = normalizeAssetSlug(charIdOrName || displayName);
    if (!canonicalId || missingCharsMap.has(canonicalId)) return;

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

/**
 * Merges newly detected missing assets into a book/story's pendingAssets registry,
 * deduplicating by canonical ID/aliases, preserving skipped status, and pruning already-initialized items.
 */
export function syncPendingAssetsRegistry(
  current: PendingAssetsRegistry | undefined,
  detected: DetectedMissingAssets,
  accessibleBackgrounds: BackgroundAsset[],
  accessibleCharacters: CharacterAsset[]
): PendingAssetsRegistry {
  // Prune any existing pending items that are now initialized in the accessible library
  const existingScenes = (current?.scenes || []).filter(
    (s) => !resolveBackgroundAsset(s.id, s.name, accessibleBackgrounds)
  );
  const existingChars = (current?.characters || []).filter(
    (c) => !resolveCharacterAsset(c.id, c.name, accessibleCharacters)
  );

  const sceneMap = new Map<string, PendingSceneAsset>();
  existingScenes.forEach((s) => sceneMap.set(normalizeAssetSlug(s.id || s.name), s));

  if (detected.missingScene) {
    const key = normalizeAssetSlug(detected.missingScene.id || detected.missingScene.name);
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

  const charMap = new Map<string, PendingCharacterAsset>();
  existingChars.forEach((c) => charMap.set(normalizeAssetSlug(c.id || c.name), c));

  for (const mc of detected.missingCharacters) {
    const key = normalizeAssetSlug(mc.id || mc.name);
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
  };
}

export function markPendingSceneSkipped(
  registry: PendingAssetsRegistry | undefined,
  sceneIdOrName: string
): PendingAssetsRegistry {
  const key = normalizeAssetSlug(sceneIdOrName);
  return {
    scenes: (registry?.scenes || []).map((s) =>
      normalizeAssetSlug(s.id || s.name) === key ? { ...s, skipped: true } : s
    ),
    characters: [...(registry?.characters || [])],
  };
}

export function markPendingCharacterSkipped(
  registry: PendingAssetsRegistry | undefined,
  charIdOrName: string
): PendingAssetsRegistry {
  const key = normalizeAssetSlug(charIdOrName);
  return {
    scenes: [...(registry?.scenes || [])],
    characters: (registry?.characters || []).map((c) =>
      normalizeAssetSlug(c.id || c.name) === key ? { ...c, skipped: true } : c
    ),
  };
}

export function removeInitializedSceneFromPending(
  registry: PendingAssetsRegistry | undefined,
  sceneIdOrName: string
): PendingAssetsRegistry {
  const key = normalizeAssetSlug(sceneIdOrName);
  return {
    scenes: (registry?.scenes || []).filter((s) => normalizeAssetSlug(s.id || s.name) !== key),
    characters: [...(registry?.characters || [])],
  };
}

export function removeInitializedCharacterFromPending(
  registry: PendingAssetsRegistry | undefined,
  charIdOrName: string
): PendingAssetsRegistry {
  const key = normalizeAssetSlug(charIdOrName);
  return {
    scenes: [...(registry?.scenes || [])],
    characters: (registry?.characters || []).filter((c) => normalizeAssetSlug(c.id || c.name) !== key),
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
