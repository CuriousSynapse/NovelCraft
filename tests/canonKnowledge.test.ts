import {
  HARRY_POTTER_DEFAULT_COLLECTION,
} from '../src/data/harryPotterCanonSeed';
import {
  CANON_IMPORT_ROLLBACK_BACKUP_KEY,
  applyValidatedCanonImportEntries,
  collectEffectiveBookDeviations,
  createCanonCollection,
  detectCanonImportBatches,
  getDefaultCanonCollections,
  importCanonEntriesFromText,
  loadCanonCollections,
  loadCanonRollbackBackups,
  resolveBookCanonConfig,
  restoreCanonRollbackBackup,
  retrieveRelevantCanonForPrompt,
  rollbackCanonImportBatch,
  saveCanonCollections,
  validateAndParseCanonImport,
} from '../src/services/canonKnowledgeService';
import {
  applyCanonicalCorrectionsToTurn,
  validateTurnAgainstCanon,
} from '../src/services/canonValidationService';
import { lookupExternalCanonReference } from '../src/services/canonLookupService';
import {
  commitPreparedStoryTurn,
  executeStoryProgression,
} from '../src/services/storyProgressionController';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryFullRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();
  public settings = new Map<string, unknown>();
  public storySaves = 0;
  public bookSaves = 0;

  async saveImportedStory(story: ImportedStoryRecord) {
    this.storySaves++;
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }

  async saveBook(book: BookRecord) {
    this.bookSaves++;
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }

  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }

  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }

  async getSetting<T = unknown>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (JSON.parse(JSON.stringify(this.settings.get(key))) as T) : null;
  }

  async saveSetting(key: string, value: unknown): Promise<void> {
    this.settings.set(key, JSON.parse(JSON.stringify(value)));
  }
}

const backgrounds: BackgroundAsset[] = [
  {
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'bg_great_hall',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
];

const characters: CharacterAsset[] = [
  {
    id: 'hermione_granger',
    name: 'Hermione Granger',
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'char_hermione_neutral',
        mimeType: 'image/png',
        updatedAt: 1,
      },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'left',
    tags: [],
    updatedAt: 1,
  },
  {
    id: 'luna_lovegood',
    name: 'Luna Lovegood',
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'char_luna_neutral',
        mimeType: 'image/png',
        updatedAt: 1,
      },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    tags: [],
    updatedAt: 1,
  },
];

const deepseekConfig: AiProviderConfig = {
  provider: 'deepseek',
  model: 'deepseek-chat',
  deepseekModel: 'deepseek-chat',
  deepseekApiKey: 'test-key-canon',
};

function createSampleHpBookAndStory(): { book: BookRecord; story: ImportedStoryRecord } {
  const book: BookRecord = {
    id: 'book_hp_test',
    title: 'Shadows Over Hogwarts',
    universe: 'Harry Potter',
    genre: 'Fantasy',
    status: 'in_progress',
    lastPlayedAt: 2000,
    activeStoryId: 'story_hp_test',
    description: 'Fifth year at Hogwarts.',
    characterIds: ['hermione_granger', 'luna_lovegood'],
    backgroundIds: ['great_hall'],
    createdAt: 1000,
    updatedAt: 2000,
  };

  const story: ImportedStoryRecord = {
    id: 'story_hp_test',
    title: 'Shadows Over Hogwarts',
    transcriptFileName: 'hp_test.json',
    originalTranscriptJson: '[]',
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    potentialConflicts: [],
    parsedMessages: [
      {
        id: 'm_1',
        role: 'assistant' as const,
        speaker: 'Hermione Granger',
        content: 'We should verify the library records before curfew.',
        narrative: 'Morning sunlight spilled across the Great Hall.',
        classification: 'dialogue',
        timestamp: 1500,
        turnId: 'turn_prev',
      },
    ],
    detectedCharacters: ['Hermione Granger', 'Luna Lovegood'],
    continuationPoint: {
      lastSpeaker: 'Hermione Granger',
      lastDialogue: 'We should verify the library records before curfew.',
      narration: 'Morning sunlight spilled across the Great Hall.',
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      characters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
      choices: [{ id: 'c1', text: 'Head to the library with Hermione.' }],
    },
    createdAt: 1000,
    updatedAt: 2000,
  };

  return { book, story };
}

async function runTests() {
  console.log('Running Canon Knowledge & Retrieval System tests...');

  // 1. Curated HP Canon Seed Integrity
  {
    const col = HARRY_POTTER_DEFAULT_COLLECTION;
    assert(col.entries.length >= 25, 'HP seed should contain comprehensive structured entries');
    const hermione = col.entries.find((e) => e.canonicalName === 'Hermione Granger');
    const harry = col.entries.find((e) => e.canonicalName === 'Harry Potter');
    const draco = col.entries.find((e) => e.canonicalName === 'Draco Malfoy');
    const luna = col.entries.find((e) => e.canonicalName === 'Luna Lovegood');
    assert(hermione?.attributes.house === 'Gryffindor', 'Hermione Granger must be Gryffindor');
    assert(harry?.attributes.house === 'Gryffindor', 'Harry Potter must be Gryffindor');
    assert(draco?.attributes.house === 'Slytherin', 'Draco Malfoy must be Slytherin');
    assert(luna?.attributes.house === 'Ravenclaw', 'Luna Lovegood must be Ravenclaw');
    assert(
      col.entries.every((e) => e.verificationStatus === 'verified_canon' && e.sourceReferences.length > 0),
      'All curated HP seed entries must be verified_canon with authoritative citations'
    );
    const categories = new Set(col.entries.map((e) => e.category));
    assert(categories.has('character') && categories.has('house') && categories.has('family') && categories.has('location') && categories.has('object_spell') && categories.has('historical_event') && categories.has('timeline'), 'HP seed must cover all 7 canon categories');
  }

  // 2. Token-Efficient Relevance Retrieval (Does NOT dump full database)
  {
    const collections = getDefaultCanonCollections();
    const { book, story } = createSampleHpBookAndStory();
    const { config, collection } = resolveBookCanonConfig({ book, story, collections });
    assert(config.enabled && config.adherenceMode === 'strict_canon', 'HP book auto-resolves strict_canon');

    const retrieval = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig: config,
      currentScene: {
        id: 'sc_1',
        name: 'Great Hall',
        backgroundId: 'great_hall',
        characters: [{ characterId: 'hermione_granger', characterName: 'Hermione Granger', expression: 'neutral', position: 'left' }],
        lighting: 'day',
        createdAt: 1,
        updatedAt: 1,
      },
      playerAction: 'Ask Hermione about the Sorting Hat',
      history: [{ speaker: 'Hermione Granger', dialogue: 'Let us check the archives.' }],
      maxEntries: 6,
      maxChars: 2400,
    });

    assert(retrieval.enabled, 'Canon retrieval should be active');
    assert(retrieval.retrievedEntries.some((e) => e.canonicalName === 'Hermione Granger'), 'Hermione retrieved');
    assert(retrieval.retrievedEntries.some((e) => e.canonicalName === 'Gryffindor'), 'Hermione house Gryffindor retrieved');
    assert(retrieval.retrievedEntries.some((e) => e.canonicalName === 'Sorting Hat'), 'Action-matched Sorting Hat retrieved');
    assert(!retrieval.retrievedEntries.some((e) => e.canonicalName === 'Lord Voldemort'), 'Unrelated Voldemort excluded');
    assert(retrieval.promptSection.length <= 2410, 'Canon prompt slice must stay bounded for token efficiency');
  }

  // 3. Strict Separation of Canon Knowledge vs AU Overrides (Story Bible & Book Deviations)
  {
    const collections = getDefaultCanonCollections();
    const { book, story } = createSampleHpBookAndStory();
    book.canonSettings = {
      enabled: true,
      collectionId: 'canon_harry_potter',
      adherenceMode: 'strict_canon',
      deviations: [
        {
          id: 'dev_hermione_slytherin',
          entityName: 'Hermione Granger',
          attributeKey: 'house',
          canonicalValue: 'Gryffindor',
          bookOverrideValue: 'Slytherin',
          reason: 'Book premise re-sorted Hermione into Slytherin',
          createdAt: 123,
        },
      ],
    };

    const { config, collection } = resolveBookCanonConfig({ book, story, collections });
    const retrieval = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig: config,
      playerAction: 'Speak with Hermione Granger',
    });
    assert(
      retrieval.promptSection.includes('BOOK AU OVERRIDE') &&
        retrieval.promptSection.includes('Slytherin'),
      'AU override must take precedence in prompt without mutating canonical seed'
    );
    const seedHermione = collection!.entries.find((e) => e.canonicalName === 'Hermione Granger');
    assert(seedHermione?.attributes.house === 'Gryffindor', 'Seed Hermione must stay Gryffindor');

    const auTurn: StoryTurn = {
      backgroundId: 'great_hall',
      lighting: 'day',
      speaker: 'Hermione Granger',
      dialogue: 'As a Slytherin prefect, I expect discretion.',
      narration: 'Hermione Granger, the Slytherin prefect, closed her ledger.',
      characters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
      choices: [{ id: 'c1', text: 'Nod' }],
    };
    const auCheck = validateTurnAgainstCanon({
      turn: auTurn,
      collection,
      bookConfig: config,
    });
    assert(
      auCheck.report.contradictions.length === 0 && auCheck.report.auOverridesRespectedCount === 1,
      'Valid AU house turn must produce 0 contradictions and count AU override respected'
    );

    // Also test implicit AU statement in Story Bible
    const implicitDevs = collectEffectiveBookDeviations({
      collection,
      bookConfig: { enabled: true, adherenceMode: 'strict_canon', deviations: [] },
      storyBibleText: 'AU Premise: In this story, Hermione Granger was sorted into Ravenclaw.',
    });
    assert(
      implicitDevs.some((d) => d.entityName === 'Hermione Granger' && d.bookOverrideValue === 'Ravenclaw'),
      'Implicit Story Bible AU override must be detected cleanly'
    );
  }

  // 4. DeepSeek Outbound Injection + Pre-Commit Auto-Correction in strict_canon + Non-False-Positive Check
  {
    const repo = new InMemoryFullRepo();
    const { book, story } = createSampleHpBookAndStory();
    await repo.saveBook(book);
    await repo.saveImportedStory(story);

    const mockFetch: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const promptJoined = (parsedBody.messages || []).map((m: any) => m.content).join('\n');
      assert(
        promptJoined.includes('ESTABLISHED UNIVERSE CANON') &&
          promptJoined.includes('Hermione Granger') &&
          promptJoined.includes('Gryffindor'),
        'DeepSeek request payload must include scene-relevant Canon Knowledge'
      );

      const badTurnJson = JSON.stringify({
        backgroundId: 'great_hall',
        lighting: 'day',
        locationName: 'Great Hall',
        speaker: 'Hermione Granger',
        dialogue: 'Come along quickly.',
        narration: 'Hermione Granger, a Ravenclaw prefect, adjusted her books.',
        segments: [
          {
            speaker: 'Hermione Granger',
            narration: 'Hermione Granger, a Ravenclaw prefect, adjusted her books.',
            text: 'Come along quickly.',
          },
          {
            speaker: 'Luna Lovegood',
            narration: 'Luna tilted her head calmly.',
            text: 'The library is quiet at this hour.',
          },
        ],
        characters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
        choices: [{ id: 'c1', text: 'Follow her' }],
      });

      return new Response(
        JSON.stringify({
          id: 'ds_resp_1',
          choices: [{ message: { content: badTurnJson } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const result = await executeStoryProgression({
      requestId: 'req_canon_autofix',
      playerActionId: 'pa_canon_autofix',
      isRequestActive: () => true,
      actionText: 'Ask Hermione where to study.',
      currentTurn: {
        backgroundId: 'great_hall',
        lighting: 'day',
        speaker: 'Hermione Granger',
        dialogue: 'We should verify the library records before curfew.',
        narration: 'Morning sunlight spilled across the Great Hall.',
        characters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
        choices: [],
      },
      history: [{ speaker: 'Hermione Granger', dialogue: 'We should verify the library records before curfew.' }],
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
      effectiveBackgroundId: 'great_hall',
      aiConfig: deepseekConfig,
      repository: repo,
      generateTurn: (p) => AiOrchestrator.advanceStory({ ...p, fetchImpl: mockFetch, streamOverride: false }),
      streamOverride: false,
    });

    assert(result.status === 'committed', 'Unambiguous strict_canon error should auto-correct & commit');
    if (result.status === 'committed') {
      assert(
        Boolean(result.nextTurn.narration?.includes('Gryffindor')) &&
          !result.nextTurn.narration?.includes('Ravenclaw'),
        'Auto-correction must replace erroneous Ravenclaw with Gryffindor in narration'
      );
      assert(
        result.nextTurn.segments?.[0]?.narration?.includes('Gryffindor') === true,
        'Auto-correction must also update segment narration'
      );
      assert(
        result.nextTurn.diagnostics?.canonAutoCorrectedCount === 1,
        'Diagnostics must record canonAutoCorrectedCount = 1'
      );
    }

    // Non-false-positive check: speaking TO a Ravenclaw student
    const benignTurn: StoryTurn = {
      backgroundId: 'great_hall',
      lighting: 'day',
      speaker: 'Hermione Granger',
      dialogue: 'Did you hear about the schedule change?',
      narration: 'Hermione Granger talked to a Ravenclaw student near the Ravenclaw table.',
      characters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
      choices: [],
    };
    const benignCheck = validateTurnAgainstCanon({
      turn: benignTurn,
      collection: HARRY_POTTER_DEFAULT_COLLECTION,
      bookConfig: { enabled: true, collectionId: 'canon_harry_potter', adherenceMode: 'strict_canon', deviations: [] },
    });
    assert(
      benignCheck.report.contradictions.length === 0,
      'Hermione talking to a Ravenclaw student must NOT trigger a false-positive contradiction'
    );
  }

  // 5. Ambiguous / Flexible Mode Pause Before Commit & AU Confirmation (Zero History Loss)
  {
    const repo = new InMemoryFullRepo();
    const { book, story } = createSampleHpBookAndStory();
    book.canonSettings = {
      enabled: true,
      collectionId: 'canon_harry_potter',
      adherenceMode: 'flexible_canon',
      deviations: [],
    };
    await repo.saveBook(book);
    await repo.saveImportedStory(story);
    const initialStorySaves = repo.storySaves;

    const mockFetchFlex: typeof fetch = async () => {
      const turnJson = JSON.stringify({
        backgroundId: 'great_hall',
        lighting: 'day',
        speaker: 'Hermione Granger',
        dialogue: 'Our Ravenclaw common room riddle was tricky tonight.',
        narration: 'Hermione Granger was sorted into Ravenclaw.',
        characters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
        choices: [{ id: 'c1', text: 'Ask about the riddle' }],
      });
      return new Response(
        JSON.stringify({ id: 'ds_flex', choices: [{ message: { content: turnJson } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const reviewRes = await executeStoryProgression({
      requestId: 'req_flex_review',
      playerActionId: 'pa_flex_review',
      isRequestActive: () => true,
      actionText: 'Ask Hermione about her house.',
      currentTurn: {
        backgroundId: 'great_hall',
        lighting: 'day',
        speaker: 'Hermione Granger',
        dialogue: 'We should verify the library records before curfew.',
        narration: 'Morning sunlight spilled across the Great Hall.',
        characters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
        choices: [],
      },
      history: [{ speaker: 'Hermione Granger', dialogue: 'We should verify the library records before curfew.' }],
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [{ characterId: 'hermione_granger', expression: 'neutral', position: 'left' }],
      effectiveBackgroundId: 'great_hall',
      aiConfig: deepseekConfig,
      repository: repo,
      generateTurn: (p) => AiOrchestrator.advanceStory({ ...p, fetchImpl: mockFetchFlex, streamOverride: false }),
      streamOverride: false,
    });

    assert(reviewRes.status === 'canon_review_required', 'Flexible mode contradiction must pause before commit');
    assert(repo.storySaves === initialStorySaves, 'No story save may happen while paused for user canon confirmation');

    if (reviewRes.status === 'canon_review_required') {
      // Verify Apply Canonical Correction helper works
      const corrected = applyCanonicalCorrectionsToTurn(
        reviewRes.pendingTurn,
        reviewRes.canonReport.contradictions
      );
      assert(
        Boolean(corrected.narration?.includes('Gryffindor')),
        'applyCanonicalCorrectionsToTurn fixes narration cleanly'
      );

      // Commit with Keep as Book AU Deviation
      const committed = await commitPreparedStoryTurn(reviewRes.preparedCommit, {
        resolvedTurn: reviewRes.pendingTurn,
        addDeviations: [
          {
            id: 'au_confirmed_1',
            entityName: 'Hermione Granger',
            attributeKey: 'house',
            canonicalValue: 'Gryffindor',
            bookOverrideValue: 'Ravenclaw',
            createdAt: Date.now(),
          },
        ],
        canonCollectionId: reviewRes.collectionId,
        repository: repo,
      });

      assert(committed.status === 'committed', 'commitPreparedStoryTurn must commit cleanly');
      if (committed.status === 'committed') {
        assert(
          committed.updatedBook?.canonSettings?.deviations.some(
            (d) => d.entityName === 'Hermione Granger' && d.bookOverrideValue === 'Ravenclaw'
          ) === true,
          'Confirmed AU deviation must persist on BookRecord'
        );
        assert(
          (committed.updatedStory?.parsedMessages?.length || 0) > (story.parsedMessages?.length || 0),
          'All existing parsedMessages must be preserved and new turn appended'
        );
      }
    }
  }

  // 6. Optional External Search Grounding, Local Short-Circuit & Persistent Cache
  {
    const repo = new InMemoryFullRepo();
    let fetchCalls = 0;

    // 6a. Local verified hit skips web search
    const localRes = await lookupExternalCanonReference({
      query: 'Hermione Granger',
      collection: HARRY_POTTER_DEFAULT_COLLECTION,
      repository: repo,
      fetchImpl: async () => {
        fetchCalls++;
        throw new Error('Should never fetch locally verified entry');
      },
    });
    assert(localRes.hitSource === 'local_verified' && !localRes.webSearchCalled && fetchCalls === 0, 'Local verified canon must short-circuit with 0 web calls');

    // 6b. Missing entry triggers /api/canon/lookup ONCE, then hits cache on repeat
    const mockSearchFetch: typeof fetch = async () => {
      fetchCalls++;
      return new Response(
        JSON.stringify({
          canonicalName: 'Nymphadora Tonks',
          category: 'character',
          attributes: { house: 'Hufflepuff', ability: 'Metamorphmagus' },
          summary: 'Hufflepuff alumna, Auror, and Metamorphmagus.',
          isCertain: true,
          sourceReferences: [
            {
              title: 'The Harry Potter Lexicon — Nymphadora Tonks',
              url: 'https://www.hp-lexicon.org/character/tonks-family/nymphadora-tonks/',
              sourceType: 'hp_lexicon',
              reliability: 'authoritative',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const webRes = await lookupExternalCanonReference({
      query: 'Nymphadora Tonks',
      collection: HARRY_POTTER_DEFAULT_COLLECTION,
      repository: repo,
      fetchImpl: mockSearchFetch,
    });
    assert(webRes.hitSource === 'web_search' && webRes.webSearchCalled && fetchCalls === 1, 'First external lookup calls web search once');
    assert(webRes.entry.verificationStatus === 'external_cached', 'Authoritative web lookup gets external_cached status');

    const cachedRes = await lookupExternalCanonReference({
      query: 'Nymphadora Tonks',
      collection: HARRY_POTTER_DEFAULT_COLLECTION,
      repository: repo,
      fetchImpl: mockSearchFetch,
    });
    assert(cachedRes.hitSource === 'cache' && !cachedRes.webSearchCalled && fetchCalls === 1, 'Second lookup uses persistent cache with 0 additional web calls');

    // 6c. Community / uncertain sources marked uncertain_needs_review
    const uncertainRes = await lookupExternalCanonReference({
      query: 'Obscure Fan Theory X',
      collection: HARRY_POTTER_DEFAULT_COLLECTION,
      repository: repo,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            canonicalName: 'Obscure Fan Theory X',
            category: 'historical_event',
            attributes: {},
            summary: 'Unverified community speculation.',
            isCertain: false,
            uncertainNotes: 'Only referenced on Reddit forums.',
            sourceReferences: [
              {
                title: 'Reddit thread',
                url: 'https://www.reddit.com/r/harrypotter/comments/example',
                sourceType: 'web_search',
                reliability: 'community_uncertain',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    assert(
      uncertainRes.entry.verificationStatus === 'uncertain_needs_review',
      'Forum/community-only lookup must be marked uncertain_needs_review'
    );

    // 6d. HTTP 402 prepayment credits depleted payload (even if raw JSON) unwraps cleanly
    let caught402: any = null;
    try {
      await lookupExternalCanonReference({
        query: 'Astoria Greengrass',
        collection: HARRY_POTTER_DEFAULT_COLLECTION,
        repository: repo,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: JSON.stringify({
                error: {
                  code: 402,
                  message:
                    'Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing.',
                  status: 'RESOURCE_EXHAUSTED',
                },
              }),
              errorCode: 'PREPAYMENT_CREDITS_DEPLETED',
              isInsufficientBalance: true,
              unavailable: true,
            }),
            { status: 402, headers: { 'Content-Type': 'application/json' } }
          ),
      });
    } catch (err) {
      caught402 = err;
    }
    assert(
      caught402 &&
        caught402.status === 402 &&
        caught402.isInsufficientBalance === true &&
        !String(caught402.message).startsWith('{') &&
        String(caught402.message).includes('prepayment credits are depleted'),
      'HTTP 402 canon lookup error must unwrap nested JSON into a clean actionable message'
    );
  }

  // 7. Multi-Universe Extensibility & Non-Destructive Collection Persistence
  {
    const repo = new InMemoryFullRepo();
    const defaults = await loadCanonCollections(repo);
    const mistborn = createCanonCollection({
      name: 'Mistborn (Cosmere)',
      description: 'Final Empire Allomancy & Feruchemy reference.',
      authoritativeSources: ['coppermind.net'],
    });
    const { updatedCollection, importedCount } = importCanonEntriesFromText(
      mistborn,
      'Vin | character | magic: Mistborn (Allomancer) | Street urchin raised into Kelsier’s crew in Luthadel.\nLuthadel | location | region: Central Dominance | Capital of the Final Empire.'
    );
    assert(importedCount === 2, 'Should import 2 Mistborn entries cleanly');

    await saveCanonCollections([...defaults, updatedCollection], repo);
    const reloaded = await loadCanonCollections(repo);
    assert(
      reloaded.some((c) => c.id === 'canon_harry_potter') &&
        reloaded.some((c) => c.id === updatedCollection.id),
      'Reloaded collections preserve both built-in Harry Potter seed and custom Mistborn collection'
    );

    const mistbornBook: BookRecord = {
      id: 'book_mistborn',
      title: 'Ashes of Luthadel',
      universe: 'Cosmere',
      genre: 'Fantasy',
      status: 'in_progress',
      lastPlayedAt: 1,
      activeStoryId: 'story_mistborn',
      characterIds: [],
      description: 'Thieving crew heist.',
      createdAt: 1,
      updatedAt: 1,
      canonSettings: {
        enabled: true,
        collectionId: updatedCollection.id,
        adherenceMode: 'strict_canon',
        deviations: [],
      },
    };
    const resolved = resolveBookCanonConfig({ book: mistbornBook, collections: reloaded });
    const mistbornRetrieval = retrieveRelevantCanonForPrompt({
      collection: resolved.collection,
      bookConfig: resolved.config,
      playerAction: 'Ask Vin about Luthadel',
    });
    assert(
      mistbornRetrieval.retrievedEntries.some((e) => e.canonicalName === 'Vin') &&
        !mistbornRetrieval.retrievedEntries.some((e) => e.canonicalName === 'Hermione Granger'),
      'Custom Mistborn book retrieves Mistborn canon without leaking Harry Potter canon'
    );
  }

  // 8. Accidental ~400-Record Plain-Text Import Forensic Detection, Safe Rollback & Recoverable Backup
  {
    const repo = new InMemoryFullRepo();
    const defaults = await loadCanonCollections(repo);
    const hpBase = defaults.find((c) => c.id === 'canon_harry_potter')!;
    const preExistingCount = hpBase.entries.length;

    // Add a manual single custom entry and an external_cached entry that existed BEFORE the accidental import
    const manualTs = 1_760_000_000_000;
    const manualEntry = {
      id: `harry_potter_character_andromeda_tonks_${manualTs.toString(36)}`,
      universeId: hpBase.id,
      category: 'character' as const,
      canonicalName: 'Andromeda Tonks',
      aliases: ['Andromeda Black'],
      attributes: { house: 'Slytherin' },
      description: 'Ted Tonks wife and Nymphadora Tonks mother.',
      sourceReferences: [
        {
          title: 'User Custom Canon Entry',
          sourceType: 'user_imported' as const,
          reliability: 'authoritative' as const,
          retrievedAt: manualTs,
        },
      ],
      verificationStatus: 'user_custom' as const,
      isCustomOrEdited: true,
      createdAt: manualTs,
      updatedAt: manualTs,
    };

    const cachedEntry = {
      id: 'ext_cached_niffler',
      universeId: hpBase.id,
      category: 'object_spell' as const,
      canonicalName: 'Niffler',
      aliases: [],
      attributes: { classification: 'XXX' },
      description: 'Treasure-seeking magical creature.',
      sourceReferences: [
        {
          title: 'Wizarding World',
          sourceType: 'wizarding_world' as const,
          reliability: 'authoritative' as const,
          retrievedAt: manualTs - 5000,
        },
      ],
      verificationStatus: 'external_cached' as const,
      createdAt: manualTs - 5000,
      updatedAt: manualTs - 5000,
    };

    // Simulate 400 accidental records created by the old plain-text line parser
    const accidentalTs = 1_760_005_555_000;
    const ts36 = accidentalTs.toString(36);
    const accidentalEntries = Array.from({ length: 400 }, (_, idx) => {
      const lineSnippet = `Chapter line ${idx + 1}, Harry walked down the corridor toward the Great Hall.`;
      return {
        id: `harry_potter_character_line_${idx}_${ts36}_${idx}`,
        universeId: hpBase.id,
        category: 'character' as const,
        canonicalName: lineSnippet,
        aliases: [],
        attributes: {},
        description: `Imported canon note for ${lineSnippet}.`,
        sourceReferences: [
          {
            title: 'User Reference Notes',
            sourceType: 'user_imported' as const,
            reliability: 'authoritative' as const,
            retrievedAt: accidentalTs,
          },
        ],
        verificationStatus: 'user_custom' as const,
        isCustomOrEdited: true,
        createdAt: accidentalTs,
        updatedAt: accidentalTs,
      };
    });

    const pollutedCollection = {
      ...hpBase,
      entries: [...hpBase.entries, manualEntry, cachedEntry, ...accidentalEntries],
      updatedAt: accidentalTs,
    };
    const collections = defaults.map((c) => (c.id === hpBase.id ? pollutedCollection : c));
    await saveCanonCollections(collections, repo);

    // 8a. Inspect & detect ONLY the 400 accidental records
    const batches = detectCanonImportBatches(collections);
    assert(batches.length === 1, `Expected 1 detected import batch, got ${batches.length}`);
    const batch = batches[0];
    assert(batch.entryCount === 400, `Expected exactly 400 records in batch, got ${batch.entryCount}`);
    assert(
      batch.preExistingCount === preExistingCount + 2,
      `Expected ${preExistingCount + 2} pre-existing records preserved, got ${batch.preExistingCount}`
    );
    assert(
      batch.looksLikePlainTextMisparse === true,
      'Accidental 400-line prose batch must be flagged as looksLikePlainTextMisparse'
    );
    assert(
      !batch.entryIds.includes(manualEntry.id) && !batch.entryIds.includes(cachedEntry.id),
      'Manual single entry and external_cached entry must NEVER be selected for batch deletion'
    );

    // 8b. Unconfirmed rollback must refuse to delete anything
    let refusedUnconfirmed = false;
    try {
      await rollbackCanonImportBatch({
        collections,
        batchKey: batch.batchKey,
        confirmed: false,
        repository: repo,
      });
    } catch {
      refusedUnconfirmed = true;
    }
    assert(refusedUnconfirmed, 'Rollback MUST fail if confirmed !== true');

    // 8c. Confirmed rollback saves backup FIRST, deletes ONLY the 400 records, preserves everything else
    const rollbackRes = await rollbackCanonImportBatch({
      collections,
      batchKey: batch.batchKey,
      confirmed: true,
      repository: repo,
    });
    assert(rollbackRes.removedCount === 400, 'Confirmed rollback must remove exactly 400 entries');
    assert(
      rollbackRes.preservedCount === preExistingCount + 2,
      'Confirmed rollback must preserve all pre-existing + manual + cached entries'
    );

    const afterRollbackCols = await loadCanonCollections(repo);
    const cleanedHp = afterRollbackCols.find((c) => c.id === hpBase.id)!;
    assert(
      cleanedHp.entries.length === preExistingCount + 2 &&
        cleanedHp.entries.some((e) => e.id === manualEntry.id) &&
        cleanedHp.entries.some((e) => e.id === cachedEntry.id) &&
        cleanedHp.entries.every((e) => !e.id.includes(`_${ts36}_`)),
      'After rollback, ONLY the 400 accidental records are gone and all prior records remain'
    );

    const savedBackups = await loadCanonRollbackBackups(repo);
    assert(
      savedBackups.length === 1 &&
        savedBackups[0].deletedCount === 400 &&
        repo.settings.has(CANON_IMPORT_ROLLBACK_BACKUP_KEY),
      'Recoverable backup of all 400 deleted entries must be persisted before deletion'
    );

    // 8d. Recoverable backup can restore safely if needed
    const restored = await restoreCanonRollbackBackup({
      collections: afterRollbackCols,
      backupId: savedBackups[0].backupId,
      repository: repo,
    });
    assert(restored.restoredCount === 400, 'Restore backup should bring back 400 entries cleanly');
  }

  // 9. Import Prevention: Extension, Prose Rejection, No Broken-JSON Fallback, Atomicity & Preview Confirmation
  {
    const col = createCanonCollection({ name: 'Test Canon', description: 'Validation test' });

    // 9a. Unsupported file extension rejected
    const badExt = validateAndParseCanonImport(col, 'Sirius Black | character | house: Gryffindor | Marauder.', {
      fileName: 'notes.pdf',
    });
    assert(!badExt.ok && badExt.entries.length === 0, 'Unsupported .pdf extension must be rejected');

    // 9b. Unformatted .txt prose rejected completely (0 records)
    const proseTxt = [
      'It was a dark and stormy night in Hogwarts.',
      'Harry looked across the courtyard.',
      'Ron dropped his Chocolate Frog card.',
    ].join('\n');
    const proseAttempt = importCanonEntriesFromText(col, proseTxt, 'novel.txt', {
      fileName: 'novel.txt',
    });
    assert(
      proseAttempt.importedCount === 0 &&
        proseAttempt.updatedCollection.entries.length === 0 &&
        Boolean(proseAttempt.error),
      'Plain .txt prose must be rejected with 0 records created'
    );

    // 9c. Broken JSON must NOT fall back to line parser
    const brokenJson = '[\n  { "canonicalName": "Harry", \n';
    const brokenJsonAttempt = importCanonEntriesFromText(col, brokenJson, 'broken.json', {
      fileName: 'broken.json',
    });
    assert(
      brokenJsonAttempt.importedCount === 0 &&
        brokenJsonAttempt.updatedCollection.entries.length === 0 &&
        String(brokenJsonAttempt.error).toLowerCase().includes('json'),
      'Broken JSON must fail strictly as JSON with zero fallback record creation'
    );

    // 9d. Atomic validation: 2 valid lines + 1 bad line = 0 records created
    const partialBadLines = [
      'Vin | character | metal: Mistborn | Street urchin from Luthadel.',
      'Kelsier | character | metal: Mistborn | Survivor of Hathsin.',
      'This third line is missing pipe delimiters entirely',
    ].join('\n');
    const partialAttempt = importCanonEntriesFromText(col, partialBadLines, 'notes.txt', {
      fileName: 'notes.txt',
    });
    assert(
      partialAttempt.importedCount === 0 && partialAttempt.updatedCollection.entries.length === 0,
      'Atomic import must reject entire file when any line fails validation'
    );

    // 9e. Large valid import (>=10 entries) sets requiresConfirmation + stamps importBatchId
    const twelveValidLines = Array.from(
      { length: 12 },
      (_, idx) =>
        `Entity ${idx + 1} | character | role: Wizard ${idx + 1} | Valid canon description ${idx + 1}.`
    ).join('\n');
    const validatedLarge = validateAndParseCanonImport(col, twelveValidLines, {
      fileName: 'valid_notes.txt',
      sourceLabel: 'Valid Notes',
    });
    assert(
      validatedLarge.ok &&
        validatedLarge.entries.length === 12 &&
        validatedLarge.requiresConfirmation === true &&
        Boolean(validatedLarge.batchId) &&
        validatedLarge.entries.every((e) => e.importBatchId === validatedLarge.batchId),
      'Large valid import must pass validation, stamp importBatchId, and require confirmation'
    );
    const committedLarge = applyValidatedCanonImportEntries(col, validatedLarge.entries);
    assert(
      committedLarge.entries.length === 12,
      'Applying validated preview entries commits all 12 records cleanly'
    );
  }

  console.log('✅ All Canon Knowledge & Retrieval System tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Canon Knowledge test runner crashed:', err);
  process.exit(1);
});
