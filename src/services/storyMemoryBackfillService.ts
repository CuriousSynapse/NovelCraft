import {
  AiProviderConfig,
  BookRecord,
  HistoricalMemoryBackfillStatus,
  ImportedMessage,
  ImportedStoryRecord,
  MemoryConfidenceStatus,
  StoryMemoryState,
  StoryTimelineSnapshot,
  StoryTurn,
  TemporalConfidence,
  TurnMemoryUpdatePayload,
} from '../types/vn';
type InBookTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';
import { normalizeAssetSlug } from './assetMatcher';
import {
  CharacterResolverContext,
  collectNamedCharactersInText,
  collectWitnessesFromTurn,
  createEmptyStoryMemoryState,
  detectConservativeMemoryUpdatesFromBeat,
  extractExplicitSettingPhraseFromText,
  getProtagonistDisplayName,
  mergeTurnMemoryUpdates,
  resolveCanonicalEntityName,
} from './storyMemoryService';
import {
  extractCanonicalCalendarDateFromText,
  resolveAuthoritativeStoryTimeline,
  resolveHistoricalTurnDateContext,
  syncCompletedActivitiesIndex,
} from './storyContinuityEngine';

export interface HistoricalTurnGroup {
  turnIndex: number;
  turnId: string;
  messageIds: string[];
  messages: ImportedMessage[];
  playerAction?: string;
  turnText: string;
  locationHint?: string;
  speakerNames: string[];
  timestamp: number;
}

export interface HistoricalMemoryAuditReport {
  hasStoryMemory: boolean;
  backfillStatus: HistoricalMemoryBackfillStatus;
  backfillMode?: 'conservative' | 'ai_assisted';
  totalEligibleMessages: number;
  totalTurnGroups: number;
  processedMessageCount: number;
  unprocessedMessageCount: number;
  unprocessedTurnCount: number;
  recoveredTotalCount: number;
  recoveredFromLegacyCount: number;
  confirmedCount: number;
  inferredCount: number;
  needsReviewCount: number;
  hasPreBackfillBackup: boolean;
  preBackfillSnapshotSavedAt?: number;
  canResume: boolean;
  lastBatchAt?: number;
  completedAt?: number;
}

export interface HistoricalBackfillBatchProgress {
  batchNumber: number;
  processedMessageCount: number;
  totalEligibleMessages: number;
  processedTurnCount: number;
  totalTurnGroups: number;
  newlyAddedCount: number;
  status: HistoricalMemoryBackfillStatus;
}

export interface HistoricalBackfillRunResult {
  updatedStory: ImportedStoryRecord;
  batchesProcessed: number;
  turnsProcessedInRun: number;
  updatesAppliedInRun: number;
  audit: HistoricalMemoryAuditReport;
  usedAi: boolean;
  fallbackNotice?: string;
}

const NON_CHARACTER_SPEAKERS = new Set([
  '',
  'narrator',
  'narrative',
  'narration',
  'assistant',
  'system',
  'model',
  'user',
  'player',
  'speaker',
  'unspecified',
  'unknown',
  'he',
  'she',
  'they',
  'it',
  'him',
  'her',
  'them',
  'his',
  'hers',
  'theirs',
  'its',
  'himself',
  'herself',
  'themselves',
  'someone',
  'somebody',
  'anyone',
  'anybody',
  'everyone',
  'everybody',
  'nobody',
  'i',
  'me',
  'we',
  'us',
  'you',
]);

function isEligibleHistoryMessage(msg: ImportedMessage | undefined | null): msg is ImportedMessage {
  if (!msg) return false;
  if (
    msg.classification === 'story_bible' ||
    msg.classification === 'system_instruction' ||
    msg.classification === 'prompt_context'
  ) {
    return false;
  }
  return Boolean((msg.content || '').trim() || (msg.narrative || '').trim());
}

/**
 * Groups `story.parsedMessages` chronologically into natural User + Assistant turns
 * without mutating the source array.
 */
export function extractEligibleTurnGroups(
  story: ImportedStoryRecord | null | undefined,
  ctx?: CharacterResolverContext
): HistoricalTurnGroup[] {
  if (!story || !Array.isArray(story.parsedMessages) || story.parsedMessages.length === 0) {
    return [];
  }

  const eligible = story.parsedMessages.filter(isEligibleHistoryMessage);
  const groups: HistoricalTurnGroup[] = [];

  let currentTurnId: string | null = null;
  let bucket: ImportedMessage[] = [];
  let pendingStandaloneUser: ImportedMessage | null = null;

  const flushBucket = (msgs: ImportedMessage[], explicitTurnId?: string) => {
    if (msgs.length === 0) return;
    const turnIndex = groups.length;
    const firstMsg = msgs[0];
    const lastMsg = msgs[msgs.length - 1];
    const turnId =
      explicitTurnId ||
      lastMsg.turnId ||
      firstMsg.turnId ||
      `hist_turn_${turnIndex}_${lastMsg.id || turnIndex}`;

    const playerActionParts: string[] = [];
    const assistantParts: string[] = [];
    const speakerSet = new Set<string>();

    for (const m of msgs) {
      if (m.role === 'user' || m.speaker === 'Player') {
        if (m.content?.trim()) playerActionParts.push(m.content.trim());
      } else {
        if (m.narrative?.trim()) assistantParts.push(m.narrative.trim());
        if (m.content?.trim()) assistantParts.push(m.content.trim());
        const rawSp = (m.speaker || '').trim();
        if (rawSp && !NON_CHARACTER_SPEAKERS.has(rawSp.toLowerCase())) {
          speakerSet.add(rawSp);
        }
      }
    }

    const combinedText = [...playerActionParts, ...assistantParts].join('\n');
    if (ctx) {
      for (const named of collectNamedCharactersInText(combinedText, ctx)) {
        speakerSet.add(named);
      }
    }

    groups.push({
      turnIndex,
      turnId,
      messageIds: msgs.map((m) => m.id).filter(Boolean),
      messages: msgs,
      ...(playerActionParts.length > 0 ? { playerAction: playerActionParts.join('\n') } : {}),
      turnText: assistantParts.join('\n'),
      locationHint: extractExplicitSettingPhraseFromText(combinedText),
      speakerNames: Array.from(speakerSet),
      timestamp:
        typeof lastMsg.timestamp === 'number'
          ? lastMsg.timestamp
          : typeof firstMsg.timestamp === 'number'
          ? firstMsg.timestamp
          : Date.now(),
    });
  };

  for (const msg of eligible) {
    const isUser = msg.role === 'user' || msg.speaker === 'Player';

    if (msg.turnId) {
      if (pendingStandaloneUser && pendingStandaloneUser.turnId !== msg.turnId) {
        if (isUser) {
          flushBucket([pendingStandaloneUser]);
          pendingStandaloneUser = null;
        } else {
          // Pair un-tagged preceding user action with this assistant turn if adjacent
          const combined = [pendingStandaloneUser, msg];
          pendingStandaloneUser = null;
          currentTurnId = msg.turnId;
          bucket = combined;
          continue;
        }
      }

      if (currentTurnId && currentTurnId !== msg.turnId) {
        flushBucket(bucket, currentTurnId);
        bucket = [];
      }
      currentTurnId = msg.turnId;
      bucket.push(msg);
      continue;
    }

    // Legacy messages without explicit turnId: flush any turnId bucket first
    if (bucket.length > 0) {
      flushBucket(bucket, currentTurnId || undefined);
      bucket = [];
      currentTurnId = null;
    }

    if (isUser) {
      if (pendingStandaloneUser) {
        flushBucket([pendingStandaloneUser]);
      }
      pendingStandaloneUser = msg;
    } else {
      const pair = pendingStandaloneUser ? [pendingStandaloneUser, msg] : [msg];
      pendingStandaloneUser = null;
      flushBucket(pair);
    }
  }

  if (bucket.length > 0) {
    flushBucket(bucket, currentTurnId || undefined);
  }
  if (pendingStandaloneUser) {
    flushBucket([pendingStandaloneUser]);
  }

  return groups;
}

function getEffectiveConfidence(item: {
  confidence?: MemoryConfidenceStatus;
  needsReview?: boolean;
  manualOverride?: boolean;
}): MemoryConfidenceStatus {
  if (item.manualOverride && !item.needsReview) return 'confirmed';
  if (item.confidence) return item.confidence;
  return item.needsReview ? 'needs_review' : 'confirmed';
}

/**
 * Audits how much of `story.parsedMessages` has been scanned by Persistent Story Memory
 * vs remains unprocessed, without modifying any data.
 */
export function auditStoryHistoricalMemory(
  story: ImportedStoryRecord | null | undefined,
  ctx?: CharacterResolverContext
): HistoricalMemoryAuditReport {
  const turnGroups = extractEligibleTurnGroups(story, ctx);
  const eligibleMessageIds = turnGroups.flatMap((g) => g.messageIds);
  const mem = story?.storyMemory;

  if (!mem) {
    return {
      hasStoryMemory: false,
      backfillStatus: 'not_started',
      totalEligibleMessages: eligibleMessageIds.length,
      totalTurnGroups: turnGroups.length,
      processedMessageCount: 0,
      unprocessedMessageCount: eligibleMessageIds.length,
      unprocessedTurnCount: turnGroups.length,
      recoveredTotalCount: 0,
      recoveredFromLegacyCount: 0,
      confirmedCount: 0,
      inferredCount: 0,
      needsReviewCount: 0,
      hasPreBackfillBackup: false,
      canResume: false,
    };
  }

  const processedSet = new Set<string>(mem.historicalBackfill?.processedMessageIds || []);
  const processedCount = eligibleMessageIds.filter((id) => processedSet.has(id)).length;
  const unprocessedMessageCount = Math.max(0, eligibleMessageIds.length - processedCount);
  const unprocessedTurnCount = turnGroups.filter(
    (g) => g.messageIds.length > 0 && !g.messageIds.every((id) => processedSet.has(id))
  ).length;

  const allItems = [
    ...(mem.agreements || []),
    ...(mem.facts || []),
    ...(mem.events || []),
    ...(mem.relationships || []),
  ];

  let confirmedCount = 0;
  let inferredCount = 0;
  let needsReviewCount = 0;
  let recoveredFromLegacyCount = 0;

  for (const item of allItems) {
    if (item.extractedFromLegacy) recoveredFromLegacyCount++;
    const c = getEffectiveConfidence(item);
    if (c === 'confirmed') confirmedCount++;
    else if (c === 'inferred') inferredCount++;
    else needsReviewCount++;
  }

  let backfillStatus: HistoricalMemoryBackfillStatus =
    mem.historicalBackfill?.status || 'not_started';
  if (backfillStatus === 'not_started' && unprocessedTurnCount === 0 && turnGroups.length > 0 && allItems.length > 0 && mem.historicalBackfill) {
    backfillStatus = 'completed';
  } else if (backfillStatus === 'completed' && unprocessedTurnCount > 0) {
    backfillStatus = 'in_progress';
  }

  return {
    hasStoryMemory: true,
    backfillStatus,
    backfillMode: mem.historicalBackfill?.mode,
    totalEligibleMessages: eligibleMessageIds.length,
    totalTurnGroups: turnGroups.length,
    processedMessageCount: processedCount,
    unprocessedMessageCount,
    unprocessedTurnCount,
    recoveredTotalCount: allItems.length,
    recoveredFromLegacyCount,
    confirmedCount,
    inferredCount,
    needsReviewCount,
    hasPreBackfillBackup: Boolean(mem.preBackfillBackup),
    preBackfillSnapshotSavedAt: mem.historicalBackfill?.preBackfillSnapshotSavedAt,
    canResume: unprocessedTurnCount > 0 && (backfillStatus === 'in_progress' || backfillStatus === 'paused'),
    lastBatchAt: mem.historicalBackfill?.lastBatchAt,
    completedAt: mem.historicalBackfill?.completedAt,
  };
}

/**
 * Retrieves the exact original conversation messages referencing a memory item's
 * `sourceMessageIds` or `sourceTurnIds` so players can verify every claim against source canon.
 */
export function getSourceMessagesForMemoryItem(
  story: ImportedStoryRecord | null | undefined,
  sourceMessageIds?: string[],
  sourceTurnIds?: string[]
): ImportedMessage[] {
  if (!story || !Array.isArray(story.parsedMessages)) return [];
  const msgIdSet = new Set((sourceMessageIds || []).filter(Boolean));
  const turnIdSet = new Set(
    (sourceTurnIds || []).filter(
      (id) => Boolean(id) && id !== 'manual_entry' && id !== 'profile_seed'
    )
  );
  if (msgIdSet.size === 0 && turnIdSet.size === 0) return [];

  return story.parsedMessages.filter(
    (m) => (m.id && msgIdSet.has(m.id)) || (m.turnId && turnIdSet.has(m.turnId))
  );
}

/**
 * Creates a clean non-destructive pre-backfill snapshot inside `storyMemory.preBackfillBackup`
 * before mutating memories, so migrations can be safely rolled back without affecting
 * `parsedMessages`, `continuationPoint`, or Story/Game Bibles.
 */
export function createPreBackfillBackup(memory: StoryMemoryState): StoryMemoryState {
  if (memory.preBackfillBackup) {
    return memory;
  }
  const cloned = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
  const { preBackfillBackup: _omit, ...snapshotBody } = cloned;
  return {
    ...cloned,
    preBackfillBackup: snapshotBody,
    historicalBackfill: {
      ...(cloned.historicalBackfill || {
        status: 'not_started',
        totalEligibleMessages: 0,
        processedMessageIds: [],
        lastProcessedIndex: -1,
        batchSize: 8,
        recoveredCount: 0,
        needsReviewCount: 0,
      }),
      preBackfillSnapshotSavedAt: Date.now(),
    },
  };
}

/**
 * Restores `storyMemory` strictly from `preBackfillBackup` without touching
 * conversation messages, Bibles, profiles, assets, or `continuationPoint`.
 */
export function restorePreBackfillBackup(
  story: ImportedStoryRecord
): { restoredStory: ImportedStoryRecord; restored: boolean } {
  const backup = story.storyMemory?.preBackfillBackup;
  if (!backup) {
    return { restoredStory: story, restored: false };
  }
  const cleanRestoredMemory: StoryMemoryState = {
    ...(JSON.parse(JSON.stringify(backup)) as StoryMemoryState),
    updatedAt: Date.now(),
  };
  return {
    restoredStory: {
      ...story,
      storyMemory: cleanRestoredMemory,
      updatedAt: Date.now(),
    },
    restored: true,
  };
}

interface AiExtractedTurnResult {
  turnIndex: number;
  memoryUpdates?: TurnMemoryUpdatePayload;
  locationName?: string;
  locationTransition?: boolean;
}

async function extractBatchWithAiProvider(params: {
  batch: HistoricalTurnGroup[];
  story: ImportedStoryRecord;
  ctx: CharacterResolverContext;
  aiConfig?: AiProviderConfig;
  fetchImpl?: typeof fetch;
}): Promise<{ resultsByTurnIndex: Map<number, AiExtractedTurnResult>; usedAi: boolean; fallbackReason?: string }> {
  const fetchFn = params.fetchImpl || fetch;
  const provider = params.aiConfig?.provider || 'gemini';
  const protagonistName = getProtagonistDisplayName(params.ctx);

  const castList = Array.from(
    new Set([
      protagonistName,
      ...(params.ctx.characters || []).map((c) => c.name),
      ...(params.ctx.characterProfiles || []).map((p) => p.name),
      ...(params.story.detectedCharacters || []),
    ])
  )
    .filter(Boolean)
    .slice(0, 40);

  const batchTranscript = params.batch
    .map((g) => {
      const speakers = g.speakerNames.length > 0 ? g.speakerNames.join(', ') : 'Narrator';
      const actionLine = g.playerAction ? `Player (${protagonistName}): ${g.playerAction}\n` : '';
      return `--- TURN_INDEX: ${g.turnIndex} (turnId: ${g.turnId}) | Present/Spoken: ${speakers} ---\n${actionLine}${g.turnText.slice(0, 2200)}`;
    })
    .join('\n\n');

  const systemPrompt = `You are a strictly factual, conservative story-memory archivist.
Extract ONLY historical story facts, first meetings/encounters, shared experiences, revealed secrets/info, agreements/promises (separating "proposed" vs explicitly accepted "active"), unresolved tasks/conflicts, relationship shifts, and physical location arrivals that are EXPLICITLY supported by the transcript batch below.

CRITICAL ANTI-HALLUCINATION RULES:
1. NEVER invent, guess, extrapolate, or alter events, rooms, objects, or past meetings not explicitly present in the transcript.
2. For EVERY extracted item, include "evidenceQuote": a short verbatim excerpt from that turn supporting the claim.
3. Classify epistemic certainty via "confidence":
   - "confirmed": explicitly and directly stated in the text
   - "inferred": strongly implied by actions/dialogue in that turn without contradiction
   - "needs_review": ambiguous, uncertain, or partially implied
4. ONLY include characters physically present or explicitly told in that turn inside "knownBy" / "witnessedBy". Do NOT assign private secrets/deals to absent characters.
5. Distinguish a deal PROPOSAL ("status": "proposed") from an EXPLICITLY ACCEPTED agreement ("status": "active").
6. TEMPORAL ACCURACY: Extract "inBookDate", "inBookTimeOfDay", and "temporalConfidence" ("confirmed" if explicitly stated in that turn, "inferred" if clearly anchored by day transition, "unknown" if undated) ONLY for that specific turn's actual occurrence. NEVER invent dates or copy today's date onto undated historical turns. Set "isRecallOnly": true if a character is ONLY remembering/discussing an earlier event rather than experiencing a new occurrence now, and extract separate events per turn without merging distinct occurrences across turns.

Return valid JSON ONLY matching:
{
  "turns": [
    {
      "turnIndex": 0,
      "locationName": "Optional physical location name if clearly stated",
      "locationTransition": false,
      "memoryUpdates": {
        "agreements": [
          { "participants": ["..."], "summary": "...", "status": "proposed"|"active"|"fulfilled"|"broken"|"rejected", "conditions": [], "obligations": [], "confidence": "confirmed"|"inferred"|"needs_review", "evidenceQuote": "..." }
        ],
        "facts": [
          { "category": "revealed_info"|"secret"|"discovery"|"decision"|"settled_fact", "summary": "...", "subjects": ["..."], "knownBy": ["..."], "doNotRequestion": true, "confidence": "confirmed"|"inferred"|"needs_review", "evidenceQuote": "..." }
        ],
        "events": [
          { "category": "event"|"consequence"|"conflict"|"unresolved_task"|"class_attendance"|"milestone", "chronologicalEventType": "event"|"class_attendance"|"milestone"|"first_day", "subjectName": "Optional class subject (e.g. Charms)", "inBookDate": "Optional in-book date ONLY if stated/anchored in this turn", "inBookTimeOfDay": "Optional morning/afternoon/evening/night", "temporalConfidence": "confirmed"|"inferred"|"unknown", "temporalStatus": "historical"|"ongoing"|"recurring"|"current", "isRecallOnly": false, "recalledBy": "Optional speaker recalling an earlier event", "location": "Optional location", "summary": "...", "participants": ["..."], "witnessedBy": ["..."], "resolved": true|false, "confidence": "confirmed"|"inferred"|"needs_review", "evidenceQuote": "..." }
        ],
        "relationships": [
          { "participants": ["Name1", "Name2"], "type": "shared_experience"|"trust"|"conflict"|"alliance"|"betrayal"|"romantic"|"other", "summary": "...", "impact": "...", "confidence": "confirmed"|"inferred"|"needs_review", "evidenceQuote": "..." }
        ]
      }
    }
  ]
}`;

  const userPrompt = `Protagonist: ${protagonistName}
Known Cast: ${castList.join(', ') || 'None pre-registered'}
Story Title: ${params.story.title}

TRANSCRIPT BATCH (CHRONOLOGICAL ORDER):
${batchTranscript}`;

  try {
    let parsedJson: any = null;

    if (provider === 'deepseek' && params.aiConfig?.deepseekApiKey?.trim()) {
      const response = await fetchFn('/api/story/deepseek-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: params.aiConfig.deepseekApiKey.trim(),
          baseURL: params.aiConfig.deepseekBaseUrl || 'https://api.deepseek.com',
          model: params.aiConfig.deepseekModel === 'deepseek-reasoner' ? 'deepseek-chat' : (params.aiConfig.deepseekModel || 'deepseek-chat'),
          stream: false,
          temperature: 0.1,
          max_tokens: 2500,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!response.ok) {
        throw new Error(`DeepSeek batch extraction failed (HTTP ${response.status}).`);
      }
      const rawData = await response.json();
      const contentStr =
        rawData?.choices?.[0]?.message?.content ||
        (typeof rawData === 'string' ? rawData : JSON.stringify(rawData));
      parsedJson =
        typeof contentStr === 'string' ? JSON.parse(contentStr) : contentStr;
    } else {
      const response = await fetchFn('/api/story/memory-backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt,
          userPrompt,
          timeoutMs: 45_000,
        }),
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(errBody?.error || `Gemini batch extraction failed (HTTP ${response.status}).`);
      }
      const payload = await response.json();
      parsedJson = payload?.parsed;
    }

    const outMap = new Map<number, AiExtractedTurnResult>();
    const turnsArr = Array.isArray(parsedJson?.turns) ? parsedJson.turns : [];
    for (const item of turnsArr) {
      if (typeof item?.turnIndex === 'number') {
        outMap.set(item.turnIndex, {
          turnIndex: item.turnIndex,
          memoryUpdates: item.memoryUpdates,
          locationName: typeof item.locationName === 'string' ? item.locationName : undefined,
          locationTransition: Boolean(item.locationTransition),
        });
      }
    }
    return { resultsByTurnIndex: outMap, usedAi: true };
  } catch (err: any) {
    return {
      resultsByTurnIndex: new Map(),
      usedAi: false,
      fallbackReason: err?.message || 'AI batch extraction unavailable; fell back to conservative local parser.',
    };
  }
}

/**
 * Processes one chronological batch (or multiple batches up to `maxBatches`) of unprocessed
 * historical turns non-destructively. Persists checkpoint state after EACH completed batch
 * before advancing cursors, ensuring 100% resumability and idempotency.
 */
export async function runHistoricalMemoryBackfill(params: {
  story: ImportedStoryRecord;
  activeBook?: BookRecord | null;
  ctx: CharacterResolverContext;
  mode?: 'conservative' | 'ai_assisted';
  batchSize?: number;
  maxBatches?: number;
  forceRescan?: boolean;
  aiConfig?: AiProviderConfig;
  repository?: {
    getImportedStory: (id: string) => Promise<ImportedStoryRecord | null>;
    saveImportedStory: (story: ImportedStoryRecord) => Promise<void>;
  };
  fetchImpl?: typeof fetch;
  onBatchProgress?: (progress: HistoricalBackfillBatchProgress) => void;
}): Promise<HistoricalBackfillRunResult> {
  const mode = params.mode || 'conservative';
  const batchSize = Math.max(1, Math.min(25, params.batchSize ?? 8));
  const maxBatches = params.maxBatches ?? Number.POSITIVE_INFINITY;

  let workingStory: ImportedStoryRecord = JSON.parse(JSON.stringify(params.story));
  const turnGroups = extractEligibleTurnGroups(workingStory, params.ctx);
  const allEligibleIds = turnGroups.flatMap((g) => g.messageIds);

  let workingMemory: StoryMemoryState = workingStory.storyMemory
    ? (JSON.parse(JSON.stringify(workingStory.storyMemory)) as StoryMemoryState)
    : createEmptyStoryMemoryState(workingStory.updatedAt || Date.now());

  // Always save a non-destructive pre-backfill snapshot on first migration run
  workingMemory = createPreBackfillBackup(workingMemory);

  const processedSet = new Set<string>(
    params.forceRescan ? [] : workingMemory.historicalBackfill?.processedMessageIds || []
  );

  // Seed protagonist profile identity once if present
  const protagonistName = getProtagonistDisplayName(params.ctx);
  if (
    params.ctx.playerCharacterProfile?.name?.trim() &&
    !workingMemory.facts.some((f) => f.sourceTurnIds.includes('profile_seed'))
  ) {
    const attrSummaryParts = Object.entries(params.ctx.playerCharacterProfile.attributes || {})
      .slice(0, 6)
      .map(([k, v]) => `${k}: ${v}`)
      .filter(Boolean);
    workingMemory.facts.push({
      id: `fact_seed_profile_${Date.now()}`,
      category: 'settled_fact',
      summary: `${protagonistName}'s established identity${
        attrSummaryParts.length > 0 ? ` (${attrSummaryParts.join(', ')})` : ''
      }.`,
      subjects: [protagonistName],
      knownBy: [protagonistName],
      doNotRequestion: true,
      confidence: 'confirmed',
      chronologicalOrder: 0,
      sourceTurnIds: ['profile_seed'],
      sourceMessageIds: [],
      createdAt: workingStory.updatedAt || Date.now(),
      updatedAt: Date.now(),
    });
  }

  const lastEligibleTurnIndex =
    turnGroups.length > 0 ? turnGroups[turnGroups.length - 1].turnIndex : -1;
  const fallbackYear = params.activeBook?.storyTimeline?.currentStoryYear;
  const rawBookDate = params.activeBook?.storyTimeline?.currentStoryDate;
  const bookCurrentDateCanonical = rawBookDate
    ? extractCanonicalCalendarDateFromText(rawBookDate, fallbackYear) || rawBookDate
    : undefined;

  // Pre-compute deterministic turn-by-turn historical date contexts across ALL turn groups
  // so resumable batch processing preserves exact running date context without ever stamping
  // today's date onto earlier undated turns.
  const histContextByTurnIndex = new Map<
    number,
    ReturnType<typeof resolveHistoricalTurnDateContext>
  >();
  let runningHistDate: string | undefined;
  let runningHistTime: InBookTimeOfDay | undefined;
  for (const grp of turnGroups) {
    const isLatestTurn = grp.turnIndex === lastEligibleTurnIndex;
    const ctxForTurn = resolveHistoricalTurnDateContext({
      turnText: grp.turnText,
      playerAction: grp.playerAction,
      previousTurnDate: runningHistDate,
      previousTurnTime: runningHistTime,
      fallbackYear,
      currentStoryDate: bookCurrentDateCanonical,
      isLatestTurn,
    });
    histContextByTurnIndex.set(grp.turnIndex, ctxForTurn);
    if (ctxForTurn.nextRunningDate) runningHistDate = ctxForTurn.nextRunningDate;
    if (ctxForTurn.nextRunningTime) runningHistTime = ctxForTurn.nextRunningTime;
  }

  let pendingTurns = turnGroups.filter(
    (g) => g.messageIds.length > 0 && !g.messageIds.every((id) => processedSet.has(id))
  );

  let batchesProcessed = 0;
  let turnsProcessedInRun = 0;
  let updatesAppliedInRun = 0;
  let usedAi = false;
  let fallbackNotice: string | undefined;

  while (pendingTurns.length > 0 && batchesProcessed < maxBatches) {
    const batch = pendingTurns.slice(0, batchSize);
    batchesProcessed++;

    let aiResults = new Map<number, AiExtractedTurnResult>();
    if (mode === 'ai_assisted') {
      const aiOutcome = await extractBatchWithAiProvider({
        batch,
        story: workingStory,
        ctx: params.ctx,
        aiConfig: params.aiConfig,
        fetchImpl: params.fetchImpl,
      });
      aiResults = aiOutcome.resultsByTurnIndex;
      if (aiOutcome.usedAi) usedAi = true;
      if (aiOutcome.fallbackReason && !fallbackNotice) {
        fallbackNotice = aiOutcome.fallbackReason;
      }
    }

    let batchUpdatesApplied = 0;
    for (const group of batch) {
      const aiForTurn = aiResults.get(group.turnIndex);
      const explicitLocHint = aiForTurn?.locationName || group.locationHint;
      const isLatestTurn = group.turnIndex === lastEligibleTurnIndex;
      const histDateCtx = histContextByTurnIndex.get(group.turnIndex) || {
        temporalConfidence: 'unknown' as TemporalConfidence,
      };

      const turnCharacters = group.speakerNames
        .filter((name) => normalizeAssetSlug(name) !== normalizeAssetSlug(protagonistName))
        .map((name) => ({
          characterId: normalizeAssetSlug(name),
          characterName: name,
          expression: 'neutral',
          position: 'right' as const,
          isSpeaking: true,
        }));

      const syntheticTurn: StoryTurn = {
        backgroundId:
          normalizeAssetSlug(explicitLocHint || '') ||
          workingStory.continuationPoint?.backgroundId ||
          'unknown',
        ...(explicitLocHint ? { locationName: explicitLocHint } : {}),
        ...(aiForTurn?.locationTransition && explicitLocHint
          ? {
              sceneUpdate: {
                transition: true,
                location: explicitLocHint,
                reason: 'physical_arrival',
              },
            }
          : {}),
        characters: turnCharacters,
        speaker: group.speakerNames[0] || '',
        dialogue: group.turnText,
      };

      const witnesses = collectWitnessesFromTurn(syntheticTurn, params.ctx);
      const turnScopedTimeline: StoryTimelineSnapshot = {
        ...(histDateCtx.inBookDate ? { currentStoryDate: histDateCtx.inBookDate } : {}),
        ...(histDateCtx.inBookTimeOfDay
          ? { currentTimeOfDay: histDateCtx.inBookTimeOfDay }
          : {}),
        ...(typeof fallbackYear === 'number' ? { currentStoryYear: fallbackYear } : {}),
        ...(params.activeBook?.storyTimeline?.currentYearLabel
          ? { currentYearLabel: params.activeBook.storyTimeline.currentYearLabel }
          : {}),
        ...(params.activeBook?.currentChapter
          ? { chapterLabel: params.activeBook.currentChapter }
          : {}),
        updatedAt: group.timestamp,
      };

      const deterministicUpdates = detectConservativeMemoryUpdatesFromBeat({
        playerAction: group.playerAction,
        turnText: group.turnText,
        witnesses,
        ctx: params.ctx,
        markUncertainAsNeedsReview: true,
        locationHint: explicitLocHint,
        existingMemory: workingMemory,
        timelineSnapshot: turnScopedTimeline,
        chapterLabel: params.activeBook?.currentChapter,
        skipCurrentDateFallback: !isLatestTurn,
        historicalDateContext: {
          inBookDate: histDateCtx.inBookDate,
          inBookTimeOfDay: histDateCtx.inBookTimeOfDay,
          temporalConfidence: histDateCtx.temporalConfidence,
        },
      });

      const aiMem = aiForTurn?.memoryUpdates;
      // Guardrail: never allow AI batch extractor to hallucinate today's date onto an undated historical turn
      const sanitizedAiEvents = (aiMem?.events || []).map((ev) => {
        if (
          !isLatestTurn &&
          histDateCtx.temporalConfidence === 'unknown' &&
          ev.inBookDate &&
          bookCurrentDateCanonical &&
          (extractCanonicalCalendarDateFromText(ev.inBookDate, fallbackYear) || ev.inBookDate) ===
            bookCurrentDateCanonical
        ) {
          return {
            ...ev,
            inBookDate: undefined,
            temporalConfidence: 'unknown' as TemporalConfidence,
          };
        }
        return ev;
      });

      const mergedPayload: TurnMemoryUpdatePayload = aiMem
        ? {
            agreements:
              aiMem.agreements && aiMem.agreements.length > 0
                ? aiMem.agreements
                : deterministicUpdates.agreements,
            facts: [
              ...(aiMem.facts || []),
              ...(deterministicUpdates.facts || []),
            ],
            events: [
              ...sanitizedAiEvents,
              ...(deterministicUpdates.events || []),
            ],
            characterKnowledge: [
              ...(aiMem.characterKnowledge || []),
              ...(deterministicUpdates.characterKnowledge || []),
            ],
            relationships: [
              ...(aiMem.relationships || []),
              ...(deterministicUpdates.relationships || []),
            ],
          }
        : deterministicUpdates;

      const hasUpdates = Boolean(
        mergedPayload.agreements?.length ||
          mergedPayload.facts?.length ||
          mergedPayload.events?.length ||
          mergedPayload.characterKnowledge?.length ||
          mergedPayload.relationships?.length ||
          syntheticTurn.sceneUpdate?.transition
      );

      if (hasUpdates) {
        const merged = mergeTurnMemoryUpdates({
          existingMemory: workingMemory,
          memoryUpdates: mergedPayload,
          turn: syntheticTurn,
          turnId: group.turnId,
          messageIds: group.messageIds,
          playerAction: group.playerAction,
          ctx: params.ctx,
          timestamp: group.timestamp,
          forceNeedsReview: true,
          chronologicalOrder: group.turnIndex + 1,
          sourceTurnIndex: group.turnIndex,
          extractedFromLegacy: true,
          locationHint: explicitLocHint,
          activeBook: params.activeBook,
          timelineSnapshot: turnScopedTimeline,
          isHistoricalTurn: !isLatestTurn,
          temporalConfidenceOverride: histDateCtx.temporalConfidence,
        });
        workingMemory = merged.nextMemory;
        batchUpdatesApplied += merged.updatesAppliedCount;
      }

      for (const id of group.messageIds) {
        processedSet.add(id);
      }
      turnsProcessedInRun++;
    }

    updatesAppliedInRun += batchUpdatesApplied;
    pendingTurns = turnGroups.filter(
      (g) => g.messageIds.length > 0 && !g.messageIds.every((id) => processedSet.has(id))
    );

    const statusAfterBatch: HistoricalMemoryBackfillStatus =
      pendingTurns.length === 0 ? 'completed' : 'in_progress';

    const needsReviewTotal =
      workingMemory.agreements.filter((a) => a.needsReview).length +
      workingMemory.facts.filter((f) => f.needsReview).length +
      workingMemory.events.filter((e) => e.needsReview).length +
      workingMemory.relationships.filter((r) => r.needsReview).length;

    const lastCompletedGroup = batch[batch.length - 1];
    workingMemory.historicalBackfill = {
      status: statusAfterBatch,
      mode,
      totalEligibleMessages: allEligibleIds.length,
      totalTurnGroups: turnGroups.length,
      processedMessageIds: Array.from(processedSet),
      lastProcessedIndex: lastCompletedGroup ? lastCompletedGroup.turnIndex : -1,
      batchSize,
      recoveredCount: (workingMemory.historicalBackfill?.recoveredCount || 0) + batchUpdatesApplied,
      needsReviewCount: needsReviewTotal,
      lastBatchAt: Date.now(),
      ...(statusAfterBatch === 'completed' ? { completedAt: Date.now() } : {}),
      ...(workingMemory.historicalBackfill?.preBackfillSnapshotSavedAt
        ? { preBackfillSnapshotSavedAt: workingMemory.historicalBackfill.preBackfillSnapshotSavedAt }
        : {}),
    };
    workingMemory.updatedAt = Date.now();
    syncCompletedActivitiesIndex(workingMemory);
    workingMemory.timelineSnapshot = resolveAuthoritativeStoryTimeline({
      book: params.activeBook,
      story: workingStory,
      storyMemory: workingMemory,
    });
    workingMemory.chronologyVersion = 2;
    workingMemory.temporalVersion = 3;

    // Non-destructive update: ONLY `storyMemory` changes; `parsedMessages`, `continuationPoint`,
    // Story Bible, Game Bible, and character profiles remain byte-for-byte untouched!
    workingStory = {
      ...workingStory,
      storyMemory: workingMemory,
      updatedAt: Date.now(),
    };

    if (params.repository) {
      await params.repository.saveImportedStory(workingStory);
    }

    params.onBatchProgress?.({
      batchNumber: batchesProcessed,
      processedMessageCount: processedSet.size,
      totalEligibleMessages: allEligibleIds.length,
      processedTurnCount: turnGroups.length - pendingTurns.length,
      totalTurnGroups: turnGroups.length,
      newlyAddedCount: batchUpdatesApplied,
      status: statusAfterBatch,
    });
  }

  // Edge case: story has zero messages
  if (batchesProcessed === 0 && pendingTurns.length === 0) {
    workingMemory.historicalBackfill = {
      ...(workingMemory.historicalBackfill || {
        status: 'completed',
        totalEligibleMessages: allEligibleIds.length,
        totalTurnGroups: turnGroups.length,
        processedMessageIds: allEligibleIds,
        lastProcessedIndex: turnGroups.length - 1,
        batchSize,
        recoveredCount: 0,
        needsReviewCount: 0,
      }),
      status: 'completed',
      mode,
      totalEligibleMessages: allEligibleIds.length,
      totalTurnGroups: turnGroups.length,
      processedMessageIds: Array.from(new Set([...processedSet, ...allEligibleIds])),
      completedAt: Date.now(),
      lastBatchAt: Date.now(),
    };
    syncCompletedActivitiesIndex(workingMemory);
    workingMemory.timelineSnapshot = resolveAuthoritativeStoryTimeline({
      book: params.activeBook,
      story: workingStory,
      storyMemory: workingMemory,
    });
    workingMemory.chronologyVersion = 2;
    workingMemory.temporalVersion = 3;
    workingStory = {
      ...workingStory,
      storyMemory: workingMemory,
      updatedAt: Date.now(),
    };
    if (params.repository) {
      await params.repository.saveImportedStory(workingStory);
    }
  }

  return {
    updatedStory: workingStory,
    batchesProcessed,
    turnsProcessedInRun,
    updatesAppliedInRun,
    audit: auditStoryHistoricalMemory(workingStory, params.ctx),
    usedAi,
    ...(fallbackNotice ? { fallbackNotice } : {}),
  };
}

/**
 * Helper to confirm or manually edit a recovered memory record while marking `manualOverride: true`
 * so subsequent automatic turns or backfills never overwrite user-verified canon.
 */
export function confirmMemoryRecordInState(
  memory: StoryMemoryState,
  section: 'agreement' | 'fact' | 'event' | 'relationship',
  id: string,
  editedSummary?: string
): StoryMemoryState {
  const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
  const now = Date.now();
  const apply = (item: any) => {
    if (!item) return;
    if (editedSummary !== undefined && editedSummary.trim()) {
      item.summary = editedSummary.trim();
    }
    item.confidence = 'confirmed';
    item.needsReview = false;
    item.manualOverride = true;
    item.updatedAt = now;
  };
  if (section === 'agreement') apply(next.agreements.find((a) => a.id === id));
  else if (section === 'fact') apply(next.facts.find((f) => f.id === id));
  else if (section === 'event') apply(next.events.find((e) => e.id === id));
  else if (section === 'relationship') apply(next.relationships.find((r) => r.id === id));
  next.updatedAt = now;
  return next;
}
