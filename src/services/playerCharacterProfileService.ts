import { PlayerCharacterProfile } from '../types/vn';

export const PLAYER_PROFILE_STORAGE_KEY_PREFIX = 'novelcraft_player_character_profile_v1';

export const SAMPLE_CHARACTER_TEMPLATE_TXT = `Name: Lyra Blackwood
Hogwarts House: Slytherin
Blood Status / Background: Pure-blood (Estranged branch of an ancient wizarding family)
Wand: 11½ inches, Black Walnut wood, Dragon Heartstring core, slightly yielding flexibility
Patronus: Silver Fox
Personality Traits: Quietly observant, dry wit, guarded around strangers, fiercely loyal to chosen allies
Appearance: Wavy dark auburn hair, sharp slate-grey eyes, neat Hogwarts robes with subtle silver trim
Relationships / Backstory: Raised in a quiet coastal manor away from wizarding society politics. Arriving at Hogwarts determined to forge an independent reputation rather than inherit her family's expectations. Maintains a cautious rivalry with Draco Malfoy and respects Hermione Granger's sharp intellect.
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
      const name = typeof parsed.name === 'string' ? parsed.name.trim() : '';
      if (!name && !rawProfileText?.trim()) return null;

      return {
        name: name || extractCharacterNameFromText(rawProfileText || '') || 'Protagonist',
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

/**
 * Formats the Player Character Profile for injection into the AI system/context prompt.
 * When `rawProfileText` is provided from an uploaded/edited `.txt` file, the entire text
 * is injected verbatim so characters react accurately to house, wand, appearance, and backstory.
 */
export function formatPlayerProfilePromptSection(
  profile?: PlayerCharacterProfile | null
): string {
  if (!profile) return '';

  const displayName =
    profile.name?.trim() ||
    extractCharacterNameFromText(profile.rawProfileText || '') ||
    'Protagonist';

  if (profile.rawProfileText && profile.rawProfileText.trim().length > 0) {
    return `=== 0B. PROTAGONIST / PLAYER CHARACTER PROFILE ===
Player / Protagonist Name: ${displayName}
Full Character Profile (AUTHORITATIVE — NPCs and narration MUST recognize and react accurately to the protagonist's Hogwarts House, Blood Status, Wand, Patronus, Appearance, Personality Traits, and Backstory):
${profile.rawProfileText.trim()}

`;
  }

  const attributesLines = Object.entries(profile.attributes || {})
    .map(([k, v]) => `• ${k}: ${v}`)
    .join('\n');

  return `=== 0B. PROTAGONIST / PLAYER CHARACTER PROFILE ===
Name: ${displayName}
Creation Mode: ${profile.creationMethod || 'Custom'}
Starting Scene: ${profile.startingScene || 'Default'}
Attributes:
${attributesLines}

`;
}
