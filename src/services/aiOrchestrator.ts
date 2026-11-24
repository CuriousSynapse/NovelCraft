import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  CharacterPosition,
  StoryTurn,
  AiProviderConfig,
  SceneConfig,
  StoryChoice,
  AiRequestDiagnostics,
  NarrativeMode,
  SceneCharacterPlacement,
  LiveGenerationTelemetry,
  PromptSizeBreakdown,
  MinimalDiagnosticResult,
  AiDirectionConfig,
  StoryMemoryState,
  TurnMemoryUpdatePayload,
} from '../types/vn';
import { DeepSeekParser } from './deepseekParser';
import {
  retrieveRelevantMemoryForPrompt,
  MemoryRetrievalResult,
} from './storyMemoryService';
import { CanonRetrievalResult } from './canonKnowledgeService';
import {
  compileAiDirectionItems,
  formatAiDirectionPromptSection,
} from './aiDirectionService';
import {
  normalizeAssetSlug,
  prettifyAssetName,
  resolveBackgroundAsset,
  resolveCharacterAsset,
  isNonSpriteSpeaker,
} from './assetMatcher';
import { formatPlayerProfilePromptSection } from './playerCharacterProfileService';
import { DEFAULT_CHARACTER_POSITION } from './stagePositioning';
import {
  getAvailableCharacterExpressions,
  identifyProtagonistCharacter,
  resolveValidExpressionForCharacter,
} from './storyStageDirector';
import { selectCharacterExpressionForBeat } from './expressionSelectionService';
import { resolveTurnSceneTransition } from './sceneTransitionService';
import {
  boundedHistorySlice,
  executeTimedStreamRequest,
  redactSensitiveDetails,
  resolveTimeoutConfig,
  StoryGenerationError,
  TimeoutSettings,
} from './streamReliability';

export interface HistoryTurnInput {
  id?: string;
  role?: 'user' | 'assistant';
  turnId?: string;
  speaker: string;
  dialogue: string;
  narration?: string;
}

export interface GenerateStoryBeatParams {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  currentScene?: SceneConfig | null;
  history: HistoryTurnInput[];
  playerAction?: string;
  aiDirection?: AiDirectionConfig | null;
  aiConfig?: AiProviderConfig | null;
  storyBibleText?: string;
  characterProfiles?: any[];
  storySoFarSummary?: string;
  continuityRules?: string[];
  gameBibleText?: string;
  playerCharacterProfile?: any;
  activeBook?: BookRecord | null;
  savedScenes?: SceneConfig[];
  manualLocationOverride?: boolean;
  currentLocationName?: string;
  currentLocationDescription?: string;
  detectedCharacters?: string[];
  storyMemory?: StoryMemoryState | null;
  memoryRetrieval?: MemoryRetrievalResult;
  canonRetrieval?: CanonRetrievalResult;
  requestId?: string;
  playerActionId?: string;
  isRetry?: boolean;
  bookId?: string;
  onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
  onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
  fetchImpl?: typeof fetch;
  timeoutOverrides?: Partial<TimeoutSettings>;
  streamOverride?: boolean;
}

export class AiOrchestrator {
  /**
   * Generates the next story turn strictly constrained by registered assets.
   */
  static async advanceStory(params: GenerateStoryBeatParams): Promise<StoryTurn> {
    const {
      backgrounds,
      characters,
      currentScene,
      history,
      playerAction,
      aiDirection,
      aiConfig,
      storyBibleText,
      characterProfiles,
      storySoFarSummary,
      continuityRules,
      gameBibleText,
      playerCharacterProfile,
      activeBook,
      onTelemetry,
      fetchImpl,
      timeoutOverrides,
    } = params;

    const aiDirectionSection = formatAiDirectionPromptSection(aiDirection);
    const aiDirectionItems = compileAiDirectionItems(aiDirection);

    const timeouts = resolveTimeoutConfig(aiConfig, timeoutOverrides);
    const boundedHistory = boundedHistorySlice(history || [], 36, 1600, 20000);
    const normalizedPlayerAction = (playerAction || '').replace(/\s+/g, ' ').trim();
    const tailBeat = boundedHistory[boundedHistory.length - 1];
    const tailDuplicatesPendingAction = Boolean(
      normalizedPlayerAction &&
        tailBeat &&
        (tailBeat.role === 'user' || tailBeat.speaker === 'Player') &&
        ((params.playerActionId && tailBeat.id === params.playerActionId) ||
          (tailBeat.dialogue || '').replace(/\s+/g, ' ').trim() === normalizedPlayerAction)
    );
    const priorHistory = tailDuplicatesPendingAction
      ? boundedHistory.slice(0, -1)
      : boundedHistory;
    const includedTurnIds = Array.from(
      new Set(
        priorHistory
          .map((h) => h.turnId || h.id)
          .filter((val): val is string => Boolean(val))
      )
    );
    const startedAt = Date.now();

    const provider: 'gemini' | 'deepseek' = aiConfig?.provider === 'gemini' ? 'gemini' : 'deepseek';
    const isDeepSeekThinking = Boolean(
      aiConfig?.thinkingMode || aiConfig?.deepseekModel === 'deepseek-reasoner'
    );
    const requestedGeminiModel =
      aiConfig?.geminiModel ||
      (aiConfig?.model === 'gemini-3.1-flash-lite' || aiConfig?.model === 'gemini-4-hydrogen'
        ? aiConfig.model
        : 'auto');
    const modelName =
      provider === 'deepseek'
        ? isDeepSeekThinking &&
          (!aiConfig?.deepseekModel || aiConfig?.deepseekModel === 'deepseek-chat')
          ? 'deepseek-reasoner'
          : aiConfig?.deepseekModel || 'deepseek-chat'
        : requestedGeminiModel === 'gemini-3.1-flash-lite'
        ? 'gemini-3.1-flash-lite'
        : 'gemini-4-hydrogen';
    const useStreaming =
      typeof params.streamOverride === 'boolean'
        ? params.streamOverride
        : !aiConfig?.preferNonStreamingFallback;

    const narrativeMode = aiConfig?.narrativeMode || 'novel_roleplay';

    const safeStoryBibleExcerpt = storyBibleText
      ? storyBibleText.slice(0, 400).trim() + (storyBibleText.length > 400 ? '...' : '')
      : 'None attached';

    const safeRecentHistoryExcerpt = priorHistory
      .slice(-4)
      .map((h) => {
        const parts: string[] = [];
        if (h.narration) parts.push(`[Narrative]: ${h.narration.slice(0, 80)}`);
        if (h.dialogue) parts.push(`${h.speaker ? `${h.speaker}: ` : ''}${h.dialogue.slice(0, 100)}`);
        return parts.join('\n');
      })
      .filter(Boolean)
      .join('\n');

    const memoryRetrieval: MemoryRetrievalResult | undefined =
      params.memoryRetrieval ||
      (params.storyMemory
        ? retrieveRelevantMemoryForPrompt({
            storyMemory: params.storyMemory,
            currentScene,
            playerAction,
            history: priorHistory,
            ctx: {
              characters,
              characterProfiles,
              detectedCharacters: params.detectedCharacters,
              playerCharacterProfile,
            },
          })
        : undefined);
    const storyMemoryPrompt = memoryRetrieval?.promptSection || '';
    const canonRetrieval = params.canonRetrieval;
    const canonKnowledgePrompt = canonRetrieval?.promptSection || '';

    const promptPreview = [
      `[AI Provider]: ${provider.toUpperCase()} (${modelName})`,
      `[Timeouts]: Total ${Math.round(timeouts.totalTimeoutMs / 1000)}s · Stream Stall ${Math.round(
        timeouts.inactivityTimeoutMs / 1000
      )}s`,
      `[Narrative Mode]: ${
        narrativeMode === 'novel_roleplay'
          ? 'Novel-style Roleplay (Extended Scene Beats)'
          : narrativeMode === 'interactive_dialogue'
          ? 'Interactive Dialogue (Fast Turns)'
          : 'Free-flowing Roleplay'
      }`,
      provider === 'deepseek'
        ? `[Thinking Mode]: ${
            isDeepSeekThinking
              ? `Enabled (Reasoning Effort: ${aiConfig?.reasoningEffort || 'high'})`
              : 'Disabled'
          }`
        : '',
      `[Authoritative Story Bible Attached]: ${
        storyBibleText
          ? `Yes (${storyBibleText.length} chars, ${continuityRules?.length || 0} explicit rules)`
          : 'No'
      }`,
      storyBibleText ? `[Story Bible Excerpt]:\n${safeStoryBibleExcerpt}` : '',
      memoryRetrieval && memoryRetrieval.retrievedMemoryCount > 0
        ? `[Structured Story Memory]: ${memoryRetrieval.summaryPreview} (${memoryRetrieval.retrievedMemoryCount} items, ${storyMemoryPrompt.length} chars)`
        : '',
      canonRetrieval && canonRetrieval.enabled && canonKnowledgePrompt.length > 0
        ? `[Canon Knowledge]: ${canonRetrieval.collectionName || 'Universe Canon'} (${canonRetrieval.summaryPreview}, ${canonKnowledgePrompt.length} chars)`
        : '',
      storySoFarSummary ? `[Story Summary]: ${storySoFarSummary.slice(0, 200)}...` : '',
      `[Character Profiles Included]: ${characterProfiles?.length || 0} characters`,
      `[Recent Turns in Context Window]: ${priorHistory.length} turns`,
      safeRecentHistoryExcerpt ? `[Recent Context]:\n${safeRecentHistoryExcerpt}` : '',
      `[Current Location/Scene Background]: ${currentScene?.backgroundId || 'Default'}`,
      `[Latest Player Action Submitted]: "${playerAction || 'Continue scene'}"`,
      aiDirectionItems.length > 0
        ? `[Additional Player Direction (${
            aiDirection?.scope === 'until_disabled' ? 'Ongoing' : 'This turn only'
          })]:\n${aiDirectionItems.map((item) => `- ${item}`).join('\n')}`
        : '',
      `[Instruction]: Continue directly from continuation point respecting canon without plot restart.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const requestId =
      params.requestId || `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const bookId = params.bookId || currentScene?.id || 'active_book';

    const playerProfileFormatted = formatPlayerProfilePromptSection(playerCharacterProfile);
    const estimatedHistoryChars = priorHistory.reduce(
      (sum, h) => sum + (h.narration?.length || 0) + (h.dialogue?.length || 0) + (h.speaker?.length || 0),
      0
    );
    const estimatedProfilesChars = (characterProfiles || []).reduce(
      (sum, cp) => sum + String(cp?.name || '').length + String(cp?.personality || '').slice(0, 240).length,
      0
    );
    const clientPromptBreakdown: PromptSizeBreakdown = {
      systemChars: 1850 + backgrounds.length * 48 + characters.length * 72,
      gameBibleChars: (gameBibleText || '').slice(0, 6000).length,
      storyBibleChars: (storyBibleText || '').slice(0, 6000).length + (continuityRules || []).slice(0, 30).join('\n').length,
      playerProfileChars: playerProfileFormatted.slice(0, 4500).length,
      characterProfilesChars: estimatedProfilesChars,
      summaryChars: (storySoFarSummary || '').slice(0, 2500).length,
      historyChars: estimatedHistoryChars,
      sceneChars: JSON.stringify(currentScene?.characters || []).length + (currentScene?.backgroundId?.length || 12),
      playerActionChars: (playerAction || 'Continue the scene').length,
      aiDirectionChars: aiDirectionSection.length,
      storyMemoryChars: storyMemoryPrompt.length,
      canonKnowledgeChars: canonKnowledgePrompt.length,
      totalPromptChars: 0,
    };
    clientPromptBreakdown.totalPromptChars =
      clientPromptBreakdown.systemChars +
      clientPromptBreakdown.gameBibleChars +
      clientPromptBreakdown.storyBibleChars +
      clientPromptBreakdown.playerProfileChars +
      clientPromptBreakdown.characterProfilesChars +
      clientPromptBreakdown.summaryChars +
      clientPromptBreakdown.historyChars +
      clientPromptBreakdown.sceneChars +
      clientPromptBreakdown.playerActionChars +
      (clientPromptBreakdown.aiDirectionChars || 0) +
      (clientPromptBreakdown.storyMemoryChars || 0) +
      (clientPromptBreakdown.canonKnowledgeChars || 0);

    const diagnostics: AiRequestDiagnostics = {
      requestId,
      ...(params.playerActionId ? { playerActionId: params.playerActionId } : {}),
      isRetry: Boolean(params.isRetry),
      bookId,
      timestamp: startedAt,
      startedAt,
      provider,
      model: modelName,
      realApiCalled: false,
      isMock: false,
      isFallback: false,
      isCached: false,
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
      includedStoryBible: Boolean(storyBibleText && storyBibleText.trim().length > 0),
      storyBibleLength: storyBibleText ? storyBibleText.length : 0,
      includedSummary: Boolean(storySoFarSummary && storySoFarSummary.trim().length > 0),
      includedRulesCount: continuityRules ? continuityRules.length : 0,
      includedCharacterProfilesCount: characterProfiles ? characterProfiles.length : 0,
      includedRecentTurnsCount: priorHistory.length,
      historyTurnsCount: priorHistory.length,
      includedTurnIds,
      lastPlayerAction: playerAction || 'Continue scene',
      promptChars: clientPromptBreakdown.totalPromptChars,
      promptBreakdown: clientPromptBreakdown,
      ...(memoryRetrieval
        ? {
            retrievedMemoryCount: memoryRetrieval.retrievedMemoryCount,
            memoryCharactersScoped: memoryRetrieval.charactersScoped,
            memorySectionChars: storyMemoryPrompt.length,
            memorySummaryPreview: memoryRetrieval.summaryPreview || undefined,
          }
        : {}),
      ...(canonRetrieval && canonRetrieval.enabled
        ? {
            retrievedCanonCount: canonRetrieval.retrievedEntries.length,
            canonEntitiesRetrieved: canonRetrieval.retrievedEntries.map((e) => e.canonicalName),
            canonSectionChars: canonKnowledgePrompt.length,
            canonAuOverridesAppliedCount: canonRetrieval.effectiveDeviations.length,
          }
        : {}),
      promptPreview,
    };

    let apiResult: { rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> };

    if (provider === 'deepseek') {
      apiResult = await this.callDeepSeekApi({
        apiKey: aiConfig?.deepseekApiKey || '',
        baseURL: aiConfig?.deepseekBaseUrl || 'https://api.deepseek.com',
        model: modelName,
        thinkingMode: aiConfig?.thinkingMode,
        reasoningEffort: aiConfig?.reasoningEffort || 'high',
        narrativeMode,
        maxTokens: aiConfig?.maxOutputTokens || 4096,
        stream: useStreaming,
        prepStartedAt: startedAt,
        backgrounds,
        characters,
        currentScene,
        currentLocationName: params.currentLocationName,
        currentLocationDescription: params.currentLocationDescription,
        manualLocationOverride: params.manualLocationOverride,
        history: priorHistory,
        includedTurnIds,
        playerAction,
        playerActionId: params.playerActionId,
        isRetry: Boolean(params.isRetry),
        aiDirectionText: aiDirectionSection || undefined,
        premise: aiConfig?.storyPremise,
        storyBibleText,
        characterProfiles,
        storySoFarSummary,
        continuityRules,
        storyMemoryPrompt: storyMemoryPrompt || undefined,
        memoryRetrieval,
        canonKnowledgePrompt: canonKnowledgePrompt || undefined,
        canonRetrieval,
        gameBibleText,
        playerCharacterProfile,
        activeBook,
        requestId,
        bookId,
        timeouts,
        baseDiagnostics: diagnostics,
        onTelemetry,
        onDebugRequestPayload: params.onDebugRequestPayload,
        fetchImpl,
      });
    } else if (provider === 'gemini') {
      const geminiScene = currentScene
        ? {
            ...currentScene,
            name:
              params.currentLocationName ||
              (currentScene.name && currentScene.name !== 'Runtime Scene'
                ? currentScene.name
                : currentScene.backgroundId),
          }
        : undefined;
      apiResult = await this.callServerGeminiApi({
        backgrounds,
        characters,
        currentScene: geminiScene,
        history: priorHistory,
        playerAction,
        aiDirectionText: aiDirectionSection || undefined,
        premise: aiConfig?.storyPremise,
        storyBibleText,
        characterProfiles,
        storySoFarSummary,
        continuityRules,
        storyMemoryPrompt: storyMemoryPrompt || undefined,
        memoryRetrieval,
        canonKnowledgePrompt: canonKnowledgePrompt || undefined,
        canonRetrieval,
        gameBibleText,
        playerCharacterProfile,
        activeBook,
        narrativeMode,
        requestedModel: requestedGeminiModel,
        stream: useStreaming,
        prepStartedAt: startedAt,
        promptBreakdown: clientPromptBreakdown,
        requestId,
        bookId,
        timeouts,
        baseDiagnostics: diagnostics,
        onTelemetry,
        onDebugRequestPayload: params.onDebugRequestPayload,
        fetchImpl,
      });
    } else {
      throw new StoryGenerationError(
        `Unsupported AI provider: "${provider}". Please choose DeepSeek or Gemini in AI Settings.`,
        {
          category: 'provider_error',
          failureState: 'not_submitted',
          diagnostics,
        }
      );
    }

    const processingStart = Date.now();
    onTelemetry?.({
      requestId,
      provider,
      model: apiResult.diagnostics?.model || modelName,
      startedAt,
      elapsedMs: Math.max(0, processingStart - startedAt),
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
      streamingActive: Boolean(apiResult.diagnostics?.streamingActive),
      chunksReceived: apiResult.diagnostics?.chunksReceived || 0,
      thoughtChunksReceived: apiResult.diagnostics?.thoughtChunksReceived || 0,
      charsReceived: apiResult.diagnostics?.charsReceived || 0,
      phase: 'parsing',
      lastActivityAt: processingStart,
      promptChars: apiResult.diagnostics?.promptChars ?? clientPromptBreakdown.totalPromptChars,
      requestPrepDurationMs: apiResult.diagnostics?.requestPrepDurationMs,
      submittedAt: apiResult.diagnostics?.submittedAt,
      responseEstablishedMs: apiResult.diagnostics?.responseEstablishedMs,
      timeToFirstChunkMs: apiResult.diagnostics?.timeToFirstChunkMs,
      chunkTimings: apiResult.diagnostics?.chunkTimings,
    });

    try {
      const sanitizedTurn = this.resolveAndSanitizeTurn(
        apiResult.rawTurn,
        backgrounds,
        characters,
        currentScene,
        playerCharacterProfile,
        activeBook,
        {
          savedScenes: params.savedScenes,
          manualLocationOverride: params.manualLocationOverride,
          currentLocationName: params.currentLocationName,
          currentLocationDescription: params.currentLocationDescription,
        }
      );
      const completedAt = Date.now();
      sanitizedTurn.diagnostics = {
        ...diagnostics,
        ...(apiResult.diagnostics || {}),
        realApiCalled: true,
        isMock: false,
        isFallback: Boolean(apiResult.diagnostics?.isFallback),
        isCached: false,
        completedAt,
        elapsedMs: Math.max(0, completedAt - startedAt),
        totalGenerationDurationMs: Math.max(0, completedAt - startedAt),
      };
      sanitizedTurn.narrativeMode = narrativeMode;
      return sanitizedTurn;
    } catch (parseErr: any) {
      if (parseErr instanceof StoryGenerationError) throw parseErr;
      const errMsg = parseErr?.message || 'Unable to process generated story turn.';
      throw new StoryGenerationError(errMsg, {
        category: 'provider_error',
        failureState: 'parsing_failed',
        diagnostics: {
          ...diagnostics,
          ...(apiResult.diagnostics || {}),
          realApiCalled: true,
          failureState: 'parsing_failed',
          completedAt: Date.now(),
          elapsedMs: Math.max(0, Date.now() - startedAt),
          totalGenerationDurationMs: Math.max(0, Date.now() - startedAt),
          errorDetails: redactSensitiveDetails(errMsg),
        },
      });
    }
  }

  /**
   * Independent minimal Gemini diagnostic request that does not read or modify active book/story state.
   */
  static async runMinimalDiagnostic(options?: {
    model?: 'auto' | 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
    stream?: boolean;
    prompt?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }): Promise<MinimalDiagnosticResult> {
    const fetchFn = options?.fetchImpl || fetch;
    const samplePrompt =
      options?.prompt || 'Write one short sentence describing a Hogwarts classroom.';
    const startedAt = Date.now();
    try {
      const res = await fetchFn('/api/story/diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: options?.model || 'auto',
          stream: options?.stream ?? true,
          prompt: samplePrompt,
          timeoutMs: options?.timeoutMs ?? 20_000,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!data || typeof data !== 'object') {
        return {
          success: false,
          provider: 'gemini',
          model: options?.model || 'auto',
          streamingActive: Boolean(options?.stream ?? true),
          samplePrompt,
          chunksReceived: 0,
          totalDurationMs: Date.now() - startedAt,
          failureState: 'parsing_failed',
          failureCategory: 'provider_error',
          error: `Diagnostic endpoint returned HTTP ${res.status} with non-JSON body.`,
        };
      }
      return data as MinimalDiagnosticResult;
    } catch (err: any) {
      return {
        success: false,
        provider: 'gemini',
        model: options?.model || 'auto',
        streamingActive: Boolean(options?.stream ?? true),
        samplePrompt,
        chunksReceived: 0,
        totalDurationMs: Date.now() - startedAt,
        failureState: 'not_submitted',
        failureCategory: 'network_error',
        error: redactSensitiveDetails(err?.message || 'Unable to reach /api/story/diagnostic'),
      };
    }
  }

  private static async callServerGeminiApi(params: {
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    currentScene?: SceneConfig | null;
    history: { speaker: string; dialogue: string; narration?: string }[];
    playerAction?: string;
    aiDirectionText?: string;
    premise?: string;
    storyBibleText?: string;
    characterProfiles?: any[];
    storySoFarSummary?: string;
    continuityRules?: string[];
    storyMemoryPrompt?: string;
    memoryRetrieval?: MemoryRetrievalResult;
    canonKnowledgePrompt?: string;
    canonRetrieval?: CanonRetrievalResult;
    gameBibleText?: string;
    playerCharacterProfile?: any;
    activeBook?: BookRecord | null;
    narrativeMode?: NarrativeMode;
    requestedModel: 'auto' | 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
    stream: boolean;
    prepStartedAt: number;
    promptBreakdown: PromptSizeBreakdown;
    requestId: string;
    bookId: string;
    timeouts: TimeoutSettings;
    baseDiagnostics: AiRequestDiagnostics;
    onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
    onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
    fetchImpl?: typeof fetch;
  }): Promise<{ rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> }> {
    const requestPayload = {
      registeredBackgrounds: params.backgrounds.map((b) => ({
        id: b.id,
        name: b.name,
        tags: b.tags,
      })),
      registeredCharacters: params.characters.map((c) => {
        const availableSlugs = getAvailableCharacterExpressions(c, undefined, params.activeBook);
        const filteredExpressions = availableSlugs.reduce<Record<string, any>>((acc, slug) => {
          acc[slug] = c.expressions?.[slug] || { label: slug, blobId: '' };
          return acc;
        }, {});
        return {
          id: c.id,
          name: c.name,
          expressions: Object.keys(filteredExpressions).length > 0 ? filteredExpressions : c.expressions,
        };
      }),
      currentScene: params.currentScene,
      history: params.history,
      playerAction: params.playerAction,
      ...(params.aiDirectionText ? { aiDirectionText: params.aiDirectionText } : {}),
      storyPremise: params.premise,
      storyBibleText: params.storyBibleText,
      characterProfiles: params.characterProfiles,
      storySoFarSummary: params.storySoFarSummary,
      continuityRules: params.continuityRules,
      ...(params.storyMemoryPrompt ? { storyMemoryPrompt: params.storyMemoryPrompt } : {}),
      ...(params.canonKnowledgePrompt ? { canonKnowledgePrompt: params.canonKnowledgePrompt } : {}),
      gameBibleText: params.gameBibleText,
      playerCharacterProfile: params.playerCharacterProfile,
      narrativeMode: params.narrativeMode || 'novel_roleplay',
      model: params.requestedModel,
      stream: params.stream,
      requestTimeoutMs: params.timeouts.totalTimeoutMs,
      inactivityTimeoutMs: params.timeouts.inactivityTimeoutMs,
      requestId: params.requestId,
      bookId: params.bookId,
    };

    const requestPrepDurationMs = Math.max(0, Date.now() - params.prepStartedAt);

    if (params.onDebugRequestPayload) {
      params.onDebugRequestPayload({
        endpoint: '/api/story/generate',
        provider: 'gemini',
        requestPayload,
        conversationHistoryStack: params.history,
        storyBible: {
          attached: Boolean(params.storyBibleText && params.storyBibleText.trim().length > 0),
          length: params.storyBibleText?.length || 0,
          text: params.storyBibleText || '',
          continuityRules: params.continuityRules || [],
          storySoFarSummary: params.storySoFarSummary || '',
        },
        storyMemory: {
          retrievedMemoryCount: params.memoryRetrieval?.retrievedMemoryCount || 0,
          charactersScoped: params.memoryRetrieval?.charactersScoped || [],
          summaryPreview: params.memoryRetrieval?.summaryPreview || '',
          sectionChars: params.storyMemoryPrompt?.length || 0,
          promptSection: params.storyMemoryPrompt || '',
        },
        canonKnowledge: {
          enabled: Boolean(params.canonRetrieval?.enabled),
          collectionName: params.canonRetrieval?.collectionName || '',
          retrievedCount: params.canonRetrieval?.retrievedEntries.length || 0,
          entities: params.canonRetrieval?.retrievedEntries.map((e) => e.canonicalName) || [],
          auOverridesCount: params.canonRetrieval?.effectiveDeviations.length || 0,
          sectionChars: params.canonKnowledgePrompt?.length || 0,
          promptSection: params.canonKnowledgePrompt || '',
        },
        gameBible: {
          attached: Boolean(params.gameBibleText && params.gameBibleText.trim().length > 0),
          length: params.gameBibleText?.length || 0,
          text: params.gameBibleText || '',
        },
        currentScene: params.currentScene || null,
        playerAction: params.playerAction || '',
      });
    }

    const { rawData, diagnostics } = await executeTimedStreamRequest({
      url: '/api/story/generate',
      body: requestPayload,
      provider: 'gemini',
      model: params.baseDiagnostics.model,
      requestId: params.requestId,
      baseDiagnostics: params.baseDiagnostics,
      timeouts: params.timeouts,
      promptChars: params.promptBreakdown.totalPromptChars,
      promptBreakdown: params.promptBreakdown,
      requestPrepDurationMs,
      fetchImpl: params.fetchImpl,
      onTelemetry: params.onTelemetry,
    });

    const previewSource =
      typeof rawData.narrative === 'string' && rawData.narrative
        ? rawData.narrative
        : Array.isArray(rawData.segments) && rawData.segments[0]
        ? `${rawData.segments[0].speaker ? `${rawData.segments[0].speaker}: ` : ''}${
            rawData.segments[0].text || rawData.segments[0].narration || ''
          }`
        : Array.isArray(rawData.dialogue) && rawData.dialogue[0]?.text
        ? `${rawData.dialogue[0].speaker || ''}: ${rawData.dialogue[0].text}`
        : typeof rawData.dialogue === 'string'
        ? rawData.dialogue
        : rawData.content || '';

    return {
      rawTurn: rawData,
      diagnostics: {
        ...diagnostics,
        ...(rawData._diagnostics || {}),
        providerResponsePreview:
          rawData._diagnostics?.providerResponsePreview || String(previewSource).slice(0, 100),
      },
    };
  }

  private static buildDeepSeekPriorMessages(
    priorHistory: HistoryTurnInput[]
  ): { role: 'user' | 'assistant'; content: string }[] {
    if (!Array.isArray(priorHistory) || priorHistory.length === 0) {
      return [];
    }

    const grouped: { role: 'user' | 'assistant'; content: string }[] = [];

    for (const h of priorHistory) {
      const isUser = h.role === 'user' || h.speaker === 'Player';
      const role: 'user' | 'assistant' = isUser ? 'user' : 'assistant';

      let text = '';
      if (isUser) {
        const actionLine = (h.dialogue || h.narration || '').trim();
        if (!actionLine) continue;
        text = `Player action: "${actionLine}"`;
      } else {
        const parts: string[] = [];
        if (h.narration?.trim()) parts.push(`[Narrative]: ${h.narration.trim()}`);
        if (h.dialogue?.trim()) {
          parts.push(
            h.speaker && h.speaker !== 'Narrator'
              ? `${h.speaker}: "${h.dialogue.trim()}"`
              : h.dialogue.trim()
          );
        }
        text = parts.join('\n').trim();
        if (!text) continue;
      }

      const prev = grouped[grouped.length - 1];
      if (prev && prev.role === role) {
        prev.content = `${prev.content}\n\n${text}`;
      } else {
        grouped.push({ role, content: text });
      }
    }

    if (grouped.length === 0) return [];

    // DeepSeek (especially deepseek-reasoner) requires strict user -> assistant alternation after system
    if (grouped[0].role === 'assistant') {
      grouped.unshift({
        role: 'user',
        content: '[Opening Scene Context]\nThe story begins from this established opening beat:',
      });
    }

    return grouped;
  }

  private static async callDeepSeekApi(params: {
    apiKey: string;
    baseURL: string;
    model: string;
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    currentScene?: SceneConfig | null;
    currentLocationName?: string;
    currentLocationDescription?: string;
    manualLocationOverride?: boolean;
    history: HistoryTurnInput[];
    includedTurnIds: string[];
    playerAction?: string;
    playerActionId?: string;
    isRetry?: boolean;
    aiDirectionText?: string;
    premise?: string;
    storyBibleText?: string;
    characterProfiles?: any[];
    storySoFarSummary?: string;
    continuityRules?: string[];
    storyMemoryPrompt?: string;
    memoryRetrieval?: MemoryRetrievalResult;
    canonKnowledgePrompt?: string;
    canonRetrieval?: CanonRetrievalResult;
    gameBibleText?: string;
    playerCharacterProfile?: any;
    activeBook?: BookRecord | null;
    thinkingMode?: boolean;
    reasoningEffort?: 'high' | 'max';
    narrativeMode?: NarrativeMode;
    maxTokens?: number;
    stream: boolean;
    prepStartedAt: number;
    requestId: string;
    bookId: string;
    timeouts: TimeoutSettings;
    baseDiagnostics: AiRequestDiagnostics;
    onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
    onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
    fetchImpl?: typeof fetch;
  }): Promise<{ rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> }> {
    const bgList = params.backgrounds.map((b) => `"${b.id}" (${b.name})`).join(', ');
    const charList = params.characters
      .map((c) => {
        const exprs = getAvailableCharacterExpressions(c, undefined, params.activeBook);
        return `"${c.id}" (${c.name}): [${exprs.join(', ')}]`;
      })
      .join('; ');

    const protagonistChar = identifyProtagonistCharacter(
      params.characters,
      params.playerCharacterProfile
    );
    const protagonistExprList = protagonistChar
      ? getAvailableCharacterExpressions(protagonistChar, undefined, params.activeBook)
      : [];

    const narrativeMode = params.narrativeMode || 'novel_roleplay';

    let narrativeStylePrompt = '';
    if (narrativeMode === 'interactive_dialogue') {
      narrativeStylePrompt = `MODE: Interactive Dialogue
- Generate concise exchanges with frequent response opportunities for the player.`;
    } else if (narrativeMode === 'free_flow') {
      narrativeStylePrompt = `MODE: Free-flowing Roleplay
- Provide extended continuous storytelling.
- Minimize interruptions and do not force multiple-choice menus. Let the scene unfold smoothly until the player chooses to intervene.`;
    } else {
      narrativeStylePrompt = `MODE: Novel-style Roleplay (DEFAULT)
- You are the narrative engine of an immersive, long-running interactive novel.
- Continue the existing story with rich, immersive prose across multiple paragraphs.
- Do NOT treat every character sentence as the end of a turn.
- When the player makes a decision, develop its consequences naturally. Write multiple paragraphs of narration, dialogue, character reactions, and interactions where appropriate.
- Allow characters to interact with one another independently of the player. Do not make every character wait for the player to initiate every conversation.
- Preserve established character personalities, motivations, relationships, memories, and previous events.
- Avoid rushing through emotional moments.
- Do not artificially shorten responses to one or two sentences.
- The player should feel as though they are participating in a real novel rather than clicking through isolated dialogue exchanges.

DECISION POINTS & CHOICES:
- Do NOT automatically generate choices after every single response.
- Only present choices when the scene reaches a meaningful decision point (e.g. a pivotal dilemma, a direct question asked of the player that requires a decision, or a major fork in the narrative).
- When a decision point is reached, generate 3 to 5 contextually relevant choices.
- If the scene is developing naturally or in ongoing dialogue without requiring a forced decision, return an empty choices list: [].`;
    }

    const playerProfileSection = formatPlayerProfilePromptSection(params.playerCharacterProfile);

    const systemPrompt = `You are the lead visual novel narrative engine and director.
PRIORITY ORDER (STRICT HIERARCHY):
1. System and application safety rules and strict JSON formatting constraints.
2. GAME BIBLE rules and mandatory gameplay constraints.
3. Imported STORY BIBLE, established canon, and continuity rules have absolute narrative authority. Do not contradict established facts, relationship statuses, or world rules.
4. Established character personalities, voices, memories, and relationships.
5. The prior conversation turns, CURRENT SCENE, and PLAYER ACTION define where the story directly continues without restarting or replaying the plot. Treat every prior conversation message as COMPLETED, IMMUTABLE CANON that already happened — NEVER replay an earlier scene, NEVER repeat dialogue already spoken, and NEVER re-ask questions the player or any character has already answered (such as names, backgrounds, or settled facts).
6. ADDITIONAL PLAYER DIRECTION (if provided) is supplementary out-of-character guidance for style, pacing, and interpretation of THIS response ONLY. Never confuse it with the protagonist's in-game action, and if any direction conflicts with priorities 1–4, preserve the higher-priority rule/canon and satisfy the direction only as far as possible without contradicting it. Prior assistant turns in message history show readable story beats for context; YOUR response MUST strictly be valid JSON ONLY matching the schema below.
${
  playerProfileSection
    ? `\nPLAYER CHARACTER IDENTITY (TREAT AS AUTHORITATIVE CANON — characters must accurately address and react to the protagonist's name, Hogwarts house, wand, appearance, blood status, and backstory):\n${playerProfileSection
        .trim()
        .slice(0, 4500)}\n`
    : ''
}
${narrativeStylePrompt}

SCENE & CHARACTER ASSET RULES:
- Existing Registered Backgrounds: [${bgList || 'none registered yet'}].
- Existing Registered Characters: ${charList || 'none registered yet'}.
${
  protagonistChar
    ? `- PROTAGONIST SPRITE: "${protagonistChar.id}" (${protagonistChar.name}). Available protagonist expressions: [${protagonistExprList.join(', ')}]. Set "protagonistExpression" (and per-line "protagonistExpression" when their emotion shifts) strictly using one of those available expressions to reflect how the protagonist emotionally reacts in this beat.\n`
    : `- PROTAGONIST EXPRESSION: Set "protagonistExpression" to a concise emotion word (e.g. "neutral", "happy", "sad", "angry", "surprised", "embarrassed", "intrigued", "uncertain") reflecting the protagonist's emotional reaction.\n`
}- If the scene takes place in one of the Registered Backgrounds above, set "backgroundId" to that exact ID.
- HOWEVER, NEVER restrict or alter the narrative to fit existing assets! If characters physically travel to and arrive at a NEW location not in Registered Backgrounds (e.g. King's Cross Station, a train compartment, a street cafe, etc.), output a descriptive snake_case "backgroundId" (e.g. "kings_cross_station"), plus "locationName" (e.g. "King's Cross Station") and a brief "locationDescription".
- ONLY list characters physically present in this exact scene inside "characters" (do NOT carry over characters from previous locations who are no longer present).
- If a speaking or present character matches one of the Registered Characters above, use their exact "characterId" and one of their listed expressions.
- If a NEW character appears or speaks who is NOT yet in Registered Characters, STILL include them in "characters" using a descriptive snake_case "characterId" (e.g. "luna_lovegood"), their display "characterName" (e.g. "Luna Lovegood"), "expression" (e.g. "neutral"), "position", and "isSpeaking".
- Position must be "left", "center", or "right". Never invent image file paths or URLs.

EMOTIONAL STATE VS. FACIAL EXPRESSION RULES (STRICT):
- Distinguish INTERNAL EMOTIONAL STATE ("emotion": e.g. "happy", "amused", "frustrated", "sad", "nervous", "embarrassed", "angry", "curious", "confident", "confused", "neutral") from VISUAL FACIAL EXPRESSION ("expression": strictly one of that character's listed available expressions).
- Evaluate EACH character's emotion and facial expression from THAT SPECIFIC CHARACTER's own dialogue, physical actions, personality, and previous emotional state — NEVER copy overall scene tension, dark atmosphere, or another character's anxiety onto a character who is calm or composed.
- Calm, rational, analytical, or matter-of-fact explanations MUST use "neutral" (or a composed/thoughtful/confident expression if available for that character) — NEVER "uncertain", "worried", or "confused".
- NEVER treat a plain question mark (?) as "confused", calm disagreement as "angry", a serious setting as "sad", or a mild realization as "surprised"/"shocked".
- A character's facial expression must match their spoken dialogue and actions unless sarcasm, deception, or concealed emotion is explicitly written into that character's prose.
- PERSISTENCE: Keep a character's previous facial expression across consecutive sentences or dialogue beats when their emotional state has NOT meaningfully shifted. Do NOT change expressions arbitrarily every line.

SCENE TRANSITION & LOCATION RULES (STRICT):
- Include explicit "sceneUpdate" metadata on EVERY response:
  "sceneUpdate": {
    "transition": true | false,
    "location": "Current specific physical location name",
    "previousLocation": "Previous physical location name (only when transition is true)",
    "locationId": "Exact registered backgroundId or snake_case ID for this physical location",
    "sceneDescription": "Brief visual summary of this physical environment",
    "reason": "physical_arrival" | "within_same_location" | "dialogue_mention" | "memory_recall" | "scene_continuity",
    "arrivalSegmentIndex": 0
  }
- Set "sceneUpdate.transition": true (and update top-level "backgroundId", "locationName", "locationDescription") ONLY when characters PHYSICALLY MOVE TO and ARRIVE AT a different room, building, street, or distinct area in this beat (e.g. leaving a corridor and entering the Great Hall, stepping onto Platform 9¾, entering the Library).
- Set "sceneUpdate.transition": false (keeping CURRENT SCENE's physical "backgroundId" and "locationName") when:
  * Characters only move within the SAME location (walking across the room, sitting down, leaning against a wall).
  * Characters merely MENTION, discuss, plan to visit, or ask about another location in dialogue or thought without physically arriving there.
  * Characters RECALL, remember, or narrate a memory/flashback of another location while physically staying in the current place.
- Preserve SPECIFIC sub-locations rather than generic parent labels (e.g. "Hogwarts Corridor", "Great Hall", "Hogwarts Library", "Platform 9¾" rather than collapsing them to "Hogwarts Castle" or "King's Cross Station").
- MULTI-SEGMENT ARRIVAL TIMING: If characters begin this turn in CURRENT SCENE and physically arrive at a new destination mid-response across multiple "segments", set the starting location on earlier segments and attach "sceneUpdate": { "transition": true, "location": "...", "locationId": "...", "reason": "physical_arrival" } (or "locationId"/"location") on the EXACT segment where arrival happens (and set "arrivalSegmentIndex" to that 0-based segment index).

NARRATIVE VS. SPOKEN DIALOGUE SEPARATION RULES (STRICT):
- Distinguish Narration from Spoken Dialogue carefully:
  * NARRATION = environmental descriptions, physical actions, movements, facial expressions, body language, atmosphere, scene transitions, written notes/signs, and internal thoughts (even if italicized or framed mentally).
  * SPOKEN DIALOGUE = ONLY words actually spoken aloud by a character (including short one-sentence lines or protagonist lines).
- NEVER put spoken dialogue (even one short line like "Deputy Headmistress. Emergency.") inside "narrative".
- NEVER put narration, actions, internal thoughts, written signs, or speaker prefixes ("Draco:") inside spoken "text".
- NEVER attribute spoken dialogue to "Narrator", "", or "assistant". Attribute protagonist speech to "${
      protagonistChar?.name || params.playerCharacterProfile?.name || 'You'
    }" and NPC speech to the speaking character's display name.
- NEVER repeat the player's submitted PLAYER ACTION word-for-word as AI narration.
- If narration and dialogue alternate multiple times (e.g. narration -> protagonist speech -> narration -> NPC speech -> trailing narration), EITHER return a chronological "segments" array:
  "segments": [
    { "type": "narration", "text": "..." },
    { "type": "dialogue", "speaker": "Character Name", "text": "Spoken words ONLY", "emotion": "neutral", "expression": "neutral", "protagonistEmotion": "neutral", "protagonistExpression": "neutral" }
  ]
  OR use "narrative" + chronological "dialogue": [{ "speaker": "...", "text": "...", "emotion": "...", "expression": "...", "narrative": "..." }].
- If NO character speaks aloud in this beat, set "dialogue": [] (or only "narration" segments) and "isSpeaking": false for all characters in "characters".
- Generate "choices" (when a decision point is reached) from the full context of both narrative and dialogue combined.

Respond with valid JSON ONLY:
{
  "backgroundId": "...",
  "locationName": "Human-readable Location Name",
  "locationDescription": "Brief visual summary of this location",
  "sceneUpdate": {
    "transition": false,
    "location": "Human-readable Current Physical Location Name",
    "previousLocation": "Previous location name if transition is true",
    "locationId": "snake_case_location_id",
    "sceneDescription": "Brief visual summary of this physical location",
    "reason": "scene_continuity"
  },
  "protagonistEmotion": "neutral",
  "protagonistExpression": "neutral",
  "characters": [
    { "characterId": "...", "characterName": "...", "emotion": "neutral", "expression": "...", "position": "left" | "center" | "right", "isSpeaking": true | false }
  ],
  "narrative": "Third-person narration ONLY (empty string \"\" if using segments or if none).",
  "dialogue": [
    {
      "speaker": "Character Display Name",
      "text": "Spoken words ONLY",
      "emotion": "Speaker internal emotional state",
      "expression": "Speaker available expression slug",
      "protagonistEmotion": "Optional protagonist internal emotional state for this beat",
      "protagonistExpression": "Optional protagonist reaction expression slug for this beat",
      "narrative": "Optional narrative prose occurring immediately before this line (for interleaved narration between speakers)."
    }
  ],
  "choices": [ { "text": "...", "promptHint": "..." } ],
  "memoryUpdates": {
    "agreements": [
      { "participants": ["Name1", "Name2"], "proposer": "...", "accepter": "...", "summary": "...", "conditions": ["..."], "obligations": ["..."], "status": "proposed" | "active" | "fulfilled" | "broken" | "rejected", "reason": "..." }
    ],
    "facts": [
      { "category": "revealed_info" | "secret" | "discovery" | "decision" | "settled_fact", "summary": "...", "subjects": ["..."], "knownBy": ["ONLY characters physically present or explicitly told"], "doNotRequestion": true }
    ],
    "events": [
      { "category": "event" | "consequence" | "conflict" | "unresolved_task", "summary": "...", "consequences": ["..."], "participants": ["..."], "witnessedBy": ["..."], "resolved": false }
    ],
    "relationships": [
      { "participants": ["Name1", "Name2"], "type": "trust" | "conflict" | "alliance" | "betrayal" | "romantic" | "shared_experience", "summary": "...", "impact": "..." }
    ]
  }
}
MEMORY UPDATES & KNOWLEDGE BOUNDARIES:
- Only populate "memoryUpdates" entries for genuinely NEW facts/events/agreements or EXPLICIT status changes established in THIS turn (omit or keep arrays empty if nothing changed; NEVER invent or hallucinate deals).
- Strictly distinguish an unaccepted proposal ("status": "proposed") from an explicitly accepted deal ("status": "active").
- Strictly obey AUTHORITATIVE STORY MEMORY knowledge boundaries: characters marked DOES NOT KNOW were NOT present and MUST NOT mention, reference, or act on secrets or private deals they have not witnessed or been told in-scene.`;

    const gameBibleSection = params.gameBibleText
      ? `=== 0. GAME BIBLE & OPERATIONAL INSTRUCTIONS ===\n${params.gameBibleText.slice(0, 6000)}\n\n`
      : '';

    const storyBibleSection = params.storyBibleText
      ? `=== 1. STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===\n${params.storyBibleText.slice(
          0,
          6000
        )}\n${(params.continuityRules || [])
          .slice(0, 30)
          .map((r) => `- ${r}`)
          .join('\n')}\n\n`
      : '';

    const profilesSection =
      params.characterProfiles && params.characterProfiles.length > 0
        ? `=== 2. CHARACTER PROFILES ===\n${params.characterProfiles
            .slice(0, 20)
            .map(
              (cp) =>
                `• ${cp.name}: ${String(cp.personality || '').slice(0, 240)} ${
                  cp.facts ? cp.facts.slice(0, 6).join('; ') : ''
                }`
            )
            .join('\n')}\n\n`
        : '';

    const storySoFarSection = params.storySoFarSummary
      ? `=== 3. STORY SO FAR ===\n${params.storySoFarSummary.slice(0, 2500)}\n\n`
      : '';

    const storyMemorySection = params.storyMemoryPrompt || '';
    const canonKnowledgeSection = params.canonKnowledgePrompt || '';

    const priorMessages = this.buildDeepSeekPriorMessages(params.history);

    const recentConversationSection = `=== 4. RECENT CONVERSATION ===\n${
      priorMessages.length > 0
        ? `(${priorMessages.length} completed chronological turn message(s) provided above covering ${params.history.length} beat(s). Do NOT repeat, replay, or re-ask any already-answered questions from those prior turns.)`
        : 'Starting conversation.'
    }\n\n`;

    const resolvedSceneLocName =
      params.currentLocationName ||
      (params.currentScene?.name &&
      params.currentScene.name !== 'Runtime Scene' &&
      params.currentScene.name !== 'Current Story Scene'
        ? params.currentScene.name
        : '') ||
      (params.currentScene?.backgroundId ? prettifyAssetName(params.currentScene.backgroundId) : 'Unspecified');

    const currentSceneSection = `=== 5. CURRENT SCENE ===\nPhysical Location: "${resolvedSceneLocName}"\nLocation/Background ID: "${
      params.currentScene?.backgroundId || 'none'
    }"${
      params.currentLocationDescription
        ? `\nLocation Description: ${params.currentLocationDescription}`
        : ''
    }${
      params.manualLocationOverride
        ? `\nManual Location Lock: Active (user verified this physical location — keep "sceneUpdate.transition": false unless characters physically travel elsewhere).`
        : ''
    }\nCharacters: ${JSON.stringify(params.currentScene?.characters || [])}\n\n`;

    const playerActionSection = `=== 6. PLAYER ACTION ===\n"${
      params.playerAction || 'Continue the scene'
    }"`;

    const aiDirectionChunk = params.aiDirectionText ? `\n\n${params.aiDirectionText}` : '';
    const jsonOutputReminder = `\n\n[CONTINUATION DIRECTIVE]: Honor all active agreements, promises, settled facts, and character knowledge boundaries from AUTHORITATIVE STORY MEMORY above. Advance the scene immediately after the PLAYER ACTION above. Respond ONLY with a single valid JSON object matching the required schema.`;

    const playerProfilePromptChunk = playerProfileSection ? `${playerProfileSection.slice(0, 4500)}\n\n` : '';
    const userPrompt = `${gameBibleSection}${playerProfilePromptChunk}${storyBibleSection}${canonKnowledgeSection}${profilesSection}${storySoFarSection}${storyMemorySection}${recentConversationSection}${currentSceneSection}${playerActionSection}${aiDirectionChunk}${jsonOutputReminder}`;

    // Ensure strict alternation: if priorMessages ends with 'user', merge a clean transition assistant turn or avoid consecutive 'user' turns for deepseek-reasoner
    const normalizedPriorMessages = [...priorMessages];
    if (
      normalizedPriorMessages.length > 0 &&
      normalizedPriorMessages[normalizedPriorMessages.length - 1].role === 'user'
    ) {
      normalizedPriorMessages.push({
        role: 'assistant',
        content: '[Scene State Preserved — Ready for next continuation]',
      });
    }

    const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
      { role: 'system', content: systemPrompt },
      ...normalizedPriorMessages,
      { role: 'user', content: userPrompt },
    ];

    const historyCharCount = priorMessages.reduce((sum, m) => sum + m.content.length, 0);
    const deepSeekPromptBreakdown: PromptSizeBreakdown = {
      systemChars: systemPrompt.length,
      gameBibleChars: gameBibleSection.length,
      storyBibleChars: storyBibleSection.length,
      playerProfileChars: playerProfilePromptChunk.length,
      characterProfilesChars: profilesSection.length,
      summaryChars: storySoFarSection.length,
      historyChars: historyCharCount + recentConversationSection.length,
      sceneChars: currentSceneSection.length,
      playerActionChars: playerActionSection.length,
      aiDirectionChars: params.aiDirectionText ? params.aiDirectionText.length : 0,
      storyMemoryChars: storyMemorySection.length,
      canonKnowledgeChars: canonKnowledgeSection.length,
      totalPromptChars: messages.reduce((sum, m) => sum + m.content.length, 0),
    };
    const promptChars = deepSeekPromptBreakdown.totalPromptChars;
    const requestPrepDurationMs = Math.max(0, Date.now() - params.prepStartedAt);

    const redactedRequestPreview = {
      model: params.model,
      messageCount: messages.length,
      messages: messages.map((m, idx) => {
        const cleanContent = redactSensitiveDetails(m.content);
        const maxLen = idx === 0 || idx === messages.length - 1 ? 1200 : 500;
        return {
          role: m.role,
          content:
            cleanContent.length > maxLen
              ? `${cleanContent.slice(0, maxLen)}... [truncated ${cleanContent.length - maxLen} chars]`
              : cleanContent,
        };
      }),
    };

    const deepSeekRequestBody = {
      apiKey: params.apiKey,
      baseURL: params.baseURL,
      model: params.model,
      messages,
      thinkingMode: params.thinkingMode,
      reasoningEffort: params.reasoningEffort,
      narrativeMode,
      maxTokens: params.maxTokens || 4096,
      stream: params.stream,
      requestTimeoutMs: params.timeouts.totalTimeoutMs,
      inactivityTimeoutMs: params.timeouts.inactivityTimeoutMs,
      requestId: params.requestId,
      playerActionId: params.playerActionId,
      isRetry: Boolean(params.isRetry),
      bookId: params.bookId,
    };

    if (params.onDebugRequestPayload) {
      params.onDebugRequestPayload({
        endpoint: '/api/story/deepseek-proxy',
        provider: 'deepseek',
        requestPayload: {
          ...deepSeekRequestBody,
          apiKey: params.apiKey ? '[REDACTED]' : '',
        },
        conversationHistoryStack: params.history,
        priorMessagesCount: normalizedPriorMessages.length,
        includedTurnIds: params.includedTurnIds,
        messages,
        storyBible: {
          attached: Boolean(params.storyBibleText && params.storyBibleText.trim().length > 0),
          length: params.storyBibleText?.length || 0,
          text: params.storyBibleText || '',
          continuityRules: params.continuityRules || [],
          storySoFarSummary: params.storySoFarSummary || '',
        },
        storyMemory: {
          retrievedMemoryCount: params.memoryRetrieval?.retrievedMemoryCount || 0,
          charactersScoped: params.memoryRetrieval?.charactersScoped || [],
          summaryPreview: params.memoryRetrieval?.summaryPreview || '',
          sectionChars: storyMemorySection.length,
          promptSection: storyMemorySection,
        },
        canonKnowledge: {
          enabled: Boolean(params.canonRetrieval?.enabled),
          collectionName: params.canonRetrieval?.collectionName || '',
          retrievedCount: params.canonRetrieval?.retrievedEntries.length || 0,
          entities: params.canonRetrieval?.retrievedEntries.map((e) => e.canonicalName) || [],
          auOverridesCount: params.canonRetrieval?.effectiveDeviations.length || 0,
          sectionChars: canonKnowledgeSection.length,
          promptSection: canonKnowledgeSection,
        },
        gameBible: {
          attached: Boolean(params.gameBibleText && params.gameBibleText.trim().length > 0),
          length: params.gameBibleText?.length || 0,
          text: params.gameBibleText || '',
        },
        currentScene: params.currentScene || null,
        playerAction: params.playerAction || '',
      });
    }

    const { rawData, diagnostics } = await executeTimedStreamRequest({
      url: '/api/story/deepseek-proxy',
      body: deepSeekRequestBody,
      provider: 'deepseek',
      model: params.model,
      requestId: params.requestId,
      baseDiagnostics: {
        ...params.baseDiagnostics,
        messagesSentCount: messages.length,
        historyTurnsCount: params.history.length,
        includedTurnIds: params.includedTurnIds,
        redactedRequestPreview,
      },
      timeouts: params.timeouts,
      promptChars,
      promptBreakdown: deepSeekPromptBreakdown,
      requestPrepDurationMs,
      fetchImpl: params.fetchImpl,
      onTelemetry: params.onTelemetry,
    });

    const protagonistName =
      params.playerCharacterProfile?.name || protagonistChar?.name || null;
    const sanitizedTurn = DeepSeekParser.sanitizeLiveResponse(
      rawData,
      params.characters,
      protagonistName
    );
    const fallbackPreview = (sanitizedTurn.dialogue || sanitizedTurn.narration || '').slice(0, 100);
    const rawPreviewSource =
      rawData._diagnostics?.rawResponsePreview ||
      (typeof rawData.rawContent === 'string' && rawData.rawContent) ||
      JSON.stringify({
        speaker: sanitizedTurn.speaker,
        narration: sanitizedTurn.narration,
        dialogue: sanitizedTurn.dialogue,
        segments: sanitizedTurn.segments,
      });

    return {
      rawTurn: sanitizedTurn,
      diagnostics: {
        ...diagnostics,
        ...(rawData._diagnostics || {}),
        ...(params.playerActionId ? { playerActionId: params.playerActionId } : {}),
        isRetry: Boolean(params.isRetry),
        messagesSentCount: messages.length,
        historyTurnsCount: params.history.length,
        includedTurnIds: params.includedTurnIds,
        redactedRequestPreview,
        rawResponsePreview: redactSensitiveDetails(String(rawPreviewSource)).slice(0, 450),
        promptChars: rawData._diagnostics?.promptChars || promptChars,
        promptBreakdown: rawData._diagnostics?.promptBreakdown || deepSeekPromptBreakdown,
        providerResponsePreview:
          rawData._diagnostics?.providerResponsePreview || fallbackPreview,
      },
    };
  }

  /**
   * Resolves AI-returned scene & character IDs against the accessible library via canonical ID + aliases.
   * CRITICAL: Never substitutes an unrelated background (e.g. Great Hall) for an uninitialized location,
   * and never drops or replaces a missing character with another character's sprite.
   */
  public static resolveAndSanitizeTurn(
    rawTurnInput: any,
    backgrounds: BackgroundAsset[],
    characters: CharacterAsset[],
    currentScene?: SceneConfig | null,
    playerCharacterProfile?: any,
    activeBook?: BookRecord | null,
    locationOptions?: {
      savedScenes?: SceneConfig[];
      manualLocationOverride?: boolean;
      currentLocationName?: string;
      currentLocationDescription?: string;
    }
  ): StoryTurn {
    const fallbackWarnings: string[] = [];
    const protagonistAsset = identifyProtagonistCharacter(characters, playerCharacterProfile);
    const protagonistName =
      (typeof playerCharacterProfile?.name === 'string' && playerCharacterProfile.name.trim()) ||
      protagonistAsset?.name ||
      null;

    // Normalize structured schema ({ segments }, { narrative, dialogue: [...] }, { blocks: [...] },
    // or narration/Narrator-attributed mixed prose) when rawTurnInput has not yet been decomposed
    const needsStructuredNormalization =
      rawTurnInput &&
      typeof rawTurnInput === 'object' &&
      (Array.isArray(rawTurnInput.dialogue) ||
        Array.isArray(rawTurnInput.blocks) ||
        Array.isArray(rawTurnInput.segments) ||
        typeof rawTurnInput.narrative === 'string' ||
        (typeof rawTurnInput.narration === 'string' &&
          rawTurnInput.narration.trim().length > 0 &&
          !Array.isArray(rawTurnInput.segments)) ||
        (typeof rawTurnInput.speaker === 'string' &&
          rawTurnInput.speaker.trim().toLowerCase() === 'narrator' &&
          typeof rawTurnInput.dialogue === 'string' &&
          rawTurnInput.dialogue.trim().length > 0));

    const rawTurn = needsStructuredNormalization
      ? {
          ...rawTurnInput,
          ...DeepSeekParser.sanitizeLiveResponse(rawTurnInput, characters, protagonistName),
        }
      : rawTurnInput;

    // Extract clean spoken dialogue, narration, and multi-beat segments
    const cleanedText =
      typeof rawTurn?.dialogue === 'string'
        ? DeepSeekParser.cleanProse(rawTurn.dialogue)
        : DeepSeekParser.cleanProse(rawTurn?.content || '');
    const { cleanDialogue, choices: extractedChoices } = DeepSeekParser.extractChoices(cleanedText);
    const baseSegments =
      Array.isArray(rawTurn?.segments) && rawTurn.segments.length > 0
        ? rawTurn.segments.map((seg: any, idx: number) => {
            const dedupedSeg = DeepSeekParser.deduplicateNarrativeAndDialogue(
              seg.narration ? DeepSeekParser.cleanProse(seg.narration) : undefined,
              seg.text ? DeepSeekParser.cleanProse(seg.text) : ''
            );
            const segSpeaker = dedupedSeg.dialogue ? seg.speaker || '' : '';
            let resolvedSegExpression = seg.expression;
            if (segSpeaker && dedupedSeg.dialogue && (seg.expression || seg.emotion)) {
              const matchedSegChar = resolveCharacterAsset(seg.characterId || segSpeaker, segSpeaker, characters);
              if (matchedSegChar) {
                const isSegProt = Boolean(protagonistAsset && matchedSegChar.id === protagonistAsset.id);
                const existingSegCharPlacement = existingScenePlacementByCharIdLookup(
                  matchedSegChar.id,
                  currentScene?.characters,
                  characters
                );
                const segSelection = selectCharacterExpressionForBeat({
                  character: matchedSegChar,
                  isProtagonist: isSegProt,
                  isSpeaking: true,
                  requestedExpression: seg.expression,
                  requestedEmotion: seg.emotion,
                  dialogueText: dedupedSeg.dialogue,
                  narrationText: dedupedSeg.narration,
                  allCharacters: characters,
                  previousExpression: existingSegCharPlacement?.expression,
                  outfitId: existingSegCharPlacement?.outfitId,
                  activeBook,
                });
                resolvedSegExpression = segSelection.selectedExpression;
              }
            }
            return {
              ...seg,
              id: seg.id || `seg_${idx}_${Date.now()}`,
              speaker: segSpeaker,
              text: dedupedSeg.dialogue,
              narration: dedupedSeg.narration,
              characterId: seg.characterId,
              expression: resolvedSegExpression,
              ...(seg.emotion ? { emotion: seg.emotion } : {}),
              protagonistExpression: seg.protagonistExpression,
              ...(seg.protagonistEmotion ? { protagonistEmotion: seg.protagonistEmotion } : {}),
            };
          })
        : undefined;

    function existingScenePlacementByCharIdLookup(
      targetId: string,
      sceneChars: SceneCharacterPlacement[] | undefined,
      allChars: CharacterAsset[]
    ): SceneCharacterPlacement | undefined {
      for (const sc of sceneChars || []) {
        const m = resolveCharacterAsset(sc.characterId, sc.characterName, allChars);
        if ((m?.id || sc.characterId) === targetId) return sc;
      }
      return undefined;
    }

    // 1. Resolve Location / Scene Transition cleanly (respecting explicit sceneUpdate,
    //    sub-location specificity, manual overrides, and segment arrival chronology)
    const resolvedLocation = resolveTurnSceneTransition({
      rawTurn: baseSegments ? { ...rawTurn, segments: baseSegments } : rawTurn,
      currentScene,
      backgrounds,
      savedScenes: locationOptions?.savedScenes,
      activeBook,
      manualLocationOverride: locationOptions?.manualLocationOverride,
      currentLocationName: locationOptions?.currentLocationName,
      currentLocationDescription: locationOptions?.currentLocationDescription,
    });

    const targetBgId = resolvedLocation.backgroundId;
    const resolvedLocationName = resolvedLocation.locationName || '';
    const rawLocationDescription = resolvedLocation.locationDescription;
    const segments = resolvedLocation.segments || baseSegments;

    const rawNarrationStr = rawTurn?.narration
      ? DeepSeekParser.cleanProse(rawTurn.narration)
      : segments?.[0]?.narration;
    const dedupedTop = DeepSeekParser.deduplicateNarrativeAndDialogue(
      rawNarrationStr || undefined,
      cleanDialogue
    );
    const dialogue = dedupedTop.dialogue;
    const narration = dedupedTop.narration;

    const hasAnySegmentSpeech = Boolean(
      segments && segments.some((s: any) => s.text && s.text.trim().length > 0)
    );
    const hasInitialSpeech = Boolean(dialogue.length > 0);
    const hasAnySegmentNarrative = Boolean(
      segments && segments.some((s: any) => s.narration && s.narration.trim().length > 0)
    );
    const hasSpokenDialogue = hasInitialSpeech || hasAnySegmentSpeech;

    // Never invent placeholder prose when BOTH narrative and dialogue are missing
    if (!hasSpokenDialogue && !narration && !hasAnySegmentNarrative) {
      throw new Error('AI response did not contain narrative or dialogue prose.');
    }

    // Determine primary speaker cleanly: empty string when narration-only / silent action turn
    const invalidSpeakers = [
      'assistant',
      'user',
      'system',
      'model',
      'deepseek',
      'deepseek-chat',
      'deepseek-reasoner',
    ];
    let rawSpeaker = typeof rawTurn?.speaker === 'string' ? rawTurn.speaker.trim() : '';
    if (invalidSpeakers.includes(rawSpeaker.toLowerCase())) {
      rawSpeaker = '';
    }

    // 2. Resolve Characters & Expressions without dropping missing characters
    const existingScenePlacementByCharId = new Map<string, SceneCharacterPlacement>();
    for (const prevChar of currentScene?.characters || []) {
      const matchedPrev = resolveCharacterAsset(prevChar.characterId, prevChar.characterName, characters);
      const prevKey = matchedPrev?.id || normalizeAssetSlug(prevChar.characterId || prevChar.characterName || '');
      if (prevKey) {
        existingScenePlacementByCharId.set(prevKey, prevChar);
      }
    }

    const sanitizedCharacters: {
      characterId: string;
      characterName?: string;
      expression: string;
      outfitId?: string;
      position: CharacterPosition;
      customX?: number;
      customY?: number;
      scale?: number;
      yOffset?: number;
      flipped?: boolean;
      isSpeaking?: boolean;
    }[] = [];

    const rawChars = Array.isArray(rawTurn?.characters) ? rawTurn.characters : [];
    const seenCharKeys = new Set<string>();

    const matchesInitialSpeaker = (nameA?: string, idA?: string): boolean => {
      if (!hasInitialSpeech || !rawSpeaker) return false;
      const target = rawSpeaker.toLowerCase();
      return Boolean(
        (nameA && nameA.toLowerCase() === target) ||
          (idA && idA.toLowerCase() === target)
      );
    };

    for (const charItem of rawChars) {
      const rawCharId = typeof charItem?.characterId === 'string' ? charItem.characterId.trim() : '';
      const rawCharName = typeof charItem?.characterName === 'string' ? charItem.characterName.trim() : '';
      if (!rawCharId && !rawCharName) continue;

      const matchedChar = resolveCharacterAsset(rawCharId, rawCharName, characters);
      const isRegisteredProtagonist = Boolean(
        protagonistAsset && matchedChar && matchedChar.id === protagonistAsset.id
      );

      if (
        !isRegisteredProtagonist &&
        isNonSpriteSpeaker(rawCharId || rawCharName, protagonistName)
      ) {
        continue;
      }

      const canonicalCharKey = matchedChar?.id || normalizeAssetSlug(rawCharId || rawCharName);
      const existingPlacement = canonicalCharKey
        ? existingScenePlacementByCharId.get(canonicalCharKey)
        : undefined;

      let position: CharacterPosition = DEFAULT_CHARACTER_POSITION;
      if (existingPlacement?.position === 'custom') {
        position = 'custom';
      } else if (['left', 'center', 'right'].includes(charItem?.position)) {
        position = charItem.position;
      } else if (matchedChar?.defaultPosition) {
        position = matchedChar.defaultPosition;
      }

      const customOverrides =
        existingPlacement?.position === 'custom'
          ? {
              customX: existingPlacement.customX,
              customY: existingPlacement.customY,
              scale: existingPlacement.scale,
              yOffset: existingPlacement.yOffset,
              flipped: existingPlacement.flipped,
              outfitId: existingPlacement.outfitId,
            }
          : existingPlacement
          ? {
              scale: existingPlacement.scale,
              yOffset: existingPlacement.yOffset,
              flipped: existingPlacement.flipped,
              outfitId: existingPlacement.outfitId,
            }
          : {};

      if (matchedChar) {
        if (seenCharKeys.has(matchedChar.id)) continue;
        seenCharKeys.add(matchedChar.id);

        const charIsSpeaking = hasInitialSpeech
          ? Boolean(charItem.isSpeaking ?? matchesInitialSpeaker(matchedChar.name, matchedChar.id))
          : false;

        // Collect dialogue & narration specifically for this character's turn check
        const matchingSpokenSeg = segments?.find(
          (s: any) =>
            s.text &&
            s.text.trim() &&
            ((s.characterId && s.characterId === matchedChar.id) ||
              (s.speaker &&
                resolveCharacterAsset(s.speaker, s.speaker, characters)?.id === matchedChar.id))
        );
        const charDialogueForCheck = charIsSpeaking
          ? dialogue
          : matchingSpokenSeg?.text || '';
        const charNarrationForCheck = charIsSpeaking
          ? narration
          : matchingSpokenSeg?.narration || narration;
        const isSpeakingAnywhereInTurn = charIsSpeaking || Boolean(matchingSpokenSeg);

        const availableExpressions = getAvailableCharacterExpressions(
          matchedChar,
          existingPlacement?.outfitId,
          activeBook
        );
        const rawRequestedExpr =
          matchingSpokenSeg?.expression ||
          charItem.expression ||
          undefined;
        const rawRequestedEmotion =
          matchingSpokenSeg?.emotion ||
          (typeof charItem.emotion === 'string' ? charItem.emotion.trim() : undefined) ||
          undefined;

        const exprDecision = selectCharacterExpressionForBeat({
          character: matchedChar,
          isProtagonist: isRegisteredProtagonist,
          isSpeaking: isSpeakingAnywhereInTurn,
          requestedExpression: rawRequestedExpr || matchedChar.defaultExpression || 'neutral',
          requestedEmotion: rawRequestedEmotion,
          dialogueText: charDialogueForCheck,
          narrationText: charNarrationForCheck,
          allCharacters: characters,
          previousExpression: existingPlacement?.expression,
          outfitId: existingPlacement?.outfitId,
          activeBook,
        });
        const targetExpression = exprDecision.selectedExpression;

        if (
          rawRequestedExpr &&
          availableExpressions.length > 0 &&
          !availableExpressions.includes(rawRequestedExpr) &&
          targetExpression.toLowerCase() !== rawRequestedExpr.toLowerCase()
        ) {
          fallbackWarnings.push(
            `Expression "${rawRequestedExpr}" not yet uploaded for "${matchedChar.name}". Showing "${targetExpression}".`
          );
        }

        sanitizedCharacters.push({
          characterId: matchedChar.id,
          characterName: matchedChar.name,
          expression: targetExpression,
          ...(rawRequestedEmotion ? { emotion: rawRequestedEmotion } : {}),
          position,
          ...customOverrides,
          isSpeaking: charIsSpeaking,
        });
      } else {
        // Missing/uninitialized character: preserve on stage with silhouette & display name!
        const canonicalCharId = normalizeAssetSlug(rawCharId || rawCharName);
        if (!canonicalCharId || seenCharKeys.has(canonicalCharId)) continue;
        seenCharKeys.add(canonicalCharId);

        const displayName = rawCharName || prettifyAssetName(rawCharId);
        const charIsSpeaking = hasInitialSpeech
          ? Boolean(charItem.isSpeaking ?? matchesInitialSpeaker(displayName, canonicalCharId))
          : false;

        sanitizedCharacters.push({
          characterId: canonicalCharId,
          characterName: displayName,
          expression: charItem.expression || 'neutral',
          ...(typeof charItem.emotion === 'string' && charItem.emotion.trim()
            ? { emotion: charItem.emotion.trim() }
            : {}),
          position,
          ...customOverrides,
          isSpeaking: charIsSpeaking,
        });
      }
    }

    const speaker = hasInitialSpeech
      ? rawSpeaker ||
        sanitizedCharacters.find((c) => c.isSpeaking)?.characterName ||
        sanitizedCharacters[0]?.characterName ||
        'Speaker'
      : '';

    const shouldStageSpeaker = (spk: string): boolean => {
      if (!spk || !spk.trim()) return false;
      const matched = resolveCharacterAsset(spk, spk, characters);
      if (protagonistAsset && matched && matched.id === protagonistAsset.id) {
        return true;
      }
      return !isNonSpriteSpeaker(spk, protagonistName);
    };

    // Ensure every speaking NPC (initial speaker + any speakers in multi-speaker segments) is staged
    const spokenSpeakerNames = new Set<string>();
    if (hasInitialSpeech && speaker && shouldStageSpeaker(speaker)) {
      spokenSpeakerNames.add(speaker);
    }
    if (segments) {
      for (const seg of segments) {
        if (seg.text && seg.text.trim() && seg.speaker && shouldStageSpeaker(seg.speaker)) {
          spokenSpeakerNames.add(seg.speaker);
        }
      }
    }

    for (const spkName of spokenSpeakerNames) {
      const matchedSpeakerChar = resolveCharacterAsset(spkName, spkName, characters);
      const speakerSlug = matchedSpeakerChar?.id || normalizeAssetSlug(spkName);
      if (speakerSlug && !seenCharKeys.has(speakerSlug)) {
        seenCharKeys.add(speakerSlug);
        const existingSpeakerPlacement = existingScenePlacementByCharId.get(speakerSlug);
        const usedPositions = new Set(sanitizedCharacters.map((c) => c.position));
        const chosenPos: CharacterPosition = !usedPositions.has('right')
          ? 'right'
          : !usedPositions.has('center')
          ? 'center'
          : 'left';

        const matchingSeg = segments?.find(
          (s: any) =>
            s.text &&
            s.text.trim() &&
            ((s.characterId && s.characterId === speakerSlug) ||
              (s.speaker && s.speaker.toLowerCase() === spkName.toLowerCase()))
        );
        const segReqExpr = matchingSeg?.expression;
        const segReqEmotion = matchingSeg?.emotion;
        const resolvedAutoExpr = matchedSpeakerChar
          ? selectCharacterExpressionForBeat({
              character: matchedSpeakerChar,
              isProtagonist: Boolean(protagonistAsset && matchedSpeakerChar.id === protagonistAsset.id),
              isSpeaking: true,
              requestedExpression: segReqExpr || matchedSpeakerChar.defaultExpression || 'neutral',
              requestedEmotion: segReqEmotion,
              dialogueText: matchingSeg?.text || dialogue,
              narrationText: matchingSeg?.narration || narration,
              allCharacters: characters,
              previousExpression: existingSpeakerPlacement?.expression,
              outfitId: existingSpeakerPlacement?.outfitId,
              activeBook,
            }).selectedExpression
          : segReqExpr || 'neutral';

        sanitizedCharacters.push({
          characterId: speakerSlug,
          characterName: matchedSpeakerChar?.name || spkName,
          expression: resolvedAutoExpr,
          ...(segReqEmotion ? { emotion: segReqEmotion } : {}),
          position:
            existingSpeakerPlacement?.position ||
            matchedSpeakerChar?.defaultPosition ||
            chosenPos,
          ...(existingSpeakerPlacement
            ? {
                customX: existingSpeakerPlacement.customX,
                customY: existingSpeakerPlacement.customY,
                scale: existingSpeakerPlacement.scale,
                yOffset: existingSpeakerPlacement.yOffset,
                flipped: existingSpeakerPlacement.flipped,
                outfitId: existingSpeakerPlacement.outfitId,
              }
            : {}),
          isSpeaking: spkName.toLowerCase() === speaker.toLowerCase(),
        });
      }
    }

    // Sanitize choices: only present when a meaningful decision point is reached
    let choices: StoryChoice[] = [];
    if (Array.isArray(rawTurn?.choices) && rawTurn.choices.length > 0) {
      choices = rawTurn.choices.map((c: any, index: number) => ({
        id: `choice_${index}_${Date.now()}`,
        text: typeof c === 'string' ? DeepSeekParser.unescapeText(c) : DeepSeekParser.unescapeText(c.text || 'Continue...'),
        promptHint: typeof c === 'object' && c.promptHint ? DeepSeekParser.unescapeText(c.promptHint) : undefined,
      }));
    } else if (extractedChoices.length > 0) {
      choices = extractedChoices;
    }

    const isDecisionPoint = choices.length > 0;

    const resolvedProtagonistEmotion =
      (typeof rawTurn?.protagonistEmotion === 'string' && rawTurn.protagonistEmotion.trim()) ||
      segments?.[0]?.protagonistEmotion ||
      undefined;

    const resolvedProtagonistExpression = (() => {
      const rawProtExpr =
        (typeof rawTurn?.protagonistExpression === 'string' && rawTurn.protagonistExpression.trim()) ||
        segments?.[0]?.protagonistExpression ||
        undefined;
      if (!rawProtExpr) return undefined;
      if (!protagonistAsset) return rawProtExpr;
      const isProtSpeaking = Boolean(speaker && protagonistAsset && speaker.toLowerCase() === protagonistAsset.name.toLowerCase());
      return selectCharacterExpressionForBeat({
        character: protagonistAsset,
        isProtagonist: true,
        isSpeaking: isProtSpeaking,
        requestedExpression: rawProtExpr,
        requestedEmotion: resolvedProtagonistEmotion,
        dialogueText: isProtSpeaking ? dialogue : '',
        narrationText: narration,
        allCharacters: characters,
        activeBook,
      }).selectedExpression;
    })();

    return {
      ...(resolvedLocation.sceneId ? { sceneId: resolvedLocation.sceneId } : {}),
      backgroundId: targetBgId,
      locationName: resolvedLocationName || undefined,
      locationDescription: rawLocationDescription,
      sceneUpdate: resolvedLocation.sceneUpdate,
      ...(resolvedLocation.manualLocationOverride ? { manualLocationOverride: true } : {}),
      characters: sanitizedCharacters,
      speaker,
      dialogue,
      narration,
      protagonistExpression: resolvedProtagonistExpression,
      ...(resolvedProtagonistEmotion ? { protagonistEmotion: resolvedProtagonistEmotion } : {}),
      choices,
      segments,
      isDecisionPoint,
      soundCue: rawTurn?.soundCue,
      fallbackWarnings: fallbackWarnings.length > 0 ? fallbackWarnings : undefined,
      ...(rawTurn?.memoryUpdates && typeof rawTurn.memoryUpdates === 'object'
        ? { memoryUpdates: rawTurn.memoryUpdates as TurnMemoryUpdatePayload }
        : {}),
    };
  }

  /**
   * Pre-packaged simulation responses for zero-API testing.
   */
  static getPresetSimulationTurn(presetId: string, backgrounds: BackgroundAsset[], characters: CharacterAsset[]): StoryTurn {
    const defaultBg = backgrounds[0]?.id || 'bedroom_night';
    const defaultChar = characters[0]?.id || 'draco';

    if (presetId === 'draco_confrontation') {
      return this.resolveAndSanitizeTurn(
        {
          backgroundId: 'bedroom_night',
          characters: [
            { characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true },
            { characterId: 'hermione', expression: 'angry', position: 'left', isSpeaking: false },
          ],
          speaker: 'Draco',
          dialogue: "You think you have everything calculated, Granger. But you don't understand the risks here.",
          narration: 'The green emerald curtains sway slightly as he turns his back toward the glowing hearth.',
          choices: [
            { text: '"Then explain it to me, Draco."', promptHint: 'Ask him to explain honestly' },
            { text: '"I can handle whatever you think is coming."', promptHint: 'Defy him with confidence' },
          ],
        },
        backgrounds,
        characters
      );
    }

    if (presetId === 'great_hall_banquet') {
      return this.resolveAndSanitizeTurn(
        {
          backgroundId: 'great_hall',
          characters: [
            { characterId: 'ron', expression: 'happy', position: 'center', isSpeaking: true },
            { characterId: 'hermione', expression: 'affectionate', position: 'right', isSpeaking: false },
          ],
          speaker: 'Ron',
          dialogue: "Look, I grabbed three extra pumpkin pasties before the Slytherins cleared the silver platters!",
          narration: 'The golden warmth of hundreds of floating candles illuminates the bustling hall.',
          choices: [
            { text: 'Take a pumpkin pasty and laugh', promptHint: 'Accept pastry with gratitude' },
            { text: 'Remind him we have exams in the morning', promptHint: 'Be studious like Hermione' },
          ],
        },
        backgrounds,
        characters
      );
    }

    // Default generic beat
    return this.resolveAndSanitizeTurn(
      {
        backgroundId: defaultBg,
        characters: [
          { characterId: defaultChar, expression: 'surprised', position: 'center', isSpeaking: true }
        ],
        speaker: 'Draco',
        dialogue: "Did you hear that sound coming from down the corridor?",
        narration: 'Silence falls over the room. The shadows stretch across the stone floor.',
        choices: [
          { text: 'Draw your wand and investigate', promptHint: 'Check the hallway' },
          { text: 'Stay put and keep silent', promptHint: 'Hide in the shadows' }
        ]
      },
      backgrounds,
      characters
    );
  }
}
