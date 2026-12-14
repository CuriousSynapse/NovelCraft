import assert from 'node:assert';
import {
  AiDirectionConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  PersistentAiDirectionState,
  TemporaryAiDirectionState,
} from '../src/types/vn';
import {
  AI_DIRECTION_CATEGORIES,
  AI_DIRECTION_SCHEMA_VERSION,
  assembleAiDirectionsForTurn,
  combineAiDirectionStates,
  createAiDirectionInstruction,
  createEmptyPersistentAiDirection,
  createEmptyTemporaryAiDirection,
  deletePersistentInstruction,
  duplicatePersistentInstruction,
  estimateTokenCount,
  formatAiDirectionPromptSection,
  getActiveInstructionCountsByCategory,
  getLegacyAiDirectionStorageKey,
  getPersistedBookAiDirectionField,
  hasActivePersistentAiDirection,
  hasActiveTemporaryAiDirection,
  loadPersistentAiDirectionForBook,
  reorderPersistentInstruction,
  resolveNextAiDirectionAfterCommit,
  sanitizeAiDirectionConfig,
  savePersistentAiDirectionForBook,
  togglePersistentInstruction,
  upsertPersistentInstruction,
  upsertTemporaryInstruction,
} from '../src/services/aiDirectionService';
import { buildActiveAiDirectionSystemBlock } from '../src/services/dialogueStyleService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { BookManagerService } from '../src/services/bookManager';
import { isLocalStorageKeySyncable } from '../src/services/syncSecretSanitizer';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

const sampleBackgrounds: BackgroundAsset[] = [
  {
    id: 'bg_library',
    name: 'Library – Evening',
    physicalLocation: 'Grand Library',
    category: 'Interior',
    visualVariant: 'Evening',
    blobId: 'blob_bg_lib',
    tags: ['quiet', 'study'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    updatedAt: 1000,
  },
];

function makeCharacter(id: string, name: string): CharacterAsset {
  return {
    id,
    name,
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'center',
    updatedAt: 1000,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: `blob_${id}`,
        mimeType: 'image/png',
        updatedAt: 1000,
      },
    },
  };
}

const sampleCharacters: CharacterAsset[] = [
  makeCharacter('char_elena', 'Elena Vance'),
  makeCharacter('char_marcus', 'Marcus Hale'),
  makeCharacter('char_sora', 'Sora Takahashi'),
  makeCharacter('char_viktor', 'Viktor Krum'),
  makeCharacter('char_lyra', 'Lyra Chen'),
  makeCharacter('char_gideon', 'Gideon Voss'),
  makeCharacter('char_nadia', 'Nadia Sterling'),
  makeCharacter('char_tomas', 'Tomas Wren'),
];

async function runRedesignVerificationSuite() {
  console.log('=== AI Direction Redesign & Token Optimization Verification ===');

  // ---------------------------------------------------------------------------
  // 1. Legacy lossless migration & removal of arbitrary 1,500-char truncation
  // ---------------------------------------------------------------------------
  {
    assert.strictEqual(AI_DIRECTION_CATEGORIES.length, 6);
    const longLegacyText =
      'LEGACY RULE START: ' +
      'Maintain strict psychological realism, grounded dialogue, and careful continuity across every scene. '.repeat(
        25
      ) +
      'LEGACY RULE END.';
    assert.ok(
      longLegacyText.length > 2200,
      'Test fixture must exceed the legacy 1,500-character limit'
    );

    const storage = createMemoryStorage();
    const bookId = 'book_legacy_long';
    storage.setItem(
      getLegacyAiDirectionStorageKey(bookId),
      JSON.stringify({
        scope: 'until_disabled',
        selectedPresetIds: ['strict_bibles', 'natural_dialogue'],
        customInstruction: longLegacyText,
        updatedAt: 5000,
      })
    );

    const book: BookRecord = {
      id: bookId,
      title: 'Legacy Long Book',
      description: 'Legacy test book',
      genre: 'Mystery',
      universe: 'Original',
      status: 'in_progress',
      activeStoryId: 'story_1',
      backgroundIds: ['bg_library'],
      characterIds: ['char_elena'],
      sceneIds: [],
      createdAt: 1000,
      updatedAt: 1000,
      lastPlayedAt: 1000,
    };

    const migrated = loadPersistentAiDirectionForBook(book, storage);
    assert.strictEqual(migrated.schemaVersion, AI_DIRECTION_SCHEMA_VERSION);
    assert.strictEqual(migrated.enabled, true);
    assert.deepStrictEqual(migrated.selectedPresetIds, ['strict_bibles', 'natural_dialogue']);
    assert.strictEqual(migrated.instructions?.length, 1);
    assert.strictEqual(
      migrated.instructions![0].content,
      longLegacyText,
      'Legacy text > 1,500 chars must migrate without truncation or alteration'
    );
    assert.strictEqual(migrated.instructions![0].migratedFromLegacy, true);

    // Re-sanitizing an already migrated record must be idempotent (zero duplicate entries)
    const reSanitized = sanitizeAiDirectionConfig({
      persistent: migrated,
      temporary: createEmptyTemporaryAiDirection(),
    });
    assert.strictEqual(reSanitized.persistent.instructions?.length, 1);
    console.log(
      `✓ Test 1 passed: Lossless legacy migration verified (${longLegacyText.length} chars preserved, idempotent)`
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Structured CRUD, duplicate, reorder, toggle, category active counts
  // ---------------------------------------------------------------------------
  {
    let pers = createEmptyPersistentAiDirection();
    const i1 = createAiDirectionInstruction({
      id: 'rule_pacing',
      title: 'Slow burn pacing',
      content: 'Let conversations breathe with small physical details.',
      category: 'story_narrative',
      priority: 'important',
      scope: 'book_global',
    });
    const i2 = createAiDirectionInstruction({
      id: 'rule_world',
      title: 'Low magic realism',
      content: 'Magic always leaves an observable physical toll on the caster.',
      category: 'world_continuity',
      priority: 'critical',
      scope: 'book_global',
    });
    pers = upsertPersistentInstruction(pers, i1);
    pers = upsertPersistentInstruction(pers, i2);
    assert.strictEqual(pers.enabled, true, 'Adding first enabled instruction auto-enables persistent state');
    assert.strictEqual(pers.instructions?.length, 2);

    // Duplicate & reorder
    pers = duplicatePersistentInstruction(pers, 'rule_pacing');
    assert.strictEqual(pers.instructions?.length, 3);
    assert.ok(pers.instructions![1].title.endsWith('(Copy)'));

    const dupId = pers.instructions![1].id;
    pers = reorderPersistentInstruction(pers, dupId, 'up', 'story_narrative');
    assert.strictEqual(pers.instructions![0].id, dupId);

    // Toggle off & delete
    pers = togglePersistentInstruction(pers, 'rule_world');
    const counts = getActiveInstructionCountsByCategory(pers, createEmptyTemporaryAiDirection());
    assert.strictEqual(counts.story_narrative.active, 2);
    assert.strictEqual(counts.world_continuity.active, 0);
    assert.strictEqual(counts.world_continuity.total, 1);

    pers = deletePersistentInstruction(pers, dupId);
    assert.strictEqual(pers.instructions?.length, 2);
    console.log('✓ Test 2 passed: Structured CRUD, duplicate, reorder, toggle & category counts verified');
  }

  // ---------------------------------------------------------------------------
  // 3. Deterministic 3-layer filtering (disabled, character-scoped, keyword-scoped)
  // ---------------------------------------------------------------------------
  {
    let pers = createEmptyPersistentAiDirection();
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'core_prose',
        title: 'Grounded Prose',
        content: 'Keep prose crisp, observational, and grounded in sensory cues.',
        category: 'writing_preferences',
        priority: 'important',
        scope: 'book_global',
      })
    );
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'disabled_rule',
        title: 'Disabled Experiment',
        content: 'NEVER INJECT THIS DISABLED EXPERIMENTAL RULE.',
        category: 'custom_instructions',
        priority: 'critical',
        scope: 'book_global',
        enabled: false,
      })
    );
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'char_elena_rule',
        title: 'Elena Voice',
        content: 'Elena speaks concisely and hides stress behind dry wit.',
        category: 'character_behavior',
        priority: 'important',
        scope: 'characters',
        characterIds: ['char_elena'],
        characterNames: ['Elena Vance'],
      })
    );
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'char_viktor_rule',
        title: 'Viktor Voice',
        content: 'Viktor speaks formally with terse northern idioms and avoids eye contact.',
        category: 'character_behavior',
        priority: 'important',
        scope: 'characters',
        characterIds: ['char_viktor'],
        characterNames: ['Viktor Krum'],
      })
    );
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'kw_combat_rule',
        title: 'Combat Choreography',
        content: 'Track stamina, terrain footing, and realistic injury consequences during fights.',
        category: 'story_narrative',
        priority: 'normal',
        scope: 'book_global',
        contextKeywords: ['duel', 'combat', 'sword'],
      })
    );

    let temp = createEmptyTemporaryAiDirection();
    temp = upsertTemporaryInstruction(
      temp,
      createAiDirectionInstruction({
        id: 'temp_rain',
        title: 'Rain on Library Windows',
        content: 'Let steady rain tap against the tall library windows during this exchange.',
        category: 'temporary_directions',
        priority: 'normal',
        scope: 'temporary',
        isTemporary: true,
        turnLimit: 2,
      })
    );

    const report = assembleAiDirectionsForTurn({
      config: combineAiDirectionStates(pers, temp),
      sceneContext: {
        currentScene: {
          name: 'Grand Library',
          backgroundId: 'bg_library',
          characters: [{ characterId: 'char_elena', expression: 'neutral', position: 'center' }],
        },
        characters: sampleCharacters,
        locationName: 'Grand Library',
        playerAction: 'I set the ledger down beside Elena and ask what she found.',
        recentHistory: [{ narration: 'The library is hushed save for the rain outside.' }],
      },
    });

    const includedIds = new Set(report.included.map((i) => i.id));
    const excludedById = new Map(report.excluded.map((e) => [e.id, e]));

    assert.ok(includedIds.has('core_prose'), 'Global enabled rule must be included in Layer A Core');
    assert.ok(includedIds.has('char_elena_rule'), 'Present character rule must be included in Layer B Contextual');
    assert.ok(includedIds.has('temp_rain'), 'Active temporary rule must be included in Layer C Temporary');

    assert.strictEqual(excludedById.get('disabled_rule')?.reasonCode, 'disabled');
    assert.strictEqual(excludedById.get('char_viktor_rule')?.reasonCode, 'character_not_in_scene');
    assert.strictEqual(excludedById.get('kw_combat_rule')?.reasonCode, 'context_not_matched');

    // Layer isolation checks (ZERO duplication between coreBlock and dynamicBlock)
    assert.ok(report.coreBlock.includes('Keep prose crisp'));
    assert.ok(!report.coreBlock.includes('Elena speaks concisely'));
    assert.ok(!report.coreBlock.includes('steady rain tap'));
    assert.ok(!report.coreBlock.includes('NEVER INJECT'));
    assert.ok(!report.coreBlock.includes('Viktor speaks formally'));

    assert.ok(report.dynamicBlock.includes('Elena speaks concisely'));
    assert.ok(report.dynamicBlock.includes('steady rain tap'));
    assert.ok(!report.dynamicBlock.includes('Keep prose crisp'));
    assert.ok(!report.dynamicBlock.includes('Viktor speaks formally'));
    assert.ok(!report.dynamicBlock.includes('Track stamina'));

    // When action mentions Viktor or sword, contextual rules dynamically activate
    const reportMention = assembleAiDirectionsForTurn({
      config: combineAiDirectionStates(pers, temp),
      sceneContext: {
        currentScene: {
          name: 'Grand Library',
          backgroundId: 'bg_library',
          characters: [{ characterId: 'char_elena', expression: 'neutral', position: 'center' }],
        },
        characters: sampleCharacters,
        locationName: 'Grand Library',
        playerAction: 'I ask Elena if Viktor left his sword behind after the duel.',
      },
    });
    assert.ok(reportMention.included.some((i) => i.id === 'char_viktor_rule'));
    assert.ok(reportMention.included.some((i) => i.id === 'kw_combat_rule'));
    console.log('✓ Test 3 passed: Disabled, character-scoped, and keyword-scoped deterministic filtering verified');
  }

  // ---------------------------------------------------------------------------
  // 4. Temporary multi-turn countdown & timestamp expiration (persistent untouched)
  // ---------------------------------------------------------------------------
  {
    const now = 1_700_000_000_000;
    let pers = createEmptyPersistentAiDirection();
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'pers_keep',
        title: 'Persistent Tone',
        content: 'Maintain an understated noir atmosphere.',
        category: 'writing_preferences',
        priority: 'important',
        scope: 'book_global',
      })
    );

    let temp = createEmptyTemporaryAiDirection();
    temp = upsertTemporaryInstruction(
      temp,
      createAiDirectionInstruction({
        id: 'temp_3turn',
        title: '3-turn tension beat',
        content: 'Keep suspicion elevated over the next three exchanges.',
        category: 'temporary_directions',
        isTemporary: true,
        turnLimit: 3,
      })
    );
    temp = upsertTemporaryInstruction(
      temp,
      createAiDirectionInstruction({
        id: 'temp_timed_expired',
        title: 'Already expired timed note',
        content: 'DO NOT INCLUDE EXPIRED TIME NOTE.',
        category: 'temporary_directions',
        isTemporary: true,
        turnLimit: 5,
        expiresAt: now - 1000,
      })
    );

    let config = combineAiDirectionStates(pers, temp);

    // Expired timed note is excluded before send
    const preReport = assembleAiDirectionsForTurn({
      config,
      sceneContext: { now },
    });
    assert.ok(preReport.included.some((i) => i.id === 'temp_3turn'));
    assert.strictEqual(
      preReport.excluded.find((e) => e.id === 'temp_timed_expired')?.reasonCode,
      'expired_time'
    );

    // Turn 1 commit: remainingTurns 3 -> 2
    config = resolveNextAiDirectionAfterCommit(config, config, now + 1000);
    assert.strictEqual(hasActiveTemporaryAiDirection(config, now + 1000), true);
    assert.strictEqual(config.temporary.instructions?.length, 1);
    assert.strictEqual(config.temporary.instructions![0].remainingTurns, 2);
    assert.strictEqual(hasActivePersistentAiDirection(config), true);

    // Turn 2 commit: remainingTurns 2 -> 1
    config = resolveNextAiDirectionAfterCommit(config, config, now + 2000);
    assert.strictEqual(config.temporary.instructions![0].remainingTurns, 1);

    // Turn 3 commit: remainingTurns 1 -> 0 -> removed! Persistent remains untouched.
    config = resolveNextAiDirectionAfterCommit(config, config, now + 3000);
    assert.strictEqual(hasActiveTemporaryAiDirection(config, now + 3000), false);
    assert.strictEqual(config.temporary.instructions?.length, 0);
    assert.strictEqual(hasActivePersistentAiDirection(config), true);
    assert.strictEqual(config.persistent.instructions?.length, 1);
    console.log('✓ Test 4 passed: Multi-turn countdown (3 -> 2 -> 1 -> expired) & timestamp expiry verified');
  }

  // ---------------------------------------------------------------------------
  // 5. Realistic Multi-Character Token Reduction & Gemini/DeepSeek Parity + Prompt Inspector Accuracy
  // ---------------------------------------------------------------------------
  {
    let pers: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['strict_bibles', 'natural_dialogue'],
      customInstruction: '',
      instructions: [],
      schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    };

    // 2 global Core instructions
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'core_1',
        title: 'Ground Sensory Prose',
        content:
          'Anchor every beat in two concrete sensory details (sound, light, posture, weather) without slipping into purple prose or melodramatic monologues.',
        category: 'writing_preferences',
        priority: 'important',
        scope: 'book_global',
      })
    );
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'core_2',
        title: 'Consequence Continuity',
        content:
          'Respect physical travel times, injuries, and social repercussions established in earlier scenes; never reset tension silently between beats.',
        category: 'world_continuity',
        priority: 'critical',
        scope: 'book_global',
      })
    );

    // 1 present character instruction (Elena) + 6 absent character instructions
    const charRules: Array<[string, string, string]> = [
      [
        'char_elena',
        'Elena Vance',
        'Elena listens closely, rarely interrupts, and deflects personal questions with dry, precise observations while tapping her signet ring when uneasy.',
      ],
      [
        'char_marcus',
        'Marcus Hale',
        'Marcus treats every conversation like a tactical briefing, tracks exits automatically, and softens only when discussing his younger sister.',
      ],
      [
        'char_sora',
        'Sora Takahashi',
        'Sora speaks rapidly when excited about archival mysteries, quotes obscure treaties verbatim, and apologizes reflexively when correcting elders.',
      ],
      [
        'char_viktor',
        'Viktor Krum',
        'Viktor uses clipped, practical phrasing, distrusts court gossip, and communicates loyalty through quiet protective actions rather than speeches.',
      ],
      [
        'char_lyra',
        'Lyra Chen',
        'Lyra negotiates with warm politeness masking sharp mercantile instincts, always steering talks toward mutual leverage and written terms.',
      ],
      [
        'char_gideon',
        'Gideon Voss',
        'Gideon maintains aristocratic composure even under accusation, leaning on rhetorical understatement and formal titles to keep distance.',
      ],
      [
        'char_nadia',
        'Nadia Sterling',
        'Nadia is blunt, impatient with bureaucracy, and favors direct empirical verification over rumor or secondhand authority.',
      ],
    ];
    for (const [cid, cname, text] of charRules) {
      pers = upsertPersistentInstruction(
        pers,
        createAiDirectionInstruction({
          id: `rule_${cid}`,
          title: `${cname} Speech & Habits`,
          content: text,
          category: 'character_behavior',
          priority: 'important',
          scope: 'characters',
          characterIds: [cid],
          characterNames: [cname],
        })
      );
    }

    // 2 disabled instructions + 1 non-matching keyword instruction
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'disabled_1',
        title: 'Archived Banquet Etiquette',
        content:
          'During royal banquets, enforce strict three-course seating precedence, herald announcements, and coded toast etiquette between rival houses.',
        category: 'world_continuity',
        priority: 'normal',
        scope: 'book_global',
        enabled: false,
      })
    );
    pers = upsertPersistentInstruction(
      pers,
      createAiDirectionInstruction({
        id: 'kw_courtroom',
        title: 'Tribunal Procedure',
        content:
          'When a formal tribunal or trial is in session, follow magistrate questioning order, sworn testimony formulas, and gallery reactions.',
        category: 'story_narrative',
        priority: 'important',
        scope: 'book_global',
        contextKeywords: ['tribunal', 'trial', 'magistrate', 'courtroom'],
      })
    );

    // 1 active temporary direction
    let temp: TemporaryAiDirectionState = createEmptyTemporaryAiDirection();
    temp = upsertTemporaryInstruction(
      temp,
      createAiDirectionInstruction({
        id: 'temp_lantern',
        title: 'Flickering Lantern Cue',
        content: 'Have the reading-table oil lantern dip low once as Elena lowers her voice.',
        category: 'temporary_directions',
        priority: 'normal',
        isTemporary: true,
        turnLimit: 2,
      })
    );

    const realisticConfig: AiDirectionConfig = combineAiDirectionStates(pers, temp);

    // Measure legacy duplicated payload baseline (all enabled rules sent TWICE: system + user)
    const legacyFormattedSection = formatAiDirectionPromptSection(realisticConfig);
    const legacySystemBlock = buildActiveAiDirectionSystemBlock(legacyFormattedSection);
    const legacyDuplicatedChars = legacyFormattedSection.length + legacySystemBlock.length;
    const legacyDuplicatedTokens =
      estimateTokenCount(legacyFormattedSection) + estimateTokenCount(legacySystemBlock);

    // Capture REAL outbound DeepSeek wire request
    let capturedDsBody: any = null;
    const mockDsFetch: typeof fetch = (async (_url: any, init?: any) => {
      capturedDsBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  backgroundId: 'bg_library',
                  characters: [
                    {
                      characterId: 'char_elena',
                      expression: 'neutral',
                      position: 'center',
                      isSpeaking: true,
                    },
                  ],
                  narrative: 'The oil lantern dips as Elena taps her signet ring.',
                  dialogue: [
                    {
                      speaker: 'Elena Vance',
                      text: 'The ledger page was torn out before we got here.',
                      expression: 'neutral',
                    },
                  ],
                  choices: [],
                }),
              },
            },
          ],
          usage: {
            prompt_tokens: 1240,
            prompt_cache_hit_tokens: 896,
            prompt_cache_miss_tokens: 344,
            completion_tokens: 118,
            total_tokens: 1358,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const dsTurn = await AiOrchestrator.advanceStory({
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      currentScene: {
        id: 'scene_lib',
        name: 'Grand Library',
        backgroundId: 'bg_library',
        characters: [{ characterId: 'char_elena', expression: 'neutral', position: 'center' }],
        createdAt: 1000,
        updatedAt: 1000,
      },
      history: [{ speaker: 'Elena Vance', dialogue: 'Close the door behind you.' }],
      playerAction: 'I pull up a chair across from Elena and examine the ledger.',
      aiDirection: realisticConfig,
      aiConfig: {
        provider: 'deepseek',
        deepseekApiKey: 'sk-test-key',
        deepseekModel: 'deepseek-chat',
        preferNonStreamingFallback: true,
      },
      fetchImpl: mockDsFetch,
      streamOverride: false,
    });

    // Capture REAL outbound Gemini wire request
    let capturedGemBody: any = null;
    const mockGemFetch: typeof fetch = (async (_url: any, init?: any) => {
      capturedGemBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          backgroundId: 'bg_library',
          characters: [
            {
              characterId: 'char_elena',
              expression: 'neutral',
              position: 'center',
              isSpeaking: true,
            },
          ],
          narrative: 'Rain threads down the glass while the lantern flame steadies.',
          dialogue: [
            {
              speaker: 'Elena Vance',
              text: 'Someone wanted this entry gone before morning.',
              expression: 'neutral',
            },
          ],
          choices: [],
          _diagnostics: {
            providerUsage: {
              provider: 'gemini',
              model: 'gemini-2.5-flash',
              promptTokens: 1180,
              cachedPromptTokens: 640,
              completionTokens: 112,
              totalTokens: 1292,
              cacheHitRate: 640 / 1180,
              source: 'provider_reported',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const gemTurn = await AiOrchestrator.advanceStory({
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      currentScene: {
        id: 'scene_lib',
        name: 'Grand Library',
        backgroundId: 'bg_library',
        characters: [{ characterId: 'char_elena', expression: 'neutral', position: 'center' }],
        createdAt: 1000,
        updatedAt: 1000,
      },
      history: [{ speaker: 'Elena Vance', dialogue: 'Close the door behind you.' }],
      playerAction: 'I pull up a chair across from Elena and examine the ledger.',
      aiDirection: realisticConfig,
      aiConfig: {
        provider: 'gemini',
        geminiModel: 'gemini-3.1-flash-lite',
        preferNonStreamingFallback: true,
      },
      fetchImpl: mockGemFetch,
      streamOverride: false,
    });

    const dsSys: string = capturedDsBody.messages[0].content;
    const dsUser: string = capturedDsBody.messages[capturedDsBody.messages.length - 1].content;
    const dsReport = dsTurn.diagnostics?.aiDirectionReport!;
    const gemReport = gemTurn.diagnostics?.aiDirectionReport!;

    // Verify Gemini & DeepSeek parity (same active core + dynamic blocks, zero provider switching)
    assert.strictEqual(dsTurn.diagnostics?.provider, 'deepseek');
    assert.strictEqual(gemTurn.diagnostics?.provider, 'gemini');
    assert.strictEqual(dsReport.coreBlock, gemReport.coreBlock);
    assert.strictEqual(dsReport.dynamicBlock, gemReport.dynamicBlock);
    assert.strictEqual(capturedGemBody.aiDirectionCoreText, dsReport.coreBlock);
    assert.strictEqual(capturedGemBody.aiDirectionDynamicText, dsReport.dynamicBlock);

    // Verify ZERO duplication & ZERO leakage of excluded characters in wire payloads
    assert.ok(dsSys.includes('Anchor every beat in two concrete sensory details'));
    assert.ok(!dsUser.includes('Anchor every beat in two concrete sensory details'));
    assert.ok(dsUser.includes('Elena listens closely'));
    assert.ok(!dsSys.includes('Elena listens closely'));
    assert.ok(dsUser.includes('oil lantern dip low'));
    assert.ok(!dsSys.includes('oil lantern dip low'));
    for (const absent of ['Marcus treats every', 'Sora speaks rapidly', 'Viktor uses clipped', 'Lyra negotiates', 'Gideon maintains', 'Nadia is blunt', 'royal banquets', 'formal tribunal']) {
      assert.ok(!dsSys.includes(absent) && !dsUser.includes(absent), `Excluded direction leaked into DeepSeek payload: ${absent}`);
      assert.ok(
        !capturedGemBody.aiDirectionCoreText.includes(absent) &&
          !capturedGemBody.aiDirectionDynamicText.includes(absent),
        `Excluded direction leaked into Gemini payload: ${absent}`
      );
    }

    // Verify Prompt Inspector snapshot matches ACTUAL assembled request
    const dsSnapshot = dsTurn.diagnostics?.assembledPromptSnapshot!;
    assert.ok(dsSnapshot, 'DeepSeek diagnostics must attach assembledPromptSnapshot');
    assert.strictEqual(dsSnapshot.systemPromptChars, dsSys.length);
    assert.strictEqual(dsSnapshot.userPromptChars, dsUser.length);
    const exactWireMessageChars = capturedDsBody.messages.reduce(
      (sum: number, msg: { content?: string }) => sum + String(msg.content || '').length,
      0
    );
    assert.strictEqual(dsSnapshot.totalPromptChars, exactWireMessageChars);
    assert.strictEqual(dsSnapshot.aiDirectionCorePlacedInSystem, true);
    assert.strictEqual(dsSnapshot.aiDirectionDynamicPlacedInUser, true);
    assert.strictEqual(dsSnapshot.aiDirectionDuplicatedInPrompt, false);
    assert.strictEqual(dsSnapshot.systemPrefixStableForCaching, true);
    assert.ok(dsSys.includes(dsReport.coreBlock));
    assert.ok(dsUser.includes(dsReport.dynamicBlock));

    // Verify real token & char reduction in assembled AI Direction payload
    const newTotalDirectionChars = dsReport.coreBlock.length + dsReport.dynamicBlock.length;
    const newTotalDirectionTokens =
      estimateTokenCount(dsReport.coreBlock) + estimateTokenCount(dsReport.dynamicBlock);

    assert.ok(
      dsReport.estimatedTokens.activeTotal < dsReport.estimatedTokens.fullSetTotal,
      'Filtered active tokens must be strictly smaller than full instruction set'
    );
    assert.ok(
      newTotalDirectionChars < legacyDuplicatedChars * 0.5,
      `Expected >50% AI Direction payload char reduction vs legacy duplicated baseline (got ${newTotalDirectionChars} vs ${legacyDuplicatedChars})`
    );
    assert.ok(
      newTotalDirectionTokens < legacyDuplicatedTokens * 0.5,
      `Expected >50% AI Direction token reduction vs legacy duplicated baseline (got ${newTotalDirectionTokens} vs ${legacyDuplicatedTokens})`
    );

    const pctSavedVsFull = Math.round(
      ((dsReport.estimatedTokens.fullSetTotal - dsReport.estimatedTokens.activeTotal) /
        dsReport.estimatedTokens.fullSetTotal) *
        100
    );
    const pctSavedVsLegacy = Math.round(
      ((legacyDuplicatedTokens - newTotalDirectionTokens) / legacyDuplicatedTokens) * 100
    );

    console.log(
      `✓ Test 5 passed: Gemini & DeepSeek parity + Prompt Inspector accuracy + verified token reduction:`
    );
    console.log(
      `   • Included: ${dsReport.included.length} (Core: ${dsReport.layerCounts.core}, Contextual: ${dsReport.layerCounts.contextual}, Temp: ${dsReport.layerCounts.temporary}) | Excluded: ${dsReport.excluded.length}`
    );
    console.log(
      `   • Filtered vs Full Instruction Set: ~${dsReport.estimatedTokens.activeTotal} tok vs ~${dsReport.estimatedTokens.fullSetTotal} tok (${pctSavedVsFull}% reduction)`
    );
    console.log(
      `   • New Layered Wire Payload vs Legacy Duplicated Wire Payload: ${newTotalDirectionChars} chars (~${newTotalDirectionTokens} tok) vs ${legacyDuplicatedChars} chars (~${legacyDuplicatedTokens} tok) (${pctSavedVsLegacy}% reduction)`
    );
  }

  // ---------------------------------------------------------------------------
  // 6. Backup/Sync key eligibility & Book Export/Import characterId remapping
  // ---------------------------------------------------------------------------
  {
    assert.strictEqual(
      isLocalStorageKeySyncable('novelcraft_ai_direction_persistent_book_b1'),
      true,
      'Persistent AI Direction key must be included in cloud sync/backup'
    );
    assert.strictEqual(
      isLocalStorageKeySyncable('novelcraft_ai_direction_temporary_book_b1'),
      false,
      'Temporary AI Direction key must stay excluded from cloud sync'
    );

    // Mock minimal in-memory repository for BookManagerService.importBookPackage
    const savedBooks = new Map<string, BookRecord>();
    const savedStories = new Map<string, ImportedStoryRecord>();
    const savedChars = new Map<string, CharacterAsset>();
    const savedBgs = new Map<string, BackgroundAsset>();
    const savedBlobs = new Map<string, Blob>();

    const mockRepo: any = {
      async getBooks() {
        return Array.from(savedBooks.values());
      },
      async getBook(id: string) {
        return savedBooks.get(id);
      },
      async saveBook(b: BookRecord) {
        savedBooks.set(b.id, b);
      },
      async getImportedStory(id: string) {
        return savedStories.get(id);
      },
      async saveImportedStory(s: ImportedStoryRecord) {
        savedStories.set(s.id, s);
      },
      async getCharacters() {
        return Array.from(savedChars.values());
      },
      async saveCharacter(c: CharacterAsset) {
        savedChars.set(c.id, c);
      },
      async getBackgrounds() {
        return Array.from(savedBgs.values());
      },
      async saveBackground(b: BackgroundAsset) {
        savedBgs.set(b.id, b);
      },
      async getScenes() {
        return [];
      },
      async saveScene() {},
      async getInteractions() {
        return [];
      },
      async saveInteraction() {},
      async getBlob(id: string) {
        return savedBlobs.get(id);
      },
      async saveBlob(id: string, blob: Blob) {
        savedBlobs.set(id, blob);
      },
    };

    // Seed mockRepo with an existing book containing structured character-scoped AI Directions
    const tinyPngBlob = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], {
      type: 'image/png',
    });
    const originalBookId = 'book_orig_export';
    const persistentWithCharRule = upsertPersistentInstruction(
      createEmptyPersistentAiDirection(),
      createAiDirectionInstruction({
        id: 'dir_elena_export',
        title: 'Elena Exported Rule',
        content: 'Elena keeps her notebook tucked inside her coat.',
        category: 'character_behavior',
        priority: 'important',
        scope: 'characters',
        characterIds: ['char_elena'],
        characterNames: ['Elena Vance'],
      })
    );
    const existingBook: BookRecord = {
      id: originalBookId,
      title: 'Original Book',
      description: 'Export test book',
      genre: 'Mystery',
      universe: 'Original',
      status: 'in_progress',
      activeStoryId: 'story_orig',
      backgroundIds: ['bg_library'],
      characterIds: ['char_elena'],
      sceneIds: [],
      aiDirection: getPersistedBookAiDirectionField(persistentWithCharRule),
      createdAt: 1000,
      updatedAt: 1000,
      lastPlayedAt: 1000,
    };
    const scopedElena: CharacterAsset = {
      ...sampleCharacters[0],
      bookId: originalBookId,
      isShared: false,
    };
    const origStory: ImportedStoryRecord = {
      id: 'story_orig',
      title: 'Original Story',
      transcriptFileName: 'transcript.json',
      originalTranscriptJson: '[]',
      parsedMessages: [
        {
          id: 'm1',
          role: 'assistant',
          speaker: 'Elena Vance',
          content: 'Elena opened the ledger.',
        },
      ],
      hasStoryBible: true,
      originalStoryBibleText: 'Story Bible stays intact.',
      editedStoryBibleText: 'Story Bible stays intact.',
      editableSummary: 'In the library.',
      extractedContinuityRules: [],
      extractedCharacterProfiles: [],
      detectedCharacters: ['Elena Vance'],
      potentialConflicts: [],
      continuationPoint: {
        lastSpeaker: 'Elena Vance',
        lastDialogue: 'Elena opened the ledger.',
        backgroundId: 'bg_library',
        characters: [],
      },
      createdAt: 1000,
      updatedAt: 1000,
    };
    savedBooks.set(originalBookId, existingBook);
    savedStories.set('story_orig', origStory);
    savedBgs.set('bg_library', sampleBackgrounds[0]);
    savedChars.set('char_elena', scopedElena);
    savedBlobs.set('blob_bg_lib', tinyPngBlob);
    savedBlobs.set('blob_char_elena', tinyPngBlob);

    const exportedPkg = await BookManagerService.exportBookPackage(
      originalBookId,
      mockRepo
    );
    assert.ok(
      exportedPkg.book.aiDirection?.persistent?.instructions?.length === 1,
      'Exported book package must include structured AI Direction instructions'
    );

    const imported = await BookManagerService.importBookPackage(exportedPkg, true, mockRepo);
    assert.notStrictEqual(imported.book.id, originalBookId);
    const importedInst = imported.book.aiDirection?.persistent?.instructions?.[0];
    assert.ok(importedInst, 'Imported book must preserve structured AI Direction instructions');
    assert.strictEqual(importedInst!.content, 'Elena keeps her notebook tucked inside her coat.');
    assert.strictEqual(
      importedInst!.characterIds?.[0],
      imported.book.characterIds[0],
      'Imported character-scoped AI Direction must remap characterIds to the imported character ID'
    );
    assert.strictEqual(
      imported.story.editedStoryBibleText,
      'Story Bible stays intact.',
      'Story Bible must remain completely untouched'
    );
    console.log('✓ Test 6 passed: Cloud sync key eligibility & Book export/import round-trip with characterId remapping verified');
  }

  console.log('✅ ALL AI DIRECTION REDESIGN & TOKEN OPTIMIZATION TESTS PASSED!');
}

runRedesignVerificationSuite().catch((err) => {
  console.error('❌ AI Direction redesign test failed:', err);
  process.exit(1);
});
