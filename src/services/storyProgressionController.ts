import {
  AiDirectionConfig,
  AiProviderConfig,
  BackgroundAsset,
  BookCanonConfig,
  BookCanonDeviation,
  BookRecord,
  CanonCollection,
  CanonValidationReport,
  CharacterAsset,
  GenerationFailureInfo,
  ImportedMessage,
  ImportedStoryRecord,
  LiveGenerationTelemetry,
  SceneCharacterPlacement,
  SceneConfig,
  StoryBeatSegment,
  StoryChoice,
  StoryTurn,
} from '../types/vn';
import { AiOrchestrator, GenerateStoryBeatParams } from './aiOrchestrator';
import {
  detectMissingAssetsForTurn,
  syncPendingAssetsRegistry,
} from './assetMatcher';
import { DeepSeekParser } from './deepseekParser';
import {
  inferFailureState,
  isLikelyNetworkError,
  redactSensitiveDetails,
  resolveTimeoutConfig,
  StoryGenerationError,
} from './streamReliability';
import { IAssetRepository } from './storage/assetRepository';
import {
  getUsableStoryBibleText,
  shouldInjectStoryBibleIntoPrompt,
} from './storyBiblePolicy';
import {
  ensureStoryMemoryInitialized,
  mergeTurnMemoryUpdates,
  retrieveRelevantMemoryForPrompt,
} from './storyMemoryService';
import {
  CanonRetrievalResult,
  getDefaultCanonCollections,
  loadCanonCollections,
  resolveBookCanonConfig,
  retrieveRelevantCanonForPrompt,
} from './canonKnowledgeService';
import { validateTurnAgainstCanon } from './canonValidationService';
import { findAuthoritativeSceneForPlay } from './scenePersistenceService';
import { areLocationsEquivalent } from './sceneTransitionService';

export type StoryGenerationPhase =
  | 'idle'
  | 'generating'
  | 'parsing'
  | 'saving'
  | 'ready'
  | 'error';

export interface HistoryBeat {
  id?: string;
  role?: 'user' | 'assistant';
  turnId?: string;
  speaker: string;
  dialogue: string;
  narration?: string;
}

const INVALID_SPEAKERS = new Set([
  'assistant',
  'user',
  'system',
  'model',
  'deepseek',
  'deepseek-chat',
  'deepseek-reasoner',
  'bot',
  'ai',
]);

function normalizeComparableText(text?: string): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Converts persisted ImportedMessage records into compact AI context history beats,
 * preserving pure narration turns, roles, and turn IDs cleanly without fabricating dialogue.
 */
export function buildHistoryFromMessages(
  messages?: ImportedMessage[],
  limit: number = 40
): HistoryBeat[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    return [];
  }

  return messages.slice(-limit).map((m) => {
    const cleanNarrative = m.narrative ? DeepSeekParser.cleanProse(m.narrative).trim() : '';
    const cleanContent = m.content ? DeepSeekParser.cleanProse(m.content).trim() : '';
    const inferredRole: 'user' | 'assistant' = m.role === 'user' ? 'user' : 'assistant';

    if (m.classification === 'narration') {
      return {
        id: m.id,
        role: inferredRole,
        ...(m.turnId ? { turnId: m.turnId } : {}),
        speaker: '',
        dialogue: '',
        narration: cleanNarrative || cleanContent,
      };
    }

    const deduped = DeepSeekParser.deduplicateNarrativeAndDialogue(
      cleanNarrative || undefined,
      cleanContent
    );

    return {
      id: m.id,
      role: inferredRole,
      ...(m.turnId ? { turnId: m.turnId } : {}),
      speaker: deduped.dialogue ? m.speaker || '' : '',
      dialogue: deduped.dialogue,
      ...(deduped.narration ? { narration: deduped.narration } : {}),
    };
  });
}

const AUTO_ROLLING_HEADER = '[ESTABLISHED CONVERSATION FACTS & EARLIER EVENTS]';

/**
 * Summarizes older messages that fell outside the active turn window so critical Q&A
 * (names, answers, revelations, player decisions) are never forgotten by DeepSeek.
 */
export function buildRollingContinuitySummary(
  messages?: ImportedMessage[],
  activeWindowSize: number = 32,
  existingRollingSummary?: string
): string | undefined {
  if (!Array.isArray(messages) || messages.length <= activeWindowSize) {
    const existing = existingRollingSummary?.trim();
    return existing || undefined;
  }

  const olderMessages = messages.slice(0, messages.length - activeWindowSize);
  const manualPrefix = existingRollingSummary
    ? existingRollingSummary.split(AUTO_ROLLING_HEADER)[0].trim()
    : '';

  const factLines: string[] = [];
  const seenFacts = new Set<string>();
  const addFact = (line: string) => {
    const clean = normalizeComparableText(line);
    if (!clean || seenFacts.has(clean)) return;
    seenFacts.add(clean);
    factLines.push(`- ${clean}`);
  };

  for (let i = 0; i < olderMessages.length; i++) {
    const msg = olderMessages[i];
    const cleanContent = DeepSeekParser.cleanProse(msg.content || '').trim();
    const cleanNarrative = msg.narrative ? DeepSeekParser.cleanProse(msg.narrative).trim() : '';
    const text = cleanContent || cleanNarrative;
    if (!text) continue;

    // Pair direct questions with the immediate next answer so Q&A (e.g. names/facts) persists
    const nextMsg = olderMessages[i + 1];
    if (text.includes('?') && nextMsg) {
      const nextText = DeepSeekParser.cleanProse(nextMsg.content || nextMsg.narrative || '').trim();
      if (nextText) {
        const qSpeaker = msg.speaker || (msg.role === 'user' ? 'Player' : 'Narrator');
        const aSpeaker = nextMsg.speaker || (nextMsg.role === 'user' ? 'Player' : 'Narrator');
        addFact(`${qSpeaker} asked "${text.slice(0, 140)}" -> ${aSpeaker} answered "${nextText.slice(0, 160)}"`);
        continue;
      }
    }

    if (msg.role === 'user' || msg.speaker === 'Player') {
      addFact(`Player action: "${text.slice(0, 160)}"`);
    } else if (cleanContent) {
      const spk = msg.speaker && msg.speaker !== 'Narrator' ? `${msg.speaker}: ` : '';
      addFact(`${spk}${cleanContent.slice(0, 160)}`);
    } else if (cleanNarrative) {
      addFact(`Event: ${cleanNarrative.slice(0, 140)}`);
    }
  }

  // Keep high-signal facts (deals, promises, revelations, Q&A) first, then fill budget with most recent lines
  const isHighSignalFact = (line: string) =>
    /asked\s+"|answered\s+"|\b(?:deal|agree|agreed|promise|swear|vow|pact|bargain|secret|reveal|confess|my name is|obligat|betray)\b/i.test(
      line
    );

  const highSignalIndices = new Set<number>();
  for (let i = 0; i < factLines.length; i++) {
    if (isHighSignalFact(factLines[i])) {
      highSignalIndices.add(i);
    }
  }

  const chosenIndices = new Set<number>();
  let charBudget = 2200;

  // First reserve high-signal milestones (newest-first up to ~1200 chars)
  let highSignalBudget = 1200;
  for (let i = factLines.length - 1; i >= 0; i--) {
    if (!highSignalIndices.has(i)) continue;
    const cost = factLines[i].length + 1;
    if (highSignalBudget - cost < 0 && chosenIndices.size > 0) continue;
    chosenIndices.add(i);
    highSignalBudget -= cost;
    charBudget -= cost;
  }

  // Fill remaining budget chronologically from most recent earlier turns
  for (let i = factLines.length - 1; i >= 0; i--) {
    if (chosenIndices.has(i)) continue;
    const cost = factLines[i].length + 1;
    if (chosenIndices.size > 0 && charBudget - cost < 0) {
      break;
    }
    chosenIndices.add(i);
    charBudget -= cost;
  }

  const selectedFacts = factLines.filter((_, idx) => chosenIndices.has(idx));

  const autoBlock =
    selectedFacts.length > 0
      ? `${AUTO_ROLLING_HEADER}\n${selectedFacts.join('\n')}`
      : '';

  const combined = [manualPrefix, autoBlock].filter(Boolean).join('\n\n').trim();
  return combined || undefined;
}

/**
 * Restores a StoryTurn and compact HistoryBeat[] from a persisted ImportedStoryRecord
 * without inventing dialogue, speakers, or choices for narrative-only turns.
 */
export function restoreTurnStateFromStory(
  story: ImportedStoryRecord,
  backgrounds: BackgroundAsset[]
): {
  turn: StoryTurn;
  history: HistoryBeat[];
  repairedStory: ImportedStoryRecord;
  wasRepaired: boolean;
} {
  const { repairedStory, wasRepaired } = DeepSeekParser.sanitizeStoryRecord(story);
  const cp = repairedStory.continuationPoint;

  const restoredSegments: StoryBeatSegment[] | undefined =
    Array.isArray(cp.segments) && cp.segments.length > 0
      ? cp.segments.map((seg, idx) => {
          const cleanText = seg.text ? DeepSeekParser.cleanProse(seg.text).trim() : '';
          const cleanNar = seg.narration ? DeepSeekParser.cleanProse(seg.narration).trim() : undefined;
          const dedupedSeg = DeepSeekParser.deduplicateNarrativeAndDialogue(cleanNar, cleanText);
          return {
            ...seg,
            id: seg.id || `seg_${idx}`,
            speaker:
              dedupedSeg.dialogue &&
              seg.speaker &&
              !INVALID_SPEAKERS.has(seg.speaker.toLowerCase().trim())
                ? seg.speaker
                : '',
            text: dedupedSeg.dialogue,
            narration: dedupedSeg.narration,
          };
        })
      : undefined;

  const rawCpDialogue = cp.lastDialogue ? DeepSeekParser.cleanProse(cp.lastDialogue).trim() : '';
  const { cleanDialogue: finalDialogue, choices: extractedChoices } = rawCpDialogue
    ? DeepSeekParser.extractChoices(rawCpDialogue)
    : { cleanDialogue: '', choices: [] };
  const cleanNarration = cp.narration ? DeepSeekParser.cleanProse(cp.narration).trim() : undefined;
  const dedupedTop = DeepSeekParser.deduplicateNarrativeAndDialogue(
    cleanNarration,
    finalDialogue || rawCpDialogue || ''
  );

  const segmentsHaveAnySpeech = Boolean(
    restoredSegments && restoredSegments.some((seg) => seg.text && seg.text.trim().length > 0)
  );
  const isNarrationOnlyCp =
    !dedupedTop.dialogue &&
    !segmentsHaveAnySpeech &&
    Boolean(dedupedTop.narration || (restoredSegments && restoredSegments.some((s) => s.narration)));

  const dialogue = restoredSegments
    ? restoredSegments[0].text
    : isNarrationOnlyCp
    ? ''
    : dedupedTop.dialogue;

  let speaker = restoredSegments
    ? restoredSegments[0].speaker
    : cp.lastSpeaker || (isNarrationOnlyCp ? '' : 'Narrator');

  if (dialogue && (!speaker || INVALID_SPEAKERS.has(speaker.toLowerCase().trim()))) {
    const det = DeepSeekParser.determineSpeaker(
      undefined,
      'assistant',
      dialogue,
      repairedStory.detectedCharacters || []
    );
    speaker = det.speaker;
  }

  // Respect explicit choices arrays (including `[]` on narrative-only or free-flow turns)
  const choices: StoryChoice[] = Array.isArray(cp.choices)
    ? cp.choices
    : extractedChoices.length > 0
    ? extractedChoices
    : [];

  const hasExplicitOrClearedLocation =
    cp.backgroundId !== undefined || Boolean(cp.locationName);
  const resolvedBgId = hasExplicitOrClearedLocation
    ? cp.backgroundId || ''
    : backgrounds[0]?.id || '';

  const turn: StoryTurn = {
    sceneId: cp.sceneId,
    backgroundId: resolvedBgId,
    lighting: cp.lighting,
    locationName: cp.locationName,
    locationDescription: cp.locationDescription,
    ...(cp.sceneUpdate ? { sceneUpdate: cp.sceneUpdate } : {}),
    ...(cp.manualLocationOverride ? { manualLocationOverride: true } : {}),
    characters: cp.characters || [],
    speaker: dialogue ? speaker : '',
    dialogue,
    narration: restoredSegments ? restoredSegments[0].narration : dedupedTop.narration,
    protagonistExpression:
      (restoredSegments && restoredSegments[0]?.protagonistExpression) || cp.protagonistExpression,
    ...((restoredSegments && restoredSegments[0]?.protagonistEmotion) || (cp as any).protagonistEmotion
      ? {
          protagonistEmotion:
            (restoredSegments && restoredSegments[0]?.protagonistEmotion) ||
            (cp as any).protagonistEmotion,
        }
      : {}),
    segments: restoredSegments && restoredSegments.length > 1 ? restoredSegments : undefined,
    choices,
    isDecisionPoint: choices.length > 0,
    ...(cp.turnId ? { turnId: cp.turnId } : {}),
    ...(cp.lastRequestId ? { requestId: cp.lastRequestId } : {}),
    ...(cp.lastPlayerActionId ? { playerActionId: cp.lastPlayerActionId } : {}),
    ...(cp.lastProviderResponseId ? { providerResponseId: cp.lastProviderResponseId } : {}),
  };

  return {
    turn,
    history: buildHistoryFromMessages(repairedStory.parsedMessages, 40),
    repairedStory,
    wasRepaired,
  };
}

/**
 * Validates all 5 AI response scenarios:
 * (A) Narrative only (dialogue: [], choices: [])
 * (B) Dialogue only (narrative empty)
 * (C) Narrative + dialogue
 * (D) Narrative + dialogue + choices
 * (E) Rejects completely empty/unusable turns without falling back to placeholder prose
 */
export function validateGeneratedTurn(turn: StoryTurn): StoryTurn {
  if (!turn || typeof turn !== 'object') {
    throw new Error('AI response was empty or invalid.');
  }

  const normalizedSegments =
    Array.isArray(turn.segments) && turn.segments.length > 0
      ? turn.segments.map((seg, idx) => {
          const dedupedSeg = DeepSeekParser.deduplicateNarrativeAndDialogue(
            seg.narration ? seg.narration.trim() : undefined,
            seg.text ? seg.text.trim() : ''
          );
          return {
            ...seg,
            id: seg.id || `seg_${idx}`,
            speaker: dedupedSeg.dialogue && seg.speaker ? seg.speaker.trim() : '',
            text: dedupedSeg.dialogue,
            narration: dedupedSeg.narration,
          };
        })
      : undefined;

  const dedupedTop = DeepSeekParser.deduplicateNarrativeAndDialogue(
    turn.narration ? turn.narration.trim() : undefined,
    turn.dialogue ? turn.dialogue.trim() : ''
  );
  const cleanNarration = dedupedTop.narration;
  const cleanDialogue = dedupedTop.dialogue;

  const hasTopNarrative = Boolean(cleanNarration && cleanNarration.length > 0);
  const hasSegmentNarrative = Boolean(
    normalizedSegments && normalizedSegments.some((s) => Boolean(s.narration && s.narration.length > 0))
  );
  const hasTopDialogue = Boolean(cleanDialogue && cleanDialogue.length > 0);
  const hasSegmentDialogue = Boolean(
    normalizedSegments && normalizedSegments.some((s) => Boolean(s.text && s.text.length > 0))
  );

  if (!hasTopNarrative && !hasSegmentNarrative && !hasTopDialogue && !hasSegmentDialogue) {
    throw new Error('AI response contained neither narrative nor dialogue prose.');
  }

  const normalizedChoices = Array.isArray(turn.choices) ? turn.choices : [];
  const effectiveFirstDialogue = normalizedSegments ? normalizedSegments[0].text : cleanDialogue;
  const effectiveFirstSpeaker = effectiveFirstDialogue
    ? (normalizedSegments ? normalizedSegments[0].speaker : turn.speaker) || turn.speaker || 'Speaker'
    : '';

  return {
    ...turn,
    narration: normalizedSegments ? normalizedSegments[0].narration : cleanNarration,
    dialogue: effectiveFirstDialogue,
    speaker: effectiveFirstSpeaker,
    protagonistExpression:
      (normalizedSegments && normalizedSegments[0]?.protagonistExpression) ||
      turn.protagonistExpression,
    ...((normalizedSegments && normalizedSegments[0]?.protagonistEmotion) || turn.protagonistEmotion
      ? {
          protagonistEmotion:
            (normalizedSegments && normalizedSegments[0]?.protagonistEmotion) ||
            turn.protagonistEmotion,
        }
      : {}),
    segments:
      normalizedSegments && normalizedSegments.length > 1 ? normalizedSegments : undefined,
    choices: normalizedChoices,
    isDecisionPoint: normalizedChoices.length > 0,
  };
}

export function buildTurnHistoryBeats(
  turn: StoryTurn,
  timestamp: number,
  turnIdOverride?: string
): HistoryBeat[] {
  const turnBeats =
    turn.segments && turn.segments.length > 0
      ? turn.segments
      : [
          {
            id: 'seg_0',
            speaker: turn.speaker,
            text: turn.dialogue,
            narration: turn.narration,
          },
        ];
  const resolvedTurnId = turnIdOverride || turn.turnId;

  return turnBeats.map((seg, sIdx) => ({
    id: `hist_${timestamp}_${sIdx}`,
    role: 'assistant' as const,
    ...(resolvedTurnId ? { turnId: resolvedTurnId } : {}),
    speaker: seg.text && seg.text.trim() ? seg.speaker || 'Speaker' : '',
    dialogue: seg.text || '',
    ...(seg.narration ? { narration: seg.narration } : {}),
  }));
}

export function buildPendingHistoryWithPlayerAction(
  currentTurn: StoryTurn,
  history: HistoryBeat[],
  actionText: string,
  playerActionId?: string
): HistoryBeat[] {
  const currentTurnBeats: HistoryBeat[] =
    currentTurn.segments && currentTurn.segments.length > 0
      ? currentTurn.segments.map((seg) => ({
          role: 'assistant' as const,
          ...(currentTurn.turnId ? { turnId: currentTurn.turnId } : {}),
          speaker: seg.speaker,
          dialogue: seg.text,
          narration: seg.narration,
        }))
      : [
          {
            role: 'assistant' as const,
            ...(currentTurn.turnId ? { turnId: currentTurn.turnId } : {}),
            speaker: currentTurn.speaker,
            dialogue: currentTurn.dialogue,
            narration: currentTurn.narration,
          },
        ];

  const hasNonEmptyCurrentTurn = currentTurnBeats.some(
    (b) => normalizeComparableText(b.dialogue) || normalizeComparableText(b.narration)
  );

  const hasMatchingTurnId = Boolean(
    currentTurn.turnId && history.some((h) => h.turnId && h.turnId === currentTurn.turnId)
  );

  const tailSlice = history.slice(-currentTurnBeats.length);
  const matchesAllTailBeats =
    tailSlice.length === currentTurnBeats.length &&
    tailSlice.every(
      (h, idx) =>
        normalizeComparableText(h.dialogue) === normalizeComparableText(currentTurnBeats[idx].dialogue) &&
        normalizeComparableText(h.narration) === normalizeComparableText(currentTurnBeats[idx].narration)
    );

  const lastRecorded = history[history.length - 1];
  const lastCurrentBeat = currentTurnBeats[currentTurnBeats.length - 1];
  const matchesLastBeat = Boolean(
    lastRecorded &&
      lastCurrentBeat &&
      normalizeComparableText(lastRecorded.dialogue) === normalizeComparableText(lastCurrentBeat.dialogue) &&
      normalizeComparableText(lastRecorded.narration) === normalizeComparableText(lastCurrentBeat.narration)
  );

  const currentAlreadyInHistory =
    !hasNonEmptyCurrentTurn || hasMatchingTurnId || matchesAllTailBeats || matchesLastBeat;

  const trimmedActionNorm = normalizeComparableText(actionText);
  const baseWithCurrent = [
    ...history,
    ...(currentAlreadyInHistory ? [] : currentTurnBeats),
  ];

  const lastBase = baseWithCurrent[baseWithCurrent.length - 1];
  const playerAlreadyPendingAtTail = Boolean(
    lastBase &&
      (lastBase.role === 'user' || lastBase.speaker === 'Player') &&
      ((playerActionId && lastBase.id === playerActionId) ||
        normalizeComparableText(lastBase.dialogue) === trimmedActionNorm)
  );

  const playerBeat: HistoryBeat = {
    ...(playerActionId ? { id: playerActionId } : {}),
    role: 'user',
    speaker: 'Player',
    dialogue: actionText,
  };

  return playerAlreadyPendingAtTail
    ? baseWithCurrent
    : [...baseWithCurrent, playerBeat];
}

export interface ExecuteStoryProgressionParams {
  requestId: string;
  playerActionId?: string;
  isRetry?: boolean;
  isRequestActive: () => boolean;
  actionText: string;
  aiDirection?: AiDirectionConfig | null;
  currentTurn: StoryTurn;
  history: HistoryBeat[];
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  savedScenes?: SceneConfig[];
  authoritativeScene?: SceneConfig | null;
  activeStory?: ImportedStoryRecord | null;
  activeBook?: BookRecord | null;
  stagedCharacters: SceneCharacterPlacement[];
  effectiveBackgroundId: string;
  aiConfig: AiProviderConfig;
  playerCharacterProfile?: any;
  repository: Pick<IAssetRepository, 'saveImportedStory' | 'saveBook'>;
  generateTurn?: (params: GenerateStoryBeatParams) => Promise<StoryTurn>;
  onPhaseChange?: (phase: StoryGenerationPhase) => void;
  onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
  onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
  fetchImpl?: typeof fetch;
  streamOverride?: boolean;
  canonCollectionsOverride?: CanonCollection[];
  autoCorrectCanonOverride?: boolean;
}

export interface PreparedStoryCommitContext {
  requestId: string;
  playerActionId?: string;
  isRetry: boolean;
  startedAt: number;
  turnTimestamp: number;
  turnId: string;
  providerResponseId?: string;
  actionText: string;
  currentTurn: StoryTurn;
  synchronousHistory: HistoryBeat[];
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  savedScenes?: SceneConfig[];
  authoritativeScene?: SceneConfig | null;
  activeStory?: ImportedStoryRecord | null;
  activeBook?: BookRecord | null;
  resolverCtx: {
    characters: CharacterAsset[];
    characterProfiles?: any[];
    detectedCharacters?: string[];
    playerCharacterProfile?: any;
  };
  ensuredMemoryResult: ReturnType<typeof ensureStoryMemoryInitialized>;
  memoryRetrieval: ReturnType<typeof retrieveRelevantMemoryForPrompt>;
  canonRetrieval: CanonRetrievalResult;
  resolvedCanonConfig: BookCanonConfig;
  pendingTurn: StoryTurn;
  resolvedProvider: 'deepseek' | 'gemini';
  resolvedModel: string;
  timeouts: ReturnType<typeof resolveTimeoutConfig>;
}

export type CommitStoryTurnResult =
  | { status: 'stale' }
  | {
      status: 'committed';
      nextTurn: StoryTurn;
      nextHistory: HistoryBeat[];
      updatedStory: ImportedStoryRecord | null;
      updatedBook: BookRecord | null;
      turnTimestamp: number;
    };

export type ExecuteStoryProgressionResult =
  | { status: 'stale' }
  | {
      status: 'duplicate_prevented';
      duplicateReason: string;
      nextTurn: StoryTurn;
      nextHistory: HistoryBeat[];
      updatedStory: ImportedStoryRecord | null;
      updatedBook: BookRecord | null;
      turnTimestamp: number;
    }
  | {
      status: 'canon_review_required';
      pendingTurn: StoryTurn;
      canonReport: CanonValidationReport;
      collectionId?: string;
      collectionName?: string;
      preparedCommit: PreparedStoryCommitContext;
    }
  | {
      status: 'committed';
      nextTurn: StoryTurn;
      nextHistory: HistoryBeat[];
      updatedStory: ImportedStoryRecord | null;
      updatedBook: BookRecord | null;
      turnTimestamp: number;
    };

function mergeDeviationsIntoCanonConfig(
  baseConfig: BookCanonConfig,
  additions?: BookCanonDeviation[],
  collectionId?: string
): BookCanonConfig {
  const existing = Array.isArray(baseConfig.deviations) ? [...baseConfig.deviations] : [];
  if (!additions || additions.length === 0) {
    return baseConfig;
  }
  for (const add of additions) {
    const idx = existing.findIndex(
      (d) =>
        d.entityName.trim().toLowerCase() === add.entityName.trim().toLowerCase() &&
        d.attributeKey.trim().toLowerCase() === add.attributeKey.trim().toLowerCase()
    );
    if (idx >= 0) {
      existing[idx] = add;
    } else {
      existing.push(add);
    }
  }
  return {
    ...baseConfig,
    enabled: baseConfig.enabled ?? true,
    ...(collectionId && !baseConfig.collectionId ? { collectionId } : {}),
    deviations: existing,
    updatedAt: Date.now(),
  };
}

/**
 * Commits a validated (and optionally user-reviewed for Canon) StoryTurn atomically to
 * Persistent Story Memory, continuationPoint, imported_stories, and books.
 */
export async function commitPreparedStoryTurn(
  prepared: PreparedStoryCommitContext,
  options: {
    resolvedTurn?: StoryTurn;
    addDeviations?: BookCanonDeviation[];
    canonCollectionId?: string;
    repository: Pick<IAssetRepository, 'saveImportedStory' | 'saveBook'>;
    onPhaseChange?: (phase: StoryGenerationPhase) => void;
    isRequestActive?: () => boolean;
  }
): Promise<CommitStoryTurnResult> {
  const {
    requestId,
    playerActionId,
    isRetry,
    startedAt,
    turnTimestamp,
    turnId,
    providerResponseId,
    actionText,
    currentTurn,
    synchronousHistory,
    backgrounds,
    characters,
    savedScenes,
    authoritativeScene,
    activeStory,
    activeBook,
    resolverCtx,
    ensuredMemoryResult,
    memoryRetrieval,
    canonRetrieval,
    resolvedCanonConfig,
    resolvedProvider,
    resolvedModel,
    timeouts,
  } = prepared;

  const isRequestActive = options.isRequestActive || (() => true);
  const emitPhase = (phase: StoryGenerationPhase) => {
    if (isRequestActive()) {
      options.onPhaseChange?.(phase);
    }
  };

  let nextTurn: StoryTurn = {
    ...(options.resolvedTurn || prepared.pendingTurn),
    turnId,
    requestId,
    ...(playerActionId ? { playerActionId } : {}),
    ...(providerResponseId ? { providerResponseId } : {}),
    ...((options.resolvedTurn || prepared.pendingTurn).diagnostics
      ? {
          diagnostics: {
            ...(options.resolvedTurn || prepared.pendingTurn).diagnostics!,
            requestId,
            ...(playerActionId ? { playerActionId } : {}),
            ...(providerResponseId ? { providerResponseId } : {}),
            isRetry,
            responseCommitted: true,
            duplicateDetected: false,
          },
        }
      : {}),
  };

  const assistantHistoryBeats = buildTurnHistoryBeats(nextTurn, turnTimestamp, turnId);
  const nextHistory = [...synchronousHistory, ...assistantHistoryBeats].slice(-48);

  const turnBeats =
    nextTurn.segments && nextTurn.segments.length > 0
      ? nextTurn.segments
      : [
          {
            id: 'seg_0',
            speaker: nextTurn.speaker,
            text: nextTurn.dialogue,
            narration: nextTurn.narration,
          },
        ];

  const baseCanonSettings =
    activeBook?.canonSettings || activeStory?.canonSettings || resolvedCanonConfig;
  const updatedCanonSettings =
    options.addDeviations && options.addDeviations.length > 0
      ? mergeDeviationsIntoCanonConfig(
          baseCanonSettings,
          options.addDeviations,
          options.canonCollectionId
        )
      : activeBook?.canonSettings || activeStory?.canonSettings;

  let updatedStory: ImportedStoryRecord | null = null;
  let updatedBook: BookRecord | null = null;

  if (activeStory) {
    const existingMessages = activeStory.parsedMessages || [];
    const existingIds = new Set(existingMessages.map((m) => m.id));

    const playerMsgId = playerActionId
      ? `msg_${playerActionId}_player`
      : `msg_${turnTimestamp}_${requestId}_player`;

    const newPlayerMessage: ImportedMessage = {
      id: playerMsgId,
      role: 'user',
      speaker: 'Player',
      content: actionText,
      classification: 'action',
      timestamp: turnTimestamp,
      requestId,
      ...(playerActionId ? { playerActionId } : {}),
      turnId,
    };

    const newAssistantMessages: ImportedMessage[] = turnBeats.map((seg, sIdx) => {
      const hasSpeech = Boolean(seg.text && seg.text.trim().length > 0);
      return {
        id: `msg_${turnId}_assistant_${sIdx}`,
        role: 'assistant',
        speaker: hasSpeech ? seg.speaker || 'Speaker' : 'Narrator',
        content: hasSpeech ? seg.text : seg.narration || '',
        ...(seg.narration ? { narrative: seg.narration } : {}),
        classification: hasSpeech ? 'dialogue' : 'narration',
        timestamp: turnTimestamp + 1 + sIdx,
        requestId,
        ...(playerActionId ? { playerActionId } : {}),
        turnId,
        ...(providerResponseId ? { providerResponseId } : {}),
      };
    });

    const messagesToAppend = [newPlayerMessage, ...newAssistantMessages].filter(
      (m) => !existingIds.has(m.id)
    );
    const nextParsedMessages = [...existingMessages, ...messagesToAppend];
    const updatedRollingSummary = buildRollingContinuitySummary(
      nextParsedMessages,
      32,
      activeStory.rollingSummary
    );

    const updatedMissing = detectMissingAssetsForTurn(
      nextTurn,
      backgrounds,
      characters,
      activeBook,
      activeStory
    );
    const nextPendingRegistry = syncPendingAssetsRegistry(
      activeBook?.pendingAssets || activeStory.pendingAssets,
      updatedMissing,
      backgrounds,
      characters
    );

    const appendBoundedId = (prev: string[] | undefined, nextId?: string): string[] | undefined => {
      if (!nextId) return prev;
      const base = prev || [];
      return base.includes(nextId) ? base : [...base, nextId].slice(-50);
    };

    const mergedMemoryResult = mergeTurnMemoryUpdates({
      existingMemory: ensuredMemoryResult.memory,
      memoryUpdates: nextTurn.memoryUpdates,
      turn: nextTurn,
      turnId,
      messageIds: messagesToAppend.map((m) => m.id),
      playerAction: actionText,
      ctx: resolverCtx,
      timestamp: turnTimestamp,
    });

    if (nextTurn.diagnostics) {
      nextTurn = {
        ...nextTurn,
        diagnostics: {
          ...nextTurn.diagnostics,
          retrievedMemoryCount:
            nextTurn.diagnostics.retrievedMemoryCount ?? memoryRetrieval.retrievedMemoryCount,
          memoryCharactersScoped:
            nextTurn.diagnostics.memoryCharactersScoped ?? memoryRetrieval.charactersScoped,
          memorySectionChars:
            nextTurn.diagnostics.memorySectionChars ?? memoryRetrieval.promptSection.length,
          memorySummaryPreview:
            nextTurn.diagnostics.memorySummaryPreview ?? (memoryRetrieval.summaryPreview || undefined),
          memoryUpdatesAppliedCount: mergedMemoryResult.updatesAppliedCount,
          retrievedCanonCount:
            nextTurn.diagnostics.retrievedCanonCount ??
            (canonRetrieval.enabled ? canonRetrieval.retrievedEntries.length : 0),
          canonEntitiesRetrieved:
            nextTurn.diagnostics.canonEntitiesRetrieved ??
            (canonRetrieval.enabled ? canonRetrieval.retrievedEntries.map((e) => e.canonicalName) : undefined),
          canonSectionChars:
            nextTurn.diagnostics.canonSectionChars ?? canonRetrieval.promptSection.length,
          canonAuOverridesAppliedCount:
            nextTurn.diagnostics.canonAuOverridesAppliedCount ??
            (canonRetrieval.enabled ? canonRetrieval.effectiveDeviations.length : 0),
        },
      };
    }

    const matchedDestScene =
      savedScenes && savedScenes.length > 0
        ? findAuthoritativeSceneForPlay(savedScenes, activeBook, {
            explicitSceneId: nextTurn.sceneId,
            backgroundId: nextTurn.backgroundId,
            locationName: nextTurn.locationName,
          })
        : null;

    const resolvedCpSceneId =
      nextTurn.sceneId ||
      matchedDestScene?.id ||
      (authoritativeScene &&
      areLocationsEquivalent(authoritativeScene.backgroundId, nextTurn.backgroundId)
        ? authoritativeScene.id
        : areLocationsEquivalent(currentTurn.backgroundId, nextTurn.backgroundId)
        ? currentTurn.sceneId
        : undefined);

    const resolvedCpLighting =
      matchedDestScene?.lighting ||
      (authoritativeScene &&
      areLocationsEquivalent(authoritativeScene.backgroundId, nextTurn.backgroundId)
        ? authoritativeScene.lighting
        : nextTurn.lighting);

    updatedStory = {
      ...activeStory,
      updatedAt: turnTimestamp,
      lastPlayerAction: actionText,
      parsedMessages: nextParsedMessages,
      storyMemory: mergedMemoryResult.nextMemory,
      ...(updatedCanonSettings ? { canonSettings: updatedCanonSettings } : {}),
      ...(updatedRollingSummary ? { rollingSummary: updatedRollingSummary } : {}),
      committedRequestIds: appendBoundedId(activeStory.committedRequestIds, requestId),
      committedPlayerActionIds: appendBoundedId(
        activeStory.committedPlayerActionIds,
        playerActionId
      ),
      committedProviderResponseIds: appendBoundedId(
        activeStory.committedProviderResponseIds,
        providerResponseId
      ),
      continuationPoint: {
        sceneId: resolvedCpSceneId,
        lastSpeaker: nextTurn.speaker,
        lastDialogue: nextTurn.dialogue,
        narration: nextTurn.narration,
        ...(nextTurn.protagonistExpression
          ? { protagonistExpression: nextTurn.protagonistExpression }
          : {}),
        ...(nextTurn.protagonistEmotion
          ? { protagonistEmotion: nextTurn.protagonistEmotion }
          : {}),
        ...(nextTurn.segments && nextTurn.segments.length > 0
          ? { segments: nextTurn.segments }
          : {}),
        backgroundId: nextTurn.backgroundId,
        ...(nextTurn.locationName ? { locationName: nextTurn.locationName } : {}),
        ...(nextTurn.locationDescription ? { locationDescription: nextTurn.locationDescription } : {}),
        ...(nextTurn.sceneUpdate ? { sceneUpdate: nextTurn.sceneUpdate } : {}),
        ...(nextTurn.manualLocationOverride ? { manualLocationOverride: true } : {}),
        lighting: resolvedCpLighting,
        characters: nextTurn.characters,
        choices: nextTurn.choices,
        turnId,
        lastRequestId: requestId,
        ...(playerActionId ? { lastPlayerActionId: playerActionId } : {}),
        ...(providerResponseId ? { lastProviderResponseId: providerResponseId } : {}),
      },
      pendingAssets: nextPendingRegistry,
      lastAiRequestDiagnostics: nextTurn.diagnostics,
    };

    if (activeBook) {
      updatedBook = {
        ...activeBook,
        ...(updatedCanonSettings ? { canonSettings: updatedCanonSettings } : {}),
        pendingAssets: nextPendingRegistry,
        updatedAt: turnTimestamp,
        lastPlayedAt: turnTimestamp,
      };
    }

    emitPhase('saving');
    try {
      await options.repository.saveImportedStory(updatedStory);
      if (updatedBook) {
        await options.repository.saveBook(updatedBook);
      }
    } catch (saveErr: any) {
      const msg = `Failed to save story progress locally: ${
        saveErr?.message || 'Storage write rejected'
      }`;
      throw new StoryGenerationError(msg, {
        category: 'persistence_error',
        failureState: 'persistence_failed',
        diagnostics: {
          timestamp: Date.now(),
          startedAt,
          completedAt: Date.now(),
          elapsedMs: Math.max(0, Date.now() - startedAt),
          totalGenerationDurationMs: Math.max(0, Date.now() - startedAt),
          timeoutLimitMs: timeouts.totalTimeoutMs,
          inactivityLimitMs: timeouts.inactivityTimeoutMs,
          requestId,
          bookId: activeBook?.id,
          provider: resolvedProvider,
          model: nextTurn.diagnostics?.model || resolvedModel,
          realApiCalled: true,
          apiStatus: 'STORAGE_ERROR',
          streamingActive: Boolean(nextTurn.diagnostics?.streamingActive),
          chunksReceived: nextTurn.diagnostics?.chunksReceived,
          thoughtChunksReceived: nextTurn.diagnostics?.thoughtChunksReceived,
          requestPrepDurationMs: nextTurn.diagnostics?.requestPrepDurationMs,
          submittedAt: nextTurn.diagnostics?.submittedAt,
          responseEstablishedMs: nextTurn.diagnostics?.responseEstablishedMs,
          timeToFirstChunkMs: nextTurn.diagnostics?.timeToFirstChunkMs,
          chunkTimings: nextTurn.diagnostics?.chunkTimings,
          promptChars: nextTurn.diagnostics?.promptChars,
          promptBreakdown: nextTurn.diagnostics?.promptBreakdown,
          includedStoryBible: Boolean(activeStory.hasStoryBible),
          storyBibleLength: (
            activeStory.editedStoryBibleText ||
            activeStory.originalStoryBibleText ||
            ''
          ).length,
          includedSummary: Boolean(activeStory.editableSummary),
          includedRulesCount: activeStory.extractedContinuityRules?.length || 0,
          includedCharacterProfilesCount:
            activeStory.extractedCharacterProfiles?.length || 0,
          includedRecentTurnsCount: synchronousHistory.length,
          lastPlayerAction: actionText,
          promptPreview: nextTurn.diagnostics?.promptPreview || '',
          failureState: 'persistence_failed',
          errorDetails: redactSensitiveDetails(msg),
        },
      });
    }
  } else if (activeBook) {
    updatedBook = {
      ...activeBook,
      ...(updatedCanonSettings ? { canonSettings: updatedCanonSettings } : {}),
      updatedAt: turnTimestamp,
      lastPlayedAt: turnTimestamp,
    };
    emitPhase('saving');
    try {
      await options.repository.saveBook(updatedBook);
    } catch (saveErr: any) {
      const msg = `Failed to update book timestamp locally: ${
        saveErr?.message || 'Storage write rejected'
      }`;
      throw new StoryGenerationError(msg, {
        category: 'persistence_error',
        failureState: 'persistence_failed',
        diagnostics: {
          timestamp: Date.now(),
          startedAt,
          completedAt: Date.now(),
          elapsedMs: Math.max(0, Date.now() - startedAt),
          totalGenerationDurationMs: Math.max(0, Date.now() - startedAt),
          timeoutLimitMs: timeouts.totalTimeoutMs,
          inactivityLimitMs: timeouts.inactivityTimeoutMs,
          requestId,
          bookId: activeBook.id,
          provider: resolvedProvider,
          model: nextTurn.diagnostics?.model || resolvedModel,
          realApiCalled: true,
          apiStatus: 'STORAGE_ERROR',
          streamingActive: Boolean(nextTurn.diagnostics?.streamingActive),
          chunksReceived: nextTurn.diagnostics?.chunksReceived,
          thoughtChunksReceived: nextTurn.diagnostics?.thoughtChunksReceived,
          requestPrepDurationMs: nextTurn.diagnostics?.requestPrepDurationMs,
          submittedAt: nextTurn.diagnostics?.submittedAt,
          responseEstablishedMs: nextTurn.diagnostics?.responseEstablishedMs,
          timeToFirstChunkMs: nextTurn.diagnostics?.timeToFirstChunkMs,
          chunkTimings: nextTurn.diagnostics?.chunkTimings,
          promptChars: nextTurn.diagnostics?.promptChars,
          promptBreakdown: nextTurn.diagnostics?.promptBreakdown,
          includedStoryBible: false,
          storyBibleLength: 0,
          includedSummary: false,
          includedRulesCount: 0,
          includedCharacterProfilesCount: 0,
          includedRecentTurnsCount: synchronousHistory.length,
          lastPlayerAction: actionText,
          promptPreview: nextTurn.diagnostics?.promptPreview || '',
          failureState: 'persistence_failed',
          errorDetails: redactSensitiveDetails(msg),
        },
      });
    }
  }

  if (!isRequestActive()) {
    return { status: 'stale' };
  }

  emitPhase('ready');
  return {
    status: 'committed',
    nextTurn,
    nextHistory,
    updatedStory,
    updatedBook,
    turnTimestamp,
  };
}

/**
 * Atomic, request-guarded story progression lifecycle:
 * generating -> parsing -> canon validation -> saving -> ready (or canon_review_required / error)
 *
 * Guarantees:
 * - Stale/superseded requests never mutate state or clear newer locks.
 * - Unpersisted turns are NEVER committed to UI state if generation, parsing, or IndexedDB persistence fails.
 * - Single write to imported_stories and single write to books per turn.
 */
export async function executeStoryProgression(
  params: ExecuteStoryProgressionParams
): Promise<ExecuteStoryProgressionResult> {
  const {
    requestId,
    playerActionId,
    isRetry = false,
    isRequestActive,
    actionText,
    aiDirection,
    currentTurn,
    history,
    backgrounds,
    characters,
    authoritativeScene,
    activeStory,
    activeBook,
    stagedCharacters,
    effectiveBackgroundId,
    aiConfig,
    playerCharacterProfile,
    repository,
    generateTurn = AiOrchestrator.advanceStory.bind(AiOrchestrator),
    onPhaseChange,
    onTelemetry,
    onDebugRequestPayload,
    fetchImpl,
    streamOverride,
  } = params;

  const startedAt = Date.now();
  const timeouts = resolveTimeoutConfig(aiConfig);
  const resolvedProvider = aiConfig.provider === 'gemini' ? 'gemini' : 'deepseek';
  const resolvedModel =
    resolvedProvider === 'deepseek'
      ? aiConfig.thinkingMode && (!aiConfig.deepseekModel || aiConfig.deepseekModel === 'deepseek-chat')
        ? 'deepseek-reasoner'
        : aiConfig.deepseekModel || 'deepseek-chat'
      : aiConfig.geminiModel === 'gemini-3.1-flash-lite'
      ? 'gemini-3.1-flash-lite'
      : 'gemini-4-hydrogen';

  const emitPhase = (phase: StoryGenerationPhase) => {
    if (isRequestActive()) {
      onPhaseChange?.(phase);
    }
  };

  const findDuplicateCommitReason = (
    storyRecord: ImportedStoryRecord | null | undefined,
    providerRespId?: string
  ): string | null => {
    if (!storyRecord) return null;
    if (
      requestId &&
      (storyRecord.committedRequestIds?.includes(requestId) ||
        storyRecord.continuationPoint?.lastRequestId === requestId ||
        (storyRecord.parsedMessages || []).some((m) => m.requestId === requestId))
    ) {
      return `Request ID "${requestId}" was already committed.`;
    }
    if (
      playerActionId &&
      (storyRecord.committedPlayerActionIds?.includes(playerActionId) ||
        storyRecord.continuationPoint?.lastPlayerActionId === playerActionId ||
        (storyRecord.parsedMessages || []).some((m) => m.playerActionId === playerActionId))
    ) {
      return `Player action ID "${playerActionId}" was already committed.`;
    }
    if (
      providerRespId &&
      (storyRecord.committedProviderResponseIds?.includes(providerRespId) ||
        storyRecord.continuationPoint?.lastProviderResponseId === providerRespId ||
        (storyRecord.parsedMessages || []).some((m) => m.providerResponseId === providerRespId))
    ) {
      return `Provider response ID "${providerRespId}" was already committed.`;
    }
    return null;
  };

  try {
    // Pre-flight idempotency check before making an upstream AI request
    const preflightDupReason = findDuplicateCommitReason(activeStory);
    if (preflightDupReason && activeStory) {
      const restored = restoreTurnStateFromStory(activeStory, backgrounds);
      const dupDiagnostics = {
        ...(activeStory.lastAiRequestDiagnostics || {}),
        requestId,
        ...(playerActionId ? { playerActionId } : {}),
        isRetry,
        bookId: activeBook?.id || activeStory.id,
        responseCommitted: false,
        duplicateDetected: true,
        duplicateReason: preflightDupReason,
      } as any;
      emitPhase('ready');
      return {
        status: 'duplicate_prevented',
        duplicateReason: preflightDupReason,
        nextTurn: {
          ...restored.turn,
          diagnostics: dupDiagnostics,
        },
        nextHistory: restored.history,
        updatedStory: activeStory,
        updatedBook: activeBook || null,
        turnTimestamp: activeStory.updatedAt || Date.now(),
      };
    }

    emitPhase('generating');

    const synchronousHistory = buildPendingHistoryWithPlayerAction(
      currentTurn,
      history,
      actionText,
      playerActionId
    );

    const injectStoryBible = shouldInjectStoryBibleIntoPrompt(activeBook, activeStory);
    const activeStoryBibleText = injectStoryBible
      ? getUsableStoryBibleText(activeStory)
      : undefined;

    const computedRollingSummary = buildRollingContinuitySummary(
      activeStory?.parsedMessages,
      32,
      activeStory?.rollingSummary
    );
    const combinedStorySummary = [activeStory?.editableSummary?.trim(), computedRollingSummary]
      .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
      .join('\n\n')
      .trim() || undefined;

    const resolverCtx = {
      characters,
      characterProfiles: activeStory?.extractedCharacterProfiles,
      detectedCharacters: activeStory?.detectedCharacters,
      playerCharacterProfile,
    };

    const currentLocationName =
      currentTurn.locationName ||
      (authoritativeScene &&
      areLocationsEquivalent(authoritativeScene.backgroundId, effectiveBackgroundId)
        ? authoritativeScene.name
        : undefined);
    const currentLocationDescription = currentTurn.locationDescription;
    const isManualLocationLocked = Boolean(
      currentTurn.manualLocationOverride || activeStory?.continuationPoint?.manualLocationOverride
    );

    const ensuredMemoryResult = ensureStoryMemoryInitialized(activeStory, resolverCtx);
    const runtimeScene: SceneConfig = {
      id:
        authoritativeScene &&
        areLocationsEquivalent(authoritativeScene.backgroundId, effectiveBackgroundId)
          ? authoritativeScene.id
          : currentTurn.sceneId || 'runtime_scene',
      name: currentLocationName || 'Runtime Scene',
      backgroundId: effectiveBackgroundId,
      characters: stagedCharacters.map((c) => ({ ...c })),
      lighting: authoritativeScene?.lighting || currentTurn.lighting,
      createdAt: authoritativeScene?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
    const memoryRetrieval = retrieveRelevantMemoryForPrompt({
      storyMemory: ensuredMemoryResult.memory,
      currentScene: runtimeScene,
      playerAction: actionText,
      history: synchronousHistory,
      ctx: resolverCtx,
    });

    const gameBibleText =
      activeStory?.gameBibleText || activeStory?.originalGameBibleText || activeBook?.gameBibleText;

    const canonCollections = params.canonCollectionsOverride
      ? params.canonCollectionsOverride
      : typeof (repository as any).getSetting === 'function'
      ? await loadCanonCollections(repository as unknown as Pick<IAssetRepository, 'getSetting'>)
      : getDefaultCanonCollections();

    const resolvedCanon = resolveBookCanonConfig({
      book: activeBook,
      story: activeStory,
      collections: canonCollections,
    });

    const canonRetrieval = retrieveRelevantCanonForPrompt({
      collection: resolvedCanon.collection,
      bookConfig: resolvedCanon.config,
      currentScene: runtimeScene,
      playerAction: actionText,
      history: synchronousHistory,
      storyBibleText: activeStoryBibleText,
      gameBibleText,
      storyMemory: ensuredMemoryResult.memory,
    });

    const rawNextTurn = await generateTurn({
      requestId,
      playerActionId,
      isRetry,
      bookId: activeBook?.id,
      activeBook,
      savedScenes: params.savedScenes,
      backgrounds,
      characters,
      detectedCharacters: activeStory?.detectedCharacters,
      storyMemory: ensuredMemoryResult.memory,
      memoryRetrieval,
      canonRetrieval,
      currentScene: runtimeScene,
      currentLocationName,
      currentLocationDescription,
      manualLocationOverride: isManualLocationLocked,
      history: synchronousHistory,
      playerAction: actionText,
      aiDirection,
      aiConfig,
      storyBibleText: activeStoryBibleText,
      characterProfiles: injectStoryBible ? activeStory?.extractedCharacterProfiles : undefined,
      storySoFarSummary: combinedStorySummary,
      continuityRules: injectStoryBible ? activeStory?.extractedContinuityRules : undefined,
      gameBibleText,
      playerCharacterProfile,
      onTelemetry: (telemetry) => {
        if (isRequestActive()) {
          onTelemetry?.(telemetry);
        }
      },
      onDebugRequestPayload: (payload) => {
        if (isRequestActive()) {
          onDebugRequestPayload?.(payload);
        }
      },
      fetchImpl,
      streamOverride,
    });

    if (!isRequestActive()) {
      return { status: 'stale' };
    }

    emitPhase('parsing');
    let nextTurn: StoryTurn;
    try {
      nextTurn = validateGeneratedTurn(rawNextTurn);
    } catch (validationErr: any) {
      if (validationErr instanceof StoryGenerationError) {
        throw validationErr;
      }
      const parseMsg =
        validationErr?.message || 'Generated response failed narrative/dialogue parsing.';
      throw new StoryGenerationError(parseMsg, {
        category: 'provider_error',
        failureState: 'parsing_failed',
        diagnostics: {
          timestamp: Date.now(),
          startedAt,
          completedAt: Date.now(),
          elapsedMs: Math.max(0, Date.now() - startedAt),
          totalGenerationDurationMs: Math.max(0, Date.now() - startedAt),
          timeoutLimitMs: timeouts.totalTimeoutMs,
          inactivityLimitMs: timeouts.inactivityTimeoutMs,
          requestId,
          ...(playerActionId ? { playerActionId } : {}),
          isRetry,
          bookId: activeBook?.id,
          provider: resolvedProvider,
          model: rawNextTurn?.diagnostics?.model || resolvedModel,
          realApiCalled: true,
          apiStatus: rawNextTurn?.diagnostics?.apiStatus || 200,
          streamingActive: Boolean(rawNextTurn?.diagnostics?.streamingActive),
          chunksReceived: rawNextTurn?.diagnostics?.chunksReceived,
          thoughtChunksReceived: rawNextTurn?.diagnostics?.thoughtChunksReceived,
          charsReceived: rawNextTurn?.diagnostics?.charsReceived,
          requestPrepDurationMs: rawNextTurn?.diagnostics?.requestPrepDurationMs,
          submittedAt: rawNextTurn?.diagnostics?.submittedAt,
          responseEstablishedMs: rawNextTurn?.diagnostics?.responseEstablishedMs,
          timeToFirstChunkMs: rawNextTurn?.diagnostics?.timeToFirstChunkMs,
          chunkTimings: rawNextTurn?.diagnostics?.chunkTimings,
          promptChars: rawNextTurn?.diagnostics?.promptChars,
          promptBreakdown: rawNextTurn?.diagnostics?.promptBreakdown,
          includedStoryBible: Boolean(activeStoryBibleText),
          storyBibleLength: (activeStoryBibleText || '').length,
          includedSummary: Boolean(combinedStorySummary),
          includedRulesCount: injectStoryBible
            ? activeStory?.extractedContinuityRules?.length || 0
            : 0,
          includedCharacterProfilesCount: injectStoryBible
            ? activeStory?.extractedCharacterProfiles?.length || 0
            : 0,
          includedRecentTurnsCount: synchronousHistory.length,
          lastPlayerAction: actionText,
          promptPreview: rawNextTurn?.diagnostics?.promptPreview || '',
          failureState: 'parsing_failed',
          errorDetails: redactSensitiveDetails(parseMsg),
        },
      });
    }

    if (!isRequestActive()) {
      return { status: 'stale' };
    }

    const providerResponseId =
      nextTurn.providerResponseId || nextTurn.diagnostics?.providerResponseId;
    const postGenDupReason = findDuplicateCommitReason(activeStory, providerResponseId);
    if (postGenDupReason && activeStory) {
      const restored = restoreTurnStateFromStory(activeStory, backgrounds);
      const dupDiagnostics = {
        ...(nextTurn.diagnostics || activeStory.lastAiRequestDiagnostics || {}),
        requestId,
        ...(playerActionId ? { playerActionId } : {}),
        ...(providerResponseId ? { providerResponseId } : {}),
        isRetry,
        bookId: activeBook?.id || activeStory.id,
        responseCommitted: false,
        duplicateDetected: true,
        duplicateReason: postGenDupReason,
      } as any;
      emitPhase('ready');
      return {
        status: 'duplicate_prevented',
        duplicateReason: postGenDupReason,
        nextTurn: {
          ...restored.turn,
          diagnostics: dupDiagnostics,
        },
        nextHistory: restored.history,
        updatedStory: activeStory,
        updatedBook: activeBook || null,
        turnTimestamp: activeStory.updatedAt || Date.now(),
      };
    }

    const turnTimestamp = Date.now();
    const turnId = nextTurn.turnId || `turn_${requestId}`;

    // Pre-commit Canon Validation: detect contradictions against retrieved/universe canon,
    // honor book-specific AU overrides, auto-correct unambiguous strict-canon errors,
    // and pause for user review when contradictions are ambiguous or in flexible mode.
    const canonValidation = validateTurnAgainstCanon({
      turn: nextTurn,
      collection: resolvedCanon.collection,
      bookConfig: resolvedCanon.config,
      storyBibleText: activeStoryBibleText,
      gameBibleText,
      storyMemory: ensuredMemoryResult.memory,
      autoCorrectUnambiguous: params.autoCorrectCanonOverride,
    });

    nextTurn = canonValidation.validatedTurn;
    if (nextTurn.diagnostics) {
      nextTurn = {
        ...nextTurn,
        diagnostics: {
          ...nextTurn.diagnostics,
          retrievedCanonCount:
            nextTurn.diagnostics.retrievedCanonCount ??
            (canonRetrieval.enabled ? canonRetrieval.retrievedEntries.length : 0),
          canonEntitiesRetrieved:
            nextTurn.diagnostics.canonEntitiesRetrieved ??
            (canonRetrieval.enabled ? canonRetrieval.retrievedEntries.map((e) => e.canonicalName) : undefined),
          canonSectionChars:
            nextTurn.diagnostics.canonSectionChars ?? canonRetrieval.promptSection.length,
          canonAuOverridesAppliedCount:
            nextTurn.diagnostics.canonAuOverridesAppliedCount ??
            (canonRetrieval.enabled ? canonRetrieval.effectiveDeviations.length : 0),
          canonContradictionsDetected: canonValidation.report.contradictions.length,
          canonAutoCorrectedCount: canonValidation.report.autoCorrectedCount,
        },
      };
    }

    const preparedCommit: PreparedStoryCommitContext = {
      requestId,
      playerActionId,
      isRetry,
      startedAt,
      turnTimestamp,
      turnId,
      providerResponseId,
      actionText,
      currentTurn,
      synchronousHistory,
      backgrounds,
      characters,
      savedScenes: params.savedScenes,
      authoritativeScene,
      activeStory,
      activeBook,
      resolverCtx,
      ensuredMemoryResult,
      memoryRetrieval,
      canonRetrieval,
      resolvedCanonConfig: resolvedCanon.config,
      pendingTurn: nextTurn,
      resolvedProvider,
      resolvedModel,
      timeouts,
    };

    if (canonValidation.requiresUserConfirmation) {
      emitPhase('ready');
      return {
        status: 'canon_review_required',
        pendingTurn: nextTurn,
        canonReport: canonValidation.report,
        collectionId: resolvedCanon.collection?.id,
        collectionName: resolvedCanon.collection?.name,
        preparedCommit,
      };
    }

    return await commitPreparedStoryTurn(preparedCommit, {
      repository,
      onPhaseChange: emitPhase,
      isRequestActive,
    });
  } catch (err: any) {
    emitPhase('error');
    if (err instanceof StoryGenerationError) {
      throw err;
    }
    const errMsg = err?.message || 'Story generation failed.';
    throw new StoryGenerationError(errMsg, {
      category: 'provider_error',
      diagnostics: {
        timestamp: Date.now(),
        startedAt,
        completedAt: Date.now(),
        elapsedMs: Math.max(0, Date.now() - startedAt),
        timeoutLimitMs: timeouts.totalTimeoutMs,
        inactivityLimitMs: timeouts.inactivityTimeoutMs,
        requestId,
        bookId: activeBook?.id,
        provider: resolvedProvider,
        model: resolvedModel,
        realApiCalled: true,
        apiStatus: err?.status || 'ERROR',
        includedStoryBible: Boolean(activeStory?.hasStoryBible),
        storyBibleLength: (
          activeStory?.editedStoryBibleText ||
          activeStory?.originalStoryBibleText ||
          ''
        ).length,
        includedSummary: Boolean(activeStory?.editableSummary),
        includedRulesCount: activeStory?.extractedContinuityRules?.length || 0,
        includedCharacterProfilesCount:
          activeStory?.extractedCharacterProfiles?.length || 0,
        includedRecentTurnsCount: history.length,
        lastPlayerAction: actionText,
        promptPreview: '',
        errorDetails: redactSensitiveDetails(errMsg),
      },
    });
  }
}

/**
 * Builds an explicit provider switch configuration to Built-in Gemini while preserving
 * all timeout settings, narrative mode, Fish Audio TTS key, and DeepSeek backup credentials.
 */
export function buildExplicitGeminiFallbackConfig(
  currentConfig: AiProviderConfig
): AiProviderConfig {
  return {
    ...currentConfig,
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    geminiModel: currentConfig.geminiModel || 'auto',
  };
}

/**
 * Normalizes any progression failure into structured diagnostics while preserving the exact pending action.
 */
export function createGenerationFailureInfo(
  err: unknown,
  pendingAction: string,
  aiConfig: AiProviderConfig,
  pendingAiDirection?: AiDirectionConfig | null,
  pendingPlayerActionId?: string
): GenerationFailureInfo {
  const timeouts = resolveTimeoutConfig(aiConfig);
  const provider = aiConfig.provider === 'gemini' ? 'gemini' : 'deepseek';
  const model =
    provider === 'deepseek'
      ? aiConfig.thinkingMode && (!aiConfig.deepseekModel || aiConfig.deepseekModel === 'deepseek-chat')
        ? 'deepseek-reasoner'
        : aiConfig.deepseekModel || 'deepseek-chat'
      : aiConfig.geminiModel === 'gemini-3.1-flash-lite'
      ? 'gemini-3.1-flash-lite'
      : 'gemini-4-hydrogen';

  if (err instanceof StoryGenerationError) {
    return {
      message: err.message,
      category: err.category,
      failureState: err.failureState,
      diagnostics: err.diagnostics,
      isInsufficientBalance: err.isInsufficientBalance,
      pendingAction,
      pendingPlayerActionId: pendingPlayerActionId || err.diagnostics?.playerActionId,
      pendingAiDirection: pendingAiDirection || null,
    };
  }

  const rawMsg = redactSensitiveDetails((err as any)?.message || 'Story generation failed.');
  const network = isLikelyNetworkError(err);
  const category = network ? 'network_error' : 'provider_error';
  const failureState = inferFailureState({
    category,
    realApiCalled: !network,
    chunksReceived: 0,
  });
  const now = Date.now();

  return {
    message: rawMsg,
    category,
    failureState,
    isInsufficientBalance: Boolean((err as any)?.isInsufficientBalance || rawMsg.includes('402')),
    pendingAction,
    ...(pendingPlayerActionId ? { pendingPlayerActionId } : {}),
    pendingAiDirection: pendingAiDirection || null,
    diagnostics: {
      timestamp: now,
      startedAt: now,
      completedAt: now,
      elapsedMs: 0,
      totalGenerationDurationMs: 0,
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
      ...(pendingPlayerActionId ? { playerActionId: pendingPlayerActionId } : {}),
      provider,
      model,
      realApiCalled: !network,
      apiStatus: network ? 'NETWORK_ERROR' : 'ERROR',
      streamingActive: false,
      chunksReceived: 0,
      includedStoryBible: false,
      storyBibleLength: 0,
      includedSummary: false,
      includedRulesCount: 0,
      includedCharacterProfilesCount: 0,
      includedRecentTurnsCount: 0,
      lastPlayerAction: pendingAction,
      promptPreview: '',
      failureCategory: category,
      failureState,
      errorDetails: rawMsg,
    },
  };
}

