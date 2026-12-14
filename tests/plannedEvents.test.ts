import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { BookManagerService } from '../src/services/bookManager';
import {
  buildPlannedEventsPromptSection,
  classifyPlannedEventRelation,
  deletePlannedEventOnBook,
  filterPlannedEvents,
  formatCompactUpcomingIndicator,
  getNextUpcomingPlannedEvent,
  getPlannedEventsForBook,
  recordCompletedPlannedEventInLedger,
  setPlannedEventStatusOnBook,
  upsertPlannedEventOnBook,
} from '../src/services/plannedEventsService';
import { retrieveRelevantMemoryForPrompt } from '../src/services/storyMemoryService';
import { executeStoryProgression } from '../src/services/storyProgressionController';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  advanceBookDays,
  advanceBookTimeByMinutes,
  createInitialTimeEngineState,
  deriveWeekdayFromDate,
} from '../src/services/timeEngineService';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ExportPackage,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryAssetRepository implements IAssetRepository {
  private backgrounds = new Map<string, BackgroundAsset>();
  private characters = new Map<string, CharacterAsset>();
  private scenes = new Map<string, SceneConfig>();
  private blobs = new Map<string, Blob>();
  private stories = new Map<string, ImportedStoryRecord>();
  private books = new Map<string, BookRecord>();
  private settings = new Map<string, any>();
  private sources = new Map<string, ImportedSourceRecord>();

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

  async getBlob(id: string) { return this.blobs.get(id) || null; }
  async getBlobUrl(id: string) { return id ? `blob:test/${id}` : null; }
  async saveBlob(id: string, blob: Blob) { this.blobs.set(id, blob); }
  async deleteBlob(id: string) { this.blobs.delete(id); }

  async getScenes() { return Array.from(this.scenes.values()); }
  async getScene(id: string) { return this.scenes.get(id) || null; }
  async saveScene(scene: SceneConfig) { this.scenes.set(scene.id, scene); }
  async deleteScene(id: string) { this.scenes.delete(id); }

  async getImportedStories() { return Array.from(this.stories.values()); }
  async getImportedStory(id: string) { return this.stories.get(id) || null; }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getActiveStoryId() { return this.getSetting<string>('active_story_id'); }
  async setActiveStoryId(id: string | null) {
    if (id) await this.saveSetting('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async repairPollutedStories() { return { repairedCount: 0 }; }

  async getImportedSources(bookId?: string) {
    let list = Array.from(this.sources.values());
    if (bookId) list = list.filter((s) => s.bookId === bookId);
    return list;
  }
  async getImportedSource(id: string) { return this.sources.get(id) || null; }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, JSON.parse(JSON.stringify(source)));
  }
  async deleteImportedSource(id: string) { this.sources.delete(id); }
  async migrateToUnifiedBookSources() { return { migratedCount: 0, backupKey: 'test_backup' }; }

  async getBooks() { return Array.from(this.books.values()); }
  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }
  async deleteBook(id: string) { this.books.delete(id); }
  async getActiveBookId() { return this.getSetting<string>('active_book_id'); }
  async setActiveBookId(id: string | null) {
    if (id) await this.saveSetting('active_book_id', id);
    else this.settings.delete('active_book_id');
  }

  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: this.stories.size, backupKey: 'backup_pre_book_migration' };
  }
  async getPreMigrationBackup() { return this.getSetting('backup_pre_book_migration'); }
  async migrateExistingStoryToBook1() { return null; }

  async getAiSettings() { return this.getSetting<AiProviderConfig>('ai_config'); }
  async saveAiSettings(settings: AiProviderConfig) { await this.saveSetting('ai_config', settings); }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (this.settings.get(key) as T) : null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, JSON.parse(JSON.stringify(value)));
  }
  async deleteSetting(key: string) { this.settings.delete(key); }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1000, percent: 0 };
  }
  async exportPackage(): Promise<ExportPackage> {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      backgrounds: [],
      characters: [],
      scenes: [],
    };
  }
  async importPackage() { return { importedBgs: 0, importedChars: 0, importedScenes: 0 }; }
  async clearAll() {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.blobs.clear();
    this.stories.clear();
    this.books.clear();
    this.settings.clear();
    this.sources.clear();
  }
}

function makeBookAndStory(bookId: string, title: string, isoDate: string, currentTime: string) {
  const timeEngine = createInitialTimeEngineState({
    bookId,
    currentDate: isoDate,
    currentTime,
    currentLocation: 'Great Hall',
  });
  const storyId = `story_${bookId}`;
  const book: BookRecord = {
    id: bookId,
    title,
    description: 'Test book',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    activeStoryId: storyId,
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    timeEngine,
    storyTimeline: {
      enabled: true,
      currentStoryDate: 'September 6, 1994',
      currentStoryYear: 1994,
      currentYearLabel: 'Fourth Year',
      currentTimeOfDay: 'morning',
      appliedEvents: [],
    },
  };
  const story: ImportedStoryRecord = {
    id: storyId,
    title,
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: 'test.json',
    originalTranscriptJson: '{}',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: 'Term at Hogwarts.',
    rollingSummary: 'Term at Hogwarts.',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: '',
      lastDialogue: '',
      narration: 'Morning in the Great Hall.',
      backgroundId: 'great_hall',
      lighting: 'day',
      characters: [],
    },
    storyMemory: {
      version: 1,
      updatedAt: 1000,
      agreements: [],
      facts: [],
      events: [],
      relationships: [],
      characterKnowledge: {},
      eventLedger: [],
    },
  };
  return { book, story };
}

async function runTests() {
  console.log('--- Running Manual Event Planner & Story-Aware Event Tracking Test Suite ---\n');

  // Anchor fictional date: Tuesday, September 6, 1994 at 09:00
  // -> Thursday is 1994-09-08, Saturday is 1994-09-10, Sunday is 1994-09-11
  assert(deriveWeekdayFromDate('1994-09-06') === 'Tuesday', '1994-09-06 must be Tuesday');
  assert(deriveWeekdayFromDate('1994-09-08') === 'Thursday', '1994-09-08 must be Thursday');
  assert(deriveWeekdayFromDate('1994-09-10') === 'Saturday', '1994-09-10 must be Saturday');

  let { book: bookA, story: storyA } = makeBookAndStory(
    'book_hogwarts_a',
    'Hogwarts Fourth Year',
    '1994-09-06',
    '09:00'
  );
  const initialClockSnapshot = JSON.stringify(bookA.timeEngine);

  // =========================================================================
  // Scenario 1: Create a planned choir performance for Thursday at 18:00
  // =========================================================================
  const createdChoir = upsertPlannedEventOnBook(bookA, {
    bookId: bookA.id,
    title: 'Choir Performance',
    date: '1994-09-08',
    startTime: '18:00',
    endTime: '19:30',
    location: 'Great Hall',
    participants: ['Professor Flitwick', 'Cho Chang'],
    description: 'Autumn choral performance before dinner.',
    importance: 'high',
    reminderPreference: 'day_before',
  });
  bookA = createdChoir.nextBook;
  const choirEvent = createdChoir.event;

  assert(choirEvent.title === 'Choir Performance', 'Scenario 1: title matches');
  assert(choirEvent.date === '1994-09-08', 'Scenario 1: date matches Thursday 1994-09-08');
  assert(choirEvent.startTime === '18:00', 'Scenario 1: startTime matches 18:00');
  assert(choirEvent.status === 'planned', 'Scenario 1: initial status is planned');
  assert(
    JSON.stringify(bookA.timeEngine) === initialClockSnapshot,
    'Scenario 1: creating planned event MUST NOT move the fictional clock'
  );
  console.log('✅ Scenario 1 passed: Choir Performance created for Thursday 18:00 without moving fictional clock');

  // =========================================================================
  // Scenario 2: Create a meeting in Hogsmeade for Saturday
  // =========================================================================
  const createdHogsmeade = upsertPlannedEventOnBook(bookA, {
    bookId: bookA.id,
    title: 'Meeting in Hogsmeade',
    date: '1994-09-10',
    startTime: '15:00',
    location: 'Three Broomsticks',
    participants: ['Draco Malfoy'],
    description: 'Discuss the library research findings over butterbeer.',
    importance: 'normal',
    reminderPreference: 'same_day',
  });
  bookA = createdHogsmeade.nextBook;
  const hogsmeadeEvent = createdHogsmeade.event;

  const sortedEvents = getPlannedEventsForBook(bookA);
  assert(sortedEvents.length === 2, 'Scenario 2: two events persisted');
  assert(
    sortedEvents[0].id === choirEvent.id && sortedEvents[1].id === hogsmeadeEvent.id,
    'Scenario 2: chronological ordering puts Thursday before Saturday'
  );
  console.log('✅ Scenario 2 passed: Meeting in Hogsmeade created for Saturday in chronological order');

  // =========================================================================
  // Scenario 3: Edit an event's time and location (fictional clock unchanged)
  // =========================================================================
  const editedHogsmeade = upsertPlannedEventOnBook(bookA, {
    id: hogsmeadeEvent.id,
    bookId: bookA.id,
    title: 'Meeting in Hogsmeade',
    date: '1994-09-10',
    startTime: '16:30',
    endTime: '18:00',
    location: "Madam Puddifoot's Tea Shop",
    participants: ['Draco Malfoy'],
    description: 'Moved to a quieter corner table.',
    importance: 'high',
    reminderPreference: 'one_hour_before',
  });
  bookA = editedHogsmeade.nextBook;
  assert(editedHogsmeade.event.id === hogsmeadeEvent.id, 'Scenario 3: edit preserves event ID');
  assert(editedHogsmeade.event.startTime === '16:30', 'Scenario 3: startTime updated');
  assert(
    editedHogsmeade.event.location === "Madam Puddifoot's Tea Shop",
    'Scenario 3: location updated'
  );
  assert(
    JSON.stringify(bookA.timeEngine) === initialClockSnapshot,
    'Scenario 3: editing planned event MUST NOT move the fictional clock'
  );
  console.log('✅ Scenario 3 passed: Edited event time & location cleanly without affecting fictional clock');

  // =========================================================================
  // Scenario 4: Delete an event
  // =========================================================================
  const createdTemp = upsertPlannedEventOnBook(bookA, {
    bookId: bookA.id,
    title: 'Temporary Errand',
    date: '1994-09-11',
  });
  bookA = createdTemp.nextBook;
  assert(getPlannedEventsForBook(bookA).length === 3, 'Scenario 4: temp event added');
  bookA = deletePlannedEventOnBook(bookA, createdTemp.event.id);
  assert(
    getPlannedEventsForBook(bookA).length === 2 &&
      !getPlannedEventsForBook(bookA).some((e) => e.id === createdTemp.event.id),
    'Scenario 4: temp event deleted cleanly'
  );
  console.log('✅ Scenario 4 passed: Deleted planned event cleanly');

  // =========================================================================
  // Scenario 5A: Distinguish cancelled vs planned & verify Story Play indicator
  // =========================================================================
  const createdBreakfast = upsertPlannedEventOnBook(bookA, {
    bookId: bookA.id,
    title: 'Sunday Breakfast with Hermione',
    date: '1994-09-11',
    startTime: '10:00',
    location: 'Great Hall',
    participants: ['Hermione Granger'],
  });
  bookA = createdBreakfast.nextBook;

  const cancelledRes = setPlannedEventStatusOnBook(bookA, createdBreakfast.event.id, 'cancelled');
  bookA = cancelledRes.nextBook;
  assert(cancelledRes.event?.status === 'cancelled', 'Scenario 5A: event marked cancelled');
  assert(typeof cancelledRes.event?.cancelledAt === 'number', 'Scenario 5A: cancelledAt recorded');
  assert(cancelledRes.event?.completedAt === undefined, 'Scenario 5A: cancelled has no completedAt');

  const nextForHud = getNextUpcomingPlannedEvent(bookA.plannedEvents, bookA.timeEngine);
  assert(nextForHud?.event.id === choirEvent.id, 'Scenario 5A: HUD picks Choir Performance as next upcoming');
  const compactLabel = formatCompactUpcomingIndicator(nextForHud!);
  assert(
    compactLabel.includes('Choir Performance') && compactLabel.includes('18:00'),
    `Scenario 5A: subtle Story Play label formatted cleanly (${compactLabel})`
  );

  // =========================================================================
  // Scenario 7: Advance fictional time toward and past an upcoming event
  // =========================================================================
  // Advance 2 days: Tuesday 1994-09-06 -> Thursday 1994-09-08 09:00
  const thursdayMorning = advanceBookDays(bookA.timeEngine!, 2, {
    targetTime: '09:00',
    reason: 'Story advanced to Thursday morning',
    source: 'user',
  });
  bookA = { ...bookA, timeEngine: thursdayMorning };

  const relThursdayMorning = classifyPlannedEventRelation(choirEvent, bookA.timeEngine);
  assert(relThursdayMorning.relation === 'today', 'Scenario 7: Choir Performance is Today on Thursday 09:00');
  assert(!relThursdayMorning.hasClockPassed, 'Scenario 7: Clock has not yet passed 18:00');
  assert(
    relThursdayMorning.relativeLabel.includes('Today'),
    `Scenario 7: Relative label reflects Today (${relThursdayMorning.relativeLabel})`
  );

  // Advance clock past Choir Performance (Thursday 21:00)
  const thursdayNight = advanceBookTimeByMinutes(bookA.timeEngine!, 12 * 60, {
    reason: 'Evening passed to 21:00',
    source: 'user',
  });
  bookA = { ...bookA, timeEngine: thursdayNight };

  const choirAfterClockPassed = getPlannedEventsForBook(bookA).find((e) => e.id === choirEvent.id)!;
  assert(
    choirAfterClockPassed.status === 'planned',
    'Scenario 7: Advancing fictional clock past an event MUST NOT auto-mark it completed!'
  );
  const relAfterPassed = classifyPlannedEventRelation(choirAfterClockPassed, bookA.timeEngine);
  assert(relAfterPassed.hasClockPassed === true, 'Scenario 7: Relation flags hasClockPassed=true');
  const pastView = filterPlannedEvents(getPlannedEventsForBook(bookA), bookA.timeEngine, {
    view: 'past',
  });
  assert(
    pastView.some((x) => x.event.id === choirEvent.id),
    'Scenario 7: Past view shows unconfirmed planned event whose clock time passed'
  );
  // HUD should now advance to Hogsmeade on Saturday!
  const nextAfterThursday = getNextUpcomingPlannedEvent(bookA.plannedEvents, bookA.timeEngine);
  assert(
    nextAfterThursday?.event.id === hogsmeadeEvent.id,
    'Scenario 7: Story Play indicator automatically moves to next upcoming event (Meeting in Hogsmeade)'
  );
  console.log('✅ Scenario 7 passed: Fictional clock advancement updates relative timing without auto-completing');

  // =========================================================================
  // Scenario 5B & 6: Mark Choir Performance completed & record in Event Ledger
  // =========================================================================
  // Advance clock to Friday 1994-09-09 so we ALSO verify Event Ledger retains original Thursday 1994-09-08 date!
  const fridayMorning = advanceBookDays(bookA.timeEngine!, 1, {
    targetTime: '08:30',
    reason: 'Friday morning',
    source: 'user',
  });
  bookA = { ...bookA, timeEngine: fridayMorning };

  const completedChoirRes = setPlannedEventStatusOnBook(bookA, choirEvent.id, 'completed');
  bookA = completedChoirRes.nextBook;
  assert(completedChoirRes.event?.status === 'completed', 'Scenario 5B: Choir Performance manually marked completed');
  assert(typeof completedChoirRes.event?.completedAt === 'number', 'Scenario 5B: completedAt timestamp set');

  const completedCancelledView = filterPlannedEvents(getPlannedEventsForBook(bookA), bookA.timeEngine, {
    view: 'completed_cancelled',
  });
  assert(
    completedCancelledView.some((x) => x.event.id === choirEvent.id && x.event.status === 'completed') &&
      completedCancelledView.some((x) => x.event.id === createdBreakfast.event.id && x.event.status === 'cancelled'),
    'Scenario 5B: Completed and Cancelled events are both visible and clearly distinguishable'
  );

  const ledgerRecordRes = recordCompletedPlannedEventInLedger({
    book: bookA,
    story: storyA,
    eventId: choirEvent.id,
  });
  assert(!ledgerRecordRes.alreadyRecorded, 'Scenario 6: First ledger recording creates a new Event Ledger entry');
  bookA = ledgerRecordRes.nextBook;
  storyA = ledgerRecordRes.nextStory;

  const ledgerEntry = ledgerRecordRes.ledgerEntry;
  assert(ledgerEntry.subjectOrActivity === 'Choir Performance', 'Scenario 6: Ledger title preserved');
  assert(
    ledgerEntry.occurrenceDate === '1994-09-08',
    `Scenario 6: Ledger retains original scheduled date 1994-09-08 (not current clock 1994-09-09), got ${ledgerEntry.occurrenceDate}`
  );
  assert(ledgerEntry.startTime === '18:00', 'Scenario 6: Ledger retains original startTime 18:00');
  assert(ledgerEntry.endTime === '19:30', 'Scenario 6: Ledger retains original endTime 19:30');
  assert(ledgerEntry.location === 'Great Hall', 'Scenario 6: Ledger retains location');
  assert(
    ledgerEntry.participants.includes('Professor Flitwick') && ledgerEntry.participants.includes('Cho Chang'),
    'Scenario 6: Ledger retains participants'
  );
  const linkedChoir = getPlannedEventsForBook(bookA).find((e) => e.id === choirEvent.id)!;
  assert(
    linkedChoir.recordedLedgerEntryId === ledgerEntry.id,
    'Scenario 6: Planned event stores recordedLedgerEntryId link'
  );

  // Idempotency check: retrying recording should NOT create a duplicate ledger entry
  const retryLedgerRes = recordCompletedPlannedEventInLedger({
    book: bookA,
    story: storyA,
    eventId: choirEvent.id,
  });
  assert(retryLedgerRes.alreadyRecorded === true, 'Scenario 6: Retry detects alreadyRecorded=true');
  assert(
    (retryLedgerRes.nextStory.storyMemory?.eventLedger || []).length === 1,
    'Scenario 6: No duplicate Event Ledger entry created'
  );
  console.log('✅ Scenarios 5 & 6 passed: Completed vs Cancelled distinct, Event Ledger records original date/time without duplicates');

  // =========================================================================
  // Scenario 8 & 9: AI receives upcoming event context IDENTICALLY in BOTH Gemini & DeepSeek
  // =========================================================================
  const directPromptBlock = buildPlannedEventsPromptSection({
    plannedEvents: bookA.plannedEvents,
    timeState: bookA.timeEngine,
  });
  assert(directPromptBlock.includes('Meeting in Hogsmeade'), 'Scenario 8: Upcoming event title included');
  assert(directPromptBlock.includes('1994-09-10'), 'Scenario 8: Exact fictional date included');
  assert(directPromptBlock.includes('Saturday'), 'Scenario 8: Derived weekday included');
  assert(directPromptBlock.includes('16:30–18:00'), 'Scenario 8: Start & end times included');
  assert(directPromptBlock.includes("Madam Puddifoot's Tea Shop"), 'Scenario 8: Location included');
  assert(directPromptBlock.includes('Draco Malfoy'), 'Scenario 8: Participants included');
  assert(directPromptBlock.includes('Tomorrow'), 'Scenario 8: Relative timing (Tomorrow) included');
  assert(
    directPromptBlock.includes('STRICT AI IMMUTABILITY'),
    'Scenario 8: AI immutability rule included'
  );
  assert(
    !directPromptBlock.includes('[PLANNED] Choir Performance'),
    'Scenario 8: Completed Choir Performance is NOT listed as an upcoming planned event'
  );

  // Capture live request payloads sent to Gemini (/api/story/generate) AND DeepSeek (/api/deepseek/generate)
  let capturedGeminiMemoryPrompt = '';
  let capturedDeepSeekUserPrompt = '';

  const mockTurnJson = JSON.stringify({
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    characters: [],
    narrative: 'Morning sunlight crosses the Great Hall.',
    dialogue: [{ speaker: 'Draco Malfoy', text: 'Still on for tomorrow afternoon?', emotion: 'neutral', expression: 'neutral' }],
    choices: [{ text: 'Confirm Saturday afternoon' }],
    timeProposal: { action: 'none' },
    scheduleUpdates: [],
  });

  const geminiFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    capturedGeminiMemoryPrompt = String(body.storyMemoryPrompt || '');
    return new Response(mockTurnJson, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const deepSeekFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const lastUser = [...msgs].reverse().find((m: any) => m.role === 'user');
    capturedDeepSeekUserPrompt = String(lastUser?.content || '');
    return new Response(
      JSON.stringify({ content: mockTurnJson, model: 'deepseek-chat' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const baseScene: SceneConfig = {
    id: 'scene_gh',
    name: 'Great Hall',
    backgroundId: 'great_hall',
    characters: [],
    lighting: 'day',
    dialogue: { speaker: '', text: '' },
    createdAt: 1000,
    updatedAt: 1000,
  };
  const sharedParams = {
    bookId: bookA.id,
    activeBook: bookA,
    storyMemory: storyA.storyMemory!,
    currentScene: baseScene,
    history: [],
    playerAction: 'Ask Draco about the weekend.',
    backgrounds: [],
    characters: [],
    streamOverride: false,
  };

  const geminiConfig: AiProviderConfig = { provider: 'gemini', model: 'gemini-3.1-flash-lite' };
  const deepSeekConfig: AiProviderConfig = {
    provider: 'deepseek',
    model: 'deepseek-chat',
    deepseekApiKey: 'test_key',
    deepseekModel: 'deepseek-chat',
  };

  await AiOrchestrator.advanceStory({
    ...sharedParams,
    aiConfig: geminiConfig,
    fetchImpl: geminiFetch,
  });

  await AiOrchestrator.advanceStory({
    ...sharedParams,
    aiConfig: deepSeekConfig,
    fetchImpl: deepSeekFetch,
  });

  const sharedRetrieval = retrieveRelevantMemoryForPrompt({
    storyMemory: storyA.storyMemory!,
    currentScene: baseScene,
    playerAction: sharedParams.playerAction,
    history: [],
    activeBook: bookA,
    ctx: { characters: [] },
  });

  assert(
    capturedGeminiMemoryPrompt.includes(directPromptBlock),
    'Scenario 8 & 9: Gemini request payload includes exact structured Planned Events section'
  );
  assert(
    capturedDeepSeekUserPrompt.includes(directPromptBlock),
    'Scenario 8 & 9: DeepSeek request payload includes exact structured Planned Events section'
  );
  assert(
    capturedGeminiMemoryPrompt.includes(sharedRetrieval.promptSection) &&
      capturedDeepSeekUserPrompt.includes(sharedRetrieval.promptSection),
    'Scenario 9: Both Gemini and DeepSeek receive the EXACT SAME structured Planned Events & Timeline context block'
  );
  console.log('✅ Scenarios 8 & 9 passed: Gemini and DeepSeek both receive identical structured upcoming event context');

  // =========================================================================
  // Scenario 10: AI story progression & commit NEVER independently creates/edits/deletes/completes plannedEvents
  // =========================================================================
  const plannedEventsBeforeAiCommit = JSON.stringify(bookA.plannedEvents);
  const repo = new InMemoryAssetRepository();
  await repo.saveBook(bookA);
  await repo.saveImportedStory(storyA);

  const aggressiveAiTurnJson = JSON.stringify({
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    characters: [],
    narrative: 'Two days pass as Draco discusses moving Saturday plans.',
    dialogue: [
      {
        speaker: 'Draco Malfoy',
        text: 'Let us reschedule Saturday to Monday and cancel everything else.',
        emotion: 'neutral',
        expression: 'neutral',
      },
    ],
    choices: [{ text: 'Keep Saturday as planned' }],
    timeProposal: {
      action: 'advance_days',
      daysDelta: 2,
      confidence: 'explicit',
      narrativeCue: 'Two days later',
    },
    scheduleUpdates: [
      {
        type: 'cancelled',
        subject: 'Meeting in Hogsmeade',
        date: '1994-09-10',
        reason: 'AI tried to cancel',
      },
      {
        type: 'attended',
        subject: 'Meeting in Hogsmeade',
        date: '1994-09-10',
        reason: 'AI tried to auto-complete',
      },
    ],
  });

  const currentTurn: StoryTurn = {
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    lighting: 'day',
    characters: [],
    speaker: '',
    dialogue: '',
    narration: 'Morning in the Great Hall.',
    choices: [],
  };

  const progRes = await executeStoryProgression({
    requestId: 'req_test_10',
    isRequestActive: () => true,
    actionText: 'Continue the conversation',
    activeBook: bookA,
    activeStory: storyA,
    currentTurn,
    history: [],
    backgrounds: [],
    characters: [],
    savedScenes: [],
    stagedCharacters: [],
    effectiveBackgroundId: 'great_hall',
    aiConfig: geminiConfig,
    repository: repo,
    fetchImpl: async () =>
      new Response(aggressiveAiTurnJson, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    streamOverride: false,
  });

  assert(progRes.status === 'committed', `Scenario 10: Progression committed (got ${progRes.status})`);
  if (progRes.status === 'committed') {
    assert(progRes.updatedBook !== null, 'Scenario 10: Progression returned updatedBook');
    assert(
      JSON.stringify(progRes.updatedBook!.plannedEvents) === plannedEventsBeforeAiCommit,
      'Scenario 10: AI turn commit (even with time jump & scheduleUpdates) NEVER mutates book.plannedEvents!'
    );
    const persistedAfterAi = await repo.getBook(bookA.id);
    assert(
      JSON.stringify(persistedAfterAi?.plannedEvents) === plannedEventsBeforeAiCommit,
      'Scenario 10: Persisted book.plannedEvents in repository remain 100% untouched by AI'
    );
  }
  console.log('✅ Scenario 10 passed: AI turn commit never independently modifies, cancels, deletes, or completes planned events');

  // =========================================================================
  // Scenario 11: Switch between two books and confirm strict book isolation
  // =========================================================================
  let { book: bookB, story: storyB } = makeBookAndStory(
    'book_other_b',
    'Second Book Campaign',
    '1996-10-01',
    '14:00'
  );
  const bookBEventRes = upsertPlannedEventOnBook(bookB, {
    bookId: bookB.id,
    title: 'Quidditch Tryouts',
    date: '1996-10-05',
    startTime: '11:00',
    location: 'Quidditch Pitch',
  });
  bookB = bookBEventRes.nextBook;

  await repo.saveBook(bookA);
  await repo.saveBook(bookB);
  await repo.saveImportedStory(storyA);
  await repo.saveImportedStory(storyB);

  const loadedA = (await repo.getBook(bookA.id))!;
  const loadedB = (await repo.getBook(bookB.id))!;

  const eventsA = getPlannedEventsForBook(loadedA);
  const eventsB = getPlannedEventsForBook(loadedB);

  assert(
    eventsA.some((e) => e.title === 'Meeting in Hogsmeade') &&
      !eventsA.some((e) => e.title === 'Quidditch Tryouts'),
    'Scenario 11: Book A contains only Book A planned events'
  );
  assert(
    eventsB.length === 1 &&
      eventsB[0].title === 'Quidditch Tryouts' &&
      !eventsB.some((e) => e.title === 'Meeting in Hogsmeade'),
    'Scenario 11: Book B contains only Book B planned events'
  );

  const promptB = buildPlannedEventsPromptSection({
    plannedEvents: loadedB.plannedEvents,
    timeState: loadedB.timeEngine,
  });
  assert(
    promptB.includes('Quidditch Tryouts') && !promptB.includes('Meeting in Hogsmeade'),
    'Scenario 11: AI context for Book B is strictly isolated from Book A'
  );
  console.log('✅ Scenario 11 passed: Strict book-specific isolation across storage and AI context');

  // =========================================================================
  // Scenario 12: Export & import a book and verify planned events, IDs, and references survive
  // =========================================================================
  const exportedPkg = await BookManagerService.exportBookPackage(bookA.id, repo);
  assert(
    Array.isArray(exportedPkg.plannedEvents) && exportedPkg.plannedEvents.length === 3,
    'Scenario 12: Export package includes all 3 planned events'
  );

  // Import into a clean repository preserving original book ID (asCopy = false)
  const freshRepo = new InMemoryAssetRepository();
  const importedDirect = await BookManagerService.importBookPackage(exportedPkg, false, freshRepo);
  const restoredDirectEvents = getPlannedEventsForBook(importedDirect.book);
  assert(restoredDirectEvents.length === 3, 'Scenario 12: Direct import restored all 3 planned events');

  const restoredChoirDirect = restoredDirectEvents.find((e) => e.id === choirEvent.id);
  assert(Boolean(restoredChoirDirect), 'Scenario 12: Original Choir Performance event ID preserved');
  assert(
    restoredChoirDirect!.recordedLedgerEntryId === ledgerEntry.id,
    'Scenario 12: recordedLedgerEntryId reference preserved'
  );
  assert(
    (importedDirect.story.storyMemory?.eventLedger || []).some(
      (entry) => entry.id === restoredChoirDirect!.recordedLedgerEntryId
    ),
    'Scenario 12: Linked Event Ledger entry still resolves cleanly after import'
  );

  // Import-as-copy (asCopy = true) into same repo — verifies bookId re-scoping while keeping IDs & ledger links intact!
  const importedCopy = await BookManagerService.importBookPackage(exportedPkg, true, repo);
  assert(importedCopy.book.id !== bookA.id, 'Scenario 12: Copy import assigns new bookId');
  const restoredCopyEvents = getPlannedEventsForBook(importedCopy.book);
  assert(restoredCopyEvents.length === 3, 'Scenario 12: Copy import restored all 3 planned events');
  assert(
    restoredCopyEvents.every((e) => e.bookId === importedCopy.book.id),
    'Scenario 12: Copy import cleanly re-scoped every event bookId to the imported book'
  );
  const restoredChoirCopy = restoredCopyEvents.find((e) => e.id === choirEvent.id)!;
  assert(
    restoredChoirCopy.recordedLedgerEntryId === ledgerEntry.id,
    'Scenario 12: Copy import preserves event IDs and recordedLedgerEntryId references'
  );
  console.log('✅ Scenario 12 passed: Export and import preserve planned events, IDs, statuses, and Event Ledger references');

  console.log('\n🎉 ALL 12 PLANNED EVENTS TEST SCENARIOS PASSED SUCCESSFULLY!');
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
