import assert from 'node:assert/strict';
import {
  buildCodexPromptContext,
  createEmptyBookCanonCodex,
  deleteCodexCharacter,
  filterCodexCharacters,
  filterCodexRelationships,
  getCharacterDeletionImpact,
  getRelationshipsForCharacter,
  linkStoryMemoryToCodex,
  migrateExistingDataIntoCodex,
  remapBookCanonCodex,
  upsertCodexCharacter,
  upsertCodexGeneralFact,
  upsertCodexRelationship,
  upsertCodexTimelineEvent,
  upsertCodexWorldLore,
  validateTurnAgainstCodex,
} from '../src/services/bookCanonCodexService';
import {
  resolveBookCanonConfig,
  retrieveRelevantCanonForPrompt,
} from '../src/services/canonKnowledgeService';
import { validateTurnAgainstCanon } from '../src/services/canonValidationService';
import {
  BookCanonConfig,
  BookRecord,
  CanonCollection,
  CharacterAsset,
  ImportedStoryRecord,
  SceneConfig,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';

let passed = 0;
let failed = 0;

function runTest(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err?.stack || err?.message || err}`);
    failed++;
  }
}

console.log('\n=== Book Canon: Character & Relationship Codex Tests ===\n');

runTest('1. Full 5-section structured CRUD with multi-type asymmetric relationships and cross-navigation', () => {
  let codex = createEmptyBookCanonCodex(1000);

  const r1 = upsertCodexCharacter(codex, {
    name: 'Blaise Zabini',
    aliases: ['Zabini'],
    linkedAssetId: 'char_blaise_asset',
    age: '16',
    demographicDetails: 'Pure-blood wizard, Sixth Year',
    narrativeRole: 'ally',
    affiliations: ['Slytherin', 'Slug Club'],
    backgroundHistory: 'Raised by his fiercely independent mother; observant outsider in Slytherin politics.',
    corePersonality: 'Controlled, analytical, dryly candid, guarded',
    valuesAndBeliefs: 'Values discretion, loyalty earned through honesty, and self-possession.',
    motivationsAndAmbitions: 'Protect his inner circle from reckless fallout.',
    strengths: ['Composed under pressure', 'Perceptive'],
    weaknesses: ['Emotionally guarded'],
    fearsAndInsecurities: ['Being manipulated by family expectations'],
    speechPatternsAndVocabulary: 'Measured, crisp, plainspoken when serious.',
    behaviouralTendencies: 'Lowers his voice and slows cadence when delivering difficult truths.',
    boundariesAndConstraints: ['Never shouts recklessly in public corridors.'],
    customAttributes: { House: 'Slytherin', Year: 'Sixth Year' },
    tags: ['inner-circle', 'confidant'],
  });
  codex = r1.codex;
  const blaise = r1.character;

  const r2 = upsertCodexCharacter(codex, {
    name: 'Draco Malfoy',
    aliases: ['Malfoy'],
    linkedAssetId: 'char_draco_asset',
    age: '16',
    narrativeRole: 'deuteragonist',
    affiliations: ['Slytherin'],
    corePersonality: 'Proud, intense, defensive yet fiercely loyal once committed',
    strengths: ['Sharp intellect'],
    weaknesses: ['Pride', 'Internalizes guilt'],
    fearsAndInsecurities: ['Failing family obligations'],
    boundariesAndConstraints: ['Does not casually admit vulnerability to strangers.'],
    customAttributes: { House: 'Slytherin' },
    tags: ['inner-circle'],
  });
  codex = r2.codex;
  const draco = r2.character;

  const r3 = upsertCodexCharacter(codex, {
    name: 'Pansy Parkinson',
    aliases: ['Pansy'],
    narrativeRole: 'rival',
    affiliations: ['Slytherin'],
    corePersonality: 'Possessive, sharp-tongued, status-conscious',
    strengths: ['Social leverage'],
    weaknesses: ['Jealousy'],
    fearsAndInsecurities: ['Losing social standing'],
    boundariesAndConstraints: [],
    customAttributes: { House: 'Slytherin' },
    tags: ['slytherin-court'],
  });
  codex = r3.codex;
  const pansy = r3.character;

  // Multi-type overlapping relationship with asymmetric perspectives
  const relRes = upsertCodexRelationship(codex, {
    characterAId: pansy.id,
    characterBId: draco.id,
    relationshipTypes: ['Housemate', 'Unrequited Crush', 'Social Ally'],
    description: 'Pansy is fiercely devoted to Draco, while Draco keeps her at arm’s length.',
    perspectiveAtoB: 'Pansy is deeply in love with Draco and fiercely protective of her place beside him.',
    perspectiveBtoA: 'Draco is cold and indifferent romantically; he sees her only as a familiar Slytherin ally.',
    sharedHistory: 'Years of shared Slytherin social circles since First Year.',
    establishedDynamics: 'Pansy hovers closely while Draco deflects with cool formality.',
    boundariesAndTensions: 'Draco refuses to encourage romantic expectations.',
    tags: ['asymmetric'],
  });
  codex = relRes.codex;

  // World & Lore, Timeline, General Facts
  const loreRes = upsertCodexWorldLore(codex, {
    title: 'Slytherin Common Room',
    category: 'location',
    summary: 'Subterranean common room beneath the Black Lake where house hierarchy is enforced quietly.',
    relatedCharacterIds: [blaise.id, draco.id, pansy.id],
    customAttributes: { Location: 'Hogwarts Dungeons' },
    tags: ['slytherin'],
  });
  codex = loreRes.codex;

  const evtRes = upsertCodexTimelineEvent(codex, {
    title: 'Sixth Year Welcome Feast',
    eraOrDate: 'September 1, 1996',
    chronologicalOrder: 1,
    summary: 'Tensions rise across Slytherin table as rumors circulate.',
    participantCharacterIds: [blaise.id, draco.id],
    locationName: 'Great Hall',
    consequences: 'Blaise resolves to speak plainly in private.',
    tags: ['sixth-year'],
  });
  codex = evtRes.codex;

  const factRes = upsertCodexGeneralFact(codex, {
    statement: 'In this book, Blaise Zabini is strictly Slytherin and never gossips openly in the Great Hall.',
    scope: 'character',
    priority: 'authoritative',
    relatedCharacterIds: [blaise.id],
    relatedRelationshipIds: [],
    tags: ['canon-rule'],
  });
  codex = factRes.codex;

  assert.equal(codex.characters.length, 3);
  assert.equal(codex.relationships.length, 1);
  assert.equal(codex.worldLore.length, 1);
  assert.equal(codex.timelineEvents.length, 1);
  assert.equal(codex.generalFacts.length, 1);

  // Bidirectional asymmetric cross-navigation
  const fromPansy = getRelationshipsForCharacter(codex, pansy.id);
  const fromDraco = getRelationshipsForCharacter(codex, draco.id);
  assert.equal(fromPansy.length, 1);
  assert.equal(fromDraco.length, 1);
  assert.match(fromPansy[0].perspectiveFromThis || '', /deeply in love/i);
  assert.match(fromPansy[0].perspectiveFromOther || '', /cold and indifferent/i);
  assert.match(fromDraco[0].perspectiveFromThis || '', /cold and indifferent/i);
  assert.match(fromDraco[0].perspectiveFromOther || '', /deeply in love/i);

  // Search & Filter
  const slytherins = filterCodexCharacters(codex, { affiliation: 'Slytherin' });
  assert.equal(slytherins.length, 3);
  const rivals = filterCodexCharacters(codex, { role: 'rival' });
  assert.equal(rivals.length, 1);
  assert.equal(rivals[0].name, 'Pansy Parkinson');
  const asymRels = filterCodexRelationships(codex, { relationshipType: 'Unrequited Crush' });
  assert.equal(asymRels.length, 1);
});

runTest('2. Safe character deletion cleans up relationships and all dangling references', () => {
  let codex = createEmptyBookCanonCodex(2000);
  const a = upsertCodexCharacter(codex, {
    name: 'Alice Vance',
    aliases: [],
    narrativeRole: 'protagonist',
    affiliations: [],
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: {},
    tags: [],
  });
  codex = a.codex;
  const b = upsertCodexCharacter(codex, {
    name: 'Marcus Flint',
    aliases: [],
    narrativeRole: 'rival',
    affiliations: [],
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: {},
    tags: [],
  });
  codex = b.codex;

  const rel = upsertCodexRelationship(codex, {
    characterAId: a.character.id,
    characterBId: b.character.id,
    relationshipTypes: ['Rival'],
    description: 'Quidditch rivals.',
    tags: [],
  });
  codex = rel.codex;

  codex = upsertCodexWorldLore(codex, {
    title: 'Quidditch Pitch',
    category: 'location',
    summary: 'Pitch.',
    relatedCharacterIds: [a.character.id, b.character.id],
    customAttributes: {},
    tags: [],
  }).codex;

  codex = upsertCodexGeneralFact(codex, {
    statement: 'Marcus and Alice competed in Year 5.',
    scope: 'relationship',
    priority: 'standard',
    relatedCharacterIds: [a.character.id, b.character.id],
    relatedRelationshipIds: [rel.relationship.id],
    tags: [],
  }).codex;

  const impact = getCharacterDeletionImpact(codex, b.character.id);
  assert.equal(impact.affectedRelationshipIds.length, 1);
  assert.equal(impact.affectedWorldLoreCount, 1);
  assert.equal(impact.affectedGeneralFactCount, 1);

  const deleted = deleteCodexCharacter(codex, b.character.id);
  assert.equal(deleted.codex.characters.length, 1);
  assert.equal(deleted.codex.relationships.length, 0);
  assert.deepEqual(deleted.codex.worldLore[0].relatedCharacterIds, [a.character.id]);
  assert.deepEqual(deleted.codex.generalFacts[0].relatedCharacterIds, [a.character.id]);
  assert.deepEqual(deleted.codex.generalFacts[0].relatedRelationshipIds, []);
});

runTest('3. Non-destructive idempotent migration preserves legacy rules & manual edits and links StoryMemoryState', () => {
  const assets: CharacterAsset[] = [
    {
      id: 'asset_hermione',
      name: 'Hermione Granger',
      aliases: ['Hermione'],
      role: 'ally',
      description: 'Brilliant Gryffindor scholar.',
      expressions: {},
      defaultExpression: 'neutral',
      defaultScale: 1,
      defaultPosition: 'center',
      createdAt: 100,
      updatedAt: 100,
    },
    {
      id: 'asset_draco',
      name: 'Draco Malfoy',
      aliases: ['Draco'],
      role: 'rival',
      description: 'Slytherin prefect.',
      expressions: {},
      defaultExpression: 'neutral',
      defaultScale: 1,
      defaultPosition: 'right',
      createdAt: 100,
      updatedAt: 100,
    },
  ];

  const storyMemory: StoryMemoryState = {
    version: 1,
    updatedAt: 500,
    agreements: [],
    facts: [],
    events: [],
    characterKnowledge: {
      hermione_granger: {
        characterKey: 'hermione_granger',
        characterId: 'asset_hermione',
        characterName: 'Hermione Granger',
        knownFacts: [],
        beliefs: [],
        unawareOf: ['Draco repaired the Vanishing Cabinet in the Room of Requirement'],
        obligations: [],
        updatedAt: 500,
      },
    },
    relationships: [
      {
        id: 'rel_mem_1',
        participants: ['Hermione Granger', 'Draco Malfoy'],
        type: 'conflict',
        summary: 'Argued sharply in the library corridor.',
        sourceTurnIds: ['turn_1'],
        sourceMessageIds: ['msg_1'],
        createdAt: 500,
        updatedAt: 500,
      },
    ],
  };

  const activeStory = {
    id: 'story_1',
    title: 'Test Book',
    rawContent: '',
    parsedMessages: [],
    detectedCharacters: ['Hermione Granger', 'Draco Malfoy'],
    extractedContinuityRules: [
      'Hermione Granger never skips Arithmancy class without a grave emergency.',
    ],
    extractedCharacterProfiles: [
      {
        name: 'Hermione Granger',
        role: 'ally',
        personality: 'Analytical, principled, fiercely loyal',
        facts: ['Gryffindor prefect and top student.'],
        relationships: ['Academic rival with Draco Malfoy.'],
      },
    ],
    storyMemory,
    createdAt: 100,
  } as unknown as ImportedStoryRecord;

  const collection: CanonCollection = {
    id: 'col_hp',
    name: 'Harry Potter',
    universeSlug: 'harry_potter',
    description: 'HP Canon',
    authoritativeSources: [],
    entries: [
      {
        id: 'ent_hogwarts',
        universeId: 'col_hp',
        category: 'location',
        canonicalName: 'Hogwarts Library',
        aliases: [],
        attributes: { Overseer: 'Madam Pince' },
        description: 'Quiet repository of magical texts.',
        sourceReferences: [],
        verificationStatus: 'verified_canon',
        createdAt: 100,
        updatedAt: 100,
      },
    ],
    createdAt: 100,
    updatedAt: 100,
  };

  // Pre-seed manual character note to verify migration NEVER overwrites manual edits
  const seeded = upsertCodexCharacter(createEmptyBookCanonCodex(100), {
    name: 'Hermione Granger',
    aliases: [],
    narrativeRole: 'deuteragonist',
    affiliations: ['Gryffindor'],
    corePersonality: 'USER MANUAL PERSONALITY OVERRIDE',
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: {},
    tags: [],
  }).codex;

  const firstRun = migrateExistingDataIntoCodex({
    existingCodex: seeded,
    characterAssets: assets,
    activeStory,
    collection,
    storyMemory,
    includeUniverseCollection: true,
    now: 1000,
  });

  assert.equal(firstRun.changed, true);
  assert.equal(firstRun.codex.characters.length, 2);
  assert.equal(firstRun.codex.relationships.length, 1);
  assert.equal(firstRun.codex.worldLore.length, 1);
  assert.equal(firstRun.codex.generalFacts.length, 1);

  const hermione = firstRun.codex.characters.find((c) => c.name === 'Hermione Granger')!;
  assert.equal(hermione.corePersonality, 'USER MANUAL PERSONALITY OVERRIDE');
  assert.equal(hermione.linkedAssetId, 'asset_hermione');

  // Legacy continuity rules untouched!
  assert.equal(activeStory.extractedContinuityRules.length, 1);

  // StoryMemoryState linked by stable canonCharacterId & canonRelationshipId!
  assert.equal(
    firstRun.nextStoryMemory?.characterKnowledge.hermione_granger.canonCharacterId,
    hermione.id
  );
  assert.equal(
    firstRun.nextStoryMemory?.relationships[0].canonRelationshipId,
    firstRun.codex.relationships[0].id
  );

  // Idempotency check: second run adds zero duplicates
  const secondRun = migrateExistingDataIntoCodex({
    existingCodex: firstRun.codex,
    characterAssets: assets,
    activeStory,
    collection,
    storyMemory: firstRun.nextStoryMemory,
    includeUniverseCollection: true,
    now: 2000,
  });
  assert.equal(secondRun.audit.addedCharacters, 0);
  assert.equal(secondRun.audit.addedRelationships, 0);
  assert.equal(secondRun.audit.addedWorldLore, 0);
  assert.equal(secondRun.audit.addedGeneralFacts, 0);
  assert.equal(secondRun.codex.characters.length, 2);
});

runTest('4. Relevance-aware AI retrieval injects ONLY active/mentioned characters & asymmetric relationships', () => {
  let codex = createEmptyBookCanonCodex(1000);
  const blaise = upsertCodexCharacter(codex, {
    name: 'Blaise Zabini',
    aliases: [],
    linkedAssetId: 'asset_blaise',
    narrativeRole: 'ally',
    affiliations: ['Slytherin'],
    corePersonality: 'Composed, controlled, candid',
    speechPatternsAndVocabulary: 'Measured, deliberate sentences.',
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: ['Never loses composure in casual conversation.'],
    customAttributes: { House: 'Slytherin' },
    tags: [],
  });
  codex = blaise.codex;

  const draco = upsertCodexCharacter(codex, {
    name: 'Draco Malfoy',
    aliases: [],
    linkedAssetId: 'asset_draco',
    narrativeRole: 'deuteragonist',
    affiliations: ['Slytherin'],
    corePersonality: 'Guarded, proud',
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: { House: 'Slytherin' },
    tags: [],
  });
  codex = draco.codex;

  const hagrid = upsertCodexCharacter(codex, {
    name: 'Rubeus Hagrid',
    aliases: ['Hagrid'],
    narrativeRole: 'supporting',
    affiliations: ['Hogwarts Staff'],
    corePersonality: 'Warm, boisterous, fond of magical creatures',
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: {},
    tags: [],
  });
  codex = hagrid.codex;

  codex = upsertCodexRelationship(codex, {
    characterAId: blaise.character.id,
    characterBId: draco.character.id,
    relationshipTypes: ['Confidant', 'Housemate'],
    description: 'Quiet mutual respect tempered by Slytherin caution.',
    perspectiveAtoB: 'Blaise sees through Draco’s bravado and tries to warn him before pride ruins him.',
    perspectiveBtoA: 'Draco trusts Blaise’s discretion more than anyone else in the house.',
    tags: [],
  }).codex;

  const scene: SceneConfig = {
    id: 'scene_corridor',
    name: 'Slytherin Dungeon Corridor',
    backgroundId: 'bg_dungeon',
    createdAt: 1000,
    updatedAt: 1000,
    characters: [
      {
        characterId: 'asset_blaise',
        characterName: 'Blaise Zabini',
        expression: 'serious',
        position: 'center',
      },
    ],
  };

  const memory: StoryMemoryState = {
    version: 1,
    updatedAt: 1000,
    agreements: [],
    facts: [],
    events: [],
    characterKnowledge: {
      blaise_zabini: {
        characterKey: 'blaise_zabini',
        canonCharacterId: blaise.character.id,
        characterName: 'Blaise Zabini',
        knownFacts: [
          {
            id: 'kf_1',
            summary: 'Pansy has been spreading rumors in the common room.',
            acquisition: 'witnessed',
            timestamp: 900,
          },
        ],
        beliefs: [],
        unawareOf: ['Draco made an Unbreakable Vow'],
        obligations: [],
        updatedAt: 900,
      },
    },
    relationships: [],
  };

  const codexCtx = buildCodexPromptContext({
    codex,
    currentScene: scene,
    playerAction: 'Ask Blaise how Draco will react if I tell him what Pansy said.',
    history: [],
    storyMemory: memory,
  });

  // Blaise & Draco included; irrelevant Rubeus Hagrid excluded (no blind dumping!)
  assert.equal(codexCtx.matchedCharacterIds.includes(blaise.character.id), true);
  assert.equal(codexCtx.matchedCharacterIds.includes(draco.character.id), true);
  assert.equal(codexCtx.matchedCharacterIds.includes(hagrid.character.id), false);
  assert.match(codexCtx.promptSection, /Blaise Zabini → Draco Malfoy Perspective \(Asymmetric\)/);
  assert.match(codexCtx.promptSection, /Draco Malfoy → Blaise Zabini Perspective \(Asymmetric\)/);
  assert.match(codexCtx.promptSection, /UNAWARE OF \(DO NOT LEAK\): Draco made an Unbreakable Vow/);
  assert.doesNotMatch(codexCtx.promptSection, /Rubeus Hagrid/);

  // Unified retrieval works even without a linked Universe CanonCollection (Gemini + DeepSeek parity)
  const bookConfig: BookCanonConfig = {
    enabled: true,
    adherenceMode: 'strict_canon',
    deviations: [],
    codex,
  };
  const resolved = resolveBookCanonConfig({
    book: { id: 'b1', title: 'Book', canonSettings: bookConfig } as BookRecord,
    collections: [],
  });
  assert.ok(resolved.config.codex, 'resolveBookCanonConfig must preserve BookCanonCodex');

  const unified = retrieveRelevantCanonForPrompt({
    collection: null,
    bookConfig: resolved.config,
    currentScene: scene,
    playerAction: 'Ask Blaise about Draco.',
    storyMemory: memory,
    bookId: 'b1',
  });
  assert.equal(unified.enabled, true);
  assert.match(unified.promptSection, /BOOK CANON CODEX — RELEVANT CHARACTER PROFILES/);
  assert.equal(unified.canonFactsReport.loadedCounts.codexCharacters, 3);
  assert.ok(unified.canonFactsReport.providerParitySignature.length > 0);
});

runTest('5. Character & Relationship Consistency Validator catches asymmetry, invented history, identity & knowledge leaks', () => {
  let codex = createEmptyBookCanonCodex(1000);
  const pansy = upsertCodexCharacter(codex, {
    name: 'Pansy Parkinson',
    aliases: ['Pansy'],
    narrativeRole: 'rival',
    affiliations: ['Slytherin'],
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: { House: 'Slytherin' },
    tags: [],
  }).character;
  codex = upsertCodexCharacter(codex, pansy).codex;

  const draco = upsertCodexCharacter(codex, {
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    narrativeRole: 'deuteragonist',
    affiliations: ['Slytherin'],
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: { House: 'Slytherin' },
    tags: [],
  }).character;
  codex = upsertCodexCharacter(codex, draco).codex;

  const newcomer = upsertCodexCharacter(codex, {
    name: 'Elena Thorne',
    aliases: ['Elena'],
    narrativeRole: 'protagonist',
    affiliations: ['Ravenclaw'],
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: { House: 'Ravenclaw' },
    tags: [],
  }).character;
  codex = upsertCodexCharacter(codex, newcomer).codex;

  codex = upsertCodexRelationship(codex, {
    characterAId: pansy.id,
    characterBId: draco.id,
    relationshipTypes: ['Unrequited Crush', 'Housemate'],
    description: 'One-sided devotion from Pansy.',
    perspectiveAtoB: 'Pansy is deeply in love with Draco.',
    perspectiveBtoA: 'Draco is indifferent and does not reciprocate her romantic feelings.',
    tags: [],
  }).codex;

  codex = upsertCodexRelationship(codex, {
    characterAId: newcomer.id,
    characterBId: draco.id,
    relationshipTypes: ['Strangers'],
    description: 'They have never met before this evening.',
    sharedHistory: 'No prior history — complete strangers.',
    tags: [],
  }).codex;

  const bookConfig: BookCanonConfig = {
    enabled: true,
    adherenceMode: 'strict_canon',
    deviations: [],
    codex,
  };

  const memory: StoryMemoryState = {
    version: 1,
    updatedAt: 1000,
    agreements: [],
    facts: [],
    events: [],
    characterKnowledge: {
      elena_thorne: {
        characterKey: 'elena_thorne',
        canonCharacterId: newcomer.id,
        characterName: 'Elena Thorne',
        knownFacts: [],
        beliefs: [],
        unawareOf: ['Draco secretly repaired the broken Vanishing Cabinet'],
        obligations: [],
        updatedAt: 1000,
      },
    },
    relationships: [],
  };

  // Bad turn violating asymmetry, invented history, House attribute, AND unaware secret knowledge
  const badTurn: StoryTurn = {
    narration:
      'Everyone knew Pansy Parkinson and Draco Malfoy were mutually in love. Meanwhile Elena Thorne and Draco Malfoy smiled like childhood friends who had known each other for years. Draco Malfoy is a Gryffindor prefect.',
    speaker: 'Elena Thorne',
    dialogue: 'I already know you secretly repaired the broken Vanishing Cabinet, Draco.',
    backgroundId: 'bg_hall',
    characters: [],
  };

  const directCheck = validateTurnAgainstCodex({
    turn: badTurn,
    bookConfig,
    storyMemory: memory,
    playerAction: 'Greet Draco politely.',
  });

  const attrKeys = new Set(directCheck.contradictions.map((c) => c.attributeKey));
  assert.equal(attrKeys.has('asymmetric_relationship_perspective'), true);
  assert.equal(attrKeys.has('shared_history'), true);
  assert.equal(attrKeys.has('house'), true);
  assert.equal(attrKeys.has('knowledge_boundary'), true);
  assert.ok(directCheck.correctionFeedback && directCheck.correctionFeedback.length > 0);

  // Integrated validateTurnAgainstCanon triggers Codex checks even without a Universe Collection
  const canonCheck = validateTurnAgainstCanon({
    turn: badTurn,
    collection: null,
    bookConfig,
    storyMemory: memory,
    playerAction: 'Greet Draco politely.',
  });
  assert.equal(canonCheck.requiresUserConfirmation, true);
  assert.ok(canonCheck.report.contradictions.length >= 4);

  // Clean consistent turn produces zero contradictions
  const cleanTurn: StoryTurn = {
    narration:
      'Draco Malfoy kept his expression cool as Pansy hovered nearby. Elena Thorne watched the unfamiliar Slytherin from across the corridor.',
    speaker: 'Elena Thorne',
    dialogue: 'Excuse me—I don’t think we’ve been introduced.',
    backgroundId: 'bg_hall',
    characters: [],
  };
  const cleanCheck = validateTurnAgainstCanon({
    turn: cleanTurn,
    collection: null,
    bookConfig,
    storyMemory: memory,
    playerAction: 'Introduce myself cautiously.',
  });
  assert.equal(cleanCheck.report.contradictions.length, 0);
  assert.equal(cleanCheck.requiresUserConfirmation, false);
});

runTest('6. Book isolation & export/import/merge asset ID remapping preserves Codex integrity', () => {
  let codex = createEmptyBookCanonCodex(1000);
  const c1 = upsertCodexCharacter(codex, {
    name: 'Theo Nott',
    aliases: [],
    linkedAssetId: 'old_asset_theo',
    narrativeRole: 'supporting',
    affiliations: ['Slytherin'],
    strengths: [],
    weaknesses: [],
    fearsAndInsecurities: [],
    boundariesAndConstraints: [],
    customAttributes: {},
    tags: [],
  });
  codex = c1.codex;

  const remapped = remapBookCanonCodex(codex, { old_asset_theo: 'new_asset_theo_book2' })!;
  assert.equal(remapped.characters[0].linkedAssetId, 'new_asset_theo_book2');
  assert.equal(remapped.characters[0].id, c1.character.id);
  // Original book codex not mutated!
  assert.equal(codex.characters[0].linkedAssetId, 'old_asset_theo');

  // StoryMemoryState linking helper is non-destructive
  const mem: StoryMemoryState = {
    version: 1,
    updatedAt: 1,
    agreements: [],
    facts: [],
    events: [],
    characterKnowledge: {
      theo_nott: {
        characterKey: 'theo_nott',
        characterName: 'Theo Nott',
        knownFacts: [],
        beliefs: [],
        unawareOf: [],
        obligations: [],
        updatedAt: 1,
      },
    },
    relationships: [],
  };
  const linked = linkStoryMemoryToCodex(mem, remapped);
  assert.equal(linked.linkedCount, 1);
  assert.equal(linked.nextMemory?.characterKnowledge.theo_nott.canonCharacterId, c1.character.id);
  assert.equal(mem.characterKnowledge.theo_nott.canonCharacterId, undefined);
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exit(1);
}
