import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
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

export type StoryGenerationPhase =
  | 'idle'
  | 'generating'
  | 'parsing'
  | 'saving'
  | 'ready'
  | 'error';

export interface HistoryBeat {
  id?: string;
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

/**
 * Converts persisted ImportedMessage records into compact AI context history beats,
 * preserving pure narration turns cleanly without fabricating dialogue.
 */
export function buildHistoryFromMessages(
  messages?: ImportedMessage[],
  limit: number = 12
): HistoryBeat[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    return [];
  }

  return messages.slice(-limit).map((m) => {
    const cleanNarrative = m.narrative ? DeepSeekParser.cleanProse(m.narrative).trim() : '';
    const cleanContent = m.content ? DeepSeekParser.cleanProse(m.content).trim() : '';

    if (m.classification === 'narration') {
      return {
        id: m.id,
        speaker: '',
        dialogue: '',
        narration: cleanNarrative || cleanContent,
      };
    }

    return {
      id: m.id,
      speaker: m.speaker || '',
      dialogue: cleanContent,
      ...(cleanNarrative ? { narration: cleanNarrative } : {}),
    };
  });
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
      ? cp.segments.map((seg, idx) => ({
          ...seg,
          id: seg.id || `seg_${idx}`,
          speaker:
            seg.speaker && !INVALID_SPEAKERS.has(seg.speaker.toLowerCase().trim())
              ? seg.speaker
              : '',
          text: seg.text ? DeepSeekParser.cleanProse(seg.text).trim() : '',
          narration: seg.narration ? DeepSeekParser.cleanProse(seg.narration).trim() : undefined,
        }))
      : undefined;

  const rawCpDialogue = cp.lastDialogue ? DeepSeekParser.cleanProse(cp.lastDialogue).trim() : '';
  const { cleanDialogue: finalDialogue, choices: extractedChoices } = rawCpDialogue
    ? DeepSeekParser.extractChoices(rawCpDialogue)
    : { cleanDialogue: '', choices: [] };
  const cleanNarration = cp.narration ? DeepSeekParser.cleanProse(cp.narration).trim() : undefined;

  const segmentsHaveAnySpeech = Boolean(
    restoredSegments && restoredSegments.some((seg) => seg.text && seg.text.trim().length > 0)
  );
  const isNarrationOnlyCp =
    !finalDialogue &&
    !rawCpDialogue &&
    !segmentsHaveAnySpeech &&
    Boolean(cleanNarration || (restoredSegments && restoredSegments.some((s) => s.narration)));

  const dialogue = restoredSegments
    ? restoredSegments[0].text
    : isNarrationOnlyCp
    ? ''
    : finalDialogue || rawCpDialogue || '';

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
    characters: cp.characters || [],
    speaker: dialogue ? speaker : '',
    dialogue,
    narration: restoredSegments ? restoredSegments[0].narration : cleanNarration,
    segments: restoredSegments && restoredSegments.length > 1 ? restoredSegments : undefined,
    choices,
    isDecisionPoint: choices.length > 0,
  };

  return {
    turn,
    history: buildHistoryFromMessages(repairedStory.parsedMessages, 12),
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
      ? turn.segments.map((seg, idx) => ({
          ...seg,
          id: seg.id || `seg_${idx}`,
          speaker: seg.speaker ? seg.speaker.trim() : '',
          text: seg.text ? seg.text.trim() : '',
          narration: seg.narration ? seg.narration.trim() : undefined,
        }))
      : undefined;

  const cleanNarration = turn.narration ? turn.narration.trim() : undefined;
  const cleanDialogue = turn.dialogue ? turn.dialogue.trim() : '';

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
    ? (normalizedSegments ? normalizedSegments[0].speaker : turn.speaker) || turn.speaker || 'Narrator'
    : '';

  return {
    ...turn,
    narration: normalizedSegments ? normalizedSegments[0].narration : cleanNarration,
    dialogue: effectiveFirstDialogue,
    speaker: effectiveFirstSpeaker,
    segments:
      normalizedSegments && normalizedSegments.length > 1 ? normalizedSegments : undefined,
    choices: normalizedChoices,
    isDecisionPoint: normalizedChoices.length > 0,
  };
}

export function buildTurnHistoryBeats(turn: StoryTurn, timestamp: number): HistoryBeat[] {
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

  return turnBeats.map((seg, sIdx) => ({
    id: `hist_${timestamp}_${sIdx}`,
    speaker: seg.text && seg.text.trim() ? seg.speaker || 'Narrator' : '',
    dialogue: seg.text || '',
    ...(seg.narration ? { narration: seg.narration } : {}),
  }));
}

export function buildPendingHistoryWithPlayerAction(
  currentTurn: StoryTurn,
  history: HistoryBeat[],
  actionText: string
): HistoryBeat[] {
  const currentTurnBeats =
    currentTurn.segments && currentTurn.segments.length > 0
      ? currentTurn.segments.map((seg) => ({
          speaker: seg.speaker,
          dialogue: seg.text,
          narration: seg.narration,
        }))
      : [
          {
            speaker: currentTurn.speaker,
            dialogue: currentTurn.dialogue,
            narration: currentTurn.narration,
          },
        ];

  const lastRecorded = history[history.length - 1];
  const lastCurrentBeat = currentTurnBeats[currentTurnBeats.length - 1];
  const currentAlreadyInHistory = Boolean(
    lastRecorded &&
      lastCurrentBeat &&
      (lastRecorded.dialogue || '') === (lastCurrentBeat.dialogue || '') &&
      (lastRecorded.narration || '') === (lastCurrentBeat.narration || '')
  );

  const playerBeat: HistoryBeat = {
    speaker: 'Player',
    dialogue: actionText,
  };

  return [
    ...history,
    ...(currentAlreadyInHistory ? [] : currentTurnBeats),
    playerBeat,
  ];
}

export interface ExecuteStoryProgressionParams {
  requestId: string;
  isRequestActive: () => boolean;
  actionText: string;
  currentTurn: StoryTurn;
  history: HistoryBeat[];
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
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
  fetchImpl?: typeof fetch;
  streamOverride?: boolean;
}

export type ExecuteStoryProgressionResult =
  | { status: 'stale' }
  | {
      status: 'committed';
      nextTurn: StoryTurn;
      nextHistory: HistoryBeat[];
      updatedStory: ImportedStoryRecord | null;
      updatedBook: BookRecord | null;
      turnTimestamp: number;
    };

/**
 * Atomic, request-guarded story progression lifecycle:
 * generating -> parsing -> saving -> ready (or error)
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
    isRequestActive,
    actionText,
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

  try {
    emitPhase('generating');

    const synchronousHistory = buildPendingHistoryWithPlayerAction(
      currentTurn,
      history,
      actionText
    );

    const injectStoryBible = shouldInjectStoryBibleIntoPrompt(activeBook, activeStory);
    const activeStoryBibleText = injectStoryBible
      ? getUsableStoryBibleText(activeStory)
      : undefined;

    const rawNextTurn = await generateTurn({
      requestId,
      bookId: activeBook?.id,
      backgrounds,
      characters,
      currentScene: {
        id: authoritativeScene?.id || currentTurn.sceneId || 'runtime_scene',
        name: authoritativeScene?.name || 'Runtime Scene',
        backgroundId: effectiveBackgroundId,
        characters: stagedCharacters.map((c) => ({ ...c })),
        lighting: authoritativeScene?.lighting || currentTurn.lighting,
        createdAt: authoritativeScene?.createdAt || Date.now(),
        updatedAt: Date.now(),
      },
      history: synchronousHistory,
      playerAction: actionText,
      aiConfig,
      storyBibleText: activeStoryBibleText,
      characterProfiles: injectStoryBible ? activeStory?.extractedCharacterProfiles : undefined,
      storySoFarSummary: activeStory?.editableSummary,
      continuityRules: injectStoryBible ? activeStory?.extractedContinuityRules : undefined,
      gameBibleText:
        activeStory?.gameBibleText || activeStory?.originalGameBibleText || activeBook?.gameBibleText,
      playerCharacterProfile,
      onTelemetry: (telemetry) => {
        if (isRequestActive()) {
          onTelemetry?.(telemetry);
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
          includedSummary: Boolean(activeStory?.editableSummary),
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

    const turnTimestamp = Date.now();
    const assistantHistoryBeats = buildTurnHistoryBeats(nextTurn, turnTimestamp);
    const nextHistory = [...synchronousHistory, ...assistantHistoryBeats].slice(-16);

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

    let updatedStory: ImportedStoryRecord | null = null;
    let updatedBook: BookRecord | null = null;

    if (activeStory) {
      const newPlayerMessage: ImportedMessage = {
        id: `msg_${turnTimestamp}_player`,
        role: 'user',
        speaker: 'Player',
        content: actionText,
        classification: 'action',
        timestamp: turnTimestamp,
      };

      const newAssistantMessages: ImportedMessage[] = turnBeats.map((seg, sIdx) => {
        const hasSpeech = Boolean(seg.text && seg.text.trim().length > 0);
        return {
          id: `msg_${turnTimestamp}_assistant_${sIdx}`,
          role: 'assistant',
          speaker: hasSpeech ? seg.speaker || 'Narrator' : 'Narrator',
          content: hasSpeech ? seg.text : seg.narration || '',
          ...(seg.narration ? { narrative: seg.narration } : {}),
          classification: hasSpeech ? 'dialogue' : 'narration',
          timestamp: turnTimestamp + 1 + sIdx,
        };
      });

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

      updatedStory = {
        ...activeStory,
        updatedAt: turnTimestamp,
        lastPlayerAction: actionText,
        parsedMessages: [
          ...(activeStory.parsedMessages || []),
          newPlayerMessage,
          ...newAssistantMessages,
        ],
        continuationPoint: {
          sceneId:
            authoritativeScene && nextTurn.backgroundId === authoritativeScene.backgroundId
              ? authoritativeScene.id
              : currentTurn.backgroundId === nextTurn.backgroundId
              ? currentTurn.sceneId
              : undefined,
          lastSpeaker: nextTurn.speaker,
          lastDialogue: nextTurn.dialogue,
          narration: nextTurn.narration,
          ...(nextTurn.segments && nextTurn.segments.length > 0
            ? { segments: nextTurn.segments }
            : {}),
          backgroundId: nextTurn.backgroundId,
          lighting:
            authoritativeScene && nextTurn.backgroundId === authoritativeScene.backgroundId
              ? authoritativeScene.lighting
              : undefined,
          characters: nextTurn.characters,
          choices: nextTurn.choices,
        },
        pendingAssets: nextPendingRegistry,
        lastAiRequestDiagnostics: nextTurn.diagnostics,
      };

      if (activeBook) {
        updatedBook = {
          ...activeBook,
          pendingAssets: nextPendingRegistry,
          updatedAt: turnTimestamp,
          lastPlayedAt: turnTimestamp,
        };
      }

      emitPhase('saving');
      try {
        await repository.saveImportedStory(updatedStory);
        if (updatedBook) {
          await repository.saveBook(updatedBook);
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
        updatedAt: turnTimestamp,
        lastPlayedAt: turnTimestamp,
      };
      emitPhase('saving');
      try {
        await repository.saveBook(updatedBook);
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
  aiConfig: AiProviderConfig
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
    diagnostics: {
      timestamp: now,
      startedAt: now,
      completedAt: now,
      elapsedMs: 0,
      totalGenerationDurationMs: 0,
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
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

