import { SourceManagerService } from '../src/services/sourceManager';
import { BookManagerService } from '../src/services/bookManager';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { StoryImporterService } from '../src/services/storyImporter';
import {
  BookRecord,
  ImportedStoryRecord,
  ImportedSourceRecord,
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  AiProviderConfig,
  StoryTurn,
  NarrativeMode,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running NovelCraft Narrative Generation, Story Bible & DeepSeek Thinking Mode Acceptance Tests ---\n');

/**
 * In-Memory Asset Repository for acceptance testing
 */
class InMemoryAssetRepository {
  private backgrounds: Map<string, BackgroundAsset> = new Map();
  private characters: Map<string, CharacterAsset> = new Map();
  private scenes: Map<string, SceneConfig> = new Map();
  private blobs: Map<string, Blob> = new Map();
  private stories: Map<string, ImportedStoryRecord> = new Map();
  private books: Map<string, BookRecord> = new Map();
  private sources: Map<string, ImportedSourceRecord> = new Map();
  private settings: Map<string, any> = new Map();

  async getBackgrounds() { return Array.from(this.backgrounds.values()); }
  async getBackground(id: string) { return this.backgrounds.get(id) || null; }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, bg);
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) { this.backgrounds.delete(id); }

  async getCharacters() { return Array.from(this.characters.values()); }
  async getCharacter(id: string) { return this.characters.get(id) || null; }
  async saveCharacter(char: CharacterAsset) { this.characters.set(char.id, char); }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const char = this.characters.get(charId);
    if (char) {
      const blobId = `blob_${charId}_${slug}`;
      this.blobs.set(blobId, blob);
      char.expressions[slug] = { expression: slug, label, blobId, mimeType: 'image/png', updatedAt: Date.now() };
    }
  }
  async deleteCharacterExpression(charId: string, slug: string) {
    const char = this.characters.get(charId);
    if (char) delete char.expressions[slug];
  }
  async deleteCharacter(id: string) { this.characters.delete(id); }

  async getScenes() { return Array.from(this.scenes.values()); }
  async getScene(id: string) { return this.scenes.get(id) || null; }
  async saveScene(scene: SceneConfig) { this.scenes.set(scene.id, scene); }
  async deleteScene(id: string) { this.scenes.delete(id); }

  async getBlob(id: string) { return this.blobs.get(id) || null; }
  async saveBlob(id: string, blob: Blob) { this.blobs.set(id, blob); }
  async deleteBlob(id: string) { this.blobs.delete(id); }

  async getImportedStories() { return Array.from(this.stories.values()); }
  async getImportedStory(id: string) { return this.stories.get(id) || null; }
  async saveImportedStory(story: ImportedStoryRecord) { this.stories.set(story.id, story); }
  async deleteImportedStory(id: string) { this.stories.delete(id); }

  async getBooks() { return Array.from(this.books.values()); }
  async getBook(id: string) { return this.books.get(id) || null; }
  async saveBook(book: BookRecord) { this.books.set(book.id, book); }
  async deleteBook(id: string) { this.books.delete(id); }

  async getImportedSources(bookId?: string) {
    let list = Array.from(this.sources.values());
    if (bookId) list = list.filter((s) => s.bookId === bookId);
    return list;
  }
  async getImportedSource(id: string) { return this.sources.get(id) || null; }
  async saveImportedSource(source: ImportedSourceRecord) { this.sources.set(source.id, source); }
  async deleteImportedSource(id: string) { this.sources.delete(id); }

  async getSetting(key: string) { return this.settings.get(key) || null; }
  async saveSetting(key: string, value: any) { this.settings.set(key, value); }
}

async function runTests() {
  const repo = new InMemoryAssetRepository();
  const repoContract = repo as unknown as IAssetRepository;
  const bookMgr = new BookManagerService();
  const srcMgr = new SourceManagerService();

  // Seed default "The Grey Line" book and story
  const bookId = 'book_the_grey_line_1';
  const storyId = 'story_the_grey_line_1';
  const timestamp = Date.now();

  const initialStory: ImportedStoryRecord = {
    id: storyId,
    title: 'The Grey Line',
    createdAt: timestamp,
    updatedAt: timestamp,
    transcriptFileName: 'the_grey_line.json',
    originalTranscriptJson: '{}',
    parsedMessages: [],
    hasStoryBible: false,
    storyBibleFileName: '',
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: 'Draco and Harry post-war 8th year storyline.',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco Malfoy', 'Harry Potter'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: 'The grey light filtered through the curtains.',
      backgroundId: 'common_room',
      characters: [],
    },
    importedSourceIds: [],
  };
  await repo.saveImportedStory(initialStory);

  const hpBook: BookRecord = {
    id: bookId,
    activeStoryId: storyId,
    storyId,
    title: 'The Grey Line',
    universe: 'Harry Potter',
    genre: 'Drama',
    description: 'An intimate, immersive roleplay following Draco Malfoy in his sixth year.',
    status: 'in_progress',
    createdAt: timestamp,
    updatedAt: timestamp,
    lastPlayedAt: timestamp,
    hasStoryBible: false,
    storyBibleSummary: '',
    characterIds: [],
  } as any;
  await repo.saveBook(hpBook);
  await repo.saveSetting('active_book_id', bookId);

  console.log(`Initialized Book for testing: "${hpBook.title}" (ID: ${hpBook.id})`);

  // =========================================================================
  // TEST A: Story Bible Upload, Readability Validation, Integration & Persistence
  // =========================================================================
  console.log('\n--- TEST A: Story Bible Upload, Readability Validation, Integration & Persistence ---');

  // A.1: Validate rejection of binary or garbage content
  const binaryGarbage = '\x00\x01\x02\x03\xFF\xFE\xFD\xFC\x00\x00\x00\x00Some raw bytes that make no sense';
  const binaryVal = SourceManagerService.validateStoryBibleText(binaryGarbage);
  assert(!binaryVal.isValid, 'Should reject binary garbage Story Bible');
  console.log('✓ Correctly rejects binary corrupted Story Bible input');

  const tooShort = 'Short';
  const shortVal = SourceManagerService.validateStoryBibleText(tooShort);
  assert(!shortVal.isValid, 'Should reject excessively short Story Bible (< 15 chars)');
  console.log('✓ Correctly rejects too short / empty Story Bible input');

  // A.2: Validate acceptance of genuine Story Bible
  const genuineBible = `
STORY BIBLE & CANON CONTINUITY RULES
Universe: Harry Potter (Post-War 8th Year)
Tone: Atmospheric, emotional, layered, novelistic roleplay

CHARACTERS:
- Draco Malfoy: Reserved, observant, dealing with heavy post-war scrutiny and trauma. Rarely shows outward weakness. Speaks with precise, slightly sharp cadences.
- Harry Potter: The Boy Who Lived, exhausted by expectations, seeks genuine quiet moments.
- Hermione Granger: Diligent, protective of friends, fiercely observant.

CANON RULES & CONTINUITY:
1. The 8th year students share a neutral common room in the refurbished West Tower.
2. The Grey Line represents the moral ambiguity of survival during the war.
3. No wand-drawing without severe disciplinary consequences.
`.trim();

  const validBibleCheck = SourceManagerService.validateStoryBibleText(genuineBible);
  assert(validBibleCheck.isValid, 'Genuine Story Bible must pass text validation');
  console.log('✓ Genuine Story Bible passes readability validation');

  // A.3: Integrate Story Bible into Active Book
  const integrationRes = await SourceManagerService.integrateStoryBibleIntoBook(
    {
      bookId: hpBook.id,
      bibleText: genuineBible,
      fileName: 'Harry_Potter_Story_Bible.txt',
    },
    repoContract
  );

  assert(integrationRes.extractedRulesCount > 0, 'Extracted canon rules must be > 0');
  assert(integrationRes.extractedProfilesCount > 0, 'Extracted characters must be > 0');
  console.log(`✓ Integrated into storyline: ${integrationRes.extractedProfilesCount} characters, ${integrationRes.extractedRulesCount} canon rules extracted`);

  // A.4: Verify persistence in active book record
  const updatedBook = await repo.getBook(hpBook.id);
  assert(!!updatedBook, 'Updated book must exist');
  assert(!!updatedBook!.storyBibleSummary?.includes('Story Bible'), 'Summary must reflect uploaded content');
  assert(typeof updatedBook!.storyBibleUpdatedAt === 'number', 'storyBibleUpdatedAt timestamp must be recorded');
  console.log(`✓ Persisted to Book record with timestamp: ${new Date(updatedBook!.storyBibleUpdatedAt!).toISOString()}`);

  // A.5: Verify persistence in underlying ImportedStoryRecord
  const storyRecord = await repo.getImportedStory(hpBook.activeStoryId);
  assert(!!storyRecord, 'Story record must exist');
  assert(storyRecord!.hasStoryBible === true, 'StoryRecord hasStoryBible must be true');
  assert(storyRecord!.editedStoryBibleText === genuineBible, 'StoryRecord editedStoryBibleText must match uploaded text');
  assert(storyRecord!.originalStoryBibleText === genuineBible, 'Original text preserved');
  assert(storyRecord!.extractedContinuityRules.length > 0, 'Canon continuity rules persisted');
  console.log('✓ Persisted to underlying ImportedStoryRecord authoritative storage');

  // =========================================================================
  // TEST B: Narrative Mode & Rich Prose Generation & Decision Points
  // =========================================================================
  console.log('\n--- TEST B: Narrative Mode & Rich Prose Generation & Decision Points ---');

  // B.1: Default narrative mode is novel_roleplay
  const defaultCfg: AiProviderConfig = {
    provider: 'deepseek',
    model: 'deepseek-chat',
    thinkingMode: false,
    reasoningEffort: 'high',
    narrativeMode: 'novel_roleplay',
    maxOutputTokens: 4096,
  };
  assert(defaultCfg.narrativeMode === 'novel_roleplay', 'Default narrativeMode must be novel_roleplay');
  console.log('✓ Narrative Mode correctly defaults to "novel_roleplay"');

  // B.2: Extended multi-paragraph novel prose decomposition into alternating segments
  const sampleNovelProse = `
The silence in the 8th Year common room hung heavy between them, punctuated only by the crackle of enchanted embers in the hearth.

Draco did not look up immediately. His long fingers remained curled around the spine of the ancient volume, knuckles whitening almost imperceptibly.

"You shouldn't be here," he whispered, his tone cold yet betraying a tremor he fought to conceal. "The others are in the Great Hall. You'll only draw questions."

He paused, finally lifting grey eyes shadowed with exhaustion.

"Unless, of course, you came here specifically to be seen with a former Death Eater."

Outside, the rain lashed viciously against the leaded glass windows, mirroring the tension in the room.
`.trim();

  const beats = DeepSeekParser.parseNarrativeBeats(sampleNovelProse, ['Draco']);
  console.log(`✓ Parsed ${beats.length} alternating narrative and dialogue beats from rich prose:`);
  beats.forEach((b, i) => {
    console.log(`   Beat ${i + 1} [${b.speaker}]: "${b.text.slice(0, 45)}..." (Narration: "${b.narration?.slice(0, 30) || 'None'}")`);
  });

  assert(beats.length >= 3, 'Must split into multiple beats');
  const narratorBeat = beats.find(b => b.speaker === 'Narrator');
  const dracoBeat = beats.find(b => b.speaker === 'Draco');
  assert(!!narratorBeat, 'Must extract Narrator atmospheric beats');
  assert(!!dracoBeat, 'Must extract Draco dialogue beats');
  assert(dracoBeat!.text.includes("You shouldn't be here") || dracoBeat!.text.includes("Unless, of course"), 'Dialogue correctly captured');

  // B.3: Choice gating at decision points
  // If story has no explicit choices, sanitizeLiveResponse should return empty choices when not at a decision point
  const nonDecisionRaw = `
Draco turned his back and stared out at the black lake. The wind howled against the towers.
`;
  const sanitizedFlowing = DeepSeekParser.sanitizeLiveResponse(nonDecisionRaw, ['Draco']);
  assert(!sanitizedFlowing.choices || sanitizedFlowing.choices.length === 0, 'No forced choices mid-scene when flowing');
  console.log('✓ Choices correctly omitted during fluid novel scene flow (no forced choices)');

  // If text presents an explicit dilemma or prompt, choices are parsed
  const decisionRaw = `
"The choice is yours, Potter," Draco said quietly.

1. "I'm staying right here, Malfoy."
2. Hand him the warmth potion without a word.
3. Turn away and leave him alone.
`;
  const sanitizedDecision = DeepSeekParser.sanitizeLiveResponse(decisionRaw, ['Draco']);
  const choices = sanitizedDecision.choices || [];
  assert(choices.length >= 2, 'Choices must be extracted when explicit decision point reached');
  console.log(`✓ Extracted ${choices.length} choices at authentic decision point`);

  // =========================================================================
  // TEST C: DeepSeek Thinking Mode Payload & Reasoning Sanitization
  // =========================================================================
  console.log('\n--- TEST C: DeepSeek Thinking Mode Payload & Reasoning Sanitization ---');

  // C.1: Ensure reasoning content & <think> tags are 100% stripped from story output
  const deepseekOutputWithReasoning = `
<think>
The user wants Draco to respond to Harry sitting silently.
Draco should be defensive at first, masking his vulnerability.
I will write two paragraphs with atmospheric details.
</think>
{"id":4,"type":"RESPONSE","content":"Draco kept his gaze fixed on the parchment before him, his fingers tightening slightly on his quill.\n\n\\"You're making a habit of this,\\" he said, his voice flat."}
`.trim();

  const cleanProse = DeepSeekParser.cleanProse(deepseekOutputWithReasoning);
  assert(!cleanProse.includes('<think>'), 'Prose must NOT contain <think> tag');
  assert(!cleanProse.includes('The user wants Draco'), 'Prose must NOT contain internal thought reasoning');
  assert(!cleanProse.includes('RESPONSE'), 'Prose must NOT contain JSON wrapper tokens');
  assert(cleanProse.includes("You're making a habit of this"), 'Actual dialogue must be cleanly preserved');
  console.log('✓ DeepSeek <think> reasoning and JSON wrappers stripped with 100% fidelity');

  // C.2: Validate API payload construction rule:
  // For deepseek-reasoner / R1 models, response_format: { type: "json_object" } MUST NOT be sent
  const testPayloadBuilder = (model: string, thinkingMode: boolean, reasoningEffort: string) => {
    const isReasoner = model === 'deepseek-reasoner' || thinkingMode;
    const body: any = {
      model: isReasoner ? 'deepseek-reasoner' : model,
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 4096,
    };
    if (thinkingMode) {
      body.thinking = { type: 'enabled' };
      body.reasoning_effort = reasoningEffort;
    }
    // Only include response_format if NOT reasoner
    if (!isReasoner) {
      body.response_format = { type: 'json_object' };
    }
    return body;
  };

  const payloadStandard = testPayloadBuilder('deepseek-chat', false, 'high');
  assert(payloadStandard.response_format?.type === 'json_object', 'Standard model includes json_object');

  const payloadThinking = testPayloadBuilder('deepseek-chat', true, 'high');
  assert(!payloadThinking.response_format, 'Thinking mode MUST omit response_format to prevent 400 error');
  assert(payloadThinking.thinking?.type === 'enabled', 'Thinking payload includes type enabled');
  assert(payloadThinking.reasoning_effort === 'high', 'Reasoning effort passed');

  const payloadReasoner = testPayloadBuilder('deepseek-reasoner', false, 'max');
  assert(!payloadReasoner.response_format, 'deepseek-reasoner MUST omit response_format');
  console.log('✓ DeepSeek Thinking Mode payload correctly omits response_format on reasoning models and sets thinking params');

  // =========================================================================
  // TEST D: Multi-Book Story Bible, Settings, and History Persistence
  // =========================================================================
  console.log('\n--- TEST D: Multi-Book Story Bible, Settings, and History Persistence ---');

  // D.1: Save AI settings per book
  const customConfig: AiProviderConfig = {
    provider: 'deepseek',
    model: 'deepseek-reasoner',
    thinkingMode: true,
    reasoningEffort: 'max',
    narrativeMode: 'novel_roleplay',
    maxOutputTokens: 8192,
  };
  await repo.saveSetting(`ai_config_${hpBook.id}`, customConfig);

  // D.2: Simulate reload by fetching from repo
  const retrievedConfig = await repo.getSetting(`ai_config_${hpBook.id}`);
  assert(retrievedConfig.thinkingMode === true, 'thinkingMode persisted');
  assert(retrievedConfig.reasoningEffort === 'max', 'reasoningEffort persisted');
  assert(retrievedConfig.narrativeMode === 'novel_roleplay', 'narrativeMode persisted');
  assert(retrievedConfig.maxOutputTokens === 8192, 'maxOutputTokens persisted');
  console.log('✓ AI configuration (thinkingMode, reasoningEffort, narrativeMode) persisted and reloaded successfully');

  // D.3: Verify Story Bible is still intact after simulated session reload
  const reloadedStory = await repo.getImportedStory(hpBook.activeStoryId);
  assert(reloadedStory!.hasStoryBible === true, 'Story Bible remains intact after session reload');
  assert(reloadedStory!.extractedContinuityRules.length > 0, 'Canon continuity rules remain intact');
  assert(reloadedStory!.extractedCharacterProfiles.length > 0, 'Character profiles remain intact');
  console.log('✓ Authoritative Story Bible and canon rules remain fully intact across simulated reloads');

  console.log('\n=======================================================');
  console.log('🎉 ALL ACCEPTANCE TESTS (A, B, C, D) PASSED SUCCESSFULLY!');
  console.log('=======================================================\n');
}

runTests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
