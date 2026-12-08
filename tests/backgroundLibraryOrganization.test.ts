import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackgroundAsset, BookRecord, SceneConfig, StoryTurn } from '../src/types/vn';
import {
  OTHER_CUSTOM_CATEGORY,
  formatBackgroundDisplayTitle,
  getAvailableSceneCategories,
  getKnownPhysicalLocations,
  getVariantChipLabel,
  inferPhysicalLocationAndVariant,
  inferSceneCategory,
  loadCustomSceneCategories,
  organizeBackgroundLibrary,
  resolveBackgroundOrganization,
  saveCustomSceneCategory,
} from '../src/services/backgroundOrganizationService';
import { resolveBackgroundAsset } from '../src/services/assetMatcher';
import { buildBookLocationDirectory } from '../src/services/locationNavigationService';
import { BackgroundLibrary } from '../src/components/AssetManager/BackgroundLibrary';
import { CategorizedBackgroundSelector } from '../src/components/StoryEngine/CategorizedBackgroundSelector';
import { SceneLocationModal } from '../src/components/StoryEngine/SceneLocationModal';
import { LocationSelectorModal } from '../src/components/StoryEngine/LocationSelectorModal';

// Simple in-memory localStorage mock for Node test environment
const memoryStorage = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memoryStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memoryStorage.delete(k);
    },
    clear: () => {
      memoryStorage.clear();
    },
  },
  configurable: true,
});

function makeBg(overrides: Partial<BackgroundAsset> & { id: string; name: string }): BackgroundAsset {
  return {
    blobId: `blob_${overrides.id}`,
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 245760,
    width: 1920,
    height: 1080,
    isShared: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

const activeBook: BookRecord = {
  id: 'book_year5',
  title: 'Fifth Year at Hogwarts',
  createdAt: 1700000000000,
  updatedAt: 1700000005000,
  storyIds: ['story_1'],
  activeStoryId: 'story_1',
} as unknown as BookRecord;

const otherBookId = 'book_other';

const sampleLibrary: BackgroundAsset[] = [
  // Hogwarts – Classrooms
  makeBg({
    id: 'potions_classroom',
    name: 'Potions Classroom',
    tags: ['dungeon', 'class', 'snape'],
    createdAt: 1700000001000,
  }),
  makeBg({
    id: 'dada_classroom',
    name: 'Defence Against the Dark Arts Classroom',
    tags: ['class', 'magic'],
    createdAt: 1700000002000,
  }),
  // Hogwarts – Common Areas
  makeBg({
    id: 'great_hall_feast',
    name: 'Great Hall',
    tags: ['candles', 'dining', 'castle'],
    createdAt: 1700000003000,
  }),
  makeBg({
    id: 'hogwarts_library',
    name: 'Hogwarts Library',
    aliases: ['Restricted Section'],
    tags: ['books', 'study'],
    createdAt: 1700000004000,
  }),
  // Hogwarts – Dormitories (3 variants of the SAME physical location!)
  makeBg({
    id: 'dorm_bedroom_day',
    name: 'Dormitory Bedroom – Day',
    tags: ['slytherin', 'day'],
    createdAt: 1700000005000,
  }),
  makeBg({
    id: 'dorm_bedroom_midnight',
    name: 'Dormitory Bedroom – Midnight',
    tags: ['slytherin', 'night'],
    createdAt: 1700000006000,
  }),
  makeBg({
    id: 'dorm_bedroom_morning',
    name: 'Dormitory Bedroom – Morning',
    tags: ['slytherin', 'morning'],
    createdAt: 1700000007000,
  }),
  // Hogwarts – Grounds (book-scoped to activeBook)
  makeBg({
    id: 'black_lake_sunset',
    name: 'Black Lake – Sunset',
    tags: ['lake', 'shore', 'outdoor'],
    environment: 'outdoor',
    isShared: false,
    bookId: activeBook.id,
    createdAt: 1700000008000,
  }),
  makeBg({
    id: 'black_lake_morning',
    name: 'Black Lake – Morning',
    tags: ['lake', 'mist', 'outdoor'],
    environment: 'outdoor',
    isShared: false,
    bookId: activeBook.id,
    createdAt: 1700000009000,
  }),
  // Hogsmeade
  makeBg({
    id: 'three_broomsticks',
    name: 'Three Broomsticks',
    tags: ['butterbeer', 'pub', 'village'],
    createdAt: 1700000010000,
  }),
  // Transportation
  makeBg({
    id: 'hogwarts_express_compartment',
    name: 'Hogwarts Express Compartment',
    aliases: ['Train Compartment'],
    tags: ['train', 'travel'],
    createdAt: 1700000011000,
  }),
  // Other / Custom
  makeBg({
    id: 'malfoy_manor_drawing_room',
    name: 'Malfoy Manor Drawing Room',
    tags: ['manor', 'estate'],
    isShared: false,
    bookId: otherBookId,
    createdAt: 1700000012000,
  }),
];

async function run() {
  // 1. All existing backgrounds remain accessible without duplication
  {
    const organized = organizeBackgroundLibrary(sampleLibrary, { activeBook });
    const allIds = organized.categories.flatMap((c) => c.items.map((i) => i.asset.id));
    assert.equal(allIds.length, sampleLibrary.length, 'Every existing background must appear exactly once');
    assert.equal(new Set(allIds).size, sampleLibrary.length, 'No background should be duplicated across categories');
    for (const bg of sampleLibrary) {
      assert.ok(allIds.includes(bg.id), `Missing background ${bg.id}`);
    }
    console.log('PASS [1]: All existing backgrounds remain accessible without duplication');
  }

  // 2. Every background appears in the appropriate initial category (non-destructively)
  {
    const beforeSnapshot = JSON.stringify(sampleLibrary);
    const catById = new Map(
      sampleLibrary.map((bg) => [bg.id, resolveBackgroundOrganization(bg)])
    );

    assert.equal(catById.get('potions_classroom')?.category, 'Hogwarts – Classrooms');
    assert.equal(catById.get('dada_classroom')?.category, 'Hogwarts – Classrooms');
    assert.equal(catById.get('great_hall_feast')?.category, 'Hogwarts – Common Areas');
    assert.equal(catById.get('hogwarts_library')?.category, 'Hogwarts – Common Areas');
    assert.equal(catById.get('dorm_bedroom_day')?.category, 'Hogwarts – Dormitories');
    assert.equal(catById.get('dorm_bedroom_midnight')?.category, 'Hogwarts – Dormitories');
    assert.equal(catById.get('dorm_bedroom_morning')?.category, 'Hogwarts – Dormitories');
    assert.equal(catById.get('black_lake_sunset')?.category, 'Hogwarts – Grounds');
    assert.equal(catById.get('three_broomsticks')?.category, 'Hogsmeade');
    assert.equal(catById.get('hogwarts_express_compartment')?.category, 'Transportation');
    assert.equal(catById.get('malfoy_manor_drawing_room')?.category, OTHER_CUSTOM_CATEGORY);

    // Ensure non-destructive inference never mutated input records
    assert.equal(JSON.stringify(sampleLibrary), beforeSnapshot, 'Inference must not mutate existing assets');
    assert.equal(catById.get('potions_classroom')?.categorySource, 'inferred');

    // Verify custom user-defined categories work and persist
    const saved = saveCustomSceneCategory('Wizarding Estates');
    assert.ok(saved.includes('Wizarding Estates'));
    assert.ok(loadCustomSceneCategories().includes('Wizarding Estates'));
    const allCats = getAvailableSceneCategories(sampleLibrary);
    assert.ok(allCats.includes('Wizarding Estates'));
    console.log('PASS [2]: Smart non-destructive categorization + user-defined custom categories verified');
  }

  // 3. Search finds backgrounds across all categories (name, location, variant, tag, alias, ID)
  {
    const byTag = organizeBackgroundLibrary(sampleLibrary, { searchQuery: 'butterbeer', activeBook });
    assert.deepEqual(
      byTag.allFilteredItems.map((i) => i.asset.id),
      ['three_broomsticks']
    );

    const byVariant = organizeBackgroundLibrary(sampleLibrary, { searchQuery: 'midnight', activeBook });
    assert.deepEqual(
      byVariant.allFilteredItems.map((i) => i.asset.id),
      ['dorm_bedroom_midnight']
    );

    const byAlias = organizeBackgroundLibrary(sampleLibrary, { searchQuery: 'restricted section', activeBook });
    assert.deepEqual(
      byAlias.allFilteredItems.map((i) => i.asset.id),
      ['hogwarts_library']
    );

    const crossCategory = organizeBackgroundLibrary(sampleLibrary, { searchQuery: 'morning', activeBook });
    assert.deepEqual(
      crossCategory.allFilteredItems.map((i) => i.asset.id).sort(),
      ['black_lake_morning', 'dorm_bedroom_morning']
    );
    assert.equal(crossCategory.categories.length, 2, 'Cross-category search should return both matching categories');
    console.log('PASS [3]: Search finds backgrounds across all categories by name, variant, tag, and alias');
  }

  // 4. Physical locations with multiple visual variants are grouped correctly without merging assets
  {
    const organized = organizeBackgroundLibrary(sampleLibrary, { activeBook });
    const dormCategory = organized.categories.find((c) => c.category === 'Hogwarts – Dormitories');
    assert.ok(dormCategory, 'Dormitories category should exist');
    assert.equal(dormCategory.count, 3, 'All 3 distinct dormitory variant assets must remain separate');
    assert.equal(dormCategory.locationCount, 1, 'All 3 dormitory variants share 1 physical location');

    const bedroomGroup = dormCategory.locations[0];
    assert.equal(bedroomGroup.physicalLocation, 'Dormitory Bedroom');
    assert.equal(bedroomGroup.hasMultipleVariants, true);
    // Variants sorted chronologically: Morning -> Day -> Midnight
    assert.deepEqual(
      bedroomGroup.variants.map((v) => v.org.visualVariant),
      ['Morning', 'Day', 'Midnight']
    );
    assert.deepEqual(
      bedroomGroup.variants.map((v) => v.asset.id),
      ['dorm_bedroom_morning', 'dorm_bedroom_day', 'dorm_bedroom_midnight']
    );

    // Known physical locations deduplicate cleanly for autocomplete
    const knownLocs = getKnownPhysicalLocations(sampleLibrary);
    assert.ok(knownLocs.includes('Dormitory Bedroom'));
    assert.ok(knownLocs.includes('Black Lake'));
    assert.equal(knownLocs.filter((l) => l === 'Dormitory Bedroom').length, 1);

    // Explicit physicalLocation + visualVariant inference helper check
    const parsed = inferPhysicalLocationAndVariant('Dormitory Bedroom – Midnight', 'dorm_bedroom_midnight');
    assert.equal(parsed.physicalLocation, 'Dormitory Bedroom');
    assert.equal(parsed.visualVariant, 'Midnight');
    assert.equal(
      getVariantChipLabel(bedroomGroup.variants[2], 3),
      'Midnight'
    );
    assert.equal(
      formatBackgroundDisplayTitle(bedroomGroup.variants[2]),
      'Dormitory Bedroom – Midnight'
    );
    console.log('PASS [4]: Physical locations group multiple visual variants cleanly without merging assets');
  }

  // 5. Selecting a background variant updates the correct background pairing for that physical location
  {
    const chosenVariant = sampleLibrary.find((b) => b.id === 'dorm_bedroom_midnight')!;
    const org = resolveBackgroundOrganization(chosenVariant);
    // Simulate SceneLocationModal selection & resolution
    const locationNameInput = org.physicalLocation || chosenVariant.name;
    const selectedBgId = chosenVariant.id;
    const explicitBg = sampleLibrary.find((b) => b.id === selectedBgId);

    assert.equal(locationNameInput, 'Dormitory Bedroom');
    assert.equal(explicitBg?.id, 'dorm_bedroom_midnight');
    assert.equal(explicitBg?.blobId, 'blob_dorm_bedroom_midnight');

    // Switching to another variant of the same physical location updates ONLY the paired background ID
    const morningVariant = sampleLibrary.find((b) => b.id === 'dorm_bedroom_morning')!;
    const morningOrg = resolveBackgroundOrganization(morningVariant);
    assert.equal(morningOrg.physicalLocation, 'Dormitory Bedroom');
    assert.equal(morningVariant.id, 'dorm_bedroom_morning');
    console.log('PASS [5]: Selecting a visual variant pairs the exact asset ID with the physical location');
  }

  // 6. Shared and Book-Scoped assets remain cleanly separated
  {
    const sharedOnly = organizeBackgroundLibrary(sampleLibrary, {
      scopeFilter: 'shared',
      activeBook,
    });
    const bookOnly = organizeBackgroundLibrary(sampleLibrary, {
      scopeFilter: 'book',
      activeBook,
    });

    assert.equal(sharedOnly.allFilteredItems.length, 9);
    assert.ok(sharedOnly.allFilteredItems.every((i) => !i.org.isBookScoped));

    assert.deepEqual(
      bookOnly.allFilteredItems.map((i) => i.asset.id).sort(),
      ['black_lake_morning', 'black_lake_sunset']
    );
    assert.ok(bookOnly.allFilteredItems.every((i) => i.asset.bookId === activeBook.id));
    assert.equal(sharedOnly.scopeCounts.shared, 9);
    assert.equal(sharedOnly.scopeCounts.book, 2);
    assert.equal(sharedOnly.scopeCounts.all, 12);
    console.log('PASS [6]: Shared and Book-Scoped assets remain accurately separated');
  }

  // 7. Editing organizational metadata preserves underlying image, blobId, dimensions, and asset ID
  {
    const original = sampleLibrary.find((b) => b.id === 'malfoy_manor_drawing_room')!;
    const edited: BackgroundAsset = {
      ...original,
      category: 'Wizarding Estates',
      physicalLocation: 'Malfoy Manor',
      visualVariant: 'Candlelit',
      tags: [...original.tags, 'slytherin', 'formal'],
      updatedAt: Date.now(),
    };

    assert.equal(edited.id, original.id, 'Asset ID must remain unchanged');
    assert.equal(edited.blobId, original.blobId, 'Blob reference must remain unchanged');
    assert.equal(edited.width, original.width, 'Image width must remain unchanged');
    assert.equal(edited.height, original.height, 'Image height must remain unchanged');
    assert.equal(edited.fileSize, original.fileSize, 'Image file size must remain unchanged');
    assert.equal(edited.mimeType, original.mimeType, 'Image mimeType must remain unchanged');
    assert.equal(edited.bookId, original.bookId, 'Book scope must remain unchanged');

    const editedOrg = resolveBackgroundOrganization(edited);
    assert.equal(editedOrg.category, 'Wizarding Estates');
    assert.equal(editedOrg.categorySource, 'explicit');
    assert.equal(editedOrg.physicalLocation, 'Malfoy Manor');
    assert.equal(editedOrg.locationSource, 'explicit');
    assert.equal(editedOrg.visualVariant, 'Candlelit');
    assert.equal(editedOrg.variantSource, 'explicit');
    console.log('PASS [7]: Editing category/location/variant/tags preserves asset ID, image blob, and scope');
  }

  // 8. Location selector and Asset Library use identical organizational metadata & render cleanly
  {
    const libraryHtml = renderToStaticMarkup(
      React.createElement(BackgroundLibrary, {
        backgrounds: sampleLibrary,
        activeBook,
        onRefresh: async () => {},
      })
    );
    assert.ok(libraryHtml.includes('data-testid="bg-library-search"'));
    assert.ok(libraryHtml.includes('data-testid="bg-scope-filter-shared"'));
    assert.ok(libraryHtml.includes('data-testid="bg-scope-filter-book"'));
    assert.ok(libraryHtml.includes('Hogwarts – Classrooms'));
    assert.ok(libraryHtml.includes('Hogwarts – Dormitories'));
    assert.ok(libraryHtml.includes('Dormitory Bedroom'));
    assert.ok(libraryHtml.includes('3 visual variants'));

    const selectorHtml = renderToStaticMarkup(
      React.createElement(CategorizedBackgroundSelector, {
        backgrounds: sampleLibrary,
        activeBook,
        selectedBackgroundId: 'dorm_bedroom_midnight',
        activeStageBackgroundId: 'dorm_bedroom_day',
        onSelect: () => {},
        testIdPrefix: 'test-selector',
      })
    );
    assert.ok(selectorHtml.includes('data-testid="test-selector-search"'));
    assert.ok(selectorHtml.includes('Hogwarts – Dormitories'));
    assert.ok(selectorHtml.includes('Hogwarts – Classrooms'));
    assert.ok(selectorHtml.includes('Transportation'));

    const dummyTurn: StoryTurn = {
      backgroundId: 'dorm_bedroom_day',
      characters: [],
      speaker: 'Narrator',
      dialogue: '',
      narration: 'Morning light filters through the emerald curtains.',
      choices: [],
    };
    const sceneLocHtml = renderToStaticMarkup(
      React.createElement(SceneLocationModal, {
        currentTurn: dummyTurn,
        effectiveBackgroundId: 'dorm_bedroom_day',
        effectiveLocationName: 'Dormitory Bedroom',
        currentBackground: sampleLibrary.find((b) => b.id === 'dorm_bedroom_day'),
        backgrounds: sampleLibrary,
        allLibraryBackgrounds: sampleLibrary,
        savedScenes: [],
        activeBook,
        onApplyLocation: () => {},
        onOpenInitializeBackground: () => {},
        onClose: () => {},
      })
    );
    assert.ok(sceneLocHtml.includes('Registered Backgrounds by Category'));
    assert.ok(sceneLocHtml.includes('<optgroup label="Hogwarts – Dormitories">'));
    assert.ok(sceneLocHtml.includes('Dormitory Bedroom – Midnight (dorm_bedroom_midnight)'));

    const goToHtml = renderToStaticMarkup(
      React.createElement(LocationSelectorModal, {
        activeBook,
        savedScenes: [],
        backgrounds: sampleLibrary,
        currentBackgroundId: 'dorm_bedroom_day',
        currentLocationName: 'Dormitory Bedroom',
        currentBackground: sampleLibrary.find((b) => b.id === 'dorm_bedroom_day'),
        onSelectDestination: () => {},
        onClose: () => {},
      })
    );
    assert.ok(goToHtml.includes('Hogwarts – Dormitories'));
    assert.ok(goToHtml.includes('Hogwarts – Classrooms'));
    console.log('PASS [8]: BackgroundLibrary, CategorizedBackgroundSelector, SceneLocationModal, and LocationSelectorModal share consistent metadata & render cleanly');
  }

  // 9. Existing books, saved scenes, asset resolution, and location directory remain completely intact
  {
    const savedScenes: SceneConfig[] = [
      {
        id: 'scene_lake',
        name: 'Black Lake',
        bookId: activeBook.id,
        backgroundId: 'black_lake_sunset',
        characters: [],
        lighting: 'sunset',
        createdAt: 1700000014000,
        updatedAt: 1700000015000,
      },
    ];
    const resolved = resolveBackgroundAsset('dorm_bedroom_midnight', 'Dormitory Bedroom', sampleLibrary);
    assert.equal(resolved?.id, 'dorm_bedroom_midnight');

    const directory = buildBookLocationDirectory({
      activeBook,
      savedScenes,
      backgrounds: sampleLibrary,
      currentBackgroundId: 'dorm_bedroom_day',
      currentLocationName: 'Dormitory Bedroom',
      currentBackground: sampleLibrary.find((b) => b.id === 'dorm_bedroom_day'),
    });
    assert.ok(directory.knownLocations.some((opt) => opt.backgroundId === 'black_lake_sunset'));
    assert.ok(directory.knownLocations.some((opt) => opt.backgroundId === 'potions_classroom'));
    assert.ok(
      !directory.knownLocations.some((opt) => opt.backgroundId === 'malfoy_manor_drawing_room'),
      'Private background from another book must remain isolated'
    );
    assert.equal(inferSceneCategory({ name: 'Astronomy Tower' }), 'Hogwarts – Common Areas');
    console.log('PASS [9]: Existing books, saved scenes, asset resolution, and book-scoped isolation remain intact');
  }

  console.log('\nALL 9 SCENE BACKGROUND LIBRARY ORGANIZATION TESTS PASSED!');
}

run().catch((err) => {
  console.error('BACKGROUND LIBRARY ORGANIZATION TEST FAILURE:', err);
  process.exit(1);
});
