import {
  BookRecord,
  CharacterAsset,
  CharacterStagingConfig,
  CharacterStagingField,
  ResolvedCharacterStaging,
  SceneCharacterPlacement,
  SceneConfig,
} from '../types/vn';
import { normalizeAssetSlug, resolveCharacterAsset } from './assetMatcher';
import {
  clampStageCoordinate,
  clampStageScale,
  DEFAULT_CHARACTER_SCALE,
  DEFAULT_CHARACTER_X,
  DEFAULT_CHARACTER_Y,
  getPositionPresetX,
  resolveCanvasCoordinates,
} from './stagePositioning';
import {
  filterScenesForBook,
  persistSceneForBook,
  STARTER_SCENE_IDS,
} from './scenePersistenceService';
import { assetRepository, IAssetRepository } from './storage/assetRepository';

const POSITION_FIELDS: CharacterStagingField[] = [
  'x',
  'y',
  'scale',
  'flipped',
  'expression',
  'outfitId',
];

/**
 * Resolves the single canonical lowercase staging key for a character so
 * `"Draco Malfoy"`, `"Draco"`, and `"draco"` always share the same staging default & override key.
 */
export function getCanonicalStagingKey(
  characterId: string,
  characterName?: string,
  allCharacters: CharacterAsset[] = []
): string {
  const resolved = resolveCharacterAsset(characterId, characterName, allCharacters);
  if (resolved?.id) return normalizeAssetSlug(resolved.id) || resolved.id.toLowerCase().trim();
  const slug = normalizeAssetSlug(characterId || characterName || '');
  return slug || (characterId || characterName || 'character').toLowerCase().trim();
}

/**
 * Computes the character's baseline staging from CharacterAsset metadata before
 * applying any book-level global default overrides.
 */
export function getCharacterBaselineStaging(
  characterId: string,
  characterName?: string,
  allCharacters: CharacterAsset[] = []
): CharacterStagingConfig {
  const charDef = resolveCharacterAsset(characterId, characterName, allCharacters);

  if (charDef?.defaultStaging) {
    return {
      x: clampStageCoordinate(charDef.defaultStaging.x),
      y: clampStageCoordinate(charDef.defaultStaging.y),
      scale: clampStageScale(charDef.defaultStaging.scale),
      flipped: Boolean(charDef.defaultStaging.flipped),
      expression: charDef.defaultStaging.expression || charDef.defaultExpression || 'neutral',
      outfitId: charDef.defaultStaging.outfitId,
      updatedAt: charDef.defaultStaging.updatedAt || charDef.updatedAt,
    };
  }

  const baseX = getPositionPresetX(charDef?.defaultPosition);

  return {
    x: baseX,
    y: DEFAULT_CHARACTER_Y,
    scale: clampStageScale(charDef?.defaultScale ?? DEFAULT_CHARACTER_SCALE),
    flipped: false,
    expression: charDef?.defaultExpression || 'neutral',
    updatedAt: charDef?.updatedAt,
  };
}

/**
 * Reads the Global Default Staging Configuration for a character within the active book
 * (or falls back to the character asset's defaultStaging if no book override exists).
 */
export function getCharacterGlobalDefaultStaging(
  characterId: string,
  characterName?: string,
  allCharacters: CharacterAsset[] = [],
  activeBook?: BookRecord | null
): CharacterStagingConfig {
  const baseline = getCharacterBaselineStaging(characterId, characterName, allCharacters);
  const key = getCanonicalStagingKey(characterId, characterName, allCharacters);

  // Check exact canonical key first, then raw ID fallback
  const bookDefault =
    activeBook?.characterStagingDefaults?.[key] ||
    activeBook?.characterStagingDefaults?.[characterId];

  if (!bookDefault) {
    return baseline;
  }

  return {
    x: clampStageCoordinate(
      typeof bookDefault.x === 'number' ? bookDefault.x : baseline.x
    ),
    y: clampStageCoordinate(
      typeof bookDefault.y === 'number' ? bookDefault.y : baseline.y
    ),
    scale: clampStageScale(
      typeof bookDefault.scale === 'number' ? bookDefault.scale : baseline.scale
    ),
    flipped:
      typeof bookDefault.flipped === 'boolean' ? bookDefault.flipped : baseline.flipped,
    expression: bookDefault.expression ?? baseline.expression,
    outfitId: bookDefault.outfitId !== undefined ? bookDefault.outfitId : baseline.outfitId,
    updatedAt: bookDefault.updatedAt ?? baseline.updatedAt,
  };
}

/**
 * Finds the sparse override object for a character in a scene, preserving backwards
 * compatibility with unmigrated legacy scenes that lack `scene.characterOverrides`.
 */
export function getSparseSceneOverrideForCharacter(
  scene: SceneConfig | null | undefined,
  characterId: string,
  characterName?: string,
  allCharacters: CharacterAsset[] = []
): Partial<CharacterStagingConfig> | null {
  if (!scene) return null;

  const canonicalKey = getCanonicalStagingKey(characterId, characterName, allCharacters);

  if (scene.characterOverrides !== undefined) {
    const direct =
      scene.characterOverrides[canonicalKey] || scene.characterOverrides[characterId];
    if (!direct) return null;

    const cleaned: Partial<CharacterStagingConfig> = {};
    if (typeof direct.x === 'number') cleaned.x = clampStageCoordinate(direct.x);
    if (typeof direct.y === 'number') cleaned.y = clampStageCoordinate(direct.y);
    if (typeof direct.scale === 'number') cleaned.scale = clampStageScale(direct.scale);
    if (typeof direct.flipped === 'boolean') cleaned.flipped = direct.flipped;
    if (typeof direct.expression === 'string' && direct.expression) {
      cleaned.expression = direct.expression;
    }
    if (typeof direct.outfitId === 'string') cleaned.outfitId = direct.outfitId;

    return Object.keys(cleaned).length > 0 ? cleaned : null;
  }

  // Legacy unmigrated scene fallback (pre-v2 scenes with inline customX/customY/scale/flipped)
  const legacyMatch = (scene.characters || []).find((c) => {
    return (
      getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) === canonicalKey
    );
  });
  if (!legacyMatch) return null;

  const isLegacyCustomized =
    legacyMatch.position === 'custom' ||
    (typeof legacyMatch.x === 'number' && typeof legacyMatch.y === 'number') ||
    typeof legacyMatch.customX === 'number' ||
    typeof legacyMatch.customY === 'number' ||
    Boolean(legacyMatch.flipped) ||
    (typeof legacyMatch.scale === 'number' && Math.abs(legacyMatch.scale - 1.0) > 0.01);

  if (!isLegacyCustomized) return null;

  const coords = resolveCanvasCoordinates(legacyMatch);
  const inferred: Partial<CharacterStagingConfig> = {
    x: coords.x,
    y: coords.y,
    scale: clampStageScale(legacyMatch.scale ?? 1.0),
    flipped: Boolean(legacyMatch.flipped),
  };
  if (legacyMatch.outfitId) inferred.outfitId = legacyMatch.outfitId;
  return inferred;
}

/**
 * Exact 4-step unified staging resolver shared between Scene Editor and StoryPlay:
 * 1. Load character global default positioning.
 * 2. Check whether the active scene defines an explicit override for this character.
 * 3. Merge ONLY explicitly overridden fields so unspecified fields still inherit global defaults.
 * 4. Return resolved coordinates + override metadata for visual indicators & rendering.
 */
export function resolveCharacterStaging(params: {
  characterId: string;
  characterName?: string;
  authoritativeScene?: SceneConfig | null;
  allCharacters: CharacterAsset[];
  activeBook?: BookRecord | null;
}): ResolvedCharacterStaging {
  const { characterId, characterName, authoritativeScene, allCharacters, activeBook } = params;

  // Step 1: Load Global Default
  const globalDefault = getCharacterGlobalDefaultStaging(
    characterId,
    characterName,
    allCharacters,
    activeBook
  );

  // Step 2: Check sparse scene override
  const sparseOverride = getSparseSceneOverrideForCharacter(
    authoritativeScene,
    characterId,
    characterName,
    allCharacters
  );

  if (!sparseOverride) {
    return {
      config: globalDefault,
      hasSceneOverride: false,
      overriddenFields: [],
    };
  }

  // Step 3: Merge only explicitly defined sparse override properties
  const overriddenFields: CharacterStagingField[] = [];
  for (const field of POSITION_FIELDS) {
    if (sparseOverride[field] !== undefined) {
      overriddenFields.push(field);
    }
  }

  const merged: CharacterStagingConfig = {
    x:
      typeof sparseOverride.x === 'number'
        ? clampStageCoordinate(sparseOverride.x)
        : globalDefault.x,
    y:
      typeof sparseOverride.y === 'number'
        ? clampStageCoordinate(sparseOverride.y)
        : globalDefault.y,
    scale:
      typeof sparseOverride.scale === 'number'
        ? clampStageScale(sparseOverride.scale)
        : globalDefault.scale,
    flipped:
      typeof sparseOverride.flipped === 'boolean'
        ? sparseOverride.flipped
        : globalDefault.flipped,
    expression: sparseOverride.expression ?? globalDefault.expression,
    outfitId:
      sparseOverride.outfitId !== undefined ? sparseOverride.outfitId : globalDefault.outfitId,
    updatedAt: Math.max(globalDefault.updatedAt || 0, authoritativeScene?.updatedAt || 0),
  };

  // Step 4: Return unified resolved configuration
  return {
    config: merged,
    hasSceneOverride: overriddenFields.length > 0,
    overriddenFields,
  };
}

/**
 * Converts a resolved CharacterStagingConfig into a concrete v2 SceneCharacterPlacement
 * ready for StageRenderer / getCharacterStageLayout.
 */
export function stagingConfigToPlacement(
  base: Partial<SceneCharacterPlacement> & { characterId: string },
  resolved: CharacterStagingConfig
): SceneCharacterPlacement {
  return {
    characterId: base.characterId,
    characterName: base.characterName,
    expression: base.expression || resolved.expression || 'neutral',
    outfitId: resolved.outfitId ?? base.outfitId,
    position: 'custom',
    x: resolved.x,
    y: resolved.y,
    coordinateVersion: 2,
    scale: resolved.scale,
    flipped: resolved.flipped,
    isSpeaking: Boolean(base.isSpeaking),
  };
}

/**
 * Resolves the final staged characters array for StoryPlay using the EXACT same
 * Global Default + Sparse Scene Override pipeline as Scene Editor.
 */
export function resolveStagePlacementsForPlay(params: {
  turnCharacters: SceneCharacterPlacement[];
  authoritativeScene: SceneConfig | null;
  allCharacters: CharacterAsset[];
  activeBook?: BookRecord | null;
  storyUpdatedAt?: number;
  activeSpeaker?: string;
  explicitSceneMatch?: boolean;
  allowSceneRosterFallback?: boolean;
}): SceneCharacterPlacement[] {
  const {
    turnCharacters,
    authoritativeScene,
    allCharacters,
    activeBook,
    storyUpdatedAt,
    activeSpeaker,
    explicitSceneMatch = false,
    allowSceneRosterFallback = true,
  } = params;

  const resolveSpeakingState = (
    placement: Pick<SceneCharacterPlacement, 'characterId' | 'characterName'>,
    fallbackSpeaking?: boolean
  ): boolean => {
    if (activeSpeaker && activeSpeaker.trim()) {
      const charObj = resolveCharacterAsset(
        placement.characterId,
        placement.characterName,
        allCharacters
      );
      const speakerLower = activeSpeaker.toLowerCase().trim();
      const charNameLower = (charObj?.name || placement.characterName || placement.characterId)
        .toLowerCase()
        .trim();
      if (
        charNameLower === speakerLower ||
        placement.characterId.toLowerCase().trim() === speakerLower ||
        (speakerLower.length > 2 && charNameLower.includes(speakerLower))
      ) {
        return true;
      }
      return false;
    }
    return Boolean(fallbackSpeaking);
  };

  const scenePlacements = authoritativeScene?.characters || [];
  const hasEditedSceneAfterStory =
    Boolean(authoritativeScene?.bookId) &&
    (authoritativeScene?.updatedAt || 0) > (storyUpdatedAt || 0);
  const hasTurnRoster = Array.isArray(turnCharacters) && turnCharacters.length > 0;
  const sceneIsNewerThanStory =
    allowSceneRosterFallback &&
    Boolean(authoritativeScene) &&
    (!hasTurnRoster || hasEditedSceneAfterStory);

  // If entering StoryPlay with an empty turn roster (or when roster fallback is enabled for a newly edited scene),
  // adopt that scene's roster & layer ordering, while STILL honoring any matching live turn expression when available.
  if (sceneIsNewerThanStory && authoritativeScene && scenePlacements.length > 0) {
    const turnExprByKey = new Map<string, string>();
    for (const tc of turnCharacters || []) {
      const k = getCanonicalStagingKey(tc.characterId, tc.characterName, allCharacters);
      if (k && tc.expression) {
        turnExprByKey.set(k, tc.expression);
      }
    }

    return scenePlacements.map((sp) => {
      const charObj = resolveCharacterAsset(sp.characterId, sp.characterName, allCharacters);
      const key = getCanonicalStagingKey(sp.characterId, sp.characterName, allCharacters);
      const resolved = resolveCharacterStaging({
        characterId: sp.characterId,
        characterName: sp.characterName || charObj?.name,
        authoritativeScene,
        allCharacters,
        activeBook,
      });

      const liveTurnExpr = key ? turnExprByKey.get(key) : undefined;
      const finalExpression =
        (hasTurnRoster ? liveTurnExpr : undefined) ||
        resolved.config.expression ||
        sp.expression ||
        'neutral';
      return {
        characterId: sp.characterId,
        characterName: sp.characterName || charObj?.name,
        expression: finalExpression,
        outfitId: resolved.config.outfitId ?? sp.outfitId,
        position: 'custom',
        x: resolved.config.x,
        y: resolved.config.y,
        coordinateVersion: 2,
        scale: resolved.config.scale,
        flipped: resolved.config.flipped,
        isSpeaking: activeSpeaker
          ? resolveSpeakingState(sp, sp.isSpeaking)
          : Boolean(sp.isSpeaking),
      };
    });
  }

  // Build scene layer index lookup so character front/back layer order persists across AI turns
  const sceneOrderByKey = new Map<string, { placement: SceneCharacterPlacement; layerIndex: number }>();
  scenePlacements.forEach((sp, idx) => {
    const key = getCanonicalStagingKey(sp.characterId, sp.characterName, allCharacters);
    if (key && !sceneOrderByKey.has(key)) {
      sceneOrderByKey.set(key, { placement: sp, layerIndex: idx });
    }
  });

  const mergedWithOrder = (turnCharacters || []).map((tc, originalIdx) => {
    const charObj = resolveCharacterAsset(tc.characterId, tc.characterName, allCharacters);
    const key = getCanonicalStagingKey(tc.characterId, tc.characterName, allCharacters);
    const sceneMatch = key ? sceneOrderByKey.get(key) : undefined;

    const resolved = resolveCharacterStaging({
      characterId: tc.characterId,
      characterName: tc.characterName || charObj?.name,
      authoritativeScene,
      allCharacters,
      activeBook,
    });

    const sparseOverride = getSparseSceneOverrideForCharacter(
      authoritativeScene,
      tc.characterId,
      tc.characterName,
      allCharacters
    );

    // Preserve dynamic AI / StoryPlay beat expression first; only fall back to static scene defaults if absent
    const finalExpression =
      tc.expression ||
      sparseOverride?.expression ||
      resolved.config.expression ||
      charObj?.defaultExpression ||
      'neutral';

    return {
      originalIdx,
      layerOrder: sceneMatch ? sceneMatch.layerIndex : 1000 + originalIdx,
      placement: {
        characterId: tc.characterId,
        characterName: tc.characterName || sceneMatch?.placement.characterName || charObj?.name,
        expression: finalExpression,
        outfitId: tc.outfitId ?? resolved.config.outfitId,
        position: 'custom' as const,
        x: resolved.config.x,
        y: resolved.config.y,
        coordinateVersion: 2,
        scale: resolved.config.scale,
        flipped: resolved.config.flipped,
        isSpeaking: resolveSpeakingState(tc, tc.isSpeaking ?? sceneMatch?.placement.isSpeaking),
      },
    };
  });

  mergedWithOrder.sort((a, b) => a.layerOrder - b.layerOrder);
  return mergedWithOrder.map((item) => item.placement);
}

/**
 * Saves an update to a character's Global Default Staging Configuration on the active book
 * (and on the CharacterAsset fallback). Strictly does NOT touch any scene's `characterOverrides`.
 */
export async function persistGlobalCharacterStagingDefault(
  characterId: string,
  patch: Partial<CharacterStagingConfig>,
  activeBook: BookRecord | null | undefined,
  allCharacters: CharacterAsset[],
  repo: IAssetRepository = assetRepository
): Promise<{
  updatedBook: BookRecord | null;
  updatedCharacter: CharacterAsset | null;
  resolvedDefault: CharacterStagingConfig;
}> {
  const now = Date.now();
  const charDef = resolveCharacterAsset(characterId, undefined, allCharacters);
  const canonicalKey = getCanonicalStagingKey(characterId, charDef?.name, allCharacters);
  const currentGlobal = getCharacterGlobalDefaultStaging(
    characterId,
    charDef?.name,
    allCharacters,
    activeBook
  );

  const nextDefault: CharacterStagingConfig = {
    x:
      typeof patch.x === 'number'
        ? clampStageCoordinate(patch.x)
        : currentGlobal.x,
    y:
      typeof patch.y === 'number'
        ? clampStageCoordinate(patch.y)
        : currentGlobal.y,
    scale:
      typeof patch.scale === 'number'
        ? clampStageScale(patch.scale)
        : currentGlobal.scale,
    flipped:
      typeof patch.flipped === 'boolean' ? patch.flipped : currentGlobal.flipped,
    expression:
      patch.expression !== undefined ? patch.expression : currentGlobal.expression,
    outfitId:
      patch.outfitId !== undefined ? patch.outfitId : currentGlobal.outfitId,
    updatedAt: now,
  };

  let updatedCharacter: CharacterAsset | null = null;
  if (charDef) {
    const freshChar = (await repo.getCharacter(charDef.id)) || charDef;
    updatedCharacter = {
      ...freshChar,
      defaultStaging: nextDefault,
      defaultScale: nextDefault.scale,
      defaultExpression: nextDefault.expression || freshChar.defaultExpression,
      updatedAt: now,
    };
    await repo.saveCharacter(updatedCharacter);
  }

  let updatedBook: BookRecord | null = null;
  if (activeBook) {
    const latestBook = (await repo.getBook(activeBook.id)) || activeBook;
    const nextDefaults: Record<string, CharacterStagingConfig> = {
      ...(latestBook.characterStagingDefaults || {}),
      [canonicalKey]: nextDefault,
    };

    updatedBook = {
      ...latestBook,
      characterStagingDefaults: nextDefaults,
      stagingMigrationVersion: Math.max(latestBook.stagingMigrationVersion || 0, 2),
      updatedAt: now,
    };
    await repo.saveBook(updatedBook);
  }

  return { updatedBook, updatedCharacter, resolvedDefault: nextDefault };
}

/**
 * Resets a character's Global Default Staging back to the engine's canonical right-side
 * baseline (right X=78%, Y=61%, scale=1.0, unflipped). Leaves scene overrides intact.
 */
export async function resetGlobalCharacterStagingDefault(
  characterId: string,
  activeBook: BookRecord | null | undefined,
  allCharacters: CharacterAsset[],
  repo: IAssetRepository = assetRepository
) {
  const charDef = resolveCharacterAsset(characterId, undefined, allCharacters);
  return persistGlobalCharacterStagingDefault(
    characterId,
    {
      x: DEFAULT_CHARACTER_X,
      y: DEFAULT_CHARACTER_Y,
      scale: DEFAULT_CHARACTER_SCALE,
      flipped: false,
      expression: charDef?.defaultExpression || 'neutral',
      outfitId: undefined,
    },
    activeBook,
    allCharacters,
    repo
  );
}

/**
 * Saves ONLY the explicitly modified sparse override fields for a character in a specific scene.
 * Unspecified fields stay absent from `scene.characterOverrides[canonicalKey]` so they continue
 * to inherit dynamically from the character's Global Default.
 * Strictly never modifies Global Defaults.
 */
export async function persistSceneCharacterOverride(
  scene: SceneConfig,
  characterId: string,
  sparsePatch: Partial<CharacterStagingConfig>,
  activeBook: BookRecord | null | undefined,
  allCharacters: CharacterAsset[],
  repo: IAssetRepository = assetRepository
): Promise<{
  savedScene: SceneConfig;
  updatedBook: BookRecord | null;
}> {
  const now = Date.now();
  const canonicalKey = getCanonicalStagingKey(characterId, undefined, allCharacters);

  // Preserve existing sparse overrides unless already absent
  const existingOverrides: Record<string, Partial<CharacterStagingConfig>> = {
    ...(scene.characterOverrides || {}),
  };
  const prevSparse =
    existingOverrides[canonicalKey] ||
    getSparseSceneOverrideForCharacter(scene, characterId, undefined, allCharacters) ||
    {};

  const nextSparse: Partial<CharacterStagingConfig> = { ...prevSparse };
  if (typeof sparsePatch.x === 'number') nextSparse.x = clampStageCoordinate(sparsePatch.x);
  if (typeof sparsePatch.y === 'number') nextSparse.y = clampStageCoordinate(sparsePatch.y);
  if (typeof sparsePatch.scale === 'number') {
    nextSparse.scale = clampStageScale(sparsePatch.scale);
  }
  if (typeof sparsePatch.flipped === 'boolean') nextSparse.flipped = sparsePatch.flipped;
  if (typeof sparsePatch.expression === 'string' && sparsePatch.expression) {
    nextSparse.expression = sparsePatch.expression;
  }
  if ('outfitId' in sparsePatch) {
    if (sparsePatch.outfitId) nextSparse.outfitId = sparsePatch.outfitId;
    else delete nextSparse.outfitId;
  }

  existingOverrides[canonicalKey] = nextSparse;

  // Build updated character placement list using resolved global + new sparse override
  const sceneWithNewOverrides: SceneConfig = {
    ...scene,
    characterOverrides: existingOverrides,
  };

  const resolvedAfter = resolveCharacterStaging({
    characterId,
    authoritativeScene: sceneWithNewOverrides,
    allCharacters,
    activeBook,
  }).config;

  const hasCharInRoster = (scene.characters || []).some(
    (c) => getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) === canonicalKey
  );

  const nextCharacters: SceneCharacterPlacement[] = hasCharInRoster
    ? (scene.characters || []).map((c) => {
        if (getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) !== canonicalKey) {
          return { ...c };
        }
        return stagingConfigToPlacement({ ...c }, resolvedAfter);
      })
    : [
        ...(scene.characters || []).map((c) => ({ ...c })),
        stagingConfigToPlacement({ characterId }, resolvedAfter),
      ];

  const draft: SceneConfig = {
    ...sceneWithNewOverrides,
    characters: nextCharacters,
    updatedAt: now,
  };

  return persistSceneForBook(draft, activeBook, repo);
}

/**
 * Removes a single character's override from a scene so that character immediately
 * reverts to their Global Default Staging Configuration.
 */
export async function revertSceneCharacterToDefault(
  scene: SceneConfig,
  characterId: string,
  activeBook: BookRecord | null | undefined,
  allCharacters: CharacterAsset[],
  repo: IAssetRepository = assetRepository
): Promise<{
  savedScene: SceneConfig;
  updatedBook: BookRecord | null;
}> {
  const canonicalKey = getCanonicalStagingKey(characterId, undefined, allCharacters);
  const nextOverrides: Record<string, Partial<CharacterStagingConfig>> = {
    ...(scene.characterOverrides || {}),
  };
  delete nextOverrides[canonicalKey];
  delete nextOverrides[characterId];

  const globalDefault = getCharacterGlobalDefaultStaging(
    characterId,
    undefined,
    allCharacters,
    activeBook
  );

  const nextCharacters = (scene.characters || []).map((c) => {
    if (getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) !== canonicalKey) {
      return { ...c };
    }
    return stagingConfigToPlacement({ ...c }, globalDefault);
  });

  const draft: SceneConfig = {
    ...scene,
    characterOverrides: nextOverrides,
    characters: nextCharacters,
    updatedAt: Date.now(),
  };

  return persistSceneForBook(draft, activeBook, repo);
}

/**
 * Removes ALL scene-specific character overrides from a scene so every character in
 * that scene reverts to their Global Default positioning.
 */
export async function clearAllSceneOverrides(
  scene: SceneConfig,
  activeBook: BookRecord | null | undefined,
  allCharacters: CharacterAsset[],
  repo: IAssetRepository = assetRepository
): Promise<{
  savedScene: SceneConfig;
  updatedBook: BookRecord | null;
}> {
  const nextCharacters = (scene.characters || []).map((c) => {
    const globalDefault = getCharacterGlobalDefaultStaging(
      c.characterId,
      c.characterName,
      allCharacters,
      activeBook
    );
    return stagingConfigToPlacement({ ...c }, globalDefault);
  });

  const draft: SceneConfig = {
    ...scene,
    characterOverrides: {},
    characters: nextCharacters,
    updatedAt: Date.now(),
  };

  return persistSceneForBook(draft, activeBook, repo);
}

/**
 * Safe, idempotent migration for pre-v2 staging data:
 * - Never overwrites existing v2 books (`stagingMigrationVersion >= 2`).
 * - Never resets sprites, expressions, outfits, or age appearances.
 * - Converts legacy presets/custom positions safely into unified center coordinates.
 * - Populates `book.characterStagingDefaults` from existing customized placements while
 *   preserving distinct scene-specific differences as sparse `scene.characterOverrides`.
 */
export async function migrateLegacyStagingData(
  repo: IAssetRepository = assetRepository
): Promise<{ migratedBooks: number; migratedScenes: number }> {
  const [books, allCharacters, allScenes] = await Promise.all([
    repo.getBooks(),
    repo.getCharacters(),
    repo.getScenes(),
  ]);

  let migratedBooks = 0;
  let migratedScenes = 0;

  for (const book of books) {
    if ((book.stagingMigrationVersion || 0) >= 2) {
      continue;
    }

    const bookScenes = filterScenesForBook(allScenes, book).filter(
      (s) => s.bookId === book.id || (!s.bookId && !STARTER_SCENE_IDS.has(s.id))
    );

    const nextBookDefaults: Record<string, CharacterStagingConfig> = {
      ...(book.characterStagingDefaults || {}),
    };

    // Collect legacy observations per canonical character across this book's user-edited scenes
    const observationsByChar = new Map<
      string,
      Array<{
        scene: SceneConfig;
        placementIndex: number;
        resolved: CharacterStagingConfig;
        wasExplicitlyCustom: boolean;
      }>
    >();

    for (const scene of bookScenes) {
      (scene.characters || []).forEach((placement, idx) => {
        const key = getCanonicalStagingKey(
          placement.characterId,
          placement.characterName,
          allCharacters
        );
        const coords = resolveCanvasCoordinates(placement);
        const resolved: CharacterStagingConfig = {
          x: coords.x,
          y: coords.y,
          scale: clampStageScale(placement.scale ?? 1.0),
          flipped: Boolean(placement.flipped),
          expression: placement.expression || 'neutral',
          outfitId: placement.outfitId,
          updatedAt: scene.updatedAt || Date.now(),
        };
        const wasExplicitlyCustom =
          placement.position === 'custom' ||
          typeof placement.customX === 'number' ||
          typeof placement.customY === 'number' ||
          typeof placement.x === 'number' ||
          typeof placement.y === 'number' ||
          Boolean(placement.flipped) ||
          (typeof placement.scale === 'number' && Math.abs(placement.scale - 1.0) > 0.01);

        const list = observationsByChar.get(key) || [];
        list.push({ scene, placementIndex: idx, resolved, wasExplicitlyCustom });
        observationsByChar.set(key, list);
      });
    }

    // Choose deterministic global default per observed character if none is set yet
    for (const [charKey, obsList] of observationsByChar.entries()) {
      if (!nextBookDefaults[charKey]) {
        const customObs = obsList.filter((o) => o.wasExplicitlyCustom);
        const pool = customObs.length > 0 ? customObs : obsList;
        // Sort most recently updated scene first so latest user work becomes global baseline
        const sorted = [...pool].sort(
          (a, b) => (b.scene.updatedAt || 0) - (a.scene.updatedAt || 0)
        );
        if (sorted[0]) {
          nextBookDefaults[charKey] = {
            ...sorted[0].resolved,
          };
        }
      }
    }

    // Normalize legacy scenes safely: convert placements to v2 center coordinates AND
    // record sparse overrides wherever a scene differs from the book's global default.
    for (const scene of bookScenes) {
      let sceneModified = false;
      const nextOverrides: Record<string, Partial<CharacterStagingConfig>> = {
        ...(scene.characterOverrides || {}),
      };

      const nextPlacements = (scene.characters || []).map((placement) => {
        const charKey = getCanonicalStagingKey(
          placement.characterId,
          placement.characterName,
          allCharacters
        );
        const globalDef = nextBookDefaults[charKey];
        const coords = resolveCanvasCoordinates(placement);
        const scale = clampStageScale(placement.scale ?? 1.0);
        const flipped = Boolean(placement.flipped);

        if (globalDef && scene.characterOverrides === undefined) {
          const diff: Partial<CharacterStagingConfig> = {};
          if (Math.abs(coords.x - globalDef.x) > 0.2) diff.x = coords.x;
          if (Math.abs(coords.y - globalDef.y) > 0.2) diff.y = coords.y;
          if (Math.abs(scale - globalDef.scale) > 0.01) diff.scale = scale;
          if (flipped !== globalDef.flipped) diff.flipped = flipped;
          if (placement.outfitId !== globalDef.outfitId && placement.outfitId) {
            diff.outfitId = placement.outfitId;
          }
          if (Object.keys(diff).length > 0) {
            nextOverrides[charKey] = diff;
          }
        }

        if (placement.coordinateVersion !== 2) {
          sceneModified = true;
        }

        return {
          ...placement,
          position: 'custom' as const,
          x: coords.x,
          y: coords.y,
          coordinateVersion: 2,
          scale,
          flipped,
        };
      });

      if (scene.characterOverrides === undefined || sceneModified) {
        await repo.saveScene({
          ...scene,
          characters: nextPlacements,
          characterOverrides: nextOverrides,
        });
        migratedScenes++;
      }
    }

    await repo.saveBook({
      ...book,
      characterStagingDefaults: nextBookDefaults,
      stagingMigrationVersion: 2,
    });
    migratedBooks++;
  }

  return { migratedBooks, migratedScenes };
}
