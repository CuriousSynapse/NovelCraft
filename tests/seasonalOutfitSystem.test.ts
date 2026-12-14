import assert from 'node:assert/strict';
import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  StorySeason,
} from '../src/types/vn';
import {
  classifyLocationIndoorOutdoor,
  deriveSeasonFromDate,
  resolveBookSeason,
  resolveSeasonalOutfitAndOuterwear,
} from '../src/services/seasonalOutfitService';
import {
  buildUpdatedBookAgeStateFromOutfitDecision,
  detectSceneOutfitContext,
  evaluateCharacterOutfitForScene,
} from '../src/services/characterOutfitService';
import {
  deserializeCharacterFromImport,
  isBlobReferencedByCharacter,
  resolveCharacterSpriteForStage,
  serializeCharacterForExport,
  updateCharacterSeasonalOutfitConfig,
} from '../src/services/characterAgeService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';
import type { IAssetRepository } from '../src/services/storage/assetRepository';

function createInMemoryRepo(): IAssetRepository {
  const blobs = new Map<string, Blob>();
  const chars = new Map<string, CharacterAsset>();
  return {
    saveBlob: async (id: string, blob: Blob) => {
      blobs.set(id, blob);
    },
    getBlob: async (id: string) => blobs.get(id) ?? null,
    deleteBlob: async (id: string) => {
      blobs.delete(id);
    },
    getCharacter: async (id: string) => chars.get(id) ?? null,
    getCharacters: async () => Array.from(chars.values()),
    saveCharacter: async (char: CharacterAsset) => {
      chars.set(char.id, char);
    },
  } as unknown as IAssetRepository;
}

function makeBook(date: string, overrides?: Partial<BookRecord>): BookRecord {
  const now = Date.now();
  return {
    id: 'book_seasonal_test',
    title: 'Year 1 at Hogwarts',
    description: '',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    activeStoryId: 'story_seasonal_test',
    characterIds: [],
    lastPlayedAt: now,
    createdAt: now,
    updatedAt: now,
    timeEngine: {
      bookId: 'book_seasonal_test',
      currentDate: date,
      currentWeekday: 'Thursday',
      currentTime: '14:30',
      timeOfDay: 'afternoon',
      timelineStatus: 'confirmed',
      lastUpdatedBy: 'user',
      timelineHistory: [],
    },
    ...overrides,
  };
}

function makeCharacter(params: {
  id: string;
  name: string;
  outfits?: Record<string, { name: string; category?: any; contextTags?: string[]; seasons?: StorySeason[] }>;
  seasonOutfitIds?: Partial<Record<StorySeason, string>>;
  hasJacket?: boolean;
  hasScarf?: boolean;
}): CharacterAsset {
  const now = Date.now();
  const builtOutfits: Record<string, any> = {};
  for (const [oid, meta] of Object.entries(params.outfits || {})) {
    builtOutfits[oid] = {
      id: oid,
      name: meta.name,
      category: meta.category || 'school_uniform',
      contextTags: meta.contextTags || [],
      seasons: meta.seasons,
      expressions: {
        neutral: {
          expression: 'neutral',
          label: 'Neutral',
          blobId: `blob_${params.id}_${oid}_neutral`,
          mimeType: 'image/png',
          updatedAt: now,
        },
      },
      defaultExpression: 'neutral',
      updatedAt: now,
    };
  }

  const seasonalConfig =
    params.seasonOutfitIds || params.hasJacket || params.hasScarf
      ? {
          ...(params.seasonOutfitIds ? { seasonOutfitIds: params.seasonOutfitIds } : {}),
          ...(params.hasJacket || params.hasScarf
            ? {
                winterOuterwear: {
                  ...(params.hasJacket
                    ? {
                        jacket: {
                          blobId: `blob_${params.id}_winter_jacket`,
                          label: 'Winter Jacket',
                          mimeType: 'image/png',
                          updatedAt: now,
                        },
                      }
                    : {}),
                  ...(params.hasScarf
                    ? {
                        scarf: {
                          blobId: `blob_${params.id}_winter_scarf`,
                          label: 'Winter Scarf',
                          mimeType: 'image/png',
                          updatedAt: now,
                        },
                      }
                    : {}),
                },
              }
            : {}),
        }
      : undefined;

  return {
    id: params.id,
    name: params.name,
    defaultScale: 1,
    defaultPosition: 'center',
    defaultExpression: 'neutral',
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: `blob_${params.id}_base_neutral`,
        mimeType: 'image/png',
        updatedAt: now,
      },
    },
    currentAge: 11,
    currentAppearanceAge: 11,
    ageAppearances: {
      '11': {
        age: 11,
        label: 'Year 1',
        expressions: {
          neutral: {
            expression: 'neutral',
            label: 'Neutral',
            blobId: `blob_${params.id}_age11_default_neutral`,
            mimeType: 'image/png',
            updatedAt: now,
          },
        },
        defaultExpression: 'neutral',
        outfits: Object.keys(builtOutfits).length > 0 ? builtOutfits : undefined,
        seasonalOutfitConfig: seasonalConfig,
        defaultVariantId: 'default',
        variants: {
          default: {
            id: 'default',
            name: 'Default (Age 11)',
            expressions: {
              neutral: {
                expression: 'neutral',
                label: 'Neutral',
                blobId: `blob_${params.id}_age11_default_neutral`,
                mimeType: 'image/png',
                updatedAt: now,
              },
            },
            defaultExpression: 'neutral',
            outfits: Object.keys(builtOutfits).length > 0 ? builtOutfits : undefined,
            seasonalOutfitConfig: seasonalConfig,
            createdAt: now,
            updatedAt: now,
          },
        },
        createdAt: now,
        updatedAt: now,
      },
    },
    updatedAt: now,
  };
}

function makeBg(id: string, name: string, overrides?: Partial<BackgroundAsset>): BackgroundAsset {
  const now = Date.now();
  return {
    id,
    name,
    blobId: `bg_${id}`,
    mimeType: 'image/png',
    fileSize: 1024,
    width: 1920,
    height: 1080,
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    tags: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function runTests() {
  console.log('Running Seasonal Outfit System test suite...');

  // 0. Season derivation from Time Engine dates
  assert.equal(deriveSeasonFromDate('1991-03-21').season, 'spring');
  assert.equal(deriveSeasonFromDate('1991-05-30').season, 'spring');
  assert.equal(deriveSeasonFromDate('1991-06-15').season, 'summer');
  assert.equal(deriveSeasonFromDate('1991-08-29').season, 'summer');
  assert.equal(deriveSeasonFromDate('1991-09-01').season, 'autumn');
  assert.equal(deriveSeasonFromDate('1991-11-18').season, 'autumn');
  assert.equal(deriveSeasonFromDate('1991-12-14').season, 'winter');
  assert.equal(deriveSeasonFromDate('1992-01-08').season, 'winter');
  assert.equal(deriveSeasonFromDate('1992-02-22').season, 'winter');

  // Indoor / outdoor classification checks (strictly physical location metadata)
  const bgBlackLake = makeBg('black_lake_shore', 'Black Lake Shore', {
    category: 'Hogwarts – Grounds',
  });
  const bgHogwartsGrounds = makeBg('hogwarts_grounds', 'Hogwarts Grounds');
  const bgHogsmeadeStreet = makeBg('hogsmeade_street', 'Hogsmeade Village Street');
  const bgGreatHall = makeBg('great_hall', 'Great Hall');
  const bgSlytherinCommonRoom = makeBg('slytherin_common_room', 'Slytherin Common Room');
  const bgThreeBroomsticks = makeBg('three_broomsticks', 'Hogsmeade – Three Broomsticks');
  const bgPotionsClass = makeBg('potions_classroom', 'Potions Classroom');
  const bgOutsideGreatHall = makeBg('outside_great_hall', 'Outside the Great Hall');

  assert.equal(classifyLocationIndoorOutdoor({ background: bgBlackLake }).environment, 'outdoor');
  assert.equal(classifyLocationIndoorOutdoor({ background: bgHogwartsGrounds }).environment, 'outdoor');
  assert.equal(classifyLocationIndoorOutdoor({ background: bgHogsmeadeStreet }).environment, 'outdoor');
  assert.equal(classifyLocationIndoorOutdoor({ background: bgOutsideGreatHall }).environment, 'outdoor');
  assert.equal(classifyLocationIndoorOutdoor({ background: bgGreatHall }).environment, 'indoor');
  assert.equal(classifyLocationIndoorOutdoor({ background: bgSlytherinCommonRoom }).environment, 'indoor');
  assert.equal(classifyLocationIndoorOutdoor({ background: bgThreeBroomsticks }).environment, 'indoor');
  assert.equal(classifyLocationIndoorOutdoor({ background: bgPotionsClass }).environment, 'indoor');

  const harryFull = makeCharacter({
    id: 'harry',
    name: 'Harry Potter',
    outfits: {
      spring_robes: { name: 'Spring Uniform', seasons: ['spring'] },
      summer_casual: { name: 'Summer Casual', category: 'casual', seasons: ['summer'] },
      autumn_robes: { name: 'Autumn Sweater Robes', seasons: ['autumn'] },
      winter_robes: { name: 'Winter Wool Robes', seasons: ['winter'] },
      quidditch_gear: {
        name: 'Gryffindor Quidditch Uniform',
        category: 'quidditch_uniform',
        contextTags: ['quidditch', 'quidditch pitch', 'quidditch practice'],
      },
      dress_robes: {
        name: 'Yule Ball Dress Robes',
        category: 'formal',
        contextTags: ['yule ball', 'formal', 'banquet'],
      },
      pyjamas: {
        name: 'Dormitory Pyjamas',
        category: 'sleepwear',
        contextTags: ['sleep', 'bedtime', 'dormitory'],
      },
    },
    hasJacket: true,
    hasScarf: true,
  });

  const dracoJacketOnly = makeCharacter({
    id: 'draco',
    name: 'Draco Malfoy',
    outfits: {
      winter_sweater: { name: 'Slytherin Winter Sweater', seasons: ['winter'] },
    },
    hasJacket: true,
    hasScarf: false,
  });

  const hermioneNoWinter = makeCharacter({
    id: 'hermione',
    name: 'Hermione Granger',
    outfits: {
      spring_cardigan: { name: 'Spring Cardigan', seasons: ['spring'] },
    },
    hasJacket: false,
    hasScarf: false,
  });

  const winterBook = makeBook('1991-12-18');
  const springBook = makeBook('1992-04-12');
  const summerBook = makeBook('1992-07-10');
  const autumnBook = makeBook('1991-10-05');

  // TEST 1: Winter + outdoor location + jacket and scarf uploaded -> both appear layered over outfit
  {
    const seasonInfo = resolveBookSeason({ book: winterBook });
    assert.equal(seasonInfo.season, 'winter');
    const loc = classifyLocationIndoorOutdoor({ background: bgBlackLake });
    const res = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: winterBook,
      season: seasonInfo.season,
      locationEnvironment: loc.environment,
    });
    assert.equal(res.effectiveOutfitId, 'winter_robes');
    assert.equal(res.effectiveSource, 'seasonal');
    assert.equal(res.winterOuterwear.active, true);
    assert.equal(res.winterOuterwear.jacketBlobId, 'blob_harry_winter_jacket');
    assert.equal(res.winterOuterwear.scarfBlobId, 'blob_harry_winter_scarf');
  }

  // TEST 2: Winter + indoor location -> both disappear, normal indoor outfit returns
  {
    const loc = classifyLocationIndoorOutdoor({ background: bgGreatHall });
    const res = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: loc.environment,
    });
    assert.equal(res.effectiveOutfitId, 'winter_robes');
    assert.equal(res.winterOuterwear.active, false);
    assert.equal(res.winterOuterwear.jacketBlobId, null);
    assert.equal(res.winterOuterwear.scarfBlobId, null);
  }

  // TEST 3: Winter + outdoor + jacket only -> jacket appears, no scarf
  {
    const res = resolveSeasonalOutfitAndOuterwear({
      character: dracoJacketOnly,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'outdoor',
    });
    assert.equal(res.effectiveOutfitId, 'winter_sweater');
    assert.equal(res.winterOuterwear.active, true);
    assert.equal(res.winterOuterwear.jacketBlobId, 'blob_draco_winter_jacket');
    assert.equal(res.winterOuterwear.scarfBlobId, null);
  }

  // TEST 4: Winter + outdoor + no winter assets -> default outfit remains, no invented assets
  {
    const res = resolveSeasonalOutfitAndOuterwear({
      character: hermioneNoWinter,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'outdoor',
    });
    assert.equal(res.effectiveOutfitId, undefined);
    assert.equal(res.effectiveSource, 'default');
    assert.equal(res.usedDefaultFallback, true);
    assert.equal(res.winterOuterwear.active, false);
    assert.equal(res.winterOuterwear.jacketBlobId, null);
    assert.equal(res.winterOuterwear.scarfBlobId, null);
    const sprite = resolveCharacterSpriteForStage(hermioneNoWinter, 'neutral', undefined, {
      book: winterBook,
    });
    assert.equal(sprite.status, 'resolved');
    assert.equal(sprite.imageBlobId, 'blob_hermione_age11_default_neutral');
  }

  // TEST 5: Spring + indoor and outdoor -> same spring outfit in both, no winter outerwear
  {
    const indoor = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: springBook,
      season: resolveBookSeason({ book: springBook }).season,
      locationEnvironment: 'indoor',
    });
    const outdoor = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: springBook,
      season: resolveBookSeason({ book: springBook }).season,
      locationEnvironment: 'outdoor',
    });
    assert.equal(indoor.effectiveOutfitId, 'spring_robes');
    assert.equal(outdoor.effectiveOutfitId, 'spring_robes');
    assert.equal(indoor.winterOuterwear.active, false);
    assert.equal(outdoor.winterOuterwear.active, false);
  }

  // TEST 6: Summer + indoor and outdoor -> same summer outfit in both, no winter outerwear
  {
    const indoor = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: summerBook,
      season: resolveBookSeason({ book: summerBook }).season,
      locationEnvironment: 'indoor',
    });
    const outdoor = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: summerBook,
      season: resolveBookSeason({ book: summerBook }).season,
      locationEnvironment: 'outdoor',
    });
    assert.equal(indoor.effectiveOutfitId, 'summer_casual');
    assert.equal(outdoor.effectiveOutfitId, 'summer_casual');
    assert.equal(indoor.winterOuterwear.active, false);
    assert.equal(outdoor.winterOuterwear.active, false);
  }

  // TEST 7: Autumn + indoor and outdoor -> same autumn outfit in both, no winter outerwear
  {
    const indoor = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: autumnBook,
      season: resolveBookSeason({ book: autumnBook }).season,
      locationEnvironment: 'indoor',
    });
    const outdoor = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: autumnBook,
      season: resolveBookSeason({ book: autumnBook }).season,
      locationEnvironment: 'outdoor',
    });
    assert.equal(indoor.effectiveOutfitId, 'autumn_robes');
    assert.equal(outdoor.effectiveOutfitId, 'autumn_robes');
    assert.equal(indoor.winterOuterwear.active, false);
    assert.equal(outdoor.winterOuterwear.active, false);
  }

  // TEST 8: Changing fictional date across seasons updates the outfit automatically
  {
    const signalsGreatHall = detectSceneOutfitContext({
      backgroundId: bgGreatHall.id,
      locationName: bgGreatHall.name,
      narration: 'They sat in the Great Hall eating toast.',
    });

    // Turn 1 in Spring
    const springDecision = evaluateCharacterOutfitForScene({
      character: harryFull,
      activeBook: springBook,
      sceneSignals: signalsGreatHall,
      background: bgGreatHall,
      locationName: bgGreatHall.name,
    });
    assert.equal(springDecision.resolvedOutfitId, 'spring_robes');
    assert.equal(springDecision.source, 'seasonal');
    assert.equal(springDecision.season, 'spring');

    // Persist Spring decision onto book state, then advance date to Winter
    const bookWithSpringState: BookRecord = {
      ...winterBook,
      characterAgeStates: {
        harry: buildUpdatedBookAgeStateFromOutfitDecision(
          springBook,
          harryFull,
          springDecision,
          'turn_1'
        ),
      },
    };

    // Turn 2 in Winter (must NOT get stuck on spring_robes!)
    const winterDecision = evaluateCharacterOutfitForScene({
      character: harryFull,
      activeBook: bookWithSpringState,
      sceneSignals: signalsGreatHall,
      background: bgGreatHall,
      locationName: bgGreatHall.name,
    });
    assert.equal(winterDecision.resolvedOutfitId, 'winter_robes');
    assert.equal(winterDecision.source, 'seasonal');
    assert.equal(winterDecision.season, 'winter');
    assert.equal(winterDecision.winterOuterwear?.active, false);

    // Live stage re-resolution when date changes without running a new turn
    const liveReResolved = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: bookWithSpringState,
      season: 'winter',
      locationEnvironment: 'outdoor',
      currentOutfitId: 'spring_robes',
      currentOutfitSource: 'seasonal',
    });
    assert.equal(liveReResolved.effectiveOutfitId, 'winter_robes');
    assert.equal(liveReResolved.winterOuterwear.active, true);
  }

  // TEST 9: Moving between indoor and outdoor in winter does NOT overwrite default or underlying outfit
  {
    const defaultBefore = harryFull.ageAppearances!['11'].defaultOutfitId;
    const outdoorStep = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'outdoor',
    });
    assert.equal(outdoorStep.effectiveOutfitId, 'winter_robes');
    assert.equal(outdoorStep.winterOuterwear.active, true);

    const indoorStep = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'indoor',
    });
    assert.equal(indoorStep.effectiveOutfitId, 'winter_robes');
    assert.equal(indoorStep.winterOuterwear.active, false);
    assert.equal(harryFull.ageAppearances!['11'].defaultOutfitId, defaultBefore);
  }

  // TEST 10: Switching between characters uses each character's individual seasonal & winter outerwear assets
  {
    const harryOut = resolveSeasonalOutfitAndOuterwear({
      character: harryFull,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'outdoor',
    });
    const dracoOut = resolveSeasonalOutfitAndOuterwear({
      character: dracoJacketOnly,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'outdoor',
    });
    const hermioneOut = resolveSeasonalOutfitAndOuterwear({
      character: hermioneNoWinter,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'outdoor',
    });
    assert.equal(harryOut.winterOuterwear.jacketBlobId, 'blob_harry_winter_jacket');
    assert.equal(harryOut.winterOuterwear.scarfBlobId, 'blob_harry_winter_scarf');
    assert.equal(dracoOut.winterOuterwear.jacketBlobId, 'blob_draco_winter_jacket');
    assert.equal(dracoOut.winterOuterwear.scarfBlobId, null);
    assert.equal(hermioneOut.winterOuterwear.active, false);
    assert.equal(hermioneOut.effectiveSource, 'default');
  }

  // TEST 11: Existing contextual outfit selection & priority order + dialogue mention isolation
  {
    // 11a. Contextual activity outfit (Quidditch pitch in Winter) takes priority over seasonal outfit
    const bgPitch = makeBg('quidditch_pitch', 'Quidditch Pitch');
    const quidditchSignals = detectSceneOutfitContext({
      backgroundId: bgPitch.id,
      locationName: bgPitch.name,
      narration: 'Harry mounted his Nimbus 2000 for Quidditch practice on the snowy pitch.',
    });
    const quidditchDecision = evaluateCharacterOutfitForScene({
      character: harryFull,
      activeBook: winterBook,
      sceneSignals: quidditchSignals,
      background: bgPitch,
      locationName: bgPitch.name,
    });
    assert.equal(quidditchDecision.resolvedOutfitId, 'quidditch_gear');
    assert.equal(quidditchDecision.source, 'contextual');

    // 11b. Manual override takes highest priority over seasonal outfit
    const bookWithManualOverride: BookRecord = {
      ...winterBook,
      characterAgeStates: {
        harry: {
          characterId: 'harry',
          currentAge: 11,
          currentAppearanceAge: 11,
          activeOutfitId: 'summer_casual',
          outfitState: {
            activeOutfitId: 'summer_casual',
            category: 'casual',
            source: 'manual_override',
            updatedAt: Date.now(),
          },
          updatedAt: Date.now(),
        },
      },
    };
    const greatHallSignals = detectSceneOutfitContext({
      backgroundId: bgGreatHall.id,
      locationName: bgGreatHall.name,
      narration: 'Harry chatted with Ron in the Great Hall.',
    });
    const manualDecision = evaluateCharacterOutfitForScene({
      character: harryFull,
      activeBook: bookWithManualOverride,
      sceneSignals: greatHallSignals,
      background: bgGreatHall,
      locationName: bgGreatHall.name,
    });
    assert.equal(manualDecision.resolvedOutfitId, 'summer_casual');
    assert.equal(manualDecision.source, 'manual_override');

    // 11c. Merely mentioning an outdoor location in dialogue/narration while indoors in winter MUST NOT trigger winter outerwear!
    const mentionOnlySignals = detectSceneOutfitContext({
      backgroundId: bgSlytherinCommonRoom.id,
      locationName: bgSlytherinCommonRoom.name,
      narration:
        'Sitting beside the fire in the Slytherin Common Room, they talked about walking out to the Black Lake and Hogsmeade grounds tomorrow.',
      dialogue: '"It looks freezing outside on the Hogwarts grounds by the Black Lake!"',
    });
    const indoorMentionDecision = evaluateCharacterOutfitForScene({
      character: harryFull,
      activeBook: winterBook,
      sceneSignals: mentionOnlySignals,
      background: bgSlytherinCommonRoom,
      locationName: bgSlytherinCommonRoom.name,
    });
    assert.equal(indoorMentionDecision.locationEnvironment, 'indoor');
    assert.equal(indoorMentionDecision.winterOuterwear?.active, false);
    assert.equal(indoorMentionDecision.winterOuterwear?.jacket, false);
    assert.equal(indoorMentionDecision.winterOuterwear?.scarf, false);
  }

  // TEST 12: Persistence + Export/Import round-trip preserves seasonal assignments & jacket/scarf blobs cleanly
  {
    const repo = createInMemoryRepo();
    const baseBlob = new Blob(['base-sprite'], { type: 'image/png' });
    const winterBlob = new Blob(['winter-outfit-sprite'], { type: 'image/png' });
    const jacketBlob = new Blob(['winter-jacket-overlay'], { type: 'image/png' });
    const scarfBlob = new Blob(['winter-scarf-overlay'], { type: 'image/png' });

    await repo.saveBlob('blob_harry_base_neutral', baseBlob);
    await repo.saveBlob('blob_harry_age11_default_neutral', baseBlob);
    await repo.saveBlob('blob_harry_winter_robes_neutral', winterBlob);

    const savedChar = makeCharacter({
      id: 'harry_export',
      name: 'Harry Export',
      outfits: {
        winter_robes: { name: 'Winter Wool Robes', seasons: ['winter'] },
      },
    });
    // Ensure blobs match saved keys
    savedChar.expressions.neutral.blobId = 'blob_harry_base_neutral';
    savedChar.ageAppearances!['11'].expressions.neutral.blobId = 'blob_harry_age11_default_neutral';
    savedChar.ageAppearances!['11'].variants!.default.expressions.neutral.blobId =
      'blob_harry_age11_default_neutral';
    savedChar.ageAppearances!['11'].outfits!.winter_robes.expressions.neutral.blobId =
      'blob_harry_winter_robes_neutral';
    savedChar.ageAppearances!['11'].variants!.default.outfits!.winter_robes.expressions.neutral.blobId =
      'blob_harry_winter_robes_neutral';
    await repo.saveCharacter(savedChar);

    const updatedWithOuterwear = await updateCharacterSeasonalOutfitConfig(
      savedChar.id,
      {
        age: 11,
        variantId: 'default',
        seasonOutfitUpdates: { winter: 'winter_robes' },
        winterJacketBlob: jacketBlob,
        winterScarfBlob: scarfBlob,
      },
      repo
    );

    const jacketId =
      updatedWithOuterwear.ageAppearances!['11'].variants!.default.seasonalOutfitConfig!
        .winterOuterwear!.jacket!.blobId;
    const scarfId =
      updatedWithOuterwear.ageAppearances!['11'].variants!.default.seasonalOutfitConfig!
        .winterOuterwear!.scarf!.blobId;

    assert.equal(isBlobReferencedByCharacter(updatedWithOuterwear, jacketId), true);
    assert.equal(isBlobReferencedByCharacter(updatedWithOuterwear, scarfId), true);

    const blobToBase64 = async (b: Blob) => {
      const buf = Buffer.from(await b.arrayBuffer());
      return `data:${b.type || 'image/png'};base64,${buf.toString('base64')}`;
    };
    const base64ToBlob = (dataUrl: string) => {
      const [meta, b64] = dataUrl.split(',');
      const mime = meta.match(/data:([^;]+);/)?.[1] || 'image/png';
      return new Blob([Buffer.from(b64, 'base64')], { type: mime });
    };

    const exported = await serializeCharacterForExport(updatedWithOuterwear, repo, blobToBase64);
    assert.ok(exported.ageAppearances?.['11']?.variants?.default?.seasonalOutfitConfig?.winterOuterwear?.jacket?.base64Data);
    assert.ok(exported.ageAppearances?.['11']?.variants?.default?.seasonalOutfitConfig?.winterOuterwear?.scarf?.base64Data);
    assert.deepEqual(
      exported.ageAppearances?.['11']?.variants?.default?.outfits?.winter_robes?.seasons,
      ['winter']
    );

    const importRepo = createInMemoryRepo();
    const restored = await deserializeCharacterFromImport(
      exported,
      'harry_imported',
      Date.now(),
      importRepo,
      base64ToBlob
    );

    const restoredResolved = resolveSeasonalOutfitAndOuterwear({
      character: restored,
      activeBook: winterBook,
      season: 'winter',
      locationEnvironment: 'outdoor',
    });
    assert.equal(restoredResolved.effectiveOutfitId, 'winter_robes');
    assert.equal(restoredResolved.winterOuterwear.active, true);
    assert.ok(restoredResolved.winterOuterwear.jacketBlobId);
    assert.ok(restoredResolved.winterOuterwear.scarfBlobId);
    const restoredJacketBlob = await importRepo.getBlob(restoredResolved.winterOuterwear.jacketBlobId!);
    const restoredScarfBlob = await importRepo.getBlob(restoredResolved.winterOuterwear.scarfBlobId!);
    assert.equal(await restoredJacketBlob?.text(), 'winter-jacket-overlay');
    assert.equal(await restoredScarfBlob?.text(), 'winter-scarf-overlay');
  }

  // TEST 13: Gemini & DeepSeek parity (application owns season + indoor/outdoor + outerwear, never relies on AI mentioning clothing)
  {
    const testBgs = [bgBlackLake, bgGreatHall];
    const testChars = [harryFull];

    const geminiRaw = {
      backgroundId: bgBlackLake.id,
      locationName: bgBlackLake.name,
      characters: [
        {
          characterId: 'harry',
          characterName: 'Harry Potter',
          expression: 'neutral',
          position: 'right',
          isSpeaking: true,
        },
      ],
      narrative: 'A crisp breeze rippled across the dark water of the Black Lake.',
      dialogue: [{ speaker: 'Harry Potter', text: 'Look how still the water is today.', expression: 'neutral' }],
      choices: [],
    };

    const deepSeekSanitized = DeepSeekParser.sanitizeLiveResponse(
      {
        ...geminiRaw,
      },
      testChars,
      null
    );

    const geminiTurn = AiOrchestrator.resolveAndSanitizeTurn(
      geminiRaw,
      testBgs,
      testChars,
      null,
      null,
      winterBook,
      { playerAction: 'Walk beside the Black Lake.' }
    );
    const deepSeekTurn = AiOrchestrator.resolveAndSanitizeTurn(
      deepSeekSanitized,
      testBgs,
      testChars,
      null,
      null,
      winterBook,
      { playerAction: 'Walk beside the Black Lake.' }
    );

    const gDecision = geminiTurn.outfitDecisions?.find((d) => d.characterId === 'harry');
    const dDecision = deepSeekTurn.outfitDecisions?.find((d) => d.characterId === 'harry');

    assert.ok(gDecision && dDecision);
    assert.equal(gDecision.resolvedOutfitId, 'winter_robes');
    assert.equal(dDecision.resolvedOutfitId, 'winter_robes');
    assert.equal(gDecision.source, 'seasonal');
    assert.equal(dDecision.source, 'seasonal');
    assert.equal(gDecision.season, 'winter');
    assert.equal(dDecision.season, 'winter');
    assert.equal(gDecision.locationEnvironment, 'outdoor');
    assert.equal(dDecision.locationEnvironment, 'outdoor');
    assert.deepEqual(gDecision.winterOuterwear, { active: true, jacket: true, scarf: true });
    assert.deepEqual(dDecision.winterOuterwear, { active: true, jacket: true, scarf: true });
  }

  console.log('ALL 13 Seasonal Outfit System test suites passed!');
}

runTests().catch((err) => {
  console.error('Seasonal Outfit System test failed:', err);
  process.exit(1);
});
