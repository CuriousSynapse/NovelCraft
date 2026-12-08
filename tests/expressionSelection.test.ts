import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ExportPackage,
  ImportedStoryRecord,
  PlayerCharacterProfile,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';
import {
  analyzeCharacterBeatEmotion,
  getAvailableCharacterExpressions,
  resolveValidExpressionForCharacter,
  selectCharacterExpressionForBeat,
} from '../src/services/expressionSelectionService';
import {
  directStoryPlayStage,
} from '../src/services/storyStageDirector';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  executeStoryProgression,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import {
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
} from '../src/services/characterAgeService';
import { IAssetRepository } from '../src/services/storage/assetRepository';

function makeChar(
  id: string,
  name: string,
  expressions: string[],
  extra?: Partial<CharacterAsset>
): CharacterAsset {
  const exprRecord: CharacterAsset['expressions'] = {};
  for (const slug of expressions) {
    exprRecord[slug] = {
      expression: slug,
      label: slug.charAt(0).toUpperCase() + slug.slice(1),
      blobId: `blob_${id}_${slug}`,
      mimeType: 'image/png',
      updatedAt: 1000,
    };
  }
  return {
    id,
    name,
    defaultExpression: expressions.includes('neutral') ? 'neutral' : expressions[0] || 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1000,
    expressions: exprRecord,
    ...extra,
  };
}

class InMemoryRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();
  async saveImportedStory(s: ImportedStoryRecord) {
    this.stories.set(s.id, JSON.parse(JSON.stringify(s)));
  }
  async saveBook(b: BookRecord) {
    this.books.set(b.id, JSON.parse(JSON.stringify(b)));
  }
}

class MinimalAgeRepo implements IAssetRepository {
  public backgrounds = new Map<string, BackgroundAsset>();
  public characters = new Map<string, CharacterAsset>();
  public scenes = new Map<string, SceneConfig>();
  public blobs = new Map<string, Blob>();
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();
  public sources = new Map<string, any>();
  public settings = new Map<string, any>();

  async getBackgrounds() { return Array.from(this.backgrounds.values()); }
  async getBackground(id: string) { return this.backgrounds.get(id) || null; }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, bg);
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) { this.backgrounds.delete(id); }
  async getCharacters() { return Array.from(this.characters.values()); }
  async getCharacter(id: string) {
    const c = this.characters.get(id);
    return c ? JSON.parse(JSON.stringify(c)) : null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, JSON.parse(JSON.stringify(char)));
  }
  async saveCharacterExpression() {}
  async deleteCharacterExpression() {}
  async deleteCharacter(id: string) { this.characters.delete(id); }
  async getBlob(blobId: string) { return this.blobs.get(blobId) || null; }
  async getBlobUrl(blobId: string) { return this.blobs.has(blobId) ? `blob://${blobId}` : null; }
  async saveBlob(id: string, blob: Blob) { this.blobs.set(id, blob); }
  async deleteBlob(id: string) { this.blobs.delete(id); }
  async getScenes() { return Array.from(this.scenes.values()); }
  async getScene(id: string) { return this.scenes.get(id) || null; }
  async saveScene(scene: SceneConfig) { this.scenes.set(scene.id, scene); }
  async deleteScene(id: string) { this.scenes.delete(id); }
  async getImportedStories() { return Array.from(this.stories.values()); }
  async getImportedStory(id: string) { return this.stories.get(id) || null; }
  async saveImportedStory(s: ImportedStoryRecord) { this.stories.set(s.id, JSON.parse(JSON.stringify(s))); }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getImportedSources() { return []; }
  async getImportedSource() { return null; }
  async saveImportedSource() {}
  async deleteImportedSource() {}
  async repairPollutedStories() { return { repairedCount: 0 }; }
  async migrateToUnifiedBookSources() { return { migratedCount: 0, backupKey: '' }; }
  async getBooks() { return Array.from(this.books.values()); }
  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
  async saveBook(book: BookRecord) { this.books.set(book.id, JSON.parse(JSON.stringify(book))); }
  async deleteBook(id: string) { this.books.delete(id); }
  async getActiveBookId() { return null; }
  async setActiveBookId() {}
  async getActiveStoryId() { return null; }
  async setActiveStoryId() {}
  async backupPreMigration() { return { timestamp: 0, storyCount: 0, backupKey: '' }; }
  async getPreMigrationBackup() { return null; }
  async migrateExistingStoryToBook1() { return null; }
  async getAiSettings() { return null; }
  async saveAiSettings() {}
  async getSetting() { return null; }
  async saveSetting() {}
  async exportPackage(): Promise<ExportPackage> { throw new Error('Unused'); }
  async importPackage() { return { importedBgs: 0, importedChars: 0, importedScenes: 0 }; }
  async getStorageEstimate() { return { usedBytes: 0, quotaBytes: 1000, percent: 0 }; }
  async clearAll() {}
}

async function runTests() {
  console.log('Running Character Facial Expression Selection Tests (Tests 1–10)...');

  const hermioneStarter = makeChar(
    'hermione',
    'Hermione Granger',
    ['neutral', 'happy', 'sad', 'angry', 'surprised', 'uncertain', 'affectionate'],
    { aliases: ['Hermione', 'Granger'] }
  );

  const fionaProtagonist = makeChar(
    'fiona',
    'Fiona Lorenz',
    ['neutral', 'happy', 'sad', 'angry', 'surprised', 'uncertain'],
    { role: 'protagonist', aliases: ['Fiona'] }
  );

  const playerProfile: PlayerCharacterProfile = {
    name: 'Fiona Lorenz',
    attributes: { house: 'Slytherin' },
    confirmedAt: 1000,
  };

  // =========================================================================
  // TEST 1: Calm Explanatory Dialogue (exact Hermione bug case + stale scene override)
  // =========================================================================
  {
    const hermioneQuote =
      "It's a perfectly reasonable exercise. Summoning something that's actively trying to get away is a great deal harder than summoning something that isn't.";

    // 1A: Even if AI outputs "uncertain" or "confused" or "worried" on calm explanatory prose
    const resFromUncertain = selectCharacterExpressionForBeat({
      character: hermioneStarter,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'uncertain',
      requestedEmotion: 'confused',
      dialogueText: hermioneQuote,
      narrationText: 'Hermione looks at the cushion floating past the desk and tilts her wand steadily.',
      allCharacters: [fionaProtagonist, hermioneStarter],
    });

    assert.strictEqual(
      resFromUncertain.selectedExpression,
      'neutral',
      `Hermione calm explanatory dialogue must NOT render confused/worried/uncertain (got "${resFromUncertain.selectedExpression}")`
    );
    assert.strictEqual(resFromUncertain.diagnostic.reason, 'contradictory_request_corrected');
    assert.strictEqual(resFromUncertain.diagnostic.usedFallback, true);

    // 1B: If Hermione ALSO has "confident" / "thoughtful" uploaded, calm explanation picks confident/neutral, never uncertain
    const hermioneWithRichSprites = makeChar(
      'hermione_rich',
      'Hermione Granger',
      ['neutral', 'confident', 'thoughtful', 'confused', 'worried', 'happy']
    );
    const resRich = selectCharacterExpressionForBeat({
      character: hermioneWithRichSprites,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'worried',
      dialogueText: hermioneQuote,
      narrationText: 'Hermione explains the spell theory calmly.',
      allCharacters: [fionaProtagonist, hermioneWithRichSprites],
    });
    assert.ok(
      ['confident', 'neutral', 'thoughtful'].includes(resRich.selectedExpression),
      `Rich asset Hermione must use confident/neutral/thoughtful for calm explanation (got "${resRich.selectedExpression}")`
    );

    // 1C: Stale starter scene template (scene_confrontation_night sets hermione="surprised" or "uncertain") must NOT override live calm turn
    const staleStarterScene: SceneConfig = {
      id: 'scene_confrontation_night',
      name: 'Charms Classroom',
      backgroundId: 'classroom',
      characters: [
        { characterId: 'fiona', expression: 'neutral', position: 'left', x: 22, y: 61, scale: 1 },
        { characterId: 'hermione', expression: 'surprised', position: 'right', x: 78, y: 61, scale: 1 },
      ],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const sanitizedTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        sceneId: 'scene_confrontation_night',
        backgroundId: 'classroom',
        characters: [
          { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'hermione', expression: 'uncertain', position: 'right', isSpeaking: true },
        ],
        narrative: 'Hermione adjusts her wand grip and turns to you.',
        dialogue: [
          {
            speaker: 'Hermione Granger',
            expression: 'uncertain',
            text: hermioneQuote,
          },
        ],
      },
      [{ id: 'classroom', name: 'Classroom', blobId: 'b1', tags: [], scaleMode: 'cover', focalPoint: { x: 50, y: 50 }, zoom: 1, mimeType: 'image/png', fileSize: 100, updatedAt: 1000 }],
      [fionaProtagonist, hermioneStarter],
      staleStarterScene,
      playerProfile
    );

    const directed = directStoryPlayStage({
      turn: sanitizedTurn,
      authoritativeScene: staleStarterScene,
      allCharacters: [fionaProtagonist, hermioneStarter],
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: sanitizedTurn.speaker,
      effectiveDialogue: sanitizedTurn.dialogue,
      effectiveNarration: sanitizedTurn.narration || '',
      explicitSceneMatch: true,
    });

    const hermioneRendered = directed.renderedCharacters.find((c) => c.characterId === 'hermione');
    assert.strictEqual(
      hermioneRendered?.expression,
      'neutral',
      `Stale scene template and contradictory AI request must NOT leave Hermione on surprised/uncertain (got "${hermioneRendered?.expression}")`
    );

    // 1D: Question without confusion (calm question != confused) and calm disagreement != angry
    const calmQuestionCheck = selectCharacterExpressionForBeat({
      character: hermioneWithRichSprites,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'confused',
      dialogueText: 'Did you remember to bring the Standard Book of Spells from the dorm?',
      narrationText: 'Hermione glances over her parchment.',
      allCharacters: [fionaProtagonist, hermioneWithRichSprites],
    });
    assert.ok(
      calmQuestionCheck.selectedExpression !== 'confused',
      'A calm factual question must NOT automatically trigger a confused expression'
    );

    const calmDisagreeCheck = selectCharacterExpressionForBeat({
      character: hermioneStarter,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'angry',
      dialogueText: "No, I don't think that incantation works on enchanted objects.",
      narrationText: 'Hermione shakes her head evenly.',
      allCharacters: [fionaProtagonist, hermioneStarter],
    });
    assert.strictEqual(
      calmDisagreeCheck.selectedExpression,
      'neutral',
      'Calm disagreement without anger cues must NOT display angry'
    );

    // 1E: Concealed/sarcastic cue DOES allow intentional contrast
    const sarcasticCheck = selectCharacterExpressionForBeat({
      character: hermioneWithRichSprites,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'happy',
      dialogueText: 'Oh, brilliant idea. Let us set the desk on fire next.',
      narrationText: 'Hermione forces a tight, brittle smile, hiding her genuine exasperation.',
      allCharacters: [fionaProtagonist, hermioneWithRichSprites],
    });
    assert.strictEqual(
      sarcasticCheck.selectedExpression,
      'happy',
      'Explicitly established sarcasm / forced smile allows contrasting expression'
    );
    console.log('✓ Test 1 passed: Calm explanatory dialogue, calm questions, calm disagreement & sarcasm rules');
  }

  // =========================================================================
  // TEST 2: Genuine Confusion
  // =========================================================================
  {
    const hermioneWithConfused = makeChar(
      'hermione_conf',
      'Hermione Granger',
      ['neutral', 'confused', 'happy', 'angry']
    );
    const confusedRes = selectCharacterExpressionForBeat({
      character: hermioneWithConfused,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'confused',
      requestedEmotion: 'confused',
      dialogueText: 'Wait—what? How on earth could the book vanish inside a locked trunk? That makes no sense.',
      narrationText: 'Hermione furrows her brow, staring at the empty satchel.',
      allCharacters: [fionaProtagonist, hermioneWithConfused],
    });
    assert.strictEqual(confusedRes.selectedExpression, 'confused');

    // Starter character without 'confused' slug maps genuine confusion cleanly to 'uncertain'
    const starterConfusedRes = selectCharacterExpressionForBeat({
      character: hermioneStarter,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'confused',
      dialogueText: "I don't understand why the rune shifted—it makes no sense!",
      narrationText: 'Hermione furrows her brow in confusion.',
      allCharacters: [fionaProtagonist, hermioneStarter],
    });
    assert.strictEqual(starterConfusedRes.selectedExpression, 'uncertain');
    console.log('✓ Test 2 passed: Genuine confusion resolves to confused (or compatible uncertain)');
  }

  // =========================================================================
  // TEST 3: Humorous or Amused Dialogue
  // =========================================================================
  {
    const fredWithAmused = makeChar('fred', 'Fred Weasley', ['neutral', 'amused', 'happy', 'sad', 'angry']);
    const amusedRes = selectCharacterExpressionForBeat({
      character: fredWithAmused,
      isProtagonist: false,
      isSpeaking: true,
      requestedEmotion: 'amused',
      requestedExpression: 'amused',
      dialogueText: 'Well, at least the toad only landed in Snape’s hair twice.',
      narrationText: 'Fred suppresses a wry smirk.',
      allCharacters: [fionaProtagonist, fredWithAmused],
    });
    assert.strictEqual(amusedRes.selectedExpression, 'amused');

    // When 'amused' isn't uploaded, maps to 'happy', NEVER sad/angry/uncertain
    const fredFallback = selectCharacterExpressionForBeat({
      character: hermioneStarter,
      isProtagonist: false,
      isSpeaking: true,
      requestedEmotion: 'amused',
      requestedExpression: 'amused',
      dialogueText: 'Well, that certainly worked better than last Tuesday.',
      narrationText: 'Hermione lets out a soft chuckle.',
      allCharacters: [fionaProtagonist, hermioneStarter],
    });
    assert.strictEqual(fredFallback.selectedExpression, 'happy');
    console.log('✓ Test 3 passed: Amused/humorous dialogue selects amused/happy');
  }

  // =========================================================================
  // TEST 4: Expression Persistence Across Consecutive Sentences / Beats
  // =========================================================================
  {
    // DeepSeekParser sub-beat framing split retains speaker expression across consecutive beats
    const parsedMulti = DeepSeekParser.sanitizeLiveResponse({
      choices: [
        {
          message: {
            content: JSON.stringify({
              backgroundId: 'great_hall',
              characters: [
                { characterId: 'hermione', characterName: 'Hermione Granger', expression: 'happy', position: 'right', isSpeaking: true },
              ],
              dialogue: [
                {
                  speaker: 'Hermione Granger',
                  expression: 'happy',
                  text: 'Hermione beams brightly. "You actually pulled off the charm on your first try!" She closes her textbook neatly. "We should celebrate with butterbeer after class."',
                },
              ],
            }),
          },
        },
      ],
    }, [hermioneStarter], 'Fiona Lorenz');

    assert.ok(parsedMulti.segments && parsedMulti.segments.length >= 2, 'Split framing prose into 2 beats');
    assert.strictEqual(parsedMulti.segments[0].expression, 'happy');
    assert.strictEqual(
      parsedMulti.segments[1].expression,
      'happy',
      'Second consecutive beat from the same speaker must retain expression instead of dropping to undefined'
    );

    // Across segment progression without explicit expression change, directStoryPlayStage preserves previous expression
    const seg0Turn: StoryTurn = {
      backgroundId: 'great_hall',
      characters: [
        { characterId: 'fiona', expression: 'neutral', position: 'left' },
        { characterId: 'hermione', expression: 'happy', position: 'right', isSpeaking: true },
      ],
      segments: [
        { id: 'seg_0', speaker: 'Hermione Granger', characterId: 'hermione', expression: 'happy', text: 'You actually did it!' },
        { id: 'seg_1', speaker: 'Hermione Granger', characterId: 'hermione', text: 'Let us head down to the courtyard next.' },
      ],
      speaker: 'Hermione Granger',
      dialogue: 'You actually did it!',
      choices: [],
    };
    const stageSeg0 = directStoryPlayStage({
      turn: seg0Turn,
      activeSegment: seg0Turn.segments![0],
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, hermioneStarter],
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: seg0Turn.segments![0].text,
      effectiveNarration: '',
    });
    const stageSeg1 = directStoryPlayStage({
      turn: seg0Turn,
      activeSegment: seg0Turn.segments![1],
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, hermioneStarter],
      playerCharacterProfile: playerProfile,
      previousCharacterExpressions: stageSeg0.resolvedCharacterExpressions,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: seg0Turn.segments![1].text,
      effectiveNarration: '',
    });
    assert.strictEqual(
      stageSeg1.renderedCharacters.find((c) => c.characterId === 'hermione')?.expression,
      'happy',
      'Consecutive beat without emotional shift retains previous expression (no unnecessary reset to neutral)'
    );
    console.log('✓ Test 4 passed: Expression persistence across consecutive sentences/beats');
  }

  // =========================================================================
  // TEST 5: Emotional Shift
  // =========================================================================
  {
    const shiftBeat = selectCharacterExpressionForBeat({
      character: hermioneStarter,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'surprised',
      requestedEmotion: 'surprised',
      dialogueText: 'Wait—what?! The goblet is glowing blue!',
      narrationText: 'Hermione gasps, wide-eyed, stepping back from the pedestal.',
      allCharacters: [fionaProtagonist, hermioneStarter],
      previousExpression: 'happy',
    });
    assert.strictEqual(shiftBeat.selectedExpression, 'surprised');
    console.log('✓ Test 5 passed: Clear emotional shift updates expression cleanly');
  }

  // =========================================================================
  // TEST 6: Missing Expression Asset Fallback (Never Invents IDs / Never Picks Contradictions)
  // =========================================================================
  {
    const limitedNpc = makeChar('ron', 'Ron Weasley', ['neutral', 'happy', 'angry', 'sad']);
    const seriousRes = resolveValidExpressionForCharacter(limitedNpc, 'serious');
    assert.strictEqual(
      seriousRes,
      'neutral',
      `Missing "serious" must fall back to "neutral", NEVER "angry" (got "${seriousRes}")`
    );

    const thoughtfulRes = resolveValidExpressionForCharacter(limitedNpc, 'thoughtful');
    assert.strictEqual(
      thoughtfulRes,
      'neutral',
      `Missing "thoughtful" must fall back to "neutral", NEVER "happy" or "uncertain" (got "${thoughtfulRes}")`
    );

    const frustratedRes = resolveValidExpressionForCharacter(limitedNpc, 'frustrated');
    assert.strictEqual(
      frustratedRes,
      'angry',
      `Missing "frustrated" maps cleanly to compatible "angry" when available (got "${frustratedRes}")`
    );

    const nonsenseRes = resolveValidExpressionForCharacter(limitedNpc, 'telepathic_dread');
    assert.ok(
      getAvailableCharacterExpressions(limitedNpc).includes(nonsenseRes),
      'Must never invent a nonexistent sprite expression ID'
    );
    console.log('✓ Test 6 passed: Missing expression asset falls back to closest compatible or neutral without inventing IDs');
  }

  // =========================================================================
  // TEST 7: Per-Character Isolation & Scene Atmosphere Separation
  // =========================================================================
  {
    // Tense/dark scene narration + another character nervous, while Hermione speaks calmly
    const hermioneIsolated = selectCharacterExpressionForBeat({
      character: hermioneStarter,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'sad',
      dialogueText: 'Keep your wand level and trace a clean arc from left to right.',
      narrationText:
        'Storm clouds hammer the dark dungeon windows, and Fiona swallows hard with her heart pounding in fear. Hermione raises her wand steadily and speaks calmly.',
      allCharacters: [fionaProtagonist, hermioneStarter],
    });
    assert.strictEqual(
      hermioneIsolated.selectedExpression,
      'neutral',
      'General dark scene tension and Fiona’s nervousness must NOT bleed onto Hermione’s calm instruction'
    );

    // Same turn evaluated for Fiona picks up Fiona's own nervousness while Hermione remains neutral
    const turnIsolated: StoryTurn = {
      backgroundId: 'dungeon',
      characters: [
        { characterId: 'fiona', expression: 'uncertain', position: 'left' },
        { characterId: 'hermione', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      protagonistExpression: 'uncertain',
      speaker: 'Hermione Granger',
      dialogue: 'Keep your wand level and trace a clean arc from left to right.',
      narration:
        'Cold shadows fill the stone chamber as Fiona swallows hard nervously. Hermione checks the angle calmly.',
      choices: [],
    };
    const stagedTwo = directStoryPlayStage({
      turn: turnIsolated,
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, hermioneStarter],
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: turnIsolated.speaker,
      effectiveDialogue: turnIsolated.dialogue,
      effectiveNarration: turnIsolated.narration || '',
    });
    const mcSlot = stagedTwo.renderedCharacters.find((c) => c.characterId === 'fiona');
    const npcSlot = stagedTwo.renderedCharacters.find((c) => c.characterId === 'hermione');
    assert.strictEqual(mcSlot?.expression, 'uncertain', 'Protagonist keeps own nervous expression');
    assert.strictEqual(npcSlot?.expression, 'neutral', 'Hermione stays calm/neutral independently');
    console.log('✓ Test 7 passed: Per-character isolation prevents scene mood / cross-character bleed');
  }

  // =========================================================================
  // TEST 8: Age-Specific Appearance Isolation
  // =========================================================================
  {
    const ageRepo = new MinimalAgeRepo();
    const book12: BookRecord = {
      id: 'b_12',
      title: 'Year 2',
      genre: 'Fantasy',
      universe: 'Hogwarts',
      description: 'Age 12',
      status: 'in_progress',
      activeStoryId: 's_12',
      characterIds: ['fiona_aged'],
      backgroundIds: [],
      sceneIds: [],
      createdAt: 1000,
      updatedAt: 1000,
      lastPlayedAt: 1000,
    };
    const book20: BookRecord = {
      ...book12,
      id: 'b_20',
      title: 'Adult',
      activeStoryId: 's_20',
      description: 'Age 20',
    };
    await ageRepo.saveBook(book12);
    await ageRepo.saveBook(book20);

    const baseFiona = makeChar('fiona_aged', 'Fiona Aged', []);
    await ageRepo.saveCharacter(baseFiona);
    await saveCharacterAgeAppearance('fiona_aged', {
      age: 12,
      bookId: 'b_12',
      makeActive: true,
      defaultExpression: 'neutral',
      newSpriteUploads: [
        { slug: 'neutral', label: 'Neutral 12', blob: new Blob(['12n'], { type: 'image/png' }) },
        { slug: 'happy_12', label: 'Happy 12', blob: new Blob(['12h'], { type: 'image/png' }) },
      ],
    }, ageRepo);
    await saveCharacterAgeAppearance('fiona_aged', {
      age: 20,
      bookId: 'b_20',
      makeActive: true,
      defaultExpression: 'neutral',
      newSpriteUploads: [
        { slug: 'neutral', label: 'Neutral 20', blob: new Blob(['20n'], { type: 'image/png' }) },
        { slug: 'confident_20', label: 'Confident 20', blob: new Blob(['20c'], { type: 'image/png' }) },
      ],
    }, ageRepo);

    const latestFiona = (await ageRepo.getCharacter('fiona_aged'))!;
    const latestB12 = (await ageRepo.getBook('b_12'))!;
    const latestB20 = (await ageRepo.getBook('b_20'))!;
    const allAgeBooks = [latestB12, latestB20];

    const resAge12 = selectCharacterExpressionForBeat({
      character: latestFiona,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'confident_20', // Belongs ONLY to Age 20!
      dialogueText: 'I know exactly where the secret staircase leads.',
      allCharacters: [latestFiona],
      activeBook: latestB12,
      allBooks: allAgeBooks,
    });
    assert.ok(
      resAge12.selectedExpression !== 'confident_20' &&
        ['neutral', 'happy_12'].includes(resAge12.selectedExpression),
      `Age 12 appearance must NEVER borrow Age 20 expression "confident_20" (got "${resAge12.selectedExpression}")`
    );

    const resAge20 = selectCharacterExpressionForBeat({
      character: latestFiona,
      isProtagonist: false,
      isSpeaking: true,
      requestedEmotion: 'confident',
      dialogueText: 'Everything is in order; we proceed at dawn.',
      allCharacters: [latestFiona],
      activeBook: latestB20,
      allBooks: allAgeBooks,
    });
    assert.strictEqual(
      resAge20.selectedExpression,
      'confident_20',
      `Age 20 appearance maps confident emotion strictly to Age 20 sprite "confident_20" (got "${resAge20.selectedExpression}")`
    );
    console.log('✓ Test 8 passed: Strict age-specific expression isolation across books');
  }

  // =========================================================================
  // TEST 9: Streaming & Speaker-Change Stability (Anti-Flicker)
  // =========================================================================
  {
    const draco = makeChar('draco', 'Draco Malfoy', ['neutral', 'angry', 'uncertain', 'smirk']);
    const turnSpeakers: StoryTurn = {
      backgroundId: 'corridor',
      characters: [
        { characterId: 'fiona', expression: 'neutral', position: 'left' },
        { characterId: 'hermione', expression: 'happy', position: 'right' },
        { characterId: 'draco', expression: 'smirk', position: 'right' },
      ],
      segments: [
        {
          id: 'seg_0',
          speaker: 'Hermione Granger',
          characterId: 'hermione',
          expression: 'happy',
          text: 'At least that puzzle is solved.',
        },
        {
          id: 'seg_1',
          speaker: 'Draco Malfoy',
          characterId: 'draco',
          expression: 'smirk',
          text: 'Solved? Hardly, Granger. You barely scratched the surface.',
        },
      ],
      speaker: 'Hermione Granger',
      dialogue: 'At least that puzzle is solved.',
      choices: [],
    };

    const s0 = directStoryPlayStage({
      turn: turnSpeakers,
      activeSegment: turnSpeakers.segments![0],
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, hermioneStarter, draco],
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: turnSpeakers.segments![0].text,
      effectiveNarration: '',
    });
    assert.strictEqual(s0.renderedCharacters.find((c) => c.characterId === 'hermione')?.expression, 'happy');

    const s1 = directStoryPlayStage({
      turn: turnSpeakers,
      activeSegment: turnSpeakers.segments![1],
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, hermioneStarter, draco],
      playerCharacterProfile: playerProfile,
      previousCharacterExpressions: s0.resolvedCharacterExpressions,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: turnSpeakers.segments![1].text,
      effectiveNarration: '',
    });
    assert.strictEqual(s1.renderedCharacters.find((c) => c.characterId === 'draco')?.expression, 'smirk');

    // Stage 1 (NARRATIVE overlay before dismissal) -> Stage 2 (CONVERSATION) consistency on calm line
    const stage1Narrative = directStoryPlayStage({
      turn: {
        backgroundId: 'classroom',
        characters: [
          { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'hermione', emotion: 'confident', expression: 'confused', position: 'right', isSpeaking: true },
        ],
        speaker: 'Hermione Granger',
        narration: 'Hermione adjusts her wand grip calmly.',
        dialogue: "That's basic spellwork.",
        choices: [],
      },
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, hermioneStarter],
      playerCharacterProfile: playerProfile,
      isConversationStage: false,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: "That's basic spellwork.",
      effectiveNarration: 'Hermione adjusts her wand grip calmly.',
    });
    assert.strictEqual(
      stage1Narrative.renderedCharacters.find((c) => c.characterId === 'hermione')?.expression,
      'neutral',
      'Stage 1 (NARRATIVE) must resolve the same non-contradictory expression as Stage 2 (DIALOGUE) to avoid flicker'
    );

    // Short calm sentence where AI requested calm internal emotion but contradictory expression
    const shortContrastCheck = selectCharacterExpressionForBeat({
      character: hermioneStarter,
      isProtagonist: false,
      isSpeaking: true,
      requestedEmotion: 'confident',
      requestedExpression: 'worried',
      dialogueText: 'Follow me.',
      allCharacters: [fionaProtagonist, hermioneStarter],
    });
    assert.strictEqual(
      shortContrastCheck.selectedExpression,
      'neutral',
      'Requested worried expression contradicting calm internal emotion must be rejected even on short sentences'
    );

    // Audit StoryEngine & StageRenderer anti-flicker invariants
    const engineSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
      'utf-8'
    );
    assert.ok(
      engineSrc.includes('lastCharacterExprsRef') &&
        engineSrc.includes('__NOVELCRAFT_EXPRESSION_DIAGNOSTICS__') &&
        engineSrc.includes('Expression Selection Diagnostics'),
      'StoryEngine integrates persistent per-character expressions, dev diagnostics hook, and Context Inspector diagnostics'
    );
    console.log('✓ Test 9 passed: Speaker-change stability, anti-flicker refs, and DEV diagnostic visibility');
  }

  // =========================================================================
  // TEST 10: Save and Refresh Persistence
  // =========================================================================
  {
    const repo = new InMemoryRepo();
    const book: BookRecord = {
      id: 'book_persist_expr',
      title: 'Persistence Book',
      genre: 'Fantasy',
      universe: 'Hogwarts',
      description: 'Test persistence',
      status: 'in_progress',
      activeStoryId: 'story_persist_expr',
      characterIds: ['fiona', 'hermione'],
      backgroundIds: ['classroom'],
      sceneIds: [],
      createdAt: 1000,
      updatedAt: 1000,
      lastPlayedAt: 1000,
    };
    const story: ImportedStoryRecord = {
      id: 'story_persist_expr',
      title: 'Persistence Story',
      transcriptFileName: 'persist.json',
      originalTranscriptJson: '[]',
      parsedMessages: [],
      editableSummary: '',
      hasStoryBible: false,
      originalStoryBibleText: '',
      editedStoryBibleText: '',
      detectedCharacters: ['Hermione Granger'],
      extractedCharacterProfiles: [],
      extractedContinuityRules: [],
      potentialConflicts: [],
      continuationPoint: {
        lastSpeaker: '',
        lastDialogue: '',
        backgroundId: 'classroom',
        characters: [
          { characterId: 'fiona', expression: 'neutral', position: 'left' },
          { characterId: 'hermione', expression: 'neutral', position: 'right' },
        ],
      },
      createdAt: 1000,
      updatedAt: 1000,
    };

    const commitRes = await executeStoryProgression({
      requestId: 'req_persist_1',
      isRequestActive: () => true,
      actionText: 'Fiona asks Hermione why the cushion keeps flying away.',
      currentTurn: {
        backgroundId: 'classroom',
        characters: story.continuationPoint.characters,
        speaker: '',
        dialogue: '',
        choices: [],
      },
      history: [],
      backgrounds: [
        {
          id: 'classroom',
          name: 'Charms Classroom',
          blobId: 'bg_cls',
          tags: [],
          scaleMode: 'cover',
          focalPoint: { x: 50, y: 50 },
          zoom: 1,
          mimeType: 'image/png',
          fileSize: 100,
          updatedAt: 1000,
        },
      ],
      characters: [fionaProtagonist, hermioneStarter],
      activeStory: story,
      activeBook: book,
      stagedCharacters: story.continuationPoint.characters,
      effectiveBackgroundId: 'classroom',
      aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key' },
      repository: repo,
      playerCharacterProfile: playerProfile,
      generateTurn: async () =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            backgroundId: 'classroom',
            protagonistEmotion: 'curious',
            protagonistExpression: 'neutral',
            characters: [
              { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
              { characterId: 'hermione', emotion: 'confident', expression: 'uncertain', position: 'right', isSpeaking: true },
            ],
            narrative: 'Hermione steadies her wand and looks toward you calmly.',
            dialogue: [
              {
                speaker: 'Hermione Granger',
                emotion: 'confident',
                expression: 'uncertain',
                text: "It's a perfectly reasonable exercise. Summoning something that's actively trying to get away is a great deal harder than summoning something that isn't.",
              },
            ],
          },
          [],
          [fionaProtagonist, hermioneStarter],
          undefined,
          playerProfile
        ),
    });

    assert.strictEqual(commitRes.status, 'committed');
    const savedStory = repo.stories.get(story.id)!;
    const savedHermione = savedStory.continuationPoint.characters.find((c) => c.characterId === 'hermione');
    assert.strictEqual(
      savedHermione?.expression,
      'neutral',
      'Committed story continuationPoint saves the corrected calm expression, NOT contradictory "uncertain"'
    );

    // Simulate page refresh / restore
    const restored = restoreTurnStateFromStory(savedStory, []);
    const restoredDirected = directStoryPlayStage({
      turn: restored.turn,
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, hermioneStarter],
      activeBook: book,
      activeStory: restored.repairedStory,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: restored.turn.speaker,
      effectiveDialogue: restored.turn.dialogue,
      effectiveNarration: restored.turn.narration || '',
    });

    assert.strictEqual(
      restoredDirected.renderedCharacters.find((c) => c.characterId === 'hermione')?.expression,
      'neutral',
      'Restored stage after simulated reload preserves exact valid expression'
    );
    assert.ok(
      restoredDirected.diagnostics.expressionDiagnostics.some(
        (d) =>
          d.characterId === 'hermione' &&
          d.selectedExpression === 'neutral' &&
          d.availableExpressions.includes('neutral')
      ),
      'Diagnostics record character name, beat, requested emotion/expression, selected expression, available list, fallback, and reason'
    );
    console.log('✓ Test 10 passed: Save & refresh persistence preserves corrected expression and diagnostics');
  }

  // =========================================================================
  // TEST 11: Draco Grinning Subtly (Must NEVER map to raised_eyebrow or laughing)
  // =========================================================================
  {
    const dracoFull = makeChar(
      'draco_full',
      'Draco Malfoy',
      ['neutral', 'grinning', 'smiling', 'smirk', 'laughing', 'raised_eyebrow', 'angry'],
      { aliases: ['Draco', 'Malfoy'] }
    );
    const bgClassroom: BackgroundAsset = {
      id: 'classroom',
      name: 'Classroom',
      blobId: 'bg_cls',
      tags: [],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      mimeType: 'image/png',
      fileSize: 100,
      updatedAt: 1000,
    };

    // 11A: DeepSeek payload erroneously requests 'raised_eyebrow' while prose says Draco grins subtly
    const dsGrinRaw = DeepSeekParser.sanitizeLiveResponse(
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                backgroundId: 'classroom',
                protagonistExpression: 'neutral',
                characters: [
                  { characterId: 'draco_full', characterName: 'Draco Malfoy', expression: 'raised_eyebrow', position: 'right', isSpeaking: true },
                ],
                narrative: 'Draco leans against the stone pillar, grinning subtly at the corner of his mouth.',
                dialogue: [
                  {
                    speaker: 'Draco Malfoy',
                    expression: 'raised_eyebrow',
                    emotion: 'amused',
                    text: 'You really thought nobody noticed your little shortcut?',
                  },
                ],
              }),
            },
          },
        ],
      },
      [fionaProtagonist, dracoFull],
      'Fiona Lorenz'
    );
    const dsGrinTurn = AiOrchestrator.resolveAndSanitizeTurn(
      dsGrinRaw,
      [bgClassroom],
      [fionaProtagonist, dracoFull],
      undefined,
      playerProfile
    );
    const dsGrinStage = directStoryPlayStage({
      turn: dsGrinTurn,
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, dracoFull],
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: dsGrinTurn.speaker,
      effectiveDialogue: dsGrinTurn.dialogue,
      effectiveNarration: dsGrinTurn.narration || '',
    });
    const dracoGrinRendered = dsGrinStage.renderedCharacters.find((c) => c.characterId === 'draco_full');
    assert.strictEqual(
      dracoGrinRendered?.expression,
      'grinning',
      `Grinning prose must select 'grinning' instead of erroneous 'raised_eyebrow' (got "${dracoGrinRendered?.expression}")`
    );
    const dracoGrinSprite = resolveCharacterSpriteForStage(dracoFull, dracoGrinRendered?.expression);
    assert.strictEqual(dracoGrinSprite.imageBlobId, 'blob_draco_full_grinning');
    const dracoGrinDiag = dsGrinStage.diagnostics.expressionDiagnostics.find((d) => d.characterId === 'draco_full');
    assert.strictEqual(dracoGrinDiag?.resolvedAssetId, 'blob_draco_full_grinning');

    // 11B: Gemini-style structured payload when character has 'smile' (not 'grinning') + 'raised_eyebrow' + 'laughing'
    const dracoSmileOnly = makeChar(
      'draco_smile',
      'Draco Malfoy',
      ['neutral', 'smile', 'raised_eyebrow', 'laughing'],
      { aliases: ['Draco', 'Malfoy'] }
    );
    const geminiGrinTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'classroom',
        protagonistExpression: 'neutral',
        characters: [
          { characterId: 'draco_smile', expression: 'laughing', position: 'right', isSpeaking: true },
        ],
        narrative: 'Draco gives a faint, quiet grin.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            expression: 'raised_eyebrow',
            text: 'Not bad at all.',
          },
        ],
      },
      [bgClassroom],
      [fionaProtagonist, dracoSmileOnly],
      undefined,
      playerProfile
    );
    const geminiGrinStage = directStoryPlayStage({
      turn: geminiGrinTurn,
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, dracoSmileOnly],
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: geminiGrinTurn.speaker,
      effectiveDialogue: geminiGrinTurn.dialogue,
      effectiveNarration: geminiGrinTurn.narration || '',
    });
    assert.strictEqual(
      geminiGrinStage.renderedCharacters.find((c) => c.characterId === 'draco_smile')?.expression,
      'smile',
      'Grin without grinning slug maps to smile/smiling, NEVER raised_eyebrow or laughing'
    );

    // 11C: When neither grinning nor smiling nor happy exists, falls back strictly to neutral (NEVER raised_eyebrow or laughing)
    const dracoNoSmile = makeChar(
      'draco_limited',
      'Draco Malfoy',
      ['neutral', 'raised_eyebrow', 'laughing'],
      { aliases: ['Draco'] }
    );
    const limitedGrinRes = selectCharacterExpressionForBeat({
      character: dracoNoSmile,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'raised_eyebrow',
      dialogueText: 'You actually managed it.',
      narrationText: 'Draco grins subtly.',
      allCharacters: [fionaProtagonist, dracoNoSmile],
    });
    assert.strictEqual(
      limitedGrinRes.selectedExpression,
      'neutral',
      `Grinning without compatible smile sprite must fall back strictly to neutral (got "${limitedGrinRes.selectedExpression}")`
    );
    assert.strictEqual(limitedGrinRes.diagnostic.resolvedAssetId, 'blob_draco_limited_neutral');
    console.log('✓ Test 11 passed: Draco grinning subtly never maps to raised_eyebrow or laughing');
  }

  // =========================================================================
  // TEST 12: Draco Raising an Eyebrow
  // =========================================================================
  {
    const dracoBrow = makeChar(
      'draco_brow',
      'Draco Malfoy',
      ['neutral', 'grinning', 'raised_eyebrow', 'curious', 'laughing'],
      { aliases: ['Draco', 'Malfoy'] }
    );
    const browRes = selectCharacterExpressionForBeat({
      character: dracoBrow,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'grinning',
      dialogueText: 'And you expect me to believe that happened by accident?',
      narrationText: 'Draco raises an eyebrow skeptically, looking down at your notes.',
      allCharacters: [fionaProtagonist, dracoBrow],
    });
    assert.strictEqual(browRes.selectedExpression, 'raised_eyebrow');
    assert.strictEqual(browRes.diagnostic.resolvedAssetId, 'blob_draco_brow_raised_eyebrow');

    // Without 'raised_eyebrow', falls back to 'curious' or 'neutral', NEVER 'grinning' or 'laughing'
    const dracoCuriousOnly = makeChar(
      'draco_curious',
      'Draco Malfoy',
      ['neutral', 'grinning', 'curious', 'laughing'],
      { aliases: ['Draco'] }
    );
    const browFallback = selectCharacterExpressionForBeat({
      character: dracoCuriousOnly,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'raised_eyebrow',
      dialogueText: 'Really?',
      narrationText: 'Draco arches one pale eyebrow.',
      allCharacters: [fionaProtagonist, dracoCuriousOnly],
    });
    assert.strictEqual(browFallback.selectedExpression, 'curious');
    console.log('✓ Test 12 passed: Draco raised_eyebrow resolves accurately and never maps to grinning/laughing');
  }

  // =========================================================================
  // TEST 13: Draco Laughing
  // =========================================================================
  {
    const dracoLaugh = makeChar(
      'draco_laugh',
      'Draco Malfoy',
      ['neutral', 'grinning', 'raised_eyebrow', 'laughing'],
      { aliases: ['Draco', 'Malfoy'] }
    );
    const laughTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'courtyard',
        protagonistExpression: 'neutral',
        characters: [
          { characterId: 'draco_laugh', expression: 'raised_eyebrow', position: 'right', isSpeaking: true },
        ],
        narrative: 'Draco bursts out laughing at the absurdity of it.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            expression: 'raised_eyebrow',
            text: 'Did you actually see his face when the cauldron tipped?',
          },
        ],
      },
      [],
      [fionaProtagonist, dracoLaugh],
      undefined,
      playerProfile
    );
    const laughStage = directStoryPlayStage({
      turn: laughTurn,
      authoritativeScene: null,
      allCharacters: [fionaProtagonist, dracoLaugh],
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: laughTurn.speaker,
      effectiveDialogue: laughTurn.dialogue,
      effectiveNarration: laughTurn.narration || '',
    });
    const renderedDraco = laughStage.renderedCharacters.find((c) => c.characterId === 'draco_laugh');
    assert.strictEqual(renderedDraco?.expression, 'laughing');
    assert.strictEqual(
      resolveCharacterSpriteForStage(dracoLaugh, renderedDraco?.expression).imageBlobId,
      'blob_draco_laugh_laughing'
    );
    console.log('✓ Test 13 passed: Draco laughing resolves to laughing sprite asset');
  }

  // =========================================================================
  // TEST 14: Player Neutral When NPC Laughs (Gemini & DeepSeek)
  // =========================================================================
  {
    const fionaLaughCapable = makeChar(
      'fiona',
      'Fiona Lorenz',
      ['neutral', 'laughing', 'happy', 'smiling', 'angry'],
      { role: 'protagonist', aliases: ['Fiona'] }
    );
    const dracoNpc = makeChar(
      'draco',
      'Draco Malfoy',
      ['neutral', 'laughing', 'smirk', 'raised_eyebrow'],
      { aliases: ['Draco', 'Malfoy'] }
    );

    // 14A: DeepSeek raw payload erroneously marks protagonistExpression: 'laughing' while only Draco laughs
    const dsRaw = DeepSeekParser.sanitizeLiveResponse(
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                backgroundId: 'corridor',
                protagonistExpression: 'laughing',
                characters: [
                  { characterId: 'fiona', expression: 'laughing', position: 'left', isSpeaking: false },
                  { characterId: 'draco', expression: 'laughing', position: 'right', isSpeaking: true },
                ],
                narrative: 'As you step into the corridor, Draco bursts out laughing at you.',
                dialogue: [
                  {
                    speaker: 'Draco Malfoy',
                    expression: 'laughing',
                    text: 'You really walked right into that, didn’t you?',
                  },
                ],
              }),
            },
          },
        ],
      },
      [fionaLaughCapable, dracoNpc],
      'Fiona Lorenz'
    );
    const dsSanitized = AiOrchestrator.resolveAndSanitizeTurn(
      dsRaw,
      [],
      [fionaLaughCapable, dracoNpc],
      undefined,
      playerProfile,
      undefined,
      { playerAction: 'Watch Draco silently from the doorway' }
    );
    assert.strictEqual(
      dsSanitized.protagonistExpression,
      'neutral',
      `DeepSeek sanitized turn must keep protagonist neutral when only Draco laughs (got "${dsSanitized.protagonistExpression}")`
    );
    const dsStage = directStoryPlayStage({
      turn: dsSanitized,
      authoritativeScene: null,
      allCharacters: [fionaLaughCapable, dracoNpc],
      playerCharacterProfile: playerProfile,
      lastPlayerAction: 'Watch Draco silently from the doorway',
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: dsSanitized.speaker,
      effectiveDialogue: dsSanitized.dialogue,
      effectiveNarration: dsSanitized.narration || '',
    });
    assert.strictEqual(dsStage.protagonistResolvedExpression, 'neutral');
    assert.strictEqual(dsStage.renderedCharacters.find((c) => c.characterId === 'fiona')?.expression, 'neutral');
    assert.strictEqual(dsStage.renderedCharacters.find((c) => c.characterId === 'draco')?.expression, 'laughing');
    assert.strictEqual(
      resolveCharacterSpriteForStage(
        fionaLaughCapable,
        dsStage.renderedCharacters.find((c) => c.characterId === 'fiona')?.expression
      ).imageBlobId,
      'blob_fiona_neutral'
    );

    // 14B: Gemini-style payload where player action is "Watch Draco laugh" and NPC speaks humorously
    const geminiSanitized = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'corridor',
        protagonistExpression: 'happy',
        characters: [
          { characterId: 'fiona', expression: 'laughing', position: 'left', isSpeaking: false },
          { characterId: 'draco', expression: 'laughing', position: 'right', isSpeaking: true },
        ],
        narrative: 'You watch Draco laugh loudly while holding onto the banister.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            expression: 'laughing',
            text: "Oh, that was priceless! You're hilarious when you're startled!",
          },
        ],
      },
      [],
      [fionaLaughCapable, dracoNpc],
      undefined,
      playerProfile,
      undefined,
      { playerAction: 'Watch Draco laugh' }
    );
    const geminiStage = directStoryPlayStage({
      turn: geminiSanitized,
      authoritativeScene: null,
      allCharacters: [fionaLaughCapable, dracoNpc],
      playerCharacterProfile: playerProfile,
      lastPlayerAction: 'Watch Draco laugh',
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: geminiSanitized.speaker,
      effectiveDialogue: geminiSanitized.dialogue,
      effectiveNarration: geminiSanitized.narration || '',
    });
    assert.strictEqual(
      geminiStage.protagonistResolvedExpression,
      'neutral',
      'Observing another character laugh ("Watch Draco laugh") must NOT make the protagonist laugh'
    );
    assert.strictEqual(geminiStage.renderedCharacters.find((c) => c.characterId === 'draco')?.expression, 'laughing');
    console.log('✓ Test 14 passed: Protagonist remains neutral when only NPC laughs across Gemini and DeepSeek');
  }

  // =========================================================================
  // TEST 15: Player Explicitly Laughing (Using Protagonist's Own Assets Only)
  // =========================================================================
  {
    const fionaWithLaugh = makeChar(
      'fiona',
      'Fiona Lorenz',
      ['neutral', 'laughing', 'happy', 'angry'],
      { role: 'protagonist', aliases: ['Fiona'] }
    );
    const dracoGlare = makeChar(
      'draco',
      'Draco Malfoy',
      ['neutral', 'angry', 'laughing'],
      { aliases: ['Draco'] }
    );

    const playerLaughTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'courtyard',
        protagonistExpression: 'laughing',
        characters: [
          { characterId: 'fiona', expression: 'laughing', position: 'left', isSpeaking: true },
          { characterId: 'draco', expression: 'angry', position: 'right', isSpeaking: false },
        ],
        narrative: 'You burst out laughing while Draco glares back in irritation.',
        dialogue: [
          {
            speaker: 'Fiona Lorenz',
            expression: 'laughing',
            text: 'I cannot help it—your cloak is covered in frogspawn!',
          },
        ],
      },
      [],
      [fionaWithLaugh, dracoGlare],
      undefined,
      playerProfile,
      undefined,
      { playerAction: 'Laugh out loud at Draco' }
    );
    const playerLaughStage = directStoryPlayStage({
      turn: playerLaughTurn,
      authoritativeScene: null,
      allCharacters: [fionaWithLaugh, dracoGlare],
      playerCharacterProfile: playerProfile,
      lastPlayerAction: 'Laugh out loud at Draco',
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: playerLaughTurn.speaker,
      effectiveDialogue: playerLaughTurn.dialogue,
      effectiveNarration: playerLaughTurn.narration || '',
    });
    assert.strictEqual(playerLaughStage.protagonistResolvedExpression, 'laughing');
    const fionaSlot = playerLaughStage.renderedCharacters.find((c) => c.characterId === 'fiona');
    const dracoSlot = playerLaughStage.renderedCharacters.find((c) => c.characterId === 'draco');
    assert.strictEqual(fionaSlot?.expression, 'laughing');
    assert.strictEqual(dracoSlot, undefined, 'Non-speaking Draco is not displayed while Fiona speaks');
    const dracoBeatChar = playerLaughTurn.beatSceneState?.presentCharacters.find((c) => c.characterId === 'draco');
    assert.strictEqual(dracoBeatChar?.expression, 'angry');
    const dracoReplyStage = directStoryPlayStage({
      turn: playerLaughTurn,
      authoritativeScene: null,
      allCharacters: [fionaWithLaugh, dracoGlare],
      playerCharacterProfile: playerProfile,
      lastPlayerAction: 'Laugh out loud at Draco',
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: 'Wipe that grin off your face.',
      effectiveNarration: playerLaughTurn.narration || '',
    });
    assert.strictEqual(
      dracoReplyStage.renderedCharacters.find((c) => c.characterId === 'draco')?.expression,
      'angry'
    );
    const fionaSprite = resolveCharacterSpriteForStage(fionaWithLaugh, fionaSlot?.expression);
    assert.strictEqual(fionaSprite.imageBlobId, 'blob_fiona_laughing');
    console.log('✓ Test 15 passed: Explicit player laughter selects protagonist laughing asset without affecting NPC');
  }

  // =========================================================================
  // TEST 16: Missing Expression Asset & Cross-Character Isolation
  // =========================================================================
  {
    const dracoWithoutEmbarrassed = makeChar(
      'draco_min',
      'Draco Malfoy',
      ['neutral', 'raised_eyebrow', 'angry'],
      { aliases: ['Draco'] }
    );
    const hermioneWithEmbarrassed = makeChar(
      'hermione_emb',
      'Hermione Granger',
      ['neutral', 'embarrassed'],
      { aliases: ['Hermione'] }
    );

    // Even when Hermione HAS 'embarrassed' and Draco previously had 'raised_eyebrow',
    // Draco requesting 'embarrassed' must fall back strictly to Draco's own 'neutral'
    const missingAssetRes = selectCharacterExpressionForBeat({
      character: dracoWithoutEmbarrassed,
      isProtagonist: false,
      isSpeaking: true,
      requestedExpression: 'embarrassed',
      dialogueText: 'Quiet. Nobody saw that.',
      narrationText: 'Draco looks away, his ears turning red in embarrassment.',
      previousExpression: 'raised_eyebrow',
      preferPersistenceOnNeutralBeat: false,
      allCharacters: [dracoWithoutEmbarrassed, hermioneWithEmbarrassed],
    });
    assert.strictEqual(
      missingAssetRes.selectedExpression,
      'neutral',
      `Missing 'embarrassed' on Draco must fall back strictly to Draco's neutral (got "${missingAssetRes.selectedExpression}")`
    );
    assert.strictEqual(missingAssetRes.diagnostic.resolvedAssetId, 'blob_draco_min_neutral');
    assert.ok(
      !missingAssetRes.diagnostic.resolvedAssetId?.includes('hermione'),
      'Must never borrow another character asset'
    );
    console.log('✓ Test 16 passed: Missing expression falls back strictly to own neutral/default with zero cross-character leak');
  }

  // =========================================================================
  // TEST 17: Stale Previous-Turn Expression Clearing vs Intra-Turn Persistence
  // =========================================================================
  {
    const fionaFull = makeChar(
      'fiona',
      'Fiona Lorenz',
      ['neutral', 'laughing', 'happy'],
      { role: 'protagonist', aliases: ['Fiona'] }
    );
    const dracoFull = makeChar(
      'draco',
      'Draco Malfoy',
      ['neutral', 'laughing', 'grinning', 'raised_eyebrow'],
      { aliases: ['Draco', 'Malfoy'] }
    );

    // Stale authoritative scene & prior turn expressions left both Fiona and Draco on 'laughing'
    const staleAuthoritativeScene: SceneConfig = {
      id: 'scene_courtyard_laugh',
      name: 'Courtyard',
      backgroundId: 'courtyard',
      characters: [
        { characterId: 'fiona', expression: 'laughing', position: 'left', x: 22, y: 61, scale: 1 },
        { characterId: 'draco', expression: 'laughing', position: 'right', x: 78, y: 61, scale: 1 },
      ],
      createdAt: 1000,
      updatedAt: 2000,
    };

    // New Turn (seg_0) has calm/neutral prose -> stale previousCharacterExpressions & previousProtagonistExpression MUST NOT carry over!
    const calmTurn2: StoryTurn = {
      backgroundId: 'courtyard',
      protagonistExpression: 'neutral',
      characters: [
        { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      segments: [
        {
          id: 'seg_0',
          speaker: 'Draco Malfoy',
          characterId: 'draco',
          text: 'The bell rings in ten minutes. Gather your parchment.',
        },
        {
          id: 'seg_1',
          speaker: 'Draco Malfoy',
          characterId: 'draco',
          expression: 'grinning',
          text: 'Unless you want Filch catching us out here again.',
        },
      ],
      speaker: 'Draco Malfoy',
      dialogue: 'The bell rings in ten minutes. Gather your parchment.',
      narration: 'Draco straightens his cuffs and glances toward the clock tower.',
      choices: [],
    };

    const newTurnSeg0 = directStoryPlayStage({
      turn: calmTurn2,
      activeSegment: calmTurn2.segments![0],
      authoritativeScene: staleAuthoritativeScene,
      allCharacters: [fionaFull, dracoFull],
      playerCharacterProfile: playerProfile,
      previousCharacterExpressions: { fiona: 'laughing', draco: 'laughing' },
      previousProtagonistExpression: 'laughing',
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: calmTurn2.segments![0].text,
      effectiveNarration: calmTurn2.narration || '',
      explicitSceneMatch: true,
    });
    assert.strictEqual(
      newTurnSeg0.protagonistResolvedExpression,
      'neutral',
      `New turn seg_0 must clear stale previous-turn protagonist 'laughing' (got "${newTurnSeg0.protagonistResolvedExpression}")`
    );
    assert.strictEqual(
      newTurnSeg0.renderedCharacters.find((c) => c.characterId === 'fiona')?.expression,
      'neutral'
    );
    assert.strictEqual(
      newTurnSeg0.renderedCharacters.find((c) => c.characterId === 'draco')?.expression,
      'neutral',
      `New turn seg_0 must clear stale previous-turn Draco 'laughing' (got "${newTurnSeg0.renderedCharacters.find((c) => c.characterId === 'draco')?.expression}")`
    );

    // Within Turn 2, moving to seg_1 updates Draco to grinning cleanly
    const newTurnSeg1 = directStoryPlayStage({
      turn: calmTurn2,
      activeSegment: calmTurn2.segments![1],
      authoritativeScene: staleAuthoritativeScene,
      allCharacters: [fionaFull, dracoFull],
      playerCharacterProfile: playerProfile,
      previousCharacterExpressions: newTurnSeg0.resolvedCharacterExpressions,
      previousProtagonistExpression: newTurnSeg0.protagonistResolvedExpression,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: calmTurn2.segments![1].text,
      effectiveNarration: '',
      explicitSceneMatch: true,
    });
    assert.strictEqual(
      newTurnSeg1.renderedCharacters.find((c) => c.characterId === 'draco')?.expression,
      'grinning'
    );

    // Verify StoryEngine resets lastExprTurnKeyRef / lastProtagonistExprRef / lastCharacterExprsRef on turn changes
    const engineSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
      'utf-8'
    );
    assert.ok(
      engineSrc.includes('lastExprTurnKeyRef') &&
        engineSrc.includes('isSameTurnForExprRef'),
      'StoryEngine scopes ref-based expression persistence strictly to the active turn key'
    );
    console.log('✓ Test 17 passed: Stale previous-turn expressions clear on turn boundary while intra-turn beats update cleanly');
  }

  console.log('\n✅ ALL 17 EXPRESSION SELECTION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Expression selection test failed:', err);
  process.exit(1);
});
