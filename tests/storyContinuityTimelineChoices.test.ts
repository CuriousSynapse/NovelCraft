import {
  executeStoryProgression,
} from '../src/services/storyProgressionController';
import {
  ensureStoryMemoryInitialized,
  mergeTurnMemoryUpdates,
  retrieveRelevantMemoryForPrompt,
} from '../src/services/storyMemoryService';
import {
  buildDialogueSuggestionGroundingSection,
  detectChronologicalClassAndMilestoneUpdates,
  resolveAuthoritativeStoryTimeline,
  validateTurnContinuityAndPerspective,
} from '../src/services/storyContinuityEngine';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  PlayerCharacterProfile,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();

  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }

  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }

  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
}

const backgrounds: BackgroundAsset[] = [
  {
    id: 'charms_classroom',
    name: 'Charms Classroom',
    blobId: 'bg_charms',
    tags: ['hogwarts', 'class'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'bg_greathall',
    tags: ['hogwarts', 'hall'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'potions_dungeon',
    name: 'Potions Dungeon',
    blobId: 'bg_potions',
    tags: ['hogwarts', 'dungeon'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 100,
    updatedAt: 1,
  },
];

const characters: CharacterAsset[] = [
  {
    id: 'professor_flitwick',
    name: 'Professor Flitwick',
    expressions: {
      neutral: { expression: 'neutral', label: 'neutral', blobId: 'b1', mimeType: 'image/png', updatedAt: 1 },
      happy: { expression: 'happy', label: 'happy', blobId: 'b2', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
  {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    expressions: {
      neutral: { expression: 'neutral', label: 'neutral', blobId: 'b3', mimeType: 'image/png', updatedAt: 1 },
      amused: { expression: 'amused', label: 'amused', blobId: 'b4', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
  {
    id: 'hermione_granger',
    name: 'Hermione Granger',
    expressions: {
      neutral: { expression: 'neutral', label: 'neutral', blobId: 'b5', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
];

const slytherinProtagonist: PlayerCharacterProfile = {
  name: 'Fiona Lorenz',
  creationMethod: 'manual',
  rawProfileText: `Name: Fiona Lorenz
Hogwarts House: Slytherin
Year: Fifth Year
Blood Status: Half-blood
Family: Lorenz family (quiet scholarly lineage)
Personality: Observant, dryly witty, pragmatic, fiercely loyal once trust is earned
Wand: 11 inch yew, phoenix feather core`,
  attributes: {
    House: 'Slytherin',
    Year: 'Fifth Year',
    'Blood Status': 'Half-blood',
  },
  confirmedAt: 1000,
};

const baseBook: BookRecord = {
  id: 'book_hp_y5',
  title: '5th Year at Hogwarts',
  description: 'A Slytherin fifth-year story.',
  genre: 'Fantasy',
  universe: 'Harry Potter',
  status: 'in_progress',
  createdAt: 1000,
  updatedAt: 2000,
  lastPlayedAt: 2000,
  activeStoryId: 'story_continuity_live',
  characterIds: ['professor_flitwick', 'draco_malfoy', 'hermione_granger'],
  currentChapter: 'Chapter 3: The Charms Corridor',
  playerCharacterProfile: slytherinProtagonist,
  storyTimeline: {
    enabled: true,
    currentYearLabel: '5th Year',
    currentStoryYear: 1995,
    currentStoryDate: 'September 3, 1995',
    currentTimeOfDay: 'morning',
    appliedEvents: [],
  },
};

function makeJsonResponse(payloadObj: Record<string, any>): Response {
  return new Response(JSON.stringify(payloadObj), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function runTests() {
  console.log('Running Story Continuity, Timeline & Character-Aware Dialogue Suggestions Tests...');

  // ---------------------------------------------------------------------------
  // Test 1: Class attendance distinguishes actual attendance vs future mention
  // ---------------------------------------------------------------------------
  {
    const futureMention = detectChronologicalClassAndMilestoneUpdates({
      playerAction: 'Eat toast before Charms later today.',
      turnText: 'Draco glanced up from his goblet. "We have Charms later after breakfast."',
      witnesses: ['Fiona Lorenz', 'Draco Malfoy'],
      locationHint: 'Great Hall',
    });
    assert(
      !futureMention.some((e) => e.activityKey === 'class_charms'),
      'Mere future mention of Charms ("before Charms later") must NOT mark Charms as attended'
    );

    const actualAttendance = detectChronologicalClassAndMilestoneUpdates({
      playerAction: 'Take a seat at a desk in Charms class.',
      turnText:
        'Professor Flitwick stood atop his stack of books as Charms class began, instructing the students on the wand movement.',
      witnesses: ['Fiona Lorenz', 'Professor Flitwick'],
      locationHint: 'Charms Classroom',
    });
    assert(
      actualAttendance.some((e) => e.activityKey === 'class_charms' && e.occurrenceNumber === 1),
      'Actual Charms attendance must create class_attendance event #1'
    );
  }

  // ---------------------------------------------------------------------------
  // Test 2 & 3: Timeline accuracy & Chapter/Scene changes NEVER advance calendar date
  // ---------------------------------------------------------------------------
  {
    const bookCh3 = { ...baseBook, currentChapter: 'Chapter 3: Morning Corridor' };
    const bookCh4 = { ...baseBook, currentChapter: 'Chapter 4: Dungeon Stairs' };
    const snap3 = resolveAuthoritativeStoryTimeline({ book: bookCh3 });
    const snap4 = resolveAuthoritativeStoryTimeline({ book: bookCh4 });
    assert(
      snap3.currentStoryDate === 'Sep. 3, 1995' &&
        snap4.currentStoryDate === 'Sep. 3, 1995' &&
        snap3.currentStoryDate === snap4.currentStoryDate,
      'Chapter change must NEVER automatically advance in-book calendar date'
    );
    assert(snap4.chapterLabel === 'Chapter 4: Dungeon Stairs', 'Chapter label preserved cleanly');
    assert(snap4.weekday === 'Sunday', 'Weekday matches September 3, 1995 accurately');
  }

  // ---------------------------------------------------------------------------
  // Test 4: Non-destructive historical v2 upgrade preserves manualOverride,
  //         parsedMessages, Bibles, and recovers earlier First Day + Charms #1
  // ---------------------------------------------------------------------------
  {
    const existingManualFactId = 'fact_manual_kept';
    const v1Story: ImportedStoryRecord = {
      id: 'story_existing_long',
      title: 'Existing Playthrough',
      createdAt: 100,
      updatedAt: 250,
      transcriptFileName: 'existing.json',
      originalTranscriptJson: '{}',
      hasStoryBible: true,
      originalStoryBibleText: 'Original story...',
      editedStoryBibleText: 'Authoritative Story Bible intact.',
      editableSummary: 'Existing playthrough summary.',
      extractedContinuityRules: [],
      extractedCharacterProfiles: [],
      potentialConflicts: [],
      playerCharacterProfile: slytherinProtagonist,
      parsedMessages: [
        {
          id: 'm1_u',
          role: 'user',
          speaker: 'Player',
          content: 'Step off the carriages for my first day at Hogwarts.',
          classification: 'action',
          timestamp: 100,
          turnId: 'turn_day1',
        },
        {
          id: 'm1_a',
          role: 'assistant',
          speaker: 'Draco Malfoy',
          content: '"Welcome to Slytherin table on our first day at Hogwarts, Lorenz."',
          narrative: 'The Sorting Hat had just finished and the first day at Hogwarts was underway.',
          classification: 'dialogue',
          timestamp: 101,
          turnId: 'turn_day1',
        },
        {
          id: 'm2_u',
          role: 'user',
          speaker: 'Player',
          content: 'Attend Charms class and practice the levitation movement.',
          classification: 'action',
          timestamp: 200,
          turnId: 'turn_charms1',
        },
        {
          id: 'm2_a',
          role: 'assistant',
          speaker: 'Professor Flitwick',
          content: '"Very good, Miss Lorenz! Remember the swish and flick."',
          narrative: 'Fiona took her seat in Charms classroom as Professor Flitwick demonstrated the spell.',
          classification: 'dialogue',
          timestamp: 201,
          turnId: 'turn_charms1',
        },
      ],
      detectedCharacters: ['Draco Malfoy', 'Professor Flitwick'],
      continuationPoint: {
        lastSpeaker: 'Professor Flitwick',
        lastDialogue: '"Very good, Miss Lorenz!"',
        backgroundId: 'charms_classroom',
        characters: [{ characterId: 'professor_flitwick', expression: 'happy', position: 'right' }],
        choices: [],
      },
      storyMemory: {
        version: 1,
        chronologyVersion: 1,
        agreements: [],
        facts: [
          {
            id: existingManualFactId,
            category: 'secret',
            summary: 'Fiona quietly kept the silver locket hidden from Umbridge.',
            subjects: ['Fiona Lorenz'],
            knownBy: ['Fiona Lorenz'],
            doNotRequestion: true,
            manualOverride: true,
            confidence: 'confirmed',
            sourceTurnIds: ['manual_entry'],
            sourceMessageIds: [],
            createdAt: 150,
            updatedAt: 150,
          },
        ],
        events: [],
        characterKnowledge: {
          hermione_granger: {
            characterKey: 'hermione_granger',
            characterName: 'Hermione Granger',
            knownFacts: [],
            beliefs: [],
            unawareOf: ['Secret: "Fiona quietly kept the silver locket hidden from Umbridge."'],
            obligations: [],
            updatedAt: 150,
          },
        },
        relationships: [
          {
            id: 'rel_draco_1',
            participants: ['Fiona Lorenz', 'Draco Malfoy'],
            type: 'shared_experience',
            summary: 'Shared Slytherin common room conversation on term opening night.',
            sourceTurnIds: ['turn_day1'],
            sourceMessageIds: ['m1_a'],
            manualOverride: true,
            confidence: 'confirmed',
            createdAt: 102,
            updatedAt: 102,
          },
        ],
        locationHistory: [],
        historicalBackfill: {
          status: 'completed',
          totalEligibleMessages: 4,
          processedMessageIds: ['m1_u', 'm1_a', 'm2_u', 'm2_a'],
          lastProcessedIndex: 3,
          batchSize: 8,
          recoveredCount: 1,
          needsReviewCount: 0,
        },
        updatedAt: 250,
      },
    };

    const initRes = ensureStoryMemoryInitialized(
      v1Story,
      { characters, playerCharacterProfile: slytherinProtagonist },
      baseBook
    );
    assert(initRes.wasInitialized === true, 'v1 story memory should run non-destructive v2 upgrade');
    assert(initRes.memory.chronologyVersion === 2, 'Memory upgraded to chronologyVersion 2');
    assert(Boolean(initRes.memory.preBackfillBackup), 'Pre-upgrade snapshot preserved');
    assert(
      v1Story.parsedMessages.length === 4 && v1Story.editedStoryBibleText === 'Authoritative Story Bible intact.',
      'Original parsedMessages and Story Bible remain untouched'
    );
    assert(
      initRes.memory.facts.some((f) => f.id === existingManualFactId && f.manualOverride),
      'Manual override fact preserved untouched'
    );
    assert(
      Boolean(initRes.memory.completedActivities?.['class_charms']),
      'Additive v2 recovery must detect prior Charms attendance'
    );
    assert(
      Boolean(initRes.memory.completedActivities?.['milestone_first_day_hogwarts']),
      'Additive v2 recovery must detect completed First Day milestone'
    );
    const recoveredCharmsEv = initRes.memory.events.find((e) => e.activityKey === 'class_charms');
    assert(
      Boolean(recoveredCharmsEv && recoveredCharmsEv.sourceTurnIds.includes('turn_charms1')),
      'Recovered Charms event links back to original sourceTurnId'
    );

    // Second call is idempotent
    const secondInit = ensureStoryMemoryInitialized(
      initRes.story,
      { characters, playerCharacterProfile: slytherinProtagonist },
      baseBook
    );
    assert(secondInit.wasInitialized === false, 'Repeated v2 initialization is idempotent');
  }

  // ---------------------------------------------------------------------------
  // Test 5, 6, 7: Choice Perspective, Known NPC Stranger Check, Epistemic Check
  // ---------------------------------------------------------------------------
  {
    const memory: StoryMemoryState = {
      version: 1,
      chronologyVersion: 2,
      agreements: [],
      facts: [],
      events: [
        {
          id: 'ev_charms_1',
          category: 'class_attendance',
          chronologicalEventType: 'class_attendance',
          activityKey: 'class_charms',
          subjectName: 'Charms',
          occurrenceNumber: 1,
          summary: 'First attended lesson of Charms in Charms Classroom.',
          inBookDate: 'September 2, 1995',
          location: 'Charms Classroom',
          participants: ['Fiona Lorenz', 'Professor Flitwick'],
          witnessedBy: ['Fiona Lorenz', 'Professor Flitwick'],
          resolved: true,
          sourceTurnIds: ['turn_charms1'],
          sourceMessageIds: [],
          createdAt: 100,
          updatedAt: 100,
        },
        {
          id: 'ev_first_day',
          category: 'milestone',
          chronologicalEventType: 'first_day',
          activityKey: 'milestone_first_day_hogwarts',
          subjectName: 'First Day at Hogwarts',
          occurrenceNumber: 1,
          summary: 'Protagonist experienced their first day at Hogwarts.',
          inBookDate: 'September 1, 1995',
          participants: ['Fiona Lorenz'],
          witnessedBy: ['Fiona Lorenz'],
          resolved: true,
          sourceTurnIds: ['turn_day1'],
          sourceMessageIds: [],
          createdAt: 50,
          updatedAt: 50,
        },
      ],
      completedActivities: {
        class_charms: {
          activityKey: 'class_charms',
          displayName: 'Charms',
          category: 'class',
          occurrenceCount: 1,
          firstDate: 'September 2, 1995',
          lastDate: 'September 2, 1995',
          participants: ['Fiona Lorenz', 'Professor Flitwick'],
        },
        milestone_first_day_hogwarts: {
          activityKey: 'milestone_first_day_hogwarts',
          displayName: 'First Day at Hogwarts',
          category: 'milestone',
          occurrenceCount: 1,
          firstDate: 'September 1, 1995',
          lastDate: 'September 1, 1995',
          participants: ['Fiona Lorenz'],
        },
      },
      characterKnowledge: {
        hermione_granger: {
          characterKey: 'hermione_granger',
          characterName: 'Hermione Granger',
          knownFacts: [],
          beliefs: [],
          unawareOf: ['Secret: "Fiona secretly hid the silver locket in the Slytherin prefect trunk"'],
          obligations: [],
          updatedAt: 100,
        },
      },
      relationships: [
        {
          id: 'rel_flitwick',
          participants: ['Fiona Lorenz', 'Professor Flitwick'],
          type: 'shared_experience',
          summary: 'Professor Flitwick praised Fiona during earlier Charms class.',
          sourceTurnIds: ['turn_charms1'],
          sourceMessageIds: [],
          createdAt: 100,
          updatedAt: 100,
        },
      ],
      locationHistory: [],
      updatedAt: 200,
    };

    const grounding = buildDialogueSuggestionGroundingSection({
      playerCharacterProfile: slytherinProtagonist,
      activeBook: baseBook,
      storyMemory: memory,
      timelineSnapshot: resolveAuthoritativeStoryTimeline({ book: baseBook, storyMemory: memory }),
      currentLocation: 'Great Hall',
      presentParticipants: ['Fiona Lorenz', 'Draco Malfoy'],
    });
    assert(
      grounding.promptSection.includes('Fiona Lorenz IS a Slytherin') &&
        grounding.promptSection.includes('fellow Slytherins'),
      'Grounding prompt explicitly enforces insider Slytherin House perspective'
    );

    const badTurn: StoryTurn = {
      backgroundId: 'charms_classroom',
      characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'happy', position: 'right', isSpeaking: true }],
      speaker: 'Professor Flitwick',
      dialogue:
        'Welcome to your very first Charms class! Since it is your first day at Hogwarts, what is your name?',
      narration: 'Professor Flitwick smiled down from his books.',
      choices: [
        { id: 'c1', text: 'Head to Double Potions with the Slytherins next.' },
        { id: 'c2', text: 'Introduce yourself politely.' },
      ],
    };

    const checkBad = validateTurnContinuityAndPerspective({
      turn: badTurn,
      storyMemory: memory,
      timelineSnapshot: resolveAuthoritativeStoryTimeline({ book: baseBook, storyMemory: memory }),
      playerCharacterProfile: slytherinProtagonist,
      activeBook: baseBook,
      characters,
    });

    assert(!checkBad.passed, 'Bad turn must fail continuity & perspective validation');
    const codes = new Set(checkBad.issues.map((i) => i.code));
    assert(codes.has('repeated_first_class'), 'Detects repeated_first_class');
    assert(codes.has('repeated_first_day'), 'Detects repeated_first_day');
    assert(codes.has('stranger_treatment_of_known_npc'), 'Detects stranger_treatment_of_known_npc');
    assert(codes.has('protagonist_house_outsider_framing'), 'Detects Slytherin outsider framing in choices');

    const leakTurn: StoryTurn = {
      backgroundId: 'great_hall',
      characters: [{ characterId: 'hermione_granger', characterName: 'Hermione Granger', expression: 'neutral', position: 'right', isSpeaking: true }],
      speaker: 'Hermione Granger',
      dialogue: 'Why did Fiona secretly hide the silver locket in the Slytherin prefect trunk?',
      choices: [],
    };
    const checkLeak = validateTurnContinuityAndPerspective({
      turn: leakTurn,
      storyMemory: memory,
      playerCharacterProfile: slytherinProtagonist,
      activeBook: baseBook,
      characters,
    });
    assert(
      checkLeak.issues.some((i) => i.code === 'epistemic_boundary_breach'),
      'Detects epistemic_boundary_breach when unaware NPC mentions restricted secret'
    );
  }

  // ---------------------------------------------------------------------------
  // Test 8, 9, 10: Pre-commit Targeted Retry + Omitted Memories + DeepSeek & Gemini Parity
  // ---------------------------------------------------------------------------
  {
    const manyFacts = Array.from({ length: 22 }, (_, i) => ({
      id: `f_${i}`,
      category: 'revealed_info' as const,
      summary: `Background detail number ${i} recorded earlier in the castle.`,
      subjects: ['Hogwarts'],
      knownBy: ['Fiona Lorenz'],
      doNotRequestion: i < 2,
      confidence: 'confirmed' as const,
      sourceTurnIds: [`t_hist_${i}`],
      sourceMessageIds: [],
      createdAt: 10 + i,
      updatedAt: 10 + i,
    }));

    const existingStory: ImportedStoryRecord = {
      id: 'story_continuity_live',
      title: 'Year 5 Live Test',
      createdAt: 400,
      updatedAt: 501,
      transcriptFileName: 'live.json',
      originalTranscriptJson: '{}',
      hasStoryBible: true,
      originalStoryBibleText: 'Earlier Charms lesson occurred.',
      editedStoryBibleText: 'Earlier Charms lesson occurred.',
      editableSummary: 'Year 5 live story.',
      extractedContinuityRules: [],
      extractedCharacterProfiles: [],
      detectedCharacters: ['Professor Flitwick', 'Draco Malfoy', 'Hermione Granger'],
      potentialConflicts: [],
      playerCharacterProfile: slytherinProtagonist,
      parsedMessages: [
        {
          id: 'pm_1',
          role: 'user',
          speaker: 'Player',
          content: 'Walk into Charms classroom for class.',
          classification: 'action',
          timestamp: 500,
          turnId: 't_charms_prev',
        },
        {
          id: 'pm_2',
          role: 'assistant',
          speaker: 'Professor Flitwick',
          content: '"Excellent wand work in Charms today, Miss Lorenz!"',
          narrative: 'Fiona sat at her desk as Professor Flitwick demonstrated the charm.',
          classification: 'dialogue',
          timestamp: 501,
          turnId: 't_charms_prev',
        },
      ],
      continuationPoint: {
        lastSpeaker: 'Professor Flitwick',
        lastDialogue: '"Excellent wand work in Charms today, Miss Lorenz!"',
        backgroundId: 'charms_classroom',
        characters: [{ characterId: 'professor_flitwick', expression: 'happy', position: 'right' }],
        choices: [],
      },
      storyMemory: {
        version: 1,
        chronologyVersion: 2,
        agreements: [],
        facts: manyFacts,
        events: [
          {
            id: 'ev_charms_prev',
            category: 'class_attendance',
            chronologicalEventType: 'class_attendance',
            activityKey: 'class_charms',
            subjectName: 'Charms',
            occurrenceNumber: 1,
            summary: 'First attended lesson of Charms in Charms Classroom.',
            inBookDate: 'September 2, 1995',
            location: 'Charms Classroom',
            participants: ['Fiona Lorenz', 'Professor Flitwick'],
            witnessedBy: ['Fiona Lorenz', 'Professor Flitwick'],
            resolved: true,
            sourceTurnIds: ['t_charms_prev'],
            sourceMessageIds: ['pm_1', 'pm_2'],
            createdAt: 501,
            updatedAt: 501,
          },
        ],
        completedActivities: {
          class_charms: {
            activityKey: 'class_charms',
            displayName: 'Charms',
            category: 'class',
            occurrenceCount: 1,
            firstDate: 'September 2, 1995',
            lastDate: 'September 2, 1995',
            participants: ['Fiona Lorenz', 'Professor Flitwick'],
          },
        },
        characterKnowledge: {},
        relationships: [
          {
            id: 'rel_flit_prev',
            participants: ['Fiona Lorenz', 'Professor Flitwick'],
            type: 'shared_experience',
            summary: 'Flitwick praised Fiona in her earlier Charms lesson.',
            sourceTurnIds: ['t_charms_prev'],
            sourceMessageIds: ['pm_2'],
            createdAt: 501,
            updatedAt: 501,
          },
        ],
        locationHistory: [],
        historicalBackfill: {
          status: 'completed',
          totalEligibleMessages: 2,
          processedMessageIds: ['pm_1', 'pm_2'],
          lastProcessedIndex: 1,
          batchSize: 8,
          recoveredCount: 2,
          needsReviewCount: 0,
        },
        updatedAt: 501,
      },
    };

    const currentTurn: StoryTurn = {
      backgroundId: 'charms_classroom',
      locationName: 'Charms Classroom',
      characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'happy', position: 'right', isSpeaking: false }],
      speaker: '',
      dialogue: '',
      narration: 'Fiona returns to the Charms classroom for the afternoon review.',
      choices: [],
    };

    // (A) DeepSeek: verify prompt injection + 1 targeted retry auto-correction + diagnostics
    let deepSeekCalls = 0;
    const capturedDeepSeekBodies: any[] = [];
    const deepSeekFetch: typeof fetch = async (_url, init) => {
      deepSeekCalls++;
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      capturedDeepSeekBodies.push(parsedBody);

      if (deepSeekCalls === 1) {
        return makeJsonResponse({
          id: 'ds_bad_1',
          backgroundId: 'charms_classroom',
          characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'happy', position: 'right', isSpeaking: true }],
          narrative: 'Flitwick beams from his podium.',
          dialogue: [{ speaker: 'Professor Flitwick', text: 'Welcome to your first Charms class, Miss Lorenz!' }],
          choices: [{ text: 'Sit down and look toward the Slytherins.', promptHint: 'Look around' }],
        });
      }
      return makeJsonResponse({
        id: 'ds_good_2',
        backgroundId: 'charms_classroom',
        characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'happy', position: 'right', isSpeaking: true }],
        narrative: 'Flitwick nods warmly, recalling her earlier wandwork.',
        dialogue: [{ speaker: 'Professor Flitwick', text: 'Good to see you back in Charms, Miss Lorenz! Ready to build on last lesson?' }],
        choices: [
          { text: 'Nod confidently and ready your yew wand beside your fellow Slytherins.', promptHint: 'Stay poised' },
          { text: 'Ask Professor Flitwick which counter-charm we are covering today.', promptHint: 'Inquire directly' },
          { text: 'Exchange a dry look with your Housemates and open your textbook.', promptHint: 'Quietly observe' },
        ],
        memoryUpdates: {
          events: [
            {
              category: 'class_attendance',
              subjectName: 'Charms',
              location: 'Charms Classroom',
              summary: 'Attended second Charms lesson with Professor Flitwick.',
              participants: ['Fiona Lorenz', 'Professor Flitwick'],
              witnessedBy: ['Fiona Lorenz', 'Professor Flitwick'],
              resolved: true,
            },
          ],
        },
      });
    };

    const repoDs = new InMemoryRepo();
    const dsConfig: AiProviderConfig = {
      provider: 'deepseek',
      model: 'deepseek-chat',
      deepseekApiKey: 'sk-secret-test-key-should-be-redacted',
      deepseekModel: 'deepseek-chat',
      preferNonStreamingFallback: true,
    };

    const dsRes = await executeStoryProgression({
      requestId: 'req_ds_test',
      playerActionId: 'act_ds_test',
      isRequestActive: () => true,
      actionText: 'Step inside Charms class and take my seat.',
      currentTurn,
      history: [{ role: 'assistant', speaker: 'Narrator', dialogue: '', narration: 'Bell rings.' }],
      backgrounds,
      characters,
      activeStory: existingStory,
      activeBook: baseBook,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'charms_classroom',
      aiConfig: dsConfig,
      playerCharacterProfile: slytherinProtagonist,
      repository: repoDs,
      fetchImpl: deepSeekFetch,
      streamOverride: false,
    });

    assert(dsRes.status === 'committed', 'DeepSeek turn committed after targeted retry');
    assert(deepSeekCalls === 2, `Expected 2 DeepSeek calls (1 initial + 1 targeted retry), got ${deepSeekCalls}`);
    const dsFirstUserMsg = capturedDeepSeekBodies[0].messages.slice(-1)[0].content;
    const dsSecondUserMsg = capturedDeepSeekBodies[1].messages.slice(-1)[0].content;
    assert(
      dsFirstUserMsg.includes('AUTHORITATIVE STORY TIMELINE') &&
        dsFirstUserMsg.includes('already attended 1 time(s) prior') &&
        dsFirstUserMsg.includes('Fiona Lorenz IS a Slytherin'),
      'DeepSeek receives timeline, prior Charms attendance, and Slytherin choice grounding'
    );
    assert(
      dsSecondUserMsg.includes('CONTINUITY & PERSPECTIVE CORRECTION REQUIRED'),
      'DeepSeek targeted retry receives explicit continuityCorrectionFeedback'
    );
    if (dsRes.status === 'committed') {
      const diag = dsRes.nextTurn.diagnostics!;
      assert(diag.continuityValidation?.passed === true && diag.continuityValidation?.regenerated === true, 'Diagnostics records auto-regeneration pass');
      assert((diag.omittedMemoriesCount || 0) >= 4, `Expected >=4 omitted facts from 22 total facts, got ${diag.omittedMemoriesCount}`);
      assert((diag.retrievedMemoryItems?.length || 0) > 0, 'Retrieved memory items recorded with sourceTurnIds');
      assert(Boolean(diag.dialogueSuggestionContext?.house === 'Slytherin'), 'Choice grounding records Slytherin house');
      assert(
        !JSON.stringify(diag.redactedRequestPreview || {}).includes('sk-secret-test-key'),
        'API key strictly redacted in diagnostics'
      );
      const updatedCharms = dsRes.updatedStory?.storyMemory?.completedActivities?.['class_charms'];
      assert(
        updatedCharms?.occurrenceCount === 2,
        `Second Charms lesson should increment completedActivities.class_charms to 2, got ${updatedCharms?.occurrenceCount}`
      );
    }

    // (B) Gemini: verify parity of outbound payload & diagnostics
    const capturedGeminiBodies: any[] = [];
    const geminiFetch: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      capturedGeminiBodies.push(parsedBody);
      return makeJsonResponse({
        backgroundId: 'charms_classroom',
        locationName: 'Charms Classroom',
        characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'happy', position: 'right', isSpeaking: true }],
        narrative: 'Flitwick nodded as Fiona took her usual seat.',
        dialogue: [{ speaker: 'Professor Flitwick', text: 'Welcome back to Charms, Miss Lorenz!' }],
        choices: [
          { text: 'Consult quietly with fellow Slytherins before casting.', promptHint: 'Insider house framing' },
          { text: 'Ask Flitwick about advanced wand phrasing.', promptHint: 'Analytical option' },
        ],
      });
    };

    const repoGem = new InMemoryRepo();
    const gemConfig: AiProviderConfig = {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      geminiModel: 'auto',
      preferNonStreamingFallback: true,
    };

    const gemRes = await executeStoryProgression({
      requestId: 'req_gem_test',
      playerActionId: 'act_gem_test',
      isRequestActive: () => true,
      actionText: 'Step inside Charms class and take my seat.',
      currentTurn,
      history: [{ role: 'assistant', speaker: 'Narrator', dialogue: '', narration: 'Bell rings.' }],
      backgrounds,
      characters,
      activeStory: existingStory,
      activeBook: baseBook,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'charms_classroom',
      aiConfig: gemConfig,
      playerCharacterProfile: slytherinProtagonist,
      repository: repoGem,
      fetchImpl: geminiFetch,
      streamOverride: false,
    });

    assert(gemRes.status === 'committed', 'Gemini turn committed cleanly');
    assert(capturedGeminiBodies.length === 1, 'Gemini executed 1 clean call');
    const gemBody = capturedGeminiBodies[0];
    assert(
      typeof gemBody.storyMemoryPrompt === 'string' &&
        gemBody.storyMemoryPrompt.includes('already attended 1 time(s) prior') &&
        typeof gemBody.dialogueSuggestionPrompt === 'string' &&
        gemBody.dialogueSuggestionPrompt.includes('Fiona Lorenz IS a Slytherin'),
      'Gemini /api/story/generate receives full timeline, attended classes, and Slytherin choice grounding parity'
    );
    if (gemRes.status === 'committed') {
      const diag = gemRes.nextTurn.diagnostics!;
      assert(diag.continuityValidation?.passed === true, 'Gemini continuity validation passed');
      assert(
        diag.continuityTimelineSnapshot?.currentStoryDate === 'Sep. 3, 1995' &&
          (diag.omittedMemoriesCount || 0) >= 4 &&
          diag.dialogueSuggestionContext?.house === 'Slytherin',
        'Gemini diagnostics includes full timeline, omitted memories, and dialogue suggestion context'
      );
    }
  }

  console.log('✅ All 10 Story Continuity, Timeline & Character-Aware Choice tests passed across DeepSeek & Gemini!');
}

runTests().catch((err) => {
  console.error('❌ Unhandled test error:', err);
  process.exit(1);
});
