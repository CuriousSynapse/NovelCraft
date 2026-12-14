import {
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  PlayerCharacterProfile,
} from '../types/vn';
import {
  normalizeAssetSlug,
  normalizeComparisonKey,
  resolveCharacterAsset,
} from './assetMatcher';

export const PLAYER_PROFILE_STORAGE_KEY_PREFIX = 'novelcraft_player_character_profile_v1';

export const GENERIC_PLAYER_ROLE_LABELS = new Set([
  'protagonist',
  'player',
  'you',
  'mc',
  'pc',
  'user',
  'self',
  'main character',
  'main_character',
  'the player',
  'the_player',
  'the protagonist',
  'the_protagonist',
  'player character',
  'player_character',
  'protagonist / player',
  'protagonist/player',
]);

/**
 * Returns true if the given speaker/name label is a generic internal player-role token
 * (such as "Protagonist", "PROTAGONIST", "Player", "You", "MC") rather than an actual character name.
 */
export function isGenericPlayerRoleLabel(label?: string | null): boolean {
  if (!label || typeof label !== 'string') return false;
  const cleaned = label
    .trim()
    .replace(/^[\s*"“\['(]+|[\s*"”\]'):;!?]+$/g, '')
    .trim();
  if (!cleaned) return false;
  const lower = cleaned.toLowerCase().replace(/\s+/g, ' ');
  if (GENERIC_PLAYER_ROLE_LABELS.has(lower)) return true;
  const slug = normalizeAssetSlug(cleaned);
  return Boolean(slug && GENERIC_PLAYER_ROLE_LABELS.has(slug));
}

export interface ResolvedPlayerIdentity {
  internalRole: 'protagonist';
  character: CharacterAsset | null;
  characterId: string | null;
  displayName: string | null;
  aliases: string[];
  source:
    | 'character_asset'
    | 'player_profile'
    | 'profile_text'
    | 'story_bible_profile'
    | 'none';
}

export const SAMPLE_CHARACTER_TEMPLATE_TXT = `Name: Lyra Vance
Role / Affiliation: Junior Archivist (Guild of Cartographers)
Background: Raised in a quiet coastal town away from capital politics, trained in navigation and manuscript restoration.
Signature Gear / Skills: Brass astrolabe, shorthand cipher notes, keen eye for detail and hidden passages
Personality Traits: Quietly observant, dry wit, guarded around strangers, fiercely loyal to chosen allies
Appearance: Wavy dark auburn hair, sharp slate-grey eyes, weathered navy traveling coat with brass clasps
Relationships / Backstory: Arrived in the capital determined to earn an independent reputation rather than inherit her family's expectations. Maintains a cautious rivalry with the senior guild apprentice and values honest counsel above flattery.
`;

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

export interface FileLike {
  name: string;
  type?: string;
  size?: number;
}

export function validateCharacterProfileFile(
  file: FileLike,
  content?: string
): { valid: boolean; error?: string } {
  const fileName = (file.name || '').trim().toLowerCase();
  const mimeType = (file.type || '').trim().toLowerCase();

  const hasValidExt = fileName.endsWith('.txt') || fileName.endsWith('.md');
  const hasValidMime =
    !mimeType ||
    mimeType === 'text/plain' ||
    mimeType === 'text/markdown' ||
    mimeType === 'text/x-markdown';

  if (!hasValidExt && !hasValidMime) {
    return {
      valid: false,
      error: `Unsupported file "${file.name}". Please upload a .txt or .md text character profile.`,
    };
  }

  if (!hasValidExt) {
    return {
      valid: false,
      error: `Unsupported file "${file.name}". Please upload a .txt or .md text file.`,
    };
  }

  if (typeof content === 'string') {
    if (content.includes('\u0000')) {
      return {
        valid: false,
        error: 'This file appears to contain binary data rather than readable plain text.',
      };
    }
    if (!content.trim()) {
      return {
        valid: false,
        error:
          'The uploaded file is empty. Please choose a .txt file with character details or paste your profile directly.',
      };
    }
  }

  return { valid: true };
}

/**
 * Extracts the character's name from freeform or labeled character profile text
 * (e.g. `Name: Lyra Blackwood`, `- **Full Name:** Cassian`, `# Character Name: ...`).
 */
export function extractCharacterNameFromText(text: string): string {
  if (!text || !text.trim()) return '';

  const lines = text.split(/\r?\n/);
  const nameLabelPattern =
    /^\s*(?:[-*•>#]+\s*)?(?:\*\*|__)?(?:character\s+name|full\s+name|player\s+name|protagonist\s+name|name)(?:\*\*|__)?\s*[:\-–—]\s*(?:\*\*|__)?\s*(.+?)\s*$/i;

  for (const line of lines) {
    const match = line.match(nameLabelPattern);
    if (match && match[1]) {
      let candidate = match[1]
        .trim()
        .replace(/^\*{1,2}|\*{1,2}$/g, '')
        .replace(/^_{1,2}|_{1,2}$/g, '')
        .trim()
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim();

      // Ignore unfilled template placeholders like "[Your Name]" or "<Name>"
      if (
        !candidate ||
        /^\[.*\]$/.test(candidate) ||
        /^<.*>$/.test(candidate) ||
        /^\.{2,}$/.test(candidate)
      ) {
        continue;
      }

      // Limit overly long parenthetical notes if someone wrote "Lyra Blackwood (5th year)" -> keep clean name or full string
      if (candidate.length > 80) {
        candidate = candidate.slice(0, 80).trim();
      }
      return candidate;
    }
  }

  return '';
}

/**
 * Extracts an explicit protagonist/player name from Story Bible text ONLY when explicitly labeled
 * (e.g. `Protagonist: Fiona Lorenz`, `Player Character: Fiona Lorenz`, `Protagonist Name: Fiona Lorenz`).
 */
export function extractExplicitProtagonistNameFromText(text?: string | null): string {
  if (!text || !text.trim()) return '';
  const lines = text.split(/\r?\n/);
  const pattern =
    /^\s*(?:[-*•>#]+\s*)?(?:\*\*|__)?(?:protagonist\s+name|player\s+character\s+name|player\s+character|player\s+name|protagonist|mc)(?:\*\*|__)?\s*[:\-–—]\s*(?:\*\*|__)?\s*(.+?)\s*$/i;

  for (const line of lines) {
    const match = line.match(pattern);
    if (!match || !match[1]) continue;
    let candidate = match[1]
      .trim()
      .replace(/^\*{1,2}|\*{1,2}$/g, '')
      .replace(/^_{1,2}|_{1,2}$/g, '')
      .trim()
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .replace(/\s*\([^)]*\)\s*$/, '')
      .split(/\s*(?:\||—|–|;|\s-\s)\s*/)[0]
      .trim();

    if (
      !candidate ||
      candidate.length > 60 ||
      candidate.split(/\s+/).length > 4 ||
      /^\[.*\]$/.test(candidate) ||
      /^<.*>$/.test(candidate) ||
      isGenericPlayerRoleLabel(candidate)
    ) {
      continue;
    }
    return candidate;
  }
  return '';
}

/**
 * Extracts labeled sections (`Key: Value`, including multi-line continuations) for diagnostics/preview.
 */
export function extractStructuredAttributesFromText(text: string): Record<string, string> {
  if (!text || !text.trim()) return {};

  const result: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  let currentKey: string | null = null;
  let currentValueParts: string[] = [];

  const flush = () => {
    if (currentKey) {
      const val = currentValueParts.join(' ').replace(/\s+/g, ' ').trim();
      if (val) {
        result[currentKey] = val;
      }
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const labelMatch = trimmed.match(
      /^(?:[-*•>#]+\s*)?(?:\*\*|__)?([A-Za-z][A-Za-z0-9 /&'()-]{1,42})(?:\*\*|__)?\s*:\s*(.*)$/
    );
    if (labelMatch) {
      flush();
      currentKey = labelMatch[1].trim();
      currentValueParts = labelMatch[2] ? [labelMatch[2].trim()] : [];
    } else if (currentKey) {
      currentValueParts.push(trimmed);
    }
  }
  flush();

  return result;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
    return (globalThis as any).localStorage as StorageLike;
  }
  return null;
}

export function getPlayerProfileStorageKey(bookId?: string): string {
  const cleanId = (bookId || 'default').trim() || 'default';
  return `${PLAYER_PROFILE_STORAGE_KEY_PREFIX}_${cleanId}`;
}

export function savePlayerCharacterToLocalStorage(
  bookId: string | undefined,
  profile: PlayerCharacterProfile,
  storage?: StorageLike | null
): PlayerCharacterProfile {
  const targetStorage = resolveStorage(storage);
  if (targetStorage) {
    try {
      const payload = JSON.stringify(profile);
      targetStorage.setItem(getPlayerProfileStorageKey(bookId), payload);
      if (bookId && bookId !== 'default') {
        targetStorage.setItem(getPlayerProfileStorageKey('default'), payload);
      }
    } catch {
      // Ignore storage quota / private mode failures gracefully
    }
  }
  return profile;
}

export function loadPlayerCharacterFromLocalStorage(
  bookId?: string,
  storage?: StorageLike | null
): PlayerCharacterProfile | null {
  const targetStorage = resolveStorage(storage);
  if (!targetStorage) return null;

  const tryReadKey = (key: string): PlayerCharacterProfile | null => {
    try {
      const raw = targetStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const rawProfileText =
        typeof parsed.rawProfileText === 'string' ? parsed.rawProfileText : undefined;
      const rawName = typeof parsed.name === 'string' ? parsed.name.trim() : '';
      const extractedName = extractCharacterNameFromText(rawProfileText || '');
      const cleanName =
        (rawName && !isGenericPlayerRoleLabel(rawName) ? rawName : '') ||
        (extractedName && !isGenericPlayerRoleLabel(extractedName) ? extractedName : '') ||
        rawName;
      if (!cleanName && !rawProfileText?.trim()) return null;

      return {
        name: cleanName || 'Protagonist',
        ...(typeof parsed.characterId === 'string' && parsed.characterId.trim()
          ? { characterId: parsed.characterId.trim() }
          : {}),
        creationMethod: parsed.creationMethod || 'text_file',
        attributes:
          parsed.attributes && typeof parsed.attributes === 'object' ? parsed.attributes : {},
        ...(rawProfileText ? { rawProfileText } : {}),
        ...(typeof parsed.sourceFileName === 'string'
          ? { sourceFileName: parsed.sourceFileName }
          : {}),
        ...(typeof parsed.startingScene === 'string'
          ? { startingScene: parsed.startingScene }
          : {}),
        ...(parsed.startingFavorability ? { startingFavorability: parsed.startingFavorability } : {}),
        confirmedAt: typeof parsed.confirmedAt === 'number' ? parsed.confirmedAt : Date.now(),
      };
    } catch {
      return null;
    }
  };

  if (bookId) {
    const bookSpecific = tryReadKey(getPlayerProfileStorageKey(bookId));
    if (bookSpecific) return bookSpecific;
  }

  return bookId ? null : tryReadKey(getPlayerProfileStorageKey('default'));
}

export function clearPlayerCharacterFromLocalStorage(
  bookId?: string,
  storage?: StorageLike | null
): void {
  const targetStorage = resolveStorage(storage);
  if (!targetStorage) return;

  const keys = [getPlayerProfileStorageKey(bookId)];
  if (!bookId) {
    keys.push(getPlayerProfileStorageKey('default'));
  }

  for (const key of keys) {
    try {
      if (typeof targetStorage.removeItem === 'function') {
        targetStorage.removeItem(key);
      } else {
        targetStorage.setItem(key, '');
      }
    } catch {
      // ignore
    }
  }
}

function isMarkedAsProtagonistAsset(char: CharacterAsset): boolean {
  const roleLower = (char.role || '').toLowerCase().trim();
  const tagsLower = (char.tags || []).map((t) => t.toLowerCase().trim());
  const idLower = (char.id || '').toLowerCase().trim();
  return (
    roleLower === 'protagonist' ||
    roleLower === 'player' ||
    roleLower === 'mc' ||
    roleLower.includes('protagonist') ||
    roleLower.includes('player character') ||
    roleLower.includes('main character') ||
    tagsLower.includes('protagonist') ||
    tagsLower.includes('player') ||
    tagsLower.includes('mc') ||
    tagsLower.includes('player character') ||
    idLower === 'protagonist' ||
    idLower === 'player'
  );
}

function pickFullerNonGenericName(a?: string | null, b?: string | null): string | null {
  const cleanA = a && !isGenericPlayerRoleLabel(a) ? a.trim() : '';
  const cleanB = b && !isGenericPlayerRoleLabel(b) ? b.trim() : '';
  if (cleanA && cleanB) {
    const keyA = normalizeComparisonKey(cleanA);
    const keyB = normalizeComparisonKey(cleanB);
    if (keyA === keyB) return cleanA;
    if (keyB.startsWith(`${keyA} `) || keyB.endsWith(` ${keyA}`)) return cleanB;
    if (keyA.startsWith(`${keyB} `) || keyA.endsWith(` ${keyB}`)) return cleanA;
    return cleanA;
  }
  return cleanA || cleanB || null;
}

/**
 * Single authoritative application-level resolver that maps the internal `protagonist` role
 * onto the existing player CharacterAsset record (e.g. Fiona Lorenz) and real display name.
 * Never returns generic placeholders ("Protagonist", "Player", "You") when an actual character
 * name is available, and never creates or duplicates any character records.
 */
export function resolvePlayerCharacterIdentity(params: {
  characters?: CharacterAsset[] | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  characterProfiles?: Array<{ name?: string; role?: string }> | null;
}): ResolvedPlayerIdentity {
  const chars = Array.isArray(params.characters) ? params.characters : [];
  const effectiveProfile =
    params.playerCharacterProfile ||
    params.activeStory?.playerCharacterProfile ||
    params.activeBook?.playerCharacterProfile ||
    null;

  // 1. Extract non-generic candidate name from PlayerCharacterProfile (name, rawProfileText, attributes)
  const rawProfileName = effectiveProfile?.name?.trim() || '';
  const directProfileName =
    rawProfileName && !isGenericPlayerRoleLabel(rawProfileName) ? rawProfileName : '';
  const extractedTextName = extractCharacterNameFromText(
    effectiveProfile?.rawProfileText || ''
  );
  const cleanTextName =
    extractedTextName && !isGenericPlayerRoleLabel(extractedTextName)
      ? extractedTextName
      : '';
  let attrProfileName = '';
  if (effectiveProfile?.attributes && typeof effectiveProfile.attributes === 'object') {
    for (const [k, v] of Object.entries(effectiveProfile.attributes)) {
      const kLower = k.trim().toLowerCase();
      if (
        (kLower === 'name' ||
          kLower === 'full name' ||
          kLower === 'character name' ||
          kLower === 'player name' ||
          kLower === 'protagonist name') &&
        typeof v === 'string' &&
        v.trim() &&
        !isGenericPlayerRoleLabel(v)
      ) {
        attrProfileName = v.trim();
        break;
      }
    }
  }
  const profileRealName =
    pickFullerNonGenericName(directProfileName, cleanTextName) ||
    attrProfileName ||
    null;

  // 2. Locate the EXISTING registered CharacterAsset for the player character
  let matchedAsset: CharacterAsset | null = null;

  if (effectiveProfile?.characterId && chars.length > 0) {
    matchedAsset =
      chars.find((c) => c.id === effectiveProfile.characterId) ||
      resolveCharacterAsset(effectiveProfile.characterId, effectiveProfile.characterId, chars);
  }

  if (!matchedAsset && profileRealName && chars.length > 0) {
    matchedAsset = resolveCharacterAsset(profileRealName, profileRealName, chars);
  }

  if (!matchedAsset && chars.length > 0) {
    const markedAssets = chars.filter(isMarkedAsProtagonistAsset);
    // Prefer an explicit protagonist asset that already carries a real (non-generic) name
    matchedAsset =
      markedAssets.find((c) => c.name && !isGenericPlayerRoleLabel(c.name)) ||
      markedAssets[0] ||
      null;
  }

  // 3. Fallback: check extracted Story Bible character profiles or explicit labeled protagonist lines
  let bibleProtagonistName: string | null = null;
  const profileSources = [
    ...(params.characterProfiles || []),
    ...(params.activeStory?.extractedCharacterProfiles || []),
  ];
  for (const cp of profileSources) {
    const roleLower = (cp?.role || '').toLowerCase();
    const nm = (cp?.name || '').trim();
    if (
      nm &&
      !isGenericPlayerRoleLabel(nm) &&
      (roleLower.includes('protagonist') ||
        roleLower.includes('player') ||
        roleLower === 'mc' ||
        roleLower.includes('main character'))
    ) {
      bibleProtagonistName = nm;
      break;
    }
  }
  if (!bibleProtagonistName && !profileRealName && (!matchedAsset || isGenericPlayerRoleLabel(matchedAsset.name))) {
    const bibleText =
      params.activeStory?.editedStoryBibleText ||
      params.activeStory?.originalStoryBibleText ||
      '';
    const explicitBibleName = extractExplicitProtagonistNameFromText(bibleText);
    if (explicitBibleName) {
      bibleProtagonistName = explicitBibleName;
    }
  }

  if (!matchedAsset && bibleProtagonistName && chars.length > 0) {
    matchedAsset = resolveCharacterAsset(bibleProtagonistName, bibleProtagonistName, chars);
  }

  // 4. Determine authoritative non-generic displayName
  const assetRealName =
    matchedAsset?.name && !isGenericPlayerRoleLabel(matchedAsset.name)
      ? matchedAsset.name.trim()
      : null;

  const displayName =
    pickFullerNonGenericName(assetRealName, profileRealName) ||
    bibleProtagonistName ||
    null;

  const source: ResolvedPlayerIdentity['source'] = matchedAsset && assetRealName
    ? 'character_asset'
    : directProfileName
    ? 'player_profile'
    : cleanTextName || attrProfileName
    ? 'profile_text'
    : bibleProtagonistName
    ? 'story_bible_profile'
    : 'none';

  // 5. Build canonical aliases for matching player references consistently across speakers, sprites & memory
  const aliasSet = new Set<string>();
  const addAlias = (val?: string | null) => {
    const t = (val || '').trim();
    if (t) aliasSet.add(t);
  };
  addAlias(displayName);
  addAlias(assetRealName);
  addAlias(profileRealName);
  addAlias(matchedAsset?.id);
  for (const a of matchedAsset?.aliases || []) {
    addAlias(a);
  }
  if (displayName) {
    const firstTok = displayName.split(/\s+/)[0];
    if (firstTok && firstTok.length >= 3) {
      addAlias(firstTok);
    }
  }

  return {
    internalRole: 'protagonist',
    character: matchedAsset,
    characterId: matchedAsset?.id || null,
    displayName,
    aliases: Array.from(aliasSet),
    source,
  };
}

/**
 * Returns true when a speaker label, characterId, or name token refers to the player character
 * (either via generic internal role labels like 'protagonist'/'player'/'you' OR via the
 * resolved player character's ID, full name, first name, or aliases).
 */
export function isPlayerReference(
  value: string | undefined | null,
  identity: ResolvedPlayerIdentity | null | undefined
): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isGenericPlayerRoleLabel(trimmed)) return true;
  if (!identity) return false;

  const targetKey = normalizeComparisonKey(trimmed);
  const targetSlug = normalizeAssetSlug(trimmed);
  if (!targetKey && !targetSlug) return false;

  if (identity.characterId) {
    if (
      identity.characterId.toLowerCase() === trimmed.toLowerCase() ||
      normalizeAssetSlug(identity.characterId) === targetSlug
    ) {
      return true;
    }
  }

  for (const alias of identity.aliases) {
    const aKey = normalizeComparisonKey(alias);
    const aSlug = normalizeAssetSlug(alias);
    if ((targetKey && aKey && targetKey === aKey) || (targetSlug && aSlug && targetSlug === aSlug)) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves any speaker label to the actual player display name (e.g. "Fiona Lorenz") whenever
 * the label is a generic player role ("PROTAGONIST", "Protagonist", "PLAYER", "YOU", "MC")
 * or a variant of the player character's name/ID. Leaves NPC speakers untouched.
 */
export function resolvePlayerSpeakerName(
  rawSpeaker: string | undefined | null,
  identity: ResolvedPlayerIdentity | null | undefined
): string {
  const trimmed = (rawSpeaker || '').trim();
  if (!trimmed) return '';
  if (identity?.displayName && isPlayerReference(trimmed, identity)) {
    return identity.displayName;
  }
  return trimmed;
}

/**
 * Resolves a character asset by ID or name, automatically mapping internal player role references
 * ('protagonist', 'player', 'you', etc.) onto the player's existing CharacterAsset record without
 * creating duplicate character records.
 */
export function resolveCharacterAssetWithPlayer(
  charId: string | undefined | null,
  charName: string | undefined | null,
  allCharacters: CharacterAsset[],
  identity: ResolvedPlayerIdentity | null | undefined
): CharacterAsset | null {
  const direct = resolveCharacterAsset(charId, charName, allCharacters);
  if (direct) return direct;
  if (
    identity?.character &&
    (isPlayerReference(charId, identity) || isPlayerReference(charName, identity))
  ) {
    return identity.character;
  }
  return null;
}

/**
 * Formats the Player Character Profile for injection into the AI system/context prompt.
 * Always resolves generic placeholder names ("Protagonist", "Player", "You") to the actual
 * player character name (e.g. "Fiona Lorenz") when available so both Gemini and DeepSeek
 * receive authoritative player identity context.
 */
export function formatPlayerProfilePromptSection(
  profile?: PlayerCharacterProfile | null,
  resolvedIdentity?: ResolvedPlayerIdentity | null
): string {
  const displayName =
    resolvedIdentity?.displayName ||
    (profile?.name && !isGenericPlayerRoleLabel(profile.name) ? profile.name.trim() : '') ||
    extractCharacterNameFromText(profile?.rawProfileText || '') ||
    '';

  if (!profile && !displayName) return '';

  const effectiveName = displayName || 'Protagonist';
  const characterIdLine = resolvedIdentity?.characterId
    ? `Registered Character ID: ${resolvedIdentity.characterId}\n`
    : '';
  const speakerRuleLine =
    displayName
      ? `Authoritative Speaker Name Rule: Whenever the player character speaks, set "speaker" to "${displayName}"${
          resolvedIdentity?.characterId ? ` (and characterId "${resolvedIdentity.characterId}")` : ''
        }. NEVER output "Protagonist", "PROTAGONIST", "Player", or "You" as a dialogue speaker name.\n`
      : '';

  if (profile?.rawProfileText && profile.rawProfileText.trim().length > 0) {
    return `=== 0B. PROTAGONIST / PLAYER CHARACTER PROFILE ===
Player / Protagonist Name: ${effectiveName}
${characterIdLine}${speakerRuleLine}Full Character Profile (AUTHORITATIVE — NPCs and narration MUST recognize and react accurately to the protagonist's name, Hogwarts House, Blood Status, Wand, Patronus, Appearance, Personality Traits, and Backstory):
${profile.rawProfileText.trim()}

`;
  }

  const attributesLines = Object.entries(profile?.attributes || {})
    .map(([k, v]) => `• ${k}: ${v}`)
    .join('\n');

  return `=== 0B. PROTAGONIST / PLAYER CHARACTER PROFILE ===
Name: ${effectiveName}
${characterIdLine}${speakerRuleLine}${
    profile?.creationMethod ? `Creation Mode: ${profile.creationMethod}\n` : ''
  }${profile?.startingScene ? `Starting Scene: ${profile.startingScene}\n` : ''}${
    attributesLines ? `Attributes:\n${attributesLines}\n` : ''
  }
`;
}

/**
 * Returns whether the player character's sprite should be visually displayed on stage for the given book.
 * Defaults to `true` when unset, preserving existing behavior for all existing books.
 */
export function isPlayerSpriteVisibleForBook(book?: BookRecord | null): boolean {
  return book?.displayPlayerSprite !== false;
}

/**
 * Returns a new BookRecord with the purely visual `displayPlayerSprite` preference updated.
 * Does not mutate any other book fields, characters, scenes, or story progress.
 */
export function setPlayerSpriteVisibilityForBook(
  book: BookRecord,
  displayPlayerSprite: boolean
): BookRecord {
  return {
    ...book,
    displayPlayerSprite: Boolean(displayPlayerSprite),
    updatedAt: Date.now(),
  };
}

/**
 * Determines whether the given CharacterAsset is the player character (protagonist) for the
 * active book/story context so player-only editor settings never appear on NPC character assets.
 */
export function isCharacterAssetPlayer(params: {
  character?: CharacterAsset | null;
  characters?: CharacterAsset[] | null;
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
}): boolean {
  const { character, characters, activeBook, activeStory, playerCharacterProfile } = params;
  if (!character) return false;
  const identity = resolvePlayerCharacterIdentity({
    characters: characters && characters.length > 0 ? characters : [character],
    playerCharacterProfile,
    activeBook,
    activeStory,
  });
  return Boolean(identity.character && identity.character.id === character.id);
}

