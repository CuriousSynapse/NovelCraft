import { HARRY_POTTER_DEFAULT_COLLECTION } from '../src/data/harryPotterCanonSeed';
import {
  retrieveRelevantCanonForPrompt,
  upsertCanonEntryInCollection,
} from '../src/services/canonKnowledgeService';
import { validateTurnAgainstCanon } from '../src/services/canonValidationService';
import {
  CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK,
  buildCheckableCanonFacts,
} from '../src/services/canonFactsAuthority';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { executeStoryProgression } from '../src/services/storyProgressionController';
import {
  AiProviderConfig,
  AiRequestDiagnostics,
  BackgroundAsset,
  BookCanonConfig,
  BookRecord,
  CanonCollection,
  CanonFactsAssemblyReport,
  CharacterAsset,
  ImportedStoryRecord,
  SceneConfig,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

function makeBaseCollection(): CanonCollection {
  return JSON.parse(JSON.stringify(HARRY_POTTER_DEFAULT_COLLECTION)) as CanonCollection;
}

function makeScene(locationName: string, characterNames: string[]): SceneConfig {
  return {
    id: `scene_${locationName.toLowerCase().replace(/\s+/g, '_')}`,
    name: locationName,
    backgroundId: 'slytherin_corridor',
    lighting: 'day',
    characters: characterNames.map((name, idx) => ({
      characterId: name.toLowerCase().replace(/\s+/g, '_'),
      characterName: name,
      expression: 'neutral',
      position: idx === 0 ? 'center' : 'right',
    })),
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeDiagnostics(
  provider: 'deepseek' | 'gemini',
  model: string,
  canonFactsReport?: CanonFactsAssemblyReport
): AiRequestDiagnostics {
  return {
    provider,
    model,
    timestamp: Date.now(),
    includedStoryBible: false,
    storyBibleLength: 0,
    includedSummary: false,
    includedRulesCount: 1,
    includedCharacterProfilesCount: 0,
    includedRecentTurnsCount: 1,
    lastPlayerAction: 'Test action',
    promptPreview: '',
    ...(canonFactsReport ? { canonFactsReport } : {}),
  };
}

const sampleBackgrounds: BackgroundAsset[] = [
  {
    id: 'slytherin_corridor',
    name: 'Slytherin Corridor',
    blobId: 'bg_sc',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
];

const sampleCharacters: CharacterAsset[] = [
  {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    expressions: {
      neutral: {
        expression: 'neutral',
        blobId: 'd_n',
        label: 'Neutral',
        mimeType: 'image/png',
        updatedAt: 1,
      },
      smirk: {
        expression: 'smirk',
        blobId: 'd_s',
        label: 'Smirk',
        mimeType: 'image/png',
        updatedAt: 1,
      },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'center',
    tags: [],
    updatedAt: 1,
  },
  {
    id: 'pansy_parkinson',
    name: 'Pansy Parkinson',
    expressions: {
      neutral: {
        expression: 'neutral',
        blobId: 'p_n',
        label: 'Neutral',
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
  {
    id: 'hermione_granger',
    name: 'Hermione Granger',
    expressions: {
      neutral: {
        expression: 'neutral',
        blobId: 'h_n',
        label: 'Neutral',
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
];

function makeBaseBookConfig(overrides?: Partial<BookCanonConfig>): BookCanonConfig {
  return {
    enabled: true,
    collectionId: HARRY_POTTER_DEFAULT_COLLECTION.id,
    adherenceMode: 'strict_canon',
    enableExternalSearch: false,
    deviations: [],
    ...overrides,
  };
}

function makeMockStory(overrides?: Partial<ImportedStoryRecord>): ImportedStoryRecord {
  const now = Date.now();
  return {
    id: 'story_book_a',
    title: 'Book A — Slytherin Intrigue',
    transcriptFileName: 'book_a.json',
    originalTranscriptJson: '[]',
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: ['Pansy Parkinson is romantically interested in Draco Malfoy.'],
    extractedCharacterProfiles: [],
    potentialConflicts: [],
    storyBiblePolicy: 'none',
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'What do you want to ask me about?',
        classification: 'dialogue',
        timestamp: now - 1000,
      },
    ],
    detectedCharacters: ['Draco Malfoy', 'Pansy Parkinson'],
    continuationPoint: {
      locationName: 'Slytherin Corridor',
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'What do you want to ask me about?',
      backgroundId: 'slytherin_corridor',
      characters: [{ characterId: 'draco_malfoy', expression: 'neutral', position: 'center' }],
      choices: [],
    },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMockBook(overrides?: Partial<BookRecord>): BookRecord {
  const now = Date.now();
  return {
    id: 'book_a',
    title: 'Book A — Slytherin Intrigue',
    description: 'Regression test book',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    activeStoryId: 'story_book_a',
    characterIds: ['draco_malfoy', 'pansy_parkinson'],
    lastPlayedAt: now,
    createdAt: now,
    updatedAt: now,
    canonSettings: makeBaseBookConfig(),
    ...overrides,
  };
}

async function runTests() {
  console.log('=== Running Canon Facts Authority & Regression Tests ===\n');

  // =========================================================================
  // TEST 1: Pansy–Draco across ALL 3 storage mechanisms + Gemini/DeepSeek Parity
  // =========================================================================
  {
    console.log('Test 1: Pansy–Draco cross-entity retrieval & Gemini/DeepSeek outgoing request parity...');
    const baseCollection = makeBaseCollection();
    const collectionWithPansy = upsertCanonEntryInCollection(baseCollection, {
      id: 'hp_char_pansy_parkinson',
      canonicalName: 'Pansy Parkinson',
      aliases: ['Pansy'],
      category: 'character',
      attributes: {
        house: 'Slytherin',
        romantic_interest: 'Draco Malfoy',
        status: 'Hogwarts Student',
      },
      relationships: [
        { targetName: 'Draco Malfoy', relation: 'Romantically interested in' },
        { targetName: 'Slytherin', relation: 'Fellow student in' },
      ],
      description: 'Slytherin student who is openly romantically interested in Draco Malfoy.',
      verificationStatus: 'user_custom',
      sourceReferences: [
        { title: 'User Custom Entry', sourceType: 'user_imported', reliability: 'authoritative' },
      ],
      isCustomOrEdited: true,
    });

    // Mechanism A: Book Canon Facts & Rules (`extractedContinuityRules`)
    // Mechanism B: Book AU Deviation (`book.canonSettings.deviations`)
    // Mechanism C: CanonCollection entry with `relationships` + `attributes`
    // Scene ONLY has Draco Malfoy — Pansy is NOT in the scene and NOT named in player action!
    const bookConfig = makeBaseBookConfig({
      deviations: [
        {
          id: 'dev_pansy_draco',
          entityName: 'Pansy Parkinson',
          attributeKey: 'romantic_interest',
          canonicalValue: 'Unspecified',
          bookOverrideValue: 'Romantically interested in Draco Malfoy',
          reason: 'Confirmed book relationship',
          sourceType: 'manual_ui',
          createdAt: Date.now(),
        },
      ],
    });

    const bookCanonRules = [
      'Pansy Parkinson is romantically interested in Draco Malfoy.',
      'Blaise Zabini owes Theodore Nott ten Galleons.',
    ];

    const retrieval = retrieveRelevantCanonForPrompt({
      collection: collectionWithPansy,
      bookConfig,
      bookId: 'book_a',
      bookCanonRules,
      currentScene: makeScene('Slytherin Corridor', ['Draco Malfoy']), // Pansy NOT present
      playerAction: 'I ask Draco about who fancies him around the common room.', // Pansy NOT named
      history: [{ speaker: 'Draco Malfoy', dialogue: 'What are you getting at?' }],
    });

    assert(retrieval.enabled, 'Canon retrieval must be enabled');
    assert(
      retrieval.retrievedEntries.some((e) => e.canonicalName === 'Draco Malfoy'),
      'Draco Malfoy must be retrieved'
    );
    assert(
      retrieval.retrievedEntries.some((e) => e.canonicalName === 'Pansy Parkinson'),
      'Pansy Parkinson MUST be cross-entity retrieved because her canon entry references Draco Malfoy'
    );
    assert(
      retrieval.promptSection.includes('Pansy Parkinson is romantically interested in Draco Malfoy.'),
      'Prompt section must include Tier 1 Book Canon Fact'
    );
    assert(
      retrieval.promptSection.includes('Relationships: Romantically interested in -> Draco Malfoy'),
      'Prompt section must serialize CanonEntityEntry.relationships (previously dropped)'
    );
    assert(
      retrieval.promptSection.includes('romantic_interest: Romantically interested in Draco Malfoy'),
      'Prompt section must serialize all CanonEntityEntry.attributes (with active book AU override)'
    );
    assert(
      retrieval.promptSection.indexOf('BOOK-SPECIFIC CANON FACTS & RULES — TIER 1 HIGHEST AUTHORITY') <
        retrieval.promptSection.indexOf('• Draco Malfoy'),
      'Tier 1–2 Book Canon Facts must appear BEFORE Tier 5 Universe Reference entries'
    );
    assert(
      retrieval.canonFactsReport.included.some(
        (f) => f.sourceKind === 'book_canon_rule' && f.factText.includes('Pansy Parkinson')
      ),
      'canonFactsReport must audit included Book Canon Rule'
    );
    assert(
      retrieval.canonFactsReport.included.some(
        (f) => f.sourceKind === 'book_au_override' && f.factText.includes('Pansy Parkinson')
      ),
      'canonFactsReport must audit included Book AU Override'
    );
    assert(
      retrieval.canonFactsReport.included.some(
        (f) =>
          f.sourceKind === 'universe_canon_entry' &&
          f.label === 'Pansy Parkinson' &&
          Boolean(f.inclusionReason && f.inclusionReason.includes('Cross-entity'))
      ),
      'canonFactsReport must document Cross-entity inclusion reason for Pansy Parkinson'
    );

    // Verify ACTUAL OUTGOING REQUESTS for BOTH DeepSeek and Gemini carry identical Canon Facts + Parity Signature
    let capturedDeepSeekBody: any = null;
    let capturedGeminiBody: any = null;

    const mockFetch: typeof fetch = async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};

      if (url.includes('/api/story/deepseek-proxy')) {
        capturedDeepSeekBody = parsedBody;
        const turnJson = JSON.stringify({
          narration: 'Draco scoffs lightly, glancing down the corridor.',
          speaker: 'Draco Malfoy',
          dialogue: 'Pansy makes her feelings obvious enough, if that is what you mean.',
          locationName: 'Slytherin Corridor',
          backgroundId: 'slytherin_corridor',
          characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'smirk', scale: 1 }],
          choices: [],
        });
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: turnJson } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/story/generate')) {
        capturedGeminiBody = parsedBody;
        return new Response(
          JSON.stringify({
            narration: 'Draco raises an eyebrow.',
            speaker: 'Draco Malfoy',
            dialogue: 'Everyone in Slytherin knows Pansy has her eye on me.',
            locationName: 'Slytherin Corridor',
            backgroundId: 'slytherin_corridor',
            characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'smirk', scale: 1 }],
            choices: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const deepSeekConfig: AiProviderConfig = {
      provider: 'deepseek',
      model: 'deepseek-chat',
      deepseekModel: 'deepseek-chat',
      deepseekApiKey: 'test-key-not-real',
      geminiModel: 'auto',
    };
    const geminiConfig: AiProviderConfig = {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      deepseekModel: 'deepseek-chat',
      geminiModel: 'gemini-3.1-flash-lite',
    };

    const commonParams = {
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      playerAction: 'I ask Draco about who fancies him around the common room.',
      history: [{ speaker: 'Draco Malfoy', dialogue: 'What are you getting at?' }],
      storyBible: '', // Empty Story Bible on purpose — must NOT drop Canon Facts!
      continuityRules: bookCanonRules,
      canonRetrieval: retrieval,
      fetchImpl: mockFetch,
      streamOverride: false,
    };

    const dsTurn = await AiOrchestrator.advanceStory({
      ...commonParams,
      aiConfig: deepSeekConfig,
    });
    const gemTurn = await AiOrchestrator.advanceStory({
      ...commonParams,
      aiConfig: geminiConfig,
    });

    assert(capturedDeepSeekBody !== null, 'DeepSeek request must have been captured');
    assert(capturedGeminiBody !== null, 'Gemini request must have been captured');

    const dsSystemMsg: string = capturedDeepSeekBody.messages[0]?.content || '';
    const dsUserMsg: string =
      capturedDeepSeekBody.messages[capturedDeepSeekBody.messages.length - 1]?.content || '';
    assert(
      dsSystemMsg.includes('CANON FACTS & SOURCE-OF-TRUTH AUTHORITY HIERARCHY'),
      'DeepSeek outgoing system message must include 5-tier Source-of-Truth Hierarchy'
    );
    assert(
      dsUserMsg.includes('Pansy Parkinson is romantically interested in Draco Malfoy.'),
      'DeepSeek outgoing user prompt must include Pansy–Draco Canon Fact'
    );
    assert(
      capturedGeminiBody.canonKnowledgePrompt === retrieval.promptSection,
      'Gemini outgoing canonKnowledgePrompt must match DeepSeek canon knowledge section verbatim'
    );
    assert(
      Array.isArray(capturedGeminiBody.continuityRules) &&
        capturedGeminiBody.continuityRules.includes(
          'Pansy Parkinson is romantically interested in Draco Malfoy.'
        ),
      'Gemini outgoing payload must include Book Canon Facts & Rules even when storyBible is empty'
    );
    assert(
      dsTurn.diagnostics?.canonFactsReport?.providerParitySignature ===
        gemTurn.diagnostics?.canonFactsReport?.providerParitySignature,
      'DeepSeek and Gemini diagnostics must report the exact same providerParitySignature'
    );
    assert(
      Boolean(dsTurn.diagnostics?.assembledPromptSnapshot?.sections.some((s) => s.key === 'canon_facts')),
      'DeepSeek assembledPromptSnapshot must expose canon_facts section for Prompt Inspector'
    );
    assert(
      Boolean(gemTurn.diagnostics?.assembledPromptSnapshot?.sections.some((s) => s.key === 'canon_facts')),
      'Gemini assembledPromptSnapshot must expose canon_facts section for Prompt Inspector'
    );
    console.log('✅ Test 1 passed\n');
  }

  // =========================================================================
  // TEST 2: Contradiction guard & targeted regeneration on Draco's casual denial
  // =========================================================================
  {
    console.log('Test 2: Contradiction guard catches "No, she never looked at me that way." & triggers targeted regeneration...');
    const collection = makeBaseCollection();
    const bookConfig = makeBaseBookConfig();
    const bookCanonRules = ['Pansy Parkinson is romantically interested in Draco Malfoy.'];

    const contradictingTurn: StoryTurn = {
      narration: 'Draco shrugs casually.',
      speaker: 'Draco Malfoy',
      dialogue: 'No, she never looked at me that way.',
      locationName: 'Slytherin Corridor',
      backgroundId: 'slytherin_corridor',
      characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
      choices: [],
    };

    const validation = validateTurnAgainstCanon({
      turn: contradictingTurn,
      collection,
      bookConfig,
      bookCanonRules,
      playerAction: 'I ask Draco if Pansy Parkinson has romantic feelings for him.',
      recentHistory: [
        { speaker: 'Player', dialogue: 'Does Pansy Parkinson like you romantically?' },
      ],
    });

    assert(
      validation.report.contradictions.length >= 1,
      'Validation MUST catch Draco casually denying Pansy Parkinson’s romantic interest'
    );
    assert(
      Boolean(
        validation.correctionFeedback &&
          validation.correctionFeedback.includes('CANON FACT CORRECTION REQUIRED')
      ),
      'Validation must produce actionable correctionFeedback for targeted regeneration'
    );

    // Story-supported obliviousness framing must NOT be falsely flagged
    const obliviousTurn: StoryTurn = {
      narration:
        'Draco was oblivious to the way Pansy watched him across the common room, having failed to notice the signs all term.',
      speaker: 'Draco Malfoy',
      dialogue: 'Pansy? I never really thought about it.',
      locationName: 'Slytherin Corridor',
      backgroundId: 'slytherin_corridor',
      characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
      choices: [],
    };

    const obliviousValidation = validateTurnAgainstCanon({
      turn: obliviousTurn,
      collection,
      bookConfig,
      bookCanonRules,
      playerAction: 'I ask Draco about Pansy.',
    });
    assert(
      obliviousValidation.report.contradictions.length === 0,
      'Explicitly story-framed obliviousness must NOT be falsely flagged'
    );

    // End-to-end executeStoryProgression: first AI draft contradicts -> controller triggers 1 targeted regeneration -> faithful turn committed
    let callCount = 0;
    let secondCallFeedback = '';
    const savedStories: ImportedStoryRecord[] = [];
    const savedBooks: BookRecord[] = [];

    const story = makeMockStory({
      extractedContinuityRules: ['Pansy Parkinson is romantically interested in Draco Malfoy.'],
    });
    const book = makeMockBook();

    const progressionResult = await executeStoryProgression({
      requestId: 'req_pansy_regen_1',
      isRequestActive: () => true,
      actionText: 'I ask Draco if Pansy Parkinson has romantic feelings for him.',
      currentTurn: {
        speaker: 'Draco Malfoy',
        dialogue: 'What do you want to ask me about?',
        locationName: 'Slytherin Corridor',
        backgroundId: 'slytherin_corridor',
        characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
        choices: [],
      },
      history: [{ speaker: 'Draco Malfoy', dialogue: 'What do you want to ask me about?' }],
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
      effectiveBackgroundId: 'slytherin_corridor',
      aiConfig: {
        provider: 'deepseek',
        model: 'deepseek-chat',
        deepseekModel: 'deepseek-chat',
        deepseekApiKey: 'test-key',
      },
      canonCollectionsOverride: [collection],
      repository: {
        saveImportedStory: async (s) => {
          savedStories.push(s);
        },
        saveBook: async (b) => {
          savedBooks.push(b);
        },
        getBook: async () => book,
      },
      generateTurn: async (params): Promise<StoryTurn> => {
        callCount++;
        if (callCount === 1) {
          return {
            ...contradictingTurn,
            diagnostics: makeDiagnostics(
              'deepseek',
              'deepseek-chat',
              params.canonRetrieval?.canonFactsReport
            ),
          };
        }
        secondCallFeedback = params.continuityCorrectionFeedback || '';
        return {
          narration: 'Draco glances away with a guarded smirk, well aware of Pansy’s devotion.',
          speaker: 'Draco Malfoy',
          dialogue: 'Pansy has made her feelings painfully obvious since fourth year.',
          locationName: 'Slytherin Corridor',
          backgroundId: 'slytherin_corridor',
          characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'smirk', scale: 1 }],
          choices: [],
          diagnostics: makeDiagnostics(
            'deepseek',
            'deepseek-chat',
            params.canonRetrieval?.canonFactsReport
          ),
        };
      },
    });

    assert(callCount === 2, `Expected targeted regeneration (2 calls), got ${callCount}`);
    assert(
      secondCallFeedback.includes('CANON FACT CORRECTION REQUIRED'),
      'Regeneration prompt must inject CANON FACT CORRECTION REQUIRED feedback'
    );
    assert(
      progressionResult.status === 'committed',
      `Expected committed status, got ${progressionResult.status}`
    );
    assert(
      progressionResult.status === 'committed' &&
        progressionResult.nextTurn.dialogue.includes('painfully obvious'),
      'Committed turn must be the faithful regenerated response'
    );
    assert(
      progressionResult.status === 'committed' &&
        Boolean(progressionResult.nextTurn.diagnostics?.canonFactsReport),
      'Committed turn diagnostics must carry canonFactsReport for Prompt Inspector'
    );
    console.log('✅ Test 2 passed\n');
  }

  // =========================================================================
  // TEST 3: Deliberate Tier 2 user-approved update supersedes older fact cleanly
  // =========================================================================
  {
    console.log('Test 3: User-approved Tier 2 update cleanly supersedes earlier romantic fact...');
    const collection = makeBaseCollection();
    const bookConfig = makeBaseBookConfig({
      deviations: [
        {
          id: 'dev_pansy_updated',
          entityName: 'Pansy Parkinson',
          attributeKey: 'romantic_interest',
          canonicalValue: 'Romantically interested in Draco Malfoy',
          bookOverrideValue: 'Pansy Parkinson is no longer romantically interested in Draco Malfoy',
          reason: 'User-approved story development after Yule Ball fallout',
          sourceType: 'canon_review_confirmation',
          createdAt: Date.now() + 5000,
        },
      ],
    });

    const checkable = buildCheckableCanonFacts({
      bookCanonRules: ['Pansy Parkinson is romantically interested in Draco Malfoy.'],
      effectiveDeviations: bookConfig.deviations,
      entries: [],
      allKnownEntries: collection.entries,
    });

    const pansyDracoFacts = checkable.filter(
      (f) => f.factText.includes('Pansy Parkinson') && f.factText.includes('Draco Malfoy')
    );
    assert(
      pansyDracoFacts.length === 1 && pansyDracoFacts[0].isNegatedRomanticFact === true,
      'Newer user-approved Tier 2 negated update must cleanly supersede older romantic fact'
    );

    const updatedTurn: StoryTurn = {
      narration: 'Draco exhales quietly.',
      speaker: 'Draco Malfoy',
      dialogue: 'Pansy is no longer interested in me romantically after what happened.',
      locationName: 'Slytherin Corridor',
      backgroundId: 'slytherin_corridor',
      characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
      choices: [],
    };

    const validation = validateTurnAgainstCanon({
      turn: updatedTurn,
      collection,
      bookConfig,
      bookCanonRules: ['Pansy Parkinson is romantically interested in Draco Malfoy.'],
      playerAction: 'Ask Draco about Pansy now.',
    });

    assert(
      validation.report.contradictions.length === 0,
      'Turn reflecting deliberate Tier 2 user-approved update must have 0 contradictions'
    );
    console.log('✅ Test 3 passed\n');
  }

  // =========================================================================
  // TEST 4: Unrelated Canon Facts preserved & smart retrieval (no blind dump)
  // =========================================================================
  {
    console.log('Test 4: Unrelated Canon Facts preserved cleanly & excluded with explicit reasons when irrelevant...');
    const collection = makeBaseCollection();
    const bookConfig = makeBaseBookConfig();
    const bookCanonRules = ['Pansy Parkinson is romantically interested in Draco Malfoy.'];

    // Scene only has Draco Malfoy — Lord Voldemort & Luna Lovegood are unrelated
    const retrieval = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig,
      bookId: 'book_a',
      bookCanonRules,
      currentScene: makeScene('Slytherin Corridor', ['Draco Malfoy']),
      playerAction: 'Draco checks his wand pocket.',
      history: [],
    });

    assert(
      !retrieval.retrievedEntries.some((e) => e.canonicalName === 'Lord Voldemort'),
      'Unrelated Lord Voldemort entry should NOT be dumped into prompt'
    );
    assert(
      retrieval.canonFactsReport.excluded.some(
        (f) => f.label === 'Lord Voldemort' && Boolean(f.exclusionReason && f.exclusionReason.length > 0)
      ),
      'Excluded unrelated universe fact must appear in excluded list with an explicit reason'
    );
    assert(
      collection.entries.some((e) => e.canonicalName === 'Lord Voldemort'),
      'Unrelated Canon Facts must remain completely intact in storage'
    );

    // When Luna Lovegood enters the scene, she IS retrieved
    const lunaRetrieval = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig,
      bookId: 'book_a',
      bookCanonRules,
      currentScene: makeScene('Great Hall', ['Luna Lovegood']),
      playerAction: 'Luna tilts her head and speaks about Nargles.',
      history: [],
    });
    assert(
      lunaRetrieval.retrievedEntries.some((e) => e.canonicalName === 'Luna Lovegood'),
      'Luna Lovegood must be retrieved once she becomes active in the scene'
    );
    console.log('✅ Test 4 passed\n');
  }

  // =========================================================================
  // TEST 5: Conflicting Story Memory, Conversation History, Summary & Profile (NON-DESTRUCTIVE)
  // =========================================================================
  {
    console.log('Test 5: Non-destructive conflict detection across Story Memory, History, Profiles, and Summary...');
    const collection = makeBaseCollection();
    const bookConfig = makeBaseBookConfig();
    const bookCanonRules = ['Pansy Parkinson is romantically interested in Draco Malfoy.'];
    const now = Date.now();

    const storyMemory: StoryMemoryState = {
      version: 1,
      currentLocation: 'Slytherin Corridor',
      relationships: [
        {
          id: 'rel_conflict_1',
          participants: ['Pansy Parkinson', 'Draco Malfoy'],
          type: 'romantic',
          summary: 'Purely platonic; she never had any romantic feelings for Draco Malfoy.',
          impact: 'No romantic interest between them.',
          sourceTurnIds: ['turn_old_1'],
          sourceMessageIds: ['msg_old_1'],
          createdAt: now,
          updatedAt: now,
        },
      ],
      facts: [
        {
          id: 'fact_conflict_1',
          summary: 'Draco insisted Pansy Parkinson never looked at him that way and has no romantic interest in Draco Malfoy.',
          category: 'settled_fact',
          subjects: ['Pansy Parkinson', 'Draco Malfoy'],
          knownBy: ['Draco Malfoy', 'Player'],
          sourceTurnIds: ['turn_old_1'],
          sourceMessageIds: ['msg_old_1'],
          confidence: 'confirmed',
          createdAt: now,
          updatedAt: now,
        },
      ],
      agreements: [],
      characterKnowledge: {},
      events: [],
      updatedAt: now,
    };
    const memorySnapshotBefore = JSON.stringify(storyMemory);

    const history = [
      { speaker: 'Player', dialogue: 'Does Pansy Parkinson like you?' },
      { speaker: 'Draco Malfoy', dialogue: 'No, she never looked at me that way.' },
    ];
    const historySnapshotBefore = JSON.stringify(history);

    const storySoFarSummary =
      'Earlier in the corridor, Draco claimed Pansy Parkinson had zero romantic interest in Draco Malfoy.';

    const retrieval = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig,
      bookId: 'book_a',
      bookCanonRules,
      storyMemory,
      history,
      storySoFarSummary,
      currentScene: makeScene('Slytherin Corridor', ['Draco Malfoy']),
      playerAction: 'Ask Draco about Pansy again.',
    });

    assert(
      retrieval.canonFactsReport.conflicts.length >= 3,
      `Expected conflicts from Story Memory fact, relationship, history, and summary; got ${retrieval.canonFactsReport.conflicts.length}`
    );
    const conflictSources = new Set(retrieval.canonFactsReport.conflicts.map((c) => c.conflictSource));
    assert(conflictSources.has('story_memory_fact'), 'Must detect conflicting Story Memory fact');
    assert(
      conflictSources.has('story_memory_relationship'),
      'Must detect conflicting Story Memory relationship'
    );
    assert(
      conflictSources.has('conversation_history'),
      'Must detect conflicting Conversation History line'
    );
    assert(conflictSources.has('story_summary'), 'Must detect conflicting Story So Far Summary');
    assert(
      retrieval.promptSection.includes('DETECTED CONFLICTS WITH LOWER-PRIORITY CONTEXT'),
      'Prompt section must explicitly surface detected conflicts telling AI that Tier 1–2 Canon Facts win'
    );

    // STRICT NON-DESTRUCTIVE CHECK: neither Story Memory nor History may be mutated or deleted
    assert(
      JSON.stringify(storyMemory) === memorySnapshotBefore,
      'Story Memory MUST NOT be mutated or deleted by conflict detection'
    );
    assert(
      JSON.stringify(history) === historySnapshotBefore,
      'Conversation History MUST NOT be mutated or deleted by conflict detection'
    );
    console.log('✅ Test 5 passed\n');
  }

  // =========================================================================
  // TEST 6: Book Isolation & StoryBiblePolicy='none' Independence
  // =========================================================================
  {
    console.log('Test 6: Book isolation & Canon Facts preserved even when storyBiblePolicy="none" and storyBibleText=""...');
    const collection = makeBaseCollection();
    const bookAConfig = makeBaseBookConfig({
      deviations: [
        {
          id: 'dev_book_a_only',
          entityName: 'Pansy Parkinson',
          attributeKey: 'romantic_interest',
          canonicalValue: 'Unspecified',
          bookOverrideValue: 'Romantically interested in Draco Malfoy',
          sourceType: 'manual_ui',
          createdAt: Date.now(),
        },
      ],
    });
    const bookBConfig = makeBaseBookConfig({
      deviations: [],
    });

    const retrievalA = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig: bookAConfig,
      bookId: 'book_a',
      bookCanonRules: ['Pansy Parkinson is romantically interested in Draco Malfoy.'],
      currentScene: makeScene('Slytherin Corridor', ['Draco Malfoy']),
      playerAction: 'Speak with Draco.',
      history: [],
    });

    const retrievalB = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig: bookBConfig,
      bookId: 'book_b',
      bookCanonRules: [],
      currentScene: makeScene('Slytherin Corridor', ['Draco Malfoy']),
      playerAction: 'Speak with Draco.',
      history: [],
    });

    assert(
      retrievalA.promptSection.includes('Pansy Parkinson is romantically interested in Draco Malfoy.'),
      'Book A must include Book A Canon Fact'
    );
    assert(
      !retrievalB.promptSection.includes('Pansy Parkinson is romantically interested in Draco Malfoy.') &&
        !retrievalB.promptSection.includes('dev_book_a_only') &&
        !retrievalB.promptSection.includes('Romantically interested in Draco Malfoy'),
      'Book A Canon Facts and AU Overrides MUST NEVER leak into Book B'
    );

    // Even when storyBiblePolicy === 'none' and editedStoryBibleText === '', executeStoryProgression MUST still pass Book A's Canon Facts!
    let capturedPromptCanon = '';
    let capturedContinuityRules: string[] = [];
    const storyNoBible = makeMockStory({
      storyBiblePolicy: 'none',
      editedStoryBibleText: '',
      extractedContinuityRules: ['Pansy Parkinson is romantically interested in Draco Malfoy.'],
    });
    const bookA = makeMockBook({ canonSettings: bookAConfig });

    await executeStoryProgression({
      requestId: 'req_no_bible_canon',
      isRequestActive: () => true,
      actionText: 'I greet Draco in the corridor.',
      currentTurn: {
        speaker: 'Draco Malfoy',
        dialogue: 'What now?',
        locationName: 'Slytherin Corridor',
        backgroundId: 'slytherin_corridor',
        characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
        choices: [],
      },
      history: [{ speaker: 'Draco Malfoy', dialogue: 'What now?' }],
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      activeStory: storyNoBible,
      activeBook: bookA,
      stagedCharacters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
      effectiveBackgroundId: 'slytherin_corridor',
      aiConfig: { provider: 'gemini', model: 'gemini-3.1-flash-lite', geminiModel: 'gemini-3.1-flash-lite' },
      canonCollectionsOverride: [collection],
      repository: {
        saveImportedStory: async () => {},
        saveBook: async () => {},
        getBook: async () => bookA,
      },
      generateTurn: async (params): Promise<StoryTurn> => {
        capturedPromptCanon = params.canonRetrieval?.promptSection || '';
        capturedContinuityRules = params.continuityRules || [];
        return {
          narration: 'Draco nods curtly.',
          speaker: 'Draco Malfoy',
          dialogue: 'Keep it brief.',
          locationName: 'Slytherin Corridor',
          backgroundId: 'slytherin_corridor',
          characters: [{ characterId: 'draco_malfoy', position: 'center', expression: 'neutral', scale: 1 }],
          choices: [],
        };
      },
    });

    assert(
      capturedPromptCanon.includes('Pansy Parkinson is romantically interested in Draco Malfoy.'),
      'Book Canon Facts must STILL be injected when storyBiblePolicy="none" and storyBibleText=""'
    );
    assert(
      capturedContinuityRules.includes('Pansy Parkinson is romantically interested in Draco Malfoy.'),
      'continuityRules must STILL be forwarded when storyBiblePolicy="none"'
    );
    console.log('✅ Test 6 passed\n');
  }

  // =========================================================================
  // TEST 7: Large Canon Facts payload (>3,500 chars) has zero silent 3,200-char truncation
  // =========================================================================
  {
    console.log('Test 7: Large Canon Facts payload (>3,500 chars) preserved without silent 3,200-char cutoff...');
    const collection = makeBaseCollection();
    const bookConfig = makeBaseBookConfig();
    const manyBookRules = Array.from({ length: 28 }, (_, i) =>
      i === 27
        ? 'FINAL_CRITICAL_FACT_28: Pansy Parkinson is romantically interested in Draco Malfoy and keeps a silver locket with his initials.'
        : `BOOK_FACT_${i + 1}: Established continuity detail #${i + 1} regarding Slytherin house politics, family alliances, and school term schedules in this book.`
    );

    const retrieval = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig,
      bookId: 'book_a',
      bookCanonRules: manyBookRules,
      currentScene: makeScene('Slytherin Corridor', ['Draco Malfoy']),
      playerAction: 'Speak with Draco.',
      history: [],
    });

    assert(
      retrieval.promptSection.length > 3500,
      `Expected large Canon Facts prompt > 3500 chars, got ${retrieval.promptSection.length}`
    );
    assert(
      retrieval.promptSection.includes('FINAL_CRITICAL_FACT_28'),
      '28th Book Canon Fact must NOT be silently sliced off at 2600 or 3200 chars'
    );
    assert(
      retrieval.canonFactsReport.included.some((f) => f.factText.includes('FINAL_CRITICAL_FACT_28')),
      'Prompt Inspector canonFactsReport must confirm inclusion of FINAL_CRITICAL_FACT_28'
    );

    assert(
      CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK.includes('1. EXPLICIT USER-ESTABLISHED FACTS') &&
        CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK.includes('5. GENERAL CHARACTER KNOWLEDGE'),
      'Shared hierarchy block must articulate all 5 authority tiers'
    );
    console.log('✅ Test 7 passed\n');
  }

  console.log('🎉 ALL 7 CANON FACTS AUTHORITY & REGRESSION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test suite failed with error:', err);
  process.exit(1);
});
