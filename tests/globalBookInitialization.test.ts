import { BookManagerService } from '../src/services/bookManager';
import { StoryImporterService } from '../src/services/storyImporter';
import {
  BookRecord,
  ImportedStoryRecord,
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  PlayerCharacterProfile,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running NovelCraft Global Book Initialization & Optional Materials Acceptance Tests ---\n');

class InMemoryAssetRepository {
  private backgrounds: Map<string, BackgroundAsset> = new Map();
  private characters: Map<string, CharacterAsset> = new Map();
  private scenes: Map<string, SceneConfig> = new Map();
  private blobs: Map<string, Blob> = new Map();
  private stories: Map<string, ImportedStoryRecord> = new Map();
  private books: Map<string, BookRecord> = new Map();
  private activeBookId: string | null = null;
  private activeStoryId: string | null = null;

  async getBackgrounds() {
    return Array.from(this.backgrounds.values());
  }
  async getBackground(id: string) {
    return this.backgrounds.get(id) || null;
  }
  async saveBackground(bg: BackgroundAsset) {
    this.backgrounds.set(bg.id, bg);
  }

  async getCharacters() {
    return Array.from(this.characters.values());
  }
  async getCharacter(id: string) {
    return this.characters.get(id) || null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, char);
  }

  async getScenes() {
    return Array.from(this.scenes.values());
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, scene);
  }

  async getBlob(blobId: string) {
    return this.blobs.get(blobId) || null;
  }
  async saveBlob(blobId: string, blob: Blob) {
    this.blobs.set(blobId, blob);
  }

  async getBooks() {
    return Array.from(this.books.values());
  }
  async getBook(id: string) {
    return this.books.get(id) || null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, book);
  }
  async deleteBook(id: string) {
    this.books.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values());
  }
  async getImportedStory(id: string) {
    return this.stories.get(id) || null;
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, story);
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }

  async getActiveBookId() {
    return this.activeBookId;
  }
  async setActiveBookId(id: string | null) {
    this.activeBookId = id;
  }
  async getActiveStoryId() {
    return this.activeStoryId;
  }
  async setActiveStoryId(id: string | null) {
    this.activeStoryId = id;
  }
}

async function runTests() {
  const repo = new InMemoryAssetRepository() as any;

  // Seed default background & character
  await repo.saveBackground({
    id: 'default_bg',
    name: 'Default Chamber',
    category: 'interior',
    blobId: 'blob_default',
    mimeType: 'image/png',
    updatedAt: Date.now(),
  });

  // TEST A: Completely new book with zero uploads
  console.log('TEST A: Completely new book with zero uploads');
  const testA = await BookManagerService.createOptionABook(
    {
      title: 'Solitary Odyssey',
      universe: 'Cosmic Expanse',
      genre: 'Sci-Fi',
      description: 'A loner pilot awakens adrift in deep space.',
    },
    repo
  );

  assert(Boolean(testA.book.id), 'Book A should have a valid unique ID');
  assert(testA.story.parsedMessages.length === 0, 'Book A conversation history must be completely empty (0 messages)');
  assert(!testA.story.hasStoryBible, 'Book A should have no Story Bible');
  assert(!testA.story.hasGameBible, 'Book A should have no Game Bible');
  assert(testA.story.extractedContinuityRules?.length === 0, 'Book A should have 0 continuity rules');
  assert(testA.story.extractedCharacterProfiles?.length === 0, 'Book A should have 0 character profiles');
  assert(testA.story.continuationPoint.lastSpeaker === 'Narrator', 'Book A continuation speaker should be Narrator');
  assert(testA.story.continuationPoint.characters.length === 0, 'Book A continuation characters should be empty');
  assert(!testA.story.continuationPoint.lastDialogue.includes('Draco'), 'Book A must NOT contain hardcoded Draco dialogue');
  assert(testA.story.initializationWorkflow?.state === 'ready_to_start', 'Book A workflow state should be ready_to_start');
  console.log('✓ TEST A passed: Pure blank book initializes with empty history and neutral continuation.\n');

  // TEST B: New book with Game Bible only (detects character creation, attributes, starting scene, no transcript needed)
  console.log('TEST B: New book with Game Bible only');
  const sampleGameBibleText = `# Starfleet Cadet Academy: Operations Guide
Operational Rules & Character Creation:
1. Cadets must configure their character sheet before departure.
Attributes:
1. Cadet Full Name
2. Homeworld
3. Academy Specialty
4. Core Motivation
5. Duty Station Preference

Starting Scene: Stardate 47120 — The Shuttlebay at Sector 001.
Favorability:
- Captain Picard: Neutral (50)
- Commander Riker: Friendly (65)
`;

  const testB = await BookManagerService.createOptionABook(
    {
      title: 'Cadet Chronicles',
      universe: 'Star Trek',
      genre: 'Sci-Fi',
      description: 'First assignment on the frontier.',
      gameBibleText: sampleGameBibleText,
      gameBibleFileName: 'starfleet_ops.md',
    },
    repo
  );

  assert(Boolean(testB.story.hasGameBible), 'Book B must have hasGameBible true');
  assert(testB.story.gameBibleFileName === 'starfleet_ops.md', 'Book B should retain gameBibleFileName');
  assert(testB.story.parsedMessages.length === 0, 'Book B must have empty transcript history');
  assert(testB.story.gameBibleConfig?.hasCharacterCreation === true, 'Book B should detect character creation requirement');
  assert((testB.story.gameBibleConfig?.requiredAttributes?.length ?? 0) >= 5, 'Book B should extract at least 5 attributes');
  assert(Boolean(testB.story.gameBibleConfig?.startingSceneName?.includes('Shuttlebay')), 'Book B should detect starting scene');
  assert(testB.story.initializationWorkflow?.state === 'awaiting_character_creation_method', 'Book B state must be awaiting_character_creation_method');
  console.log('✓ TEST B passed: Game Bible parsed without conversation, character creation workflow initialized.\n');

  // TEST C: New book with Story Bible only (lore saved, empty conversation history)
  console.log('TEST C: New book with Story Bible only');
  const sampleStoryBibleText = `# Lore of Eldoria
The kingdom of Eldoria was founded four centuries ago beneath the twin moons.
Characters:
- Princess Sylvi: Cunning strategist, heir to the Silver Throne.
- Lord Brandon: Former general of the Northern Ward.

Continuity Rules:
- Magic cannot be cast in daylight without an obsidian conduit.
- The high gates close at sunset.
`;

  const testC = await BookManagerService.createOptionABook(
    {
      title: 'Eldoria: Reign of Silver',
      universe: 'High Fantasy',
      genre: 'Court Intrigue',
      description: 'Secrets in the high citadel.',
      storyBibleText: sampleStoryBibleText,
      storyBibleFileName: 'eldoria_lore.txt',
    },
    repo
  );

  assert(testC.story.hasStoryBible === true, 'Book C must have hasStoryBible true');
  assert(testC.story.parsedMessages.length === 0, 'Book C conversation history must be empty');
  assert(testC.story.extractedContinuityRules?.length >= 2, 'Book C should have extracted continuity rules');
  assert(testC.story.extractedCharacterProfiles?.some((p) => p.name.includes('Sylvi')), 'Book C should have extracted Sylvi');
  assert(testC.story.initializationWorkflow?.state === 'ready_to_start', 'Book C should be ready to start');
  console.log('✓ TEST C passed: Story Bible lore saved with 0 conversation turns.\n');

  // TEST D: Continue Existing Universe (selective inheritance, clean empty history, source untouched)
  console.log('TEST D: Continue Existing Universe');
  const testD = await BookManagerService.createOptionBBook(
    {
      sourceBook: testC.book,
      sourceStory: testC.story,
      title: 'Eldoria: Blood and Gold',
      inheritStoryBible: true,
      inheritGameBible: false,
      inheritRules: true,
      selectedCharacterProfiles: ['Princess Sylvi'],
      inheritAssets: false,
      inheritNarrativeSettings: true,
    },
    repo
  );

  assert(testD.book.id !== testC.book.id, 'Book D must have its own unique ID');
  assert(testD.story.id !== testC.story.id, 'Book D story context must be separate from Book C');
  assert(testD.story.parsedMessages.length === 0, 'Book D sequel must start with fresh empty transcript');
  assert(testD.story.hasStoryBible === true, 'Book D should have inherited Story Bible');
  assert(testD.story.extractedCharacterProfiles?.length === 1, 'Book D should have only the selected character profile');
  assert(testD.story.extractedCharacterProfiles[0].name.includes('Sylvi'), 'Book D should contain Princess Sylvi');

  // Verify Book C remained completely untouched
  const reloadedSource = await repo.getImportedStory(testC.story.id);
  assert(reloadedSource.parsedMessages.length === 0, 'Source story must remain untouched');
  assert(reloadedSource.extractedCharacterProfiles.length >= 2, 'Source story characters must remain intact');
  console.log('✓ TEST D passed: Source book untouched, sequel has fresh empty history and inherited lore.\n');

  // TEST E: Persistent workflow state survival
  console.log('TEST E: Persistent workflow state');
  const workflowStep: any = {
    state: 'awaiting_character_details',
    creationMethod: 'random',
    requiredAttributes: ['Name', 'Affiliation', 'Wand'],
    collectedAttributes: {
      'Name': 'Theron Vance',
      'Affiliation': 'Ravenclaw',
      'Wand': '11 inches Ebony',
    },
    isConfirmed: false,
  };

  const updatedBookE = { ...testB.book, initializationWorkflow: workflowStep };
  const updatedStoryE = { ...testB.story, initializationWorkflow: workflowStep };

  await repo.saveBook(updatedBookE);
  await repo.saveImportedStory(updatedStoryE);

  // Simulate refresh / browser reload by re-fetching from repository
  const reloadedBook = await repo.getBook(testB.book.id);
  const reloadedStory = await repo.getImportedStory(testB.story.id);

  assert(reloadedBook?.initializationWorkflow?.state === 'awaiting_character_details', 'Workflow state must persist across reload');
  assert(reloadedStory?.initializationWorkflow?.collectedAttributes?.['Name'] === 'Theron Vance', 'Collected attributes must persist across reload');
  console.log('✓ TEST E passed: Workflow state persisted and reloaded successfully.\n');

  // TEST F: "A New Companion" Harry Potter Canon Game Bible
  console.log('TEST F: "A New Companion" Harry Potter Canon Game Bible');
  const newCompanionGameBible = `# A New Companion — Immersive Harry Potter Canon-Based Text Adventure
Game Instructions & Operational Rules:
1. Character Generation: The player must choose between Random Character Generation and Manual Character Creation.
2. The player character has 11 attributes:
1. Full Name
2. Blood Status
3. House / Alignment
4. Appearance
5. Wand
6. Patronus
7. Personality Trait
8. Magical Aptitude
9. Ambition
10. Family Background
11. Boggart

3. Review Step: Once generated, the character sheet must be displayed for player confirmation before gameplay begins.
4. Starting Favorability:
- Draco Malfoy: 0
- Hermione Granger: 0
- Harry Potter: 0

5. Starting Scene: One Month Before Hogwarts Begins — The Owl Post.
`;

  const parsedConfig = StoryImporterService.parseGameBible(newCompanionGameBible, 'a_new_companion.md');

  assert(parsedConfig.hasCharacterCreation === true, 'Must detect character creation requirement');
  assert(Boolean(parsedConfig.creationMethods?.includes('random')), 'Must support random generation');
  assert(Boolean(parsedConfig.creationMethods?.includes('manual')), 'Must support manual creation');
  assert((parsedConfig.requiredAttributes?.length ?? 0) === 11, `Expected 11 attributes, found ${parsedConfig.requiredAttributes?.length}`);
  assert(Boolean(parsedConfig.requiredAttributes?.includes('Full Name')), 'Attribute 1 must be Full Name');
  assert(Boolean(parsedConfig.requiredAttributes?.includes('Blood Status')), 'Attribute 2 must be Blood Status');
  assert(Boolean(parsedConfig.requiredAttributes?.includes('Boggart')), 'Attribute 11 must be Boggart');
  assert(Boolean(parsedConfig.startingSceneName?.includes('The Owl Post')), 'Starting scene must be The Owl Post');
  assert(parsedConfig.initialFavorability?.['Draco Malfoy'] !== undefined, 'Starting favorability must include Draco Malfoy');

  // Create Book test2 with this Game Bible
  const test2Book = await BookManagerService.createOptionABook(
    {
      title: 'test2',
      universe: 'Harry Potter',
      genre: 'Canon Text Adventure',
      description: 'An immersive Hogwarts text adventure.',
      gameBibleText: newCompanionGameBible,
      gameBibleFileName: 'a_new_companion.md',
    },
    repo
  );

  assert(test2Book.story.hasGameBible === true, 'test2 must have hasGameBible true');
  assert(test2Book.story.parsedMessages.length === 0, 'test2 must have completely empty transcript (no previous conversation)');
  assert(test2Book.story.initializationWorkflow?.state === 'awaiting_character_creation_method', 'test2 must be in awaiting_character_creation_method state');
  assert(test2Book.story.continuationPoint.lastDialogue.includes('The Owl Post'), 'test2 starting continuation point must set Owl Post scene');

  // Complete Character Creation for test2
  const playerProfile: PlayerCharacterProfile = {
    name: 'Cassian Blackwood',
    creationMethod: 'random',
    attributes: {
      'Full Name': 'Cassian Blackwood',
      'Blood Status': 'Pure-blood',
      'House / Alignment': 'Slytherin',
      'Appearance': 'Silver eyes, dark wavy hair',
      'Wand': '11½ inches Black Walnut, Dragon Heartstring',
      'Patronus': 'Thestral',
      'Personality Trait': 'Calculating, fiercely loyal',
      'Magical Aptitude': 'Potions and Mind Arts',
      'Ambition': 'Forge independent legacy',
      'Family Background': 'Ancient wizarding line',
      'Boggart': 'Powerless in the dark',
    },
    startingScene: 'One Month Before Hogwarts Begins — The Owl Post',
    startingFavorability: parsedConfig.initialFavorability,
    confirmedAt: Date.now(),
  };

  const updatedTest2Story: ImportedStoryRecord = {
    ...test2Book.story,
    playerCharacterProfile: playerProfile,
    initializationWorkflow: {
      state: 'story_in_progress',
      isConfirmed: true,
      creationMethod: 'random',
      requiredAttributes: parsedConfig.requiredAttributes,
      collectedAttributes: playerProfile.attributes,
    },
  };
  await repo.saveImportedStory(updatedTest2Story);

  const reloadedCompletedStory = await repo.getImportedStory(test2Book.story.id);
  assert(reloadedCompletedStory?.playerCharacterProfile?.name === 'Cassian Blackwood', 'Created player character profile must be stored');
  assert(reloadedCompletedStory?.initializationWorkflow?.state === 'story_in_progress', 'Workflow should advance to story_in_progress');
  console.log('✓ TEST F passed: "A New Companion" Game Bible correctly initializes with 11 attributes, Owl Post scene, and isolated character sheet.\n');

  console.log('🎉 ALL ACCEPTANCE TESTS (TEST A - TEST F) PASSED SUCCESSFULLY!');
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
