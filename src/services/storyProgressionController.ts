import {
  AiDirectionConfig,
  AiProviderConfig,
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookCanonConfig,
  BookCanonDeviation,
  BookRecord,
  CanonCollection,
  CanonValidationReport,
  CharacterAsset,
  GenerationFailureInfo,
  ImportedMessage,
  ImportedStoryRecord,
  InteractionAsset,
  LiveGenerationTelemetry,
  SceneCharacterPlacement,
  SceneConfig,
  StoryBeatSegment,
  StoryChoice,
  StoryTurn,
  ExplicitLocationTransitionTarget,
  MapLocationRecord,
  MapMarkerRecord,
  WorldMapRecord,
} from '../types/vn';
import {
  listMapLocationsForBook,
  listMapMarkersForBook,
  listWorldMapsForBook,
} from './worldMapService';
import { syncCharacterPositionsFromValidatedTurn } from './worldMapGameplayService';
import { AiOrchestrator, GenerateStoryBeatParams } from './aiOrchestrator';
import {
  detectMissingAssetsForTurn,
  normalizeAssetSlug,
  syncPendingAssetsRegistry,
} from './assetMatcher';
import { buildUpdatedBookAgeStateFromOutfitDecision } from './characterOutfitService';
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
  buildAntiRepetitionCorrectionFeedback,
  buildContinuationDirective,
  CanonicalPlayerAction,
  detectRepeatedTurnContent,
  extractTurnProseParts,
  normalizeCanonicalPlayerAction,
} from './playerActionService';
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
import { linkStoryMemoryToCodex } from './bookCanonCodexService';
import {
  resolveAuthoritativeStoryTimeline,
  validateTurnContinuityAndPerspective,
} from './storyContinuityEngine';
import { findAuthoritativeSceneForPlay } from './scenePersistenceService';
import {
  applyResolvedTurnToAuthoritativeLocation,
  areLocationsEquivalent,
  pickNewestAuthoritativeLocation,
  reconcileAsyncTurnWithAuthoritativeLocation,
  resolveAuthoritativeLocationForBook,
} from './sceneTransitionService';
import {
  applyValidatedTurnTimeTransition,
  ensureBookTimeEngineInitialized,
  formatDisplayDateFromIso,
  syncStoryTimelineWithTimeEngine,
} from './timeEngineService';
import {
  ensureBookScheduleInitialized,
  resolveProtagonistHouseAndYear,
  resolveScheduleContext,
} from './scheduleEngineService';
import {
  buildEventLedgerStats,
  commitTurnEventsToLedger,
} from './eventLedgerService';
import {
  filterInteractionsForBook,
  listInteractionsForBook,
} from './interactionAssetService';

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
  backgrounds: BackgroundAsset[],
  activeBook?: BookRecord | null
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

  const newestAuthLoc = pickNewestAuthoritativeLocation(
    activeBook?.authoritativeLocation,
    cp.authoritativeLocation
  );

  const hasExplicitOrClearedLocation =
    Boolean(newestAuthLoc?.locationId) || cp.backgroundId !== undefined || Boolean(cp.locationName);
  const resolvedBgId = newestAuthLoc?.locationId
    ? newestAuthLoc.locationId
    : hasExplicitOrClearedLocation
    ? cp.backgroundId || ''
    : backgrounds[0]?.id || '';
  const resolvedLocName = newestAuthLoc?.locationName || cp.locationName;
  const resolvedLocDesc = newestAuthLoc?.locationDescription || cp.locationDescription;
  const resolvedSceneId = newestAuthLoc?.sceneId || cp.sceneId;
  const resolvedManualOverride = Boolean(
    newestAuthLoc ? newestAuthLoc.overrideActive : cp.manualLocationOverride
  );
  const resolvedLocationSource = newestAuthLoc?.source || cp.locationSource;
  const resolvedLocationVersion = newestAuthLoc?.version ?? cp.locationVersion;
  const resolvedLocationDecision = newestAuthLoc?.lastDecision || cp.locationDecision;

  const turn: StoryTurn = {
    sceneId: resolvedSceneId,
    backgroundId: resolvedBgId,
    lighting: cp.lighting,
    locationName: resolvedLocName,
    locationDescription: resolvedLocDesc,
    ...(cp.sceneUpdate ? { sceneUpdate: cp.sceneUpdate } : {}),
    ...(resolvedManualOverride ? { manualLocationOverride: true } : {}),
    ...(resolvedLocationSource ? { locationSource: resolvedLocationSource } : {}),
    ...(typeof resolvedLocationVersion === 'number'
      ? { locationVersion: resolvedLocationVersion }
      : {}),
    ...(resolvedLocationDecision ? { locationDecision: resolvedLocationDecision } : {}),
    ...(newestAuthLoc ? { authoritativeLocation: newestAuthLoc } : {}),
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
    ...(cp.beatSceneState ? { beatSceneState: cp.beatSceneState } : {}),
    ...(cp.activeInteraction !== undefined ? { activeInteraction: cp.activeInteraction } : {}),
    ...(cp.interactionDecision ? { interactionDecision: cp.interactionDecision } : {}),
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
  canonicalAction?: CanonicalPlayerAction;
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
  interactions?: InteractionAsset[];
  repository: Pick<IAssetRepository, 'saveImportedStory' | 'saveBook'> & {
    getBook?: (id: string) => Promise<BookRecord | null | undefined>;
  };
  getLatestAuthoritativeLocation?: () => BookAuthoritativeLocationState | null;
  generateTurn?: (params: GenerateStoryBeatParams) => Promise<StoryTurn>;
  onPhaseChange?: (phase: StoryGenerationPhase) => void;
  onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
  onStreamText?: (accumulatedText: string, delta: string) => void;
  signal?: AbortSignal;
  onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
  fetchImpl?: typeof fetch;
  streamOverride?: boolean;
  canonCollectionsOverride?: CanonCollection[];
  autoCorrectCanonOverride?: boolean;
  locationTransitionTarget?: ExplicitLocationTransitionTarget;
  worldMaps?: WorldMapRecord[];
  mapLocations?: MapLocationRecord[];
  mapMarkers?: MapMarkerRecord[];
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
  worldMaps?: WorldMapRecord[];
  mapLocations?: MapLocationRecord[];
  mapMarkers?: MapMarkerRecord[];
  authoritativeScene?: SceneConfig | null;
  activeStory?: ImportedStoryRecord | null;
  activeBook?: BookRecord | null;
  requestStartAuthoritativeLocation?: BookAuthoritativeLocationState | null;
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
    repository: Pick<IAssetRepository, 'saveImportedStory' | 'saveBook'> & {
      getBook?: (id: string) => Promise<BookRecord | null | undefined>;
    };
    getLatestAuthoritativeLocation?: () => BookAuthoritativeLocationState | null;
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
    mapLocations = [],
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
    requestStartAuthoritativeLocation,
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

  let persistedLatestBookAuth: BookAuthoritativeLocationState | null = null;
  if (activeBook?.id && options.repository.getBook) {
    try {
      const latestBook = await options.repository.getBook(activeBook.id);
      persistedLatestBookAuth = latestBook?.authoritativeLocation || null;
    } catch {
      persistedLatestBookAuth = null;
    }
  }

  const latestKnownAuthLocation = pickNewestAuthoritativeLocation(
    options.getLatestAuthoritativeLocation?.(),
    persistedLatestBookAuth,
    activeBook?.authoritativeLocation,
    activeStory?.continuationPoint?.authoritativeLocation
  );

  const asyncReconciliation = reconcileAsyncTurnWithAuthoritativeLocation({
    requestStartAuth: requestStartAuthoritativeLocation,
    latestPersistedAuth: latestKnownAuthLocation,
    resolvedTurn: nextTurn,
    requestStartedAt: startedAt,
    timestamp: turnTimestamp,
  });

  if (asyncReconciliation.preservedManualOverride) {
    nextTurn = asyncReconciliation.turn;
  }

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
      const snapBackgroundId =
        seg.backgroundId || seg.sceneUpdate?.locationId || nextTurn.backgroundId;
      const snapLocationName =
        seg.locationName || seg.sceneUpdate?.location || nextTurn.locationName;
      const snapLocationDesc =
        seg.locationDescription ||
        seg.sceneUpdate?.sceneDescription ||
        nextTurn.locationDescription;
      const snapCharacters = seg.characters || nextTurn.characters;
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
        presentationSnapshot: {
          ...(snapBackgroundId ? { backgroundId: snapBackgroundId } : {}),
          ...(snapLocationName ? { locationName: snapLocationName } : {}),
          ...(snapLocationDesc ? { locationDescription: snapLocationDesc } : {}),
          ...(snapCharacters && snapCharacters.length > 0
            ? { characters: snapCharacters.map((c) => ({ ...c })) }
            : {}),
          ...(seg.expression ? { expression: seg.expression } : {}),
          ...(seg.emotion ? { emotion: seg.emotion } : {}),
          ...(seg.vocalDelivery ? { vocalDelivery: seg.vocalDelivery } : {}),
          ...(seg.protagonistExpression || nextTurn.protagonistExpression
            ? { protagonistExpression: seg.protagonistExpression || nextTurn.protagonistExpression }
            : {}),
          ...(seg.protagonistEmotion || nextTurn.protagonistEmotion
            ? { protagonistEmotion: seg.protagonistEmotion || nextTurn.protagonistEmotion }
            : {}),
        },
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
      activeBook,
      playerCharacterProfile: resolverCtx.playerCharacterProfile as any,
      storyBibleText: activeStory.originalStoryBibleText,
      timelineSnapshot: memoryRetrieval.timelineSnapshot,
    });
    if (baseCanonSettings?.codex) {
      const linkedMemory = linkStoryMemoryToCodex(
        mergedMemoryResult.nextMemory,
        baseCanonSettings.codex
      );
      if (linkedMemory.nextMemory) {
        mergedMemoryResult.nextMemory = linkedMemory.nextMemory;
      }
    }

    // Application-Owned Time Engine validation & Event Ledger commit
    const ensuredTimeForCommit = activeBook
      ? ensureBookTimeEngineInitialized({ book: activeBook, story: activeStory })
      : null;
    const baseTimeState = ensuredTimeForCommit?.book.timeEngine;
    const timeTransitionResult = baseTimeState
      ? applyValidatedTurnTimeTransition({
          state: baseTimeState,
          turn: nextTurn,
          playerAction: actionText,
          turnId,
          timestamp: turnTimestamp,
          fallbackYear: activeBook?.storyTimeline?.currentStoryYear,
        })
      : null;
    const committedTimeState = timeTransitionResult?.nextState;

    const committedLedger = commitTurnEventsToLedger({
      bookId: activeBook?.id || activeStory.id,
      existingLedger: mergedMemoryResult.nextMemory.eventLedger || [],
      storyEventsFromTurn: mergedMemoryResult.appliedEvents,
      scheduleProposals: nextTurn.scheduleProposals,
      timeState: committedTimeState,
      scheduleConfig: activeBook?.scheduleConfig,
      turnId,
      locationName: nextTurn.locationName || mergedMemoryResult.nextMemory.currentLocation,
      witnesses: (nextTurn.characters || []).map((c) => c.characterName || c.characterId).filter(Boolean),
      timestamp: turnTimestamp,
    });
    mergedMemoryResult.nextMemory.eventLedger = committedLedger;

    const { house: protHouse, year: protYear } = resolveProtagonistHouseAndYear({
      book: activeBook,
      story: activeStory,
      playerCharacterProfile: resolverCtx.playerCharacterProfile as any,
    });
    const postCommitSchedule = resolveScheduleContext({
      timeState: committedTimeState || null,
      scheduleConfig: activeBook?.scheduleConfig,
      eventLedger: committedLedger,
      protagonistHouse: protHouse,
      protagonistYear: protYear,
    });
    const postCommitLedgerStats = buildEventLedgerStats(committedLedger);

    if (committedTimeState && activeBook) {
      mergedMemoryResult.nextMemory.timelineSnapshot = resolveAuthoritativeStoryTimeline({
        book: {
          ...activeBook,
          timeEngine: committedTimeState,
          storyTimeline: syncStoryTimelineWithTimeEngine(activeBook, committedTimeState),
        },
        story: activeStory,
        storyMemory: mergedMemoryResult.nextMemory,
      });
    }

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
          retrievedMemoryItems:
            nextTurn.diagnostics.retrievedMemoryItems ?? memoryRetrieval.retrievedItemsMetadata,
          omittedMemories:
            nextTurn.diagnostics.omittedMemories ?? memoryRetrieval.omittedMemories,
          omittedMemoriesCount:
            nextTurn.diagnostics.omittedMemoriesCount ?? memoryRetrieval.omittedMemories.length,
          continuityTimelineSnapshot:
            mergedMemoryResult.nextMemory.timelineSnapshot ??
            nextTurn.diagnostics.continuityTimelineSnapshot ??
            memoryRetrieval.timelineSnapshot,
          dialogueSuggestionContext:
            nextTurn.diagnostics.dialogueSuggestionContext ?? memoryRetrieval.dialogueSuggestionContext,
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
          ...(nextTurn.activeInteraction?.interactionId
            ? { activeInteractionId: nextTurn.activeInteraction.interactionId }
            : {}),
          ...(nextTurn.interactionDecision
            ? { interactionDecision: nextTurn.interactionDecision }
            : {}),
          ...(committedTimeState
            ? {
                timeAndScheduleDiagnostics: {
                  authoritativeClock: {
                    currentDate: committedTimeState.currentDate,
                    ...(committedTimeState.currentDate
                      ? { displayDate: formatDisplayDateFromIso(committedTimeState.currentDate) }
                      : {}),
                    currentWeekday: committedTimeState.currentWeekday,
                    currentTime: committedTimeState.currentTime,
                    timeOfDay: committedTimeState.timeOfDay,
                    currentLocation: committedTimeState.currentLocation,
                    timelineStatus: committedTimeState.timelineStatus,
                    lastUpdatedBy: committedTimeState.lastUpdatedBy,
                    sourceTurnId:
                      committedTimeState.sourceTurnId ||
                      committedTimeState.lastConfirmedUpdate?.sourceTurnId,
                  },
                  scheduleSummary: {
                    protagonistHouse: postCommitSchedule.protagonistHouse,
                    protagonistYear: postCommitSchedule.protagonistYear,
                    currentLessonLabel: postCommitSchedule.currentLesson
                      ? `${postCommitSchedule.currentLesson.subject} (${postCommitSchedule.currentLesson.startTime}–${postCommitSchedule.currentLesson.endTime})`
                      : undefined,
                    nextLessonTodayLabel: postCommitSchedule.nextLessonToday
                      ? `${postCommitSchedule.nextLessonToday.subject} @ ${postCommitSchedule.nextLessonToday.startTime}`
                      : undefined,
                    nextChronologicalLessonLabel: postCommitSchedule.nextChronologicalLesson
                      ? `${postCommitSchedule.nextChronologicalLesson.subject} (${postCommitSchedule.nextChronologicalLesson.weekday} ${postCommitSchedule.nextChronologicalLesson.dateIso} ${postCommitSchedule.nextChronologicalLesson.startTime})`
                      : undefined,
                    minutesUntilNextLesson: postCommitSchedule.minutesUntilNextLesson,
                    todaysRemainingCount: postCommitSchedule.todaysRemainingLessons.length,
                    tomorrowsCount: postCommitSchedule.tomorrowsLessons.length,
                    otherCharacterScheduleNotice: postCommitSchedule.otherCharacterScheduleNotice,
                  },
                  eventLedgerSummary: postCommitLedgerStats,
                  aiRequestTemporalContext: memoryRetrieval.promptSection.slice(0, 3000),
                  timelineChanges: timeTransitionResult?.transitionRecord
                    ? [timeTransitionResult.transitionRecord]
                    : (committedTimeState.timelineHistory || []).slice(-5),
                },
              }
            : {}),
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

    const prevAuthState = pickNewestAuthoritativeLocation(
      latestKnownAuthLocation,
      activeBook?.authoritativeLocation,
      activeStory.continuationPoint?.authoritativeLocation,
      currentTurn.authoritativeLocation
    );
    const committedAuthoritativeLocation = asyncReconciliation.preservedManualOverride
      ? asyncReconciliation.authoritativeLocation
      : applyResolvedTurnToAuthoritativeLocation({
          prevState: prevAuthState,
          turn: {
            ...nextTurn,
            ...(resolvedCpSceneId ? { sceneId: resolvedCpSceneId } : {}),
          },
          turnId,
          timestamp: turnTimestamp,
        });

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
        sceneId: committedAuthoritativeLocation?.sceneId || resolvedCpSceneId,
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
        backgroundId: committedAuthoritativeLocation?.locationId || nextTurn.backgroundId,
        ...(committedAuthoritativeLocation?.locationName || nextTurn.locationName
          ? { locationName: committedAuthoritativeLocation?.locationName || nextTurn.locationName }
          : {}),
        ...(committedAuthoritativeLocation?.locationDescription || nextTurn.locationDescription
          ? {
              locationDescription:
                committedAuthoritativeLocation?.locationDescription || nextTurn.locationDescription,
            }
          : {}),
        ...(nextTurn.sceneUpdate ? { sceneUpdate: nextTurn.sceneUpdate } : {}),
        ...(committedAuthoritativeLocation?.overrideActive || nextTurn.manualLocationOverride
          ? { manualLocationOverride: true }
          : {}),
        ...(committedAuthoritativeLocation?.source || nextTurn.locationSource
          ? { locationSource: committedAuthoritativeLocation?.source || nextTurn.locationSource }
          : {}),
        ...(typeof (committedAuthoritativeLocation?.version ?? nextTurn.locationVersion) === 'number'
          ? { locationVersion: committedAuthoritativeLocation?.version ?? nextTurn.locationVersion }
          : {}),
        ...(committedAuthoritativeLocation?.lastDecision || nextTurn.locationDecision
          ? {
              locationDecision:
                committedAuthoritativeLocation?.lastDecision || nextTurn.locationDecision,
            }
          : {}),
        ...(committedAuthoritativeLocation
          ? { authoritativeLocation: committedAuthoritativeLocation }
          : {}),
        lighting: resolvedCpLighting,
        characters: nextTurn.characters,
        ...(nextTurn.beatSceneState ? { beatSceneState: nextTurn.beatSceneState } : {}),
        choices: nextTurn.choices,
        activeInteraction: nextTurn.activeInteraction ?? null,
        ...(nextTurn.interactionDecision
          ? { interactionDecision: nextTurn.interactionDecision }
          : {}),
        turnId,
        lastRequestId: requestId,
        ...(playerActionId ? { lastPlayerActionId: playerActionId } : {}),
        ...(providerResponseId ? { lastProviderResponseId: providerResponseId } : {}),
      },
      pendingAssets: nextPendingRegistry,
      lastAiRequestDiagnostics: nextTurn.diagnostics,
    };

    if (activeBook) {
      const syncedTimeline = committedTimeState
        ? syncStoryTimelineWithTimeEngine(activeBook, committedTimeState)
        : activeBook.storyTimeline;
      let nextCharacterAgeStates = activeBook.characterAgeStates
        ? { ...activeBook.characterAgeStates }
        : undefined;
      if (nextTurn.outfitDecisions && nextTurn.outfitDecisions.length > 0) {
        nextCharacterAgeStates = nextCharacterAgeStates || {};
        for (const decision of nextTurn.outfitDecisions) {
          const charObj = characters.find((c) => c.id === decision.characterId);
          if (!charObj) continue;
          const storageKey = nextCharacterAgeStates[charObj.id]
            ? charObj.id
            : Object.keys(nextCharacterAgeStates).find(
                (k) => normalizeAssetSlug(k) === normalizeAssetSlug(charObj.id)
              ) || charObj.id;
          nextCharacterAgeStates[storageKey] = buildUpdatedBookAgeStateFromOutfitDecision(
            { ...activeBook, characterAgeStates: nextCharacterAgeStates },
            charObj,
            decision,
            turnId
          );
        }
      }
      updatedBook = {
        ...activeBook,
        ...(committedAuthoritativeLocation
          ? { authoritativeLocation: committedAuthoritativeLocation }
          : {}),
        ...(updatedCanonSettings ? { canonSettings: updatedCanonSettings } : {}),
        ...(committedTimeState ? { timeEngine: committedTimeState } : {}),
        ...(syncedTimeline ? { storyTimeline: syncedTimeline } : {}),
        ...(nextCharacterAgeStates ? { characterAgeStates: nextCharacterAgeStates } : {}),
        pendingAssets: nextPendingRegistry,
        updatedAt: turnTimestamp,
        lastPlayedAt: turnTimestamp,
      };
      if (mapLocations.length > 0) {
        const syncedMapState = syncCharacterPositionsFromValidatedTurn({
          book: updatedBook,
          turn: nextTurn,
          committedAuthoritativeLocation,
          allBookLocations: mapLocations,
          bookBackgrounds: backgrounds,
          bookCharacters: characters,
          turnId,
          now: turnTimestamp,
        });
        updatedBook = syncedMapState.nextBook;
      }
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
    const ensuredTimeOnly = ensureBookTimeEngineInitialized({ book: activeBook, story: null });
    const timeTransitionOnly = ensuredTimeOnly.book.timeEngine
      ? applyValidatedTurnTimeTransition({
          state: ensuredTimeOnly.book.timeEngine,
          turn: nextTurn,
          playerAction: actionText,
          turnId,
          timestamp: turnTimestamp,
          fallbackYear: activeBook.storyTimeline?.currentStoryYear,
        })
      : null;
    const nextTimeOnly = timeTransitionOnly?.nextState;
    const syncedTimelineOnly = nextTimeOnly
      ? syncStoryTimelineWithTimeEngine(activeBook, nextTimeOnly)
      : activeBook.storyTimeline;
    let nextCharacterAgeStatesOnly = activeBook.characterAgeStates
      ? { ...activeBook.characterAgeStates }
      : undefined;
    if (nextTurn.outfitDecisions && nextTurn.outfitDecisions.length > 0) {
      nextCharacterAgeStatesOnly = nextCharacterAgeStatesOnly || {};
      for (const decision of nextTurn.outfitDecisions) {
        const charObj = characters.find((c) => c.id === decision.characterId);
        if (!charObj) continue;
        const storageKey = nextCharacterAgeStatesOnly[charObj.id]
          ? charObj.id
          : Object.keys(nextCharacterAgeStatesOnly).find(
              (k) => normalizeAssetSlug(k) === normalizeAssetSlug(charObj.id)
            ) || charObj.id;
        nextCharacterAgeStatesOnly[storageKey] = buildUpdatedBookAgeStateFromOutfitDecision(
          { ...activeBook, characterAgeStates: nextCharacterAgeStatesOnly },
          charObj,
          decision,
          turnId
        );
      }
    }
    const committedBookOnlyAuth = applyResolvedTurnToAuthoritativeLocation({
      prevState: pickNewestAuthoritativeLocation(
        activeBook.authoritativeLocation,
        currentTurn.authoritativeLocation
      ),
      turn: nextTurn,
      turnId,
      timestamp: turnTimestamp,
    });
    updatedBook = {
      ...activeBook,
      ...(committedBookOnlyAuth ? { authoritativeLocation: committedBookOnlyAuth } : {}),
      ...(updatedCanonSettings ? { canonSettings: updatedCanonSettings } : {}),
      ...(nextTimeOnly ? { timeEngine: nextTimeOnly } : {}),
      ...(syncedTimelineOnly ? { storyTimeline: syncedTimelineOnly } : {}),
      ...(nextCharacterAgeStatesOnly ? { characterAgeStates: nextCharacterAgeStatesOnly } : {}),
      updatedAt: turnTimestamp,
      lastPlayedAt: turnTimestamp,
    };
    if (mapLocations.length > 0) {
      const syncedMapOnly = syncCharacterPositionsFromValidatedTurn({
        book: updatedBook,
        turn: nextTurn,
        committedAuthoritativeLocation: committedBookOnlyAuth,
        allBookLocations: mapLocations,
        bookBackgrounds: backgrounds,
        bookCharacters: characters,
        turnId,
        now: turnTimestamp,
      });
      updatedBook = syncedMapOnly.nextBook;
    }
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
    actionText: rawActionText,
    canonicalAction: rawCanonicalAction,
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
    onStreamText,
    signal,
    onDebugRequestPayload,
    fetchImpl,
    streamOverride,
  } = params;

  const canonicalAction = rawCanonicalAction
    ? normalizeCanonicalPlayerAction(rawCanonicalAction)
    : normalizeCanonicalPlayerAction(rawActionText);
  const actionText = canonicalAction.text;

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

    const ensuredTimeResult = activeBook
      ? ensureBookTimeEngineInitialized({ book: activeBook, story: activeStory })
      : null;
    const ensuredScheduleResult = ensuredTimeResult
      ? ensureBookScheduleInitialized({
          book: ensuredTimeResult.book,
          story: activeStory,
        })
      : null;
    const effectiveBook = ensuredScheduleResult?.book || ensuredTimeResult?.book || activeBook;

    const resolvedAuthLoc = resolveAuthoritativeLocationForBook({
      activeBook: effectiveBook,
      activeStory,
      currentTurn,
      currentScene: authoritativeScene,
      backgrounds,
      savedScenes: params.savedScenes,
    });

    const authoritativeBgId = resolvedAuthLoc?.locationId || effectiveBackgroundId;
    const currentLocationName =
      resolvedAuthLoc?.locationName ||
      currentTurn.locationName ||
      (authoritativeScene &&
      areLocationsEquivalent(authoritativeScene.backgroundId, authoritativeBgId)
        ? authoritativeScene.name
        : undefined);
    const currentLocationDescription =
      resolvedAuthLoc?.locationDescription || currentTurn.locationDescription;
    const isManualLocationLocked = params.locationTransitionTarget
      ? false
      : Boolean(
          resolvedAuthLoc?.overrideActive ||
            currentTurn.manualLocationOverride ||
            activeStory?.continuationPoint?.manualLocationOverride
        );

    const ensuredMemoryResult = ensureStoryMemoryInitialized(activeStory, resolverCtx, effectiveBook);
    const runtimeScene: SceneConfig = {
      id:
        resolvedAuthLoc?.sceneId ||
        (authoritativeScene &&
        areLocationsEquivalent(authoritativeScene.backgroundId, authoritativeBgId)
          ? authoritativeScene.id
          : currentTurn.sceneId || 'runtime_scene'),
      name: currentLocationName || 'Runtime Scene',
      backgroundId: authoritativeBgId,
      characters: stagedCharacters.map((c) => ({ ...c })),
      lighting: authoritativeScene?.lighting || currentTurn.lighting,
      createdAt: authoritativeScene?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
    const effectiveBookForPrompt =
      effectiveBook && resolvedAuthLoc
        ? {
            ...effectiveBook,
            authoritativeLocation: resolvedAuthLoc,
            ...(effectiveBook.timeEngine && currentLocationName
              ? {
                  timeEngine: {
                    ...effectiveBook.timeEngine,
                    currentLocation: currentLocationName,
                  },
                }
              : {}),
          }
        : effectiveBook;
    const memoryRetrieval = retrieveRelevantMemoryForPrompt({
      storyMemory: ensuredMemoryResult.memory,
      currentScene: runtimeScene,
      playerAction: actionText,
      history: synchronousHistory,
      ctx: resolverCtx,
      activeBook: effectiveBookForPrompt,
      story: activeStory,
    });

    const gameBibleText =
      activeStory?.gameBibleText || activeStory?.originalGameBibleText || effectiveBook?.gameBibleText;

    const canonCollections = params.canonCollectionsOverride
      ? params.canonCollectionsOverride
      : typeof (repository as any).getSetting === 'function'
      ? await loadCanonCollections(repository as unknown as Pick<IAssetRepository, 'getSetting'>)
      : getDefaultCanonCollections();

    const resolvedCanon = resolveBookCanonConfig({
      book: effectiveBook,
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
      bookCanonRules: activeStory?.extractedContinuityRules,
      characterProfiles: activeStory?.extractedCharacterProfiles,
      storySoFarSummary: combinedStorySummary,
      bookId: effectiveBook?.id || activeStory?.id,
    });

    const resolvedInteractions = Array.isArray(params.interactions)
      ? filterInteractionsForBook(params.interactions, effectiveBook)
      : typeof (repository as Partial<IAssetRepository>).getInteractions === 'function' ||
          typeof (repository as Partial<IAssetRepository>).getSetting === 'function'
      ? await listInteractionsForBook(effectiveBook, repository as IAssetRepository)
      : [];

    const priorHistoryBeforePendingAction =
      synchronousHistory.length > 0 &&
      (synchronousHistory[synchronousHistory.length - 1].role === 'user' ||
        synchronousHistory[synchronousHistory.length - 1].speaker === 'Player')
        ? synchronousHistory.slice(0, -1)
        : synchronousHistory;

    const continuationDirective = buildContinuationDirective({
      action: canonicalAction,
      previousTurn: currentTurn,
      priorHistory: priorHistoryBeforePendingAction,
    });

    let resolvedWorldMaps: WorldMapRecord[] = Array.isArray(params.worldMaps)
      ? params.worldMaps
      : [];
    let resolvedMapLocations: MapLocationRecord[] = Array.isArray(params.mapLocations)
      ? params.mapLocations
      : [];
    let resolvedMapMarkers: MapMarkerRecord[] = Array.isArray(params.mapMarkers)
      ? params.mapMarkers
      : [];

    if (
      effectiveBook?.id &&
      !Array.isArray(params.mapLocations) &&
      (typeof (repository as Partial<IAssetRepository>).getMapLocations === 'function' ||
        typeof (repository as Partial<IAssetRepository>).getSetting === 'function')
    ) {
      try {
        const [loadedMaps, loadedLocs, loadedMarkers] = await Promise.all([
          listWorldMapsForBook(effectiveBook.id, repository as IAssetRepository),
          listMapLocationsForBook(effectiveBook.id, repository as IAssetRepository),
          listMapMarkersForBook(effectiveBook.id, repository as IAssetRepository),
        ]);
        resolvedWorldMaps = loadedMaps;
        resolvedMapLocations = loadedLocs;
        resolvedMapMarkers = loadedMarkers;
      } catch {
        // Non-fatal: continue gracefully if map store isn't available in minimal test repositories
      }
    }

    const baseGenerateParams: GenerateStoryBeatParams = {
      requestId,
      playerActionId,
      isRetry,
      bookId: effectiveBook?.id,
      activeBook: effectiveBook,
      savedScenes: params.savedScenes,
      worldMaps: resolvedWorldMaps,
      mapLocations: resolvedMapLocations,
      mapMarkers: resolvedMapMarkers,
      backgrounds,
      characters,
      interactions: resolvedInteractions,
      activeInteraction: currentTurn.activeInteraction ?? null,
      previousTurn: currentTurn,
      detectedCharacters: activeStory?.detectedCharacters,
      storyMemory: ensuredMemoryResult.memory,
      memoryRetrieval,
      timelineSnapshot: memoryRetrieval.timelineSnapshot,
      canonRetrieval,
      currentScene: runtimeScene,
      authoritativeLocation: resolvedAuthLoc,
      currentLocationName,
      currentLocationDescription,
      manualLocationOverride: isManualLocationLocked,
      history: synchronousHistory,
      playerAction: actionText,
      playerActionKind: canonicalAction.kind,
      ...(continuationDirective ? { continuationDirective } : {}),
      aiDirection,
      aiConfig,
      storyBibleText: activeStoryBibleText,
      characterProfiles: injectStoryBible ? activeStory?.extractedCharacterProfiles : undefined,
      storySoFarSummary: combinedStorySummary,
      // Always supply explicit book-specific Canon Facts & Rules even when raw Story Bible text is empty or policy is 'none'
      continuityRules: activeStory?.extractedContinuityRules,
      gameBibleText,
      playerCharacterProfile,
      onTelemetry: (telemetry) => {
        if (isRequestActive()) {
          onTelemetry?.(telemetry);
        }
      },
      onStreamText: onStreamText
        ? (accumulatedText, delta) => {
            if (isRequestActive() && !signal?.aborted) {
              onStreamText(accumulatedText, delta);
            }
          }
        : undefined,
      signal,
      onDebugRequestPayload: (payload) => {
        if (isRequestActive()) {
          onDebugRequestPayload?.(payload);
        }
      },
      fetchImpl,
      streamOverride,
      locationTransitionTarget: params.locationTransitionTarget,
    };

    let rawNextTurn: StoryTurn;
    try {
      rawNextTurn = await generateTurn(baseGenerateParams);
    } catch (genErr: any) {
      if (signal?.aborted || genErr?.name === 'AbortError' || !isRequestActive()) {
        return { status: 'stale' };
      }
      throw genErr;
    }

    if (!isRequestActive() || signal?.aborted) {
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

    // Pre-commit Anti-Repetition Safeguard:
    // Detect verbatim or near-verbatim repetition of the immediately preceding turn (or recent
    // assistant beats) and run up to 2 targeted regenerations against the SAME selected provider
    // (never silently falling back to another provider). If the provider still loops after retries,
    // abort commit cleanly rather than writing an infinite duplicate loop into story history.
    let repetitionCheck = detectRepeatedTurnContent({
      candidateTurn: nextTurn,
      previousTurn: currentTurn,
      recentHistory: priorHistoryBeforePendingAction,
      action: canonicalAction,
    });
    const initialRepetitionSimilarity = repetitionCheck.similarityScore;
    let repetitionDetected = repetitionCheck.isRepeated;
    let repetitionRegenerated = false;
    let repetitionAttempts = 0;

    if (repetitionCheck.isRepeated) {
      const maxRepetitionRetries = 2;
      const previousProseForFeedback = extractTurnProseParts(currentTurn);

      for (let attempt = 1; attempt <= maxRepetitionRetries; attempt += 1) {
        repetitionAttempts = attempt;
        const feedback = buildAntiRepetitionCorrectionFeedback({
          repeatedExcerpt:
            repetitionCheck.repeatedExcerpt ||
            previousProseForFeedback.closingExcerpt ||
            extractTurnProseParts(nextTurn).closingExcerpt,
          previousProse: previousProseForFeedback,
          action: canonicalAction,
          reason: repetitionCheck.reason,
          attemptNumber: attempt,
        });

        emitPhase('generating');
        let regeneratedRaw: StoryTurn;
        try {
          regeneratedRaw = await generateTurn({
            ...baseGenerateParams,
            requestId: `${requestId}_repfix_${attempt}`,
            isRetry: true,
            repetitionCorrectionFeedback: feedback,
          });
        } catch (repErr: any) {
          if (signal?.aborted || repErr?.name === 'AbortError' || !isRequestActive()) {
            return { status: 'stale' };
          }
          throw repErr;
        }

        if (!isRequestActive() || signal?.aborted) {
          return { status: 'stale' };
        }

        emitPhase('parsing');
        const validatedRepTurn = validateGeneratedTurn(regeneratedRaw);
        const retryCheck = detectRepeatedTurnContent({
          candidateTurn: validatedRepTurn,
          previousTurn: currentTurn,
          recentHistory: priorHistoryBeforePendingAction,
          action: canonicalAction,
        });

        repetitionCheck = retryCheck;
        if (!retryCheck.isRepeated) {
          nextTurn = validatedRepTurn;
          repetitionRegenerated = true;
          break;
        }
      }

      if (repetitionCheck.isRepeated) {
        const repeatMsg =
          `The ${resolvedProvider === 'deepseek' ? 'DeepSeek' : 'Gemini'} model repeated the previous scene beat even after ${repetitionAttempts} anti-repetition retries. ` +
          `NovelCraft stopped before saving a duplicate turn. Try clicking Continue Scene again, or type a brief action or AI Direction cue to steer the next beat.`;
        throw new StoryGenerationError(repeatMsg, {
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
            model: nextTurn.diagnostics?.model || resolvedModel,
            realApiCalled: true,
            apiStatus: nextTurn.diagnostics?.apiStatus || 200,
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
            canonicalPlayerActionKind: canonicalAction.kind,
            promptPreview: nextTurn.diagnostics?.promptPreview || '',
            repetitionGuard: {
              detected: true,
              regenerated: false,
              attempts: repetitionAttempts,
              initialSimilarityScore: initialRepetitionSimilarity,
              resolvedSimilarityScore: repetitionCheck.similarityScore,
              blocked: true,
              reason: repetitionCheck.reason,
            },
            failureState: 'parsing_failed',
            errorDetails: redactSensitiveDetails(repetitionCheck.reason || repeatMsg),
          },
        });
      }
    }

    // Pre-commit Continuity & Choice-Perspective Validation:
    // If any error-severity continuity contradiction (repeated first day, repeated first class,
    // known NPC treated as stranger, protagonist House outsider phrasing in choices, epistemic leak)
    // is detected, perform 1 targeted regeneration call with explicit correction feedback.
    let continuityCheck = validateTurnContinuityAndPerspective({
      turn: nextTurn,
      storyMemory: ensuredMemoryResult.memory,
      timelineSnapshot: memoryRetrieval.timelineSnapshot,
      scheduleContext: memoryRetrieval.scheduleContext,
      eventLedger: ensuredMemoryResult.memory.eventLedger,
      playerCharacterProfile,
      activeBook: effectiveBook,
      characters,
      characterProfiles: activeStory?.extractedCharacterProfiles,
      storyBibleText: activeStoryBibleText,
      playerAction: actionText,
      recentHistory: synchronousHistory,
    });
    let continuityRegenerated = false;

    if (!continuityCheck.passed && continuityCheck.issues.some((i) => i.severity === 'error')) {
      try {
        emitPhase('generating');
        const regeneratedRaw = await generateTurn({
          ...baseGenerateParams,
          requestId: `${requestId}_contfix`,
          isRetry: true,
          continuityCorrectionFeedback: continuityCheck.correctionFeedback,
        });
        if (!isRequestActive()) {
          return { status: 'stale' };
        }
        emitPhase('parsing');
        const validatedRegen = validateGeneratedTurn(regeneratedRaw);
        nextTurn = validatedRegen;
        continuityRegenerated = true;
        continuityCheck = validateTurnContinuityAndPerspective({
          turn: nextTurn,
          storyMemory: ensuredMemoryResult.memory,
          timelineSnapshot: memoryRetrieval.timelineSnapshot,
          scheduleContext: memoryRetrieval.scheduleContext,
          eventLedger: ensuredMemoryResult.memory.eventLedger,
          playerCharacterProfile,
          activeBook: effectiveBook,
          characters,
          characterProfiles: activeStory?.extractedCharacterProfiles,
          storyBibleText: activeStoryBibleText,
          playerAction: actionText,
          recentHistory: synchronousHistory,
        });
      } catch {
        // If targeted regeneration fails (e.g. network hiccup), continue with original validated turn
        // and record the continuity check status in diagnostics rather than crashing progress.
      }
    }

    // Pre-commit Canon Validation: detect contradictions against retrieved/universe canon
    // AND explicit Book Canon Facts & Rules / AU Overrides, auto-correct unambiguous strict-canon errors,
    // attempt 1 targeted regeneration for relationship/Canon Fact denials, and pause for user review if unresolved.
    let canonValidation = validateTurnAgainstCanon({
      turn: nextTurn,
      collection: resolvedCanon.collection,
      bookConfig: resolvedCanon.config,
      storyBibleText: activeStoryBibleText,
      gameBibleText,
      storyMemory: ensuredMemoryResult.memory,
      bookCanonRules: activeStory?.extractedContinuityRules,
      playerAction: actionText,
      recentHistory: synchronousHistory,
      autoCorrectUnambiguous: params.autoCorrectCanonOverride,
    });

    if (canonValidation.correctionFeedback && resolvedCanon.config.adherenceMode !== 'flexible_canon') {
      try {
        emitPhase('generating');
        const canonRegenRaw = await generateTurn({
          ...baseGenerateParams,
          requestId: `${requestId}_canonfix`,
          isRetry: true,
          continuityCorrectionFeedback: [
            baseGenerateParams.continuityCorrectionFeedback,
            canonValidation.correctionFeedback,
          ]
            .filter(Boolean)
            .join('\n\n'),
        });
        if (!isRequestActive()) {
          return { status: 'stale' };
        }
        emitPhase('parsing');
        const validatedCanonRegen = validateGeneratedTurn(canonRegenRaw);
        nextTurn = validatedCanonRegen;
        canonValidation = validateTurnAgainstCanon({
          turn: nextTurn,
          collection: resolvedCanon.collection,
          bookConfig: resolvedCanon.config,
          storyBibleText: activeStoryBibleText,
          gameBibleText,
          storyMemory: ensuredMemoryResult.memory,
          bookCanonRules: activeStory?.extractedContinuityRules,
          playerAction: actionText,
          recentHistory: synchronousHistory,
          autoCorrectUnambiguous: params.autoCorrectCanonOverride,
        });
      } catch {
        // Keep original turn & canonValidation report if targeted regeneration fails
      }
    }

    nextTurn = canonValidation.validatedTurn;
    const baseDiag = nextTurn.diagnostics || {
      timestamp: Date.now(),
      startedAt,
      requestId,
      bookId: activeBook?.id || 'active_book',
      provider: resolvedProvider,
      model: resolvedModel,
      realApiCalled: true,
      isMock: false,
      isFallback: false,
      isCached: false,
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
      includedStoryBible: Boolean(activeStoryBibleText),
      storyBibleLength: (activeStoryBibleText || '').length,
      includedSummary: Boolean(combinedStorySummary),
      includedRulesCount: activeStory?.extractedContinuityRules?.length || 0,
      includedCharacterProfilesCount: injectStoryBible
        ? activeStory?.extractedCharacterProfiles?.length || 0
        : 0,
      includedRecentTurnsCount: synchronousHistory.length,
      lastPlayerAction: actionText,
      promptPreview: '',
    };
    nextTurn = {
      ...nextTurn,
      diagnostics: {
        ...baseDiag,
        retrievedMemoryCount:
          baseDiag.retrievedMemoryCount ?? memoryRetrieval.retrievedMemoryCount,
        memoryCharactersScoped:
          baseDiag.memoryCharactersScoped ?? memoryRetrieval.charactersScoped,
        memorySectionChars:
          baseDiag.memorySectionChars ?? memoryRetrieval.promptSection.length,
        memorySummaryPreview:
          baseDiag.memorySummaryPreview ?? (memoryRetrieval.summaryPreview || undefined),
        retrievedMemoryItems:
          baseDiag.retrievedMemoryItems ?? memoryRetrieval.retrievedItemsMetadata,
        omittedMemories: baseDiag.omittedMemories ?? memoryRetrieval.omittedMemories,
        omittedMemoriesCount:
          baseDiag.omittedMemoriesCount ?? memoryRetrieval.omittedMemories.length,
        continuityTimelineSnapshot:
          baseDiag.continuityTimelineSnapshot ?? memoryRetrieval.timelineSnapshot,
        dialogueSuggestionContext:
          baseDiag.dialogueSuggestionContext ?? memoryRetrieval.dialogueSuggestionContext,
        continuityValidation: {
          passed: continuityCheck.passed,
          issues: continuityCheck.issues.map((i) => i.message),
          regenerated: continuityRegenerated,
        },
        canonicalPlayerActionKind: canonicalAction.kind,
        repetitionGuard: {
          detected: repetitionDetected,
          regenerated: repetitionRegenerated,
          attempts: repetitionAttempts,
          initialSimilarityScore: initialRepetitionSimilarity,
          resolvedSimilarityScore: repetitionCheck.similarityScore,
          ...(repetitionCheck.reason ? { reason: repetitionCheck.reason } : {}),
        },
        retrievedCanonCount:
          baseDiag.retrievedCanonCount ??
          (canonRetrieval.enabled ? canonRetrieval.retrievedEntries.length : 0),
        canonEntitiesRetrieved:
          baseDiag.canonEntitiesRetrieved ??
          (canonRetrieval.enabled
            ? canonRetrieval.retrievedEntries.map((e) => e.canonicalName)
            : undefined),
        canonSectionChars: baseDiag.canonSectionChars ?? canonRetrieval.promptSection.length,
        canonAuOverridesAppliedCount:
          baseDiag.canonAuOverridesAppliedCount ??
          (canonRetrieval.enabled ? canonRetrieval.effectiveDeviations.length : 0),
        canonContradictionsDetected: canonValidation.report.contradictions.length,
        canonAutoCorrectedCount: canonValidation.report.autoCorrectedCount,
        canonFactsReport: baseDiag.canonFactsReport ?? canonRetrieval.canonFactsReport,
        ...(nextTurn.activeInteraction?.interactionId
          ? { activeInteractionId: nextTurn.activeInteraction.interactionId }
          : {}),
        ...(nextTurn.interactionDecision
          ? { interactionDecision: nextTurn.interactionDecision }
          : {}),
      },
    };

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
      worldMaps: resolvedWorldMaps,
      mapLocations: resolvedMapLocations,
      mapMarkers: resolvedMapMarkers,
      authoritativeScene,
      activeStory,
      activeBook: effectiveBook,
      requestStartAuthoritativeLocation: resolvedAuthLoc,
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
      getLatestAuthoritativeLocation: params.getLatestAuthoritativeLocation,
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

