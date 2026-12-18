import {
  BackgroundAsset,
  BookAuthoritativeLocationState,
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
  AiDirectionAssemblyReport,
  AssembledPromptSnapshot,
  PromptSectionSnapshot,
  StoryMemoryState,
  StoryTimelineSnapshot,
  TurnMemoryUpdatePayload,
  TurnOutfitDecisionRecord,
  TurnOutfitProposal,
  DialogueSuggestionContextDiagnostic,
  InteractionAsset,
  ActiveInteractionState,
  ExplicitLocationTransitionTarget,
  PlayerCharacterProfile,
  StoryBeatSegment,
  TurnInteractionDecisionRecord,
  MapLocationRecord,
  MapMarkerRecord,
  WorldMapRecord,
} from '../types/vn';
import { DeepSeekParser } from './deepseekParser';
import { buildWorldMapPromptContext } from './worldMapGameplayService';
import {
  retrieveRelevantMemoryForPrompt,
  MemoryRetrievalResult,
} from './storyMemoryService';
import {
  buildDialogueSuggestionGroundingSection,
  resolveAuthoritativeStoryTimeline,
} from './storyContinuityEngine';
import {
  CanonRetrievalResult,
  retrieveRelevantCanonForPrompt,
} from './canonKnowledgeService';
import { hasCodexContent } from './bookCanonCodexService';
import { CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK } from './canonFactsAuthority';
import {
  assembleAiDirectionsForTurn,
  describeActiveAiDirectionScopes,
  estimateTokenCount,
  formatAiDirectionPromptSection,
} from './aiDirectionService';
import {
  EXPRESSIVE_VOICE_AND_VOCAL_CUES_RULES,
  NATURAL_DIALOGUE_CRAFT_RULES,
  buildActiveAiDirectionSystemBlock,
  buildSharedNarrativeStyleInstruction,
} from './dialogueStyleService';
import {
  normalizeAssetSlug,
  prettifyAssetName,
  resolveBackgroundAsset,
  resolveCharacterAsset,
  isNonSpriteSpeaker,
  isPronounOrNarrativeFragment,
} from './assetMatcher';
import {
  formatRegisteredLocationsForPrompt,
  resolveBackgroundOrganization,
} from './backgroundOrganizationService';
import { formatPlayerProfilePromptSection } from './playerCharacterProfileService';
import { DEFAULT_CHARACTER_POSITION } from './stagePositioning';
import {
  getAvailableCharacterExpressions,
  identifyProtagonistCharacter,
  resolveValidExpressionForCharacter,
} from './storyStageDirector';
import { selectCharacterExpressionForBeat } from './expressionSelectionService';
import { resolveTurnSceneTransition } from './sceneTransitionService';
import { formatExplicitLocationTransitionPromptDirective } from './locationNavigationService';
import {
  detectSceneOutfitContext,
  evaluateCharacterOutfitForScene,
  formatCharacterOutfitsForPrompt,
} from './characterOutfitService';
import {
  evaluateInteractionLifecycle,
  evaluateTurnInteractionLifecycle,
  formatInteractionsForPrompt,
  hasAuthoritativeLocationChangedBetween,
  serializeInteractionsForPrompt,
} from './interactionDetectionService';
import { reconcileTurnBeatSceneStates } from './beatSceneSyncService';
import {
  boundedHistorySlice,
  executeTimedStreamRequest,
  redactSensitiveDetails,
  resolveTimeoutConfig,
  StoryGenerationError,
  TimeoutSettings,
} from './streamReliability';
import {
  buildContinuationDirective,
  CONTINUE_SCENE_CANONICAL_TEXT,
  normalizeCanonicalPlayerAction,
  PlayerActionKind,
} from './playerActionService';
import {
  buildAuthoritativeActiveConversationBlock,
  extractActiveConversationContext,
} from './conversationContinuityService';
import { buildPlayerCharacterAuthorityPromptSection } from './playerFactAuthorityService';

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
  playerActionKind?: PlayerActionKind;
  continuationDirective?: string;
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
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  manualLocationOverride?: boolean;
  currentLocationName?: string;
  currentLocationDescription?: string;
  detectedCharacters?: string[];
  storyMemory?: StoryMemoryState | null;
  memoryRetrieval?: MemoryRetrievalResult;
  timelineSnapshot?: StoryTimelineSnapshot | null;
  continuityCorrectionFeedback?: string;
  repetitionCorrectionFeedback?: string;
  canonRetrieval?: CanonRetrievalResult;
  requestId?: string;
  playerActionId?: string;
  isRetry?: boolean;
  bookId?: string;
  onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
  onStreamText?: (accumulatedText: string, delta: string) => void;
  signal?: AbortSignal;
  onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
  fetchImpl?: typeof fetch;
  timeoutOverrides?: Partial<TimeoutSettings>;
  streamOverride?: boolean;
  interactions?: InteractionAsset[];
  activeInteraction?: ActiveInteractionState | null;
  previousTurn?: StoryTurn | null;
  locationTransitionTarget?: ExplicitLocationTransitionTarget;
  worldMaps?: WorldMapRecord[];
  mapLocations?: MapLocationRecord[];
  mapMarkers?: MapMarkerRecord[];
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
      (params.storyMemory ||
      activeBook?.timeEngine ||
      activeBook?.scheduleConfig ||
      (activeBook?.plannedEvents && activeBook.plannedEvents.length > 0)
        ? retrieveRelevantMemoryForPrompt({
            storyMemory: params.storyMemory || null,
            currentScene,
            playerAction,
            history: priorHistory,
            activeBook,
            timelineSnapshot: params.timelineSnapshot,
            ctx: {
              characters,
              characterProfiles,
              detectedCharacters: params.detectedCharacters,
              playerCharacterProfile,
            },
          })
        : undefined);
    const storyMemoryPrompt = memoryRetrieval?.promptSection || '';
    const canonRetrieval: CanonRetrievalResult | undefined =
      params.canonRetrieval ||
      ((continuityRules && continuityRules.length > 0) ||
      hasCodexContent(activeBook?.canonSettings?.codex)
        ? retrieveRelevantCanonForPrompt({
            collection: null,
            bookConfig: {
              enabled: true,
              adherenceMode: activeBook?.canonSettings?.adherenceMode || 'strict_canon',
              deviations: activeBook?.canonSettings?.deviations || [],
              ...(activeBook?.canonSettings?.codex
                ? { codex: activeBook.canonSettings.codex }
                : {}),
            },
            currentScene,
            playerAction,
            history: priorHistory,
            storyBibleText,
            gameBibleText,
            storyMemory: params.storyMemory || null,
            bookCanonRules: continuityRules,
            characterProfiles,
            storySoFarSummary,
            bookId: activeBook?.id,
          })
        : undefined);
    const canonKnowledgePrompt = canonRetrieval?.promptSection || '';
    const resolvedTimeline =
      memoryRetrieval?.timelineSnapshot ||
      params.timelineSnapshot ||
      resolveAuthoritativeStoryTimeline({
        book: activeBook,
        storyMemory: params.storyMemory,
        recentHistory: priorHistory,
      });
    const presentParticipantNames = Array.from(
      new Set([
        ...(memoryRetrieval?.charactersScoped || []),
        ...(currentScene?.characters || [])
          .map((c) => c.characterName || c.characterId)
          .filter(Boolean),
      ])
    );
    const resolvedLocForGrounding =
      params.currentLocationName ||
      (currentScene?.name &&
      currentScene.name !== 'Runtime Scene' &&
      currentScene.name !== 'Current Story Scene'
        ? currentScene.name
        : undefined) ||
      (currentScene?.backgroundId ? prettifyAssetName(currentScene.backgroundId) : undefined);
    const dialogueGrounding = buildDialogueSuggestionGroundingSection({
      playerCharacterProfile,
      activeBook,
      storyMemory: params.storyMemory,
      timelineSnapshot: resolvedTimeline,
      scheduleContext: memoryRetrieval?.scheduleContext,
      currentLocation: resolvedLocForGrounding,
      presentParticipants: presentParticipantNames,
    });
    const dialogueSuggestionPrompt = dialogueGrounding.promptSection;
    const continuityCorrectionFeedback = params.continuityCorrectionFeedback?.trim() || undefined;

    // Deterministic 3-layer AI Direction assembly (Core -> System only; Contextual + Temporary -> User only; zero duplication)
    const aiDirectionReport: AiDirectionAssemblyReport = assembleAiDirectionsForTurn({
      config: aiDirection,
      sceneContext: {
        currentScene,
        characters,
        locationName: resolvedLocForGrounding,
        playerAction: normalizedPlayerAction || CONTINUE_SCENE_CANONICAL_TEXT,
        recentHistory: priorHistory,
      },
    });
    const aiDirectionCoreSection = aiDirectionReport.coreBlock;
    const aiDirectionDynamicSection = aiDirectionReport.dynamicBlock;
    const aiDirectionCombinedSection = aiDirectionReport.combinedBlock;
    const aiDirectionItems = aiDirectionReport.included.map((item) => item.content);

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
        ? `[Additional Player Direction (${describeActiveAiDirectionScopes(
            aiDirection
          )})]:\n${aiDirectionItems.map((item) => `- ${item}`).join('\n')}`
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
    const interactionPrompt = formatInteractionsForPrompt({
      interactions: params.interactions || [],
      characters,
      activeBook,
      activeInteraction: params.activeInteraction ?? params.previousTurn?.activeInteraction ?? null,
      playerCharacterProfile,
    });
    const interactionAssetsChars =
      interactionPrompt.contextSection.length + interactionPrompt.rulesSection.length;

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
      aiDirectionChars: aiDirectionCombinedSection.length,
      aiDirectionCoreChars: aiDirectionCoreSection.length,
      aiDirectionDynamicChars: aiDirectionDynamicSection.length,
      storyMemoryChars: storyMemoryPrompt.length,
      canonKnowledgeChars: canonKnowledgePrompt.length,
      continuityContextChars:
        dialogueSuggestionPrompt.length + (continuityCorrectionFeedback?.length || 0),
      ...(interactionAssetsChars > 0 ? { interactionAssetsChars } : {}),
      totalPromptChars: 0,
      estimatedAiDirectionTokens: aiDirectionReport.estimatedTokens.activeTotal,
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
      (clientPromptBreakdown.canonKnowledgeChars || 0) +
      (clientPromptBreakdown.continuityContextChars || 0) +
      (clientPromptBreakdown.interactionAssetsChars || 0);
    clientPromptBreakdown.estimatedTotalPromptTokens = Math.ceil(
      clientPromptBreakdown.totalPromptChars / 3.85
    );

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
      lastPlayerAction: playerAction || CONTINUE_SCENE_CANONICAL_TEXT,
      promptChars: clientPromptBreakdown.totalPromptChars,
      promptBreakdown: clientPromptBreakdown,
      aiDirectionReport,
      continuityContextChars: clientPromptBreakdown.continuityContextChars,
      continuityTimelineSnapshot: resolvedTimeline,
      dialogueSuggestionContext: dialogueGrounding.diagnosticContext,
      ...(memoryRetrieval
        ? {
            retrievedMemoryCount: memoryRetrieval.retrievedMemoryCount,
            memoryCharactersScoped: memoryRetrieval.charactersScoped,
            memorySectionChars: storyMemoryPrompt.length,
            memorySummaryPreview: memoryRetrieval.summaryPreview || undefined,
            retrievedMemoryItems: memoryRetrieval.retrievedItemsMetadata,
            omittedMemories: memoryRetrieval.omittedMemories,
            omittedMemoriesCount: memoryRetrieval.omittedMemories.length,
          }
        : {}),
      ...(canonRetrieval
        ? {
            retrievedCanonCount: canonRetrieval.enabled ? canonRetrieval.retrievedEntries.length : 0,
            canonEntitiesRetrieved: canonRetrieval.enabled
              ? canonRetrieval.retrievedEntries.map((e) => e.canonicalName)
              : [],
            canonSectionChars: canonKnowledgePrompt.length,
            canonAuOverridesAppliedCount: canonRetrieval.enabled
              ? canonRetrieval.effectiveDeviations.length
              : 0,
            canonFactsReport: canonRetrieval.canonFactsReport,
          }
        : {}),
      promptPreview,
    };

    const resolvedCanonicalAction = normalizeCanonicalPlayerAction(
      playerAction || CONTINUE_SCENE_CANONICAL_TEXT,
      params.playerActionKind
    );
    const resolvedPlayerActionText = resolvedCanonicalAction.text;
    const resolvedContinuationDirective =
      params.continuationDirective ||
      buildContinuationDirective({
        action: resolvedCanonicalAction,
        previousTurn: params.previousTurn,
        priorHistory,
      });

    const worldMapContext = buildWorldMapPromptContext({
      book: activeBook,
      allBookLocations: params.mapLocations || [],
      allBookMaps: params.worldMaps || [],
      bookBackgrounds: backgrounds,
      bookCharacters: characters,
      authoritativeLocation: params.authoritativeLocation,
      currentBackgroundId: currentScene?.backgroundId,
      currentLocationName: params.currentLocationName || currentScene?.name,
      playerName: playerCharacterProfile?.name || 'Player',
      timeState: activeBook?.timeEngine || null,
    });
    const worldMapPrompt = worldMapContext.promptText || undefined;

    const activePresentCharacterNames = Array.from(
      new Set(
        [
          ...(currentScene?.characters || []).map((c) => {
            const matched = resolveCharacterAsset(c.characterId, c.characterName, characters);
            return matched?.name || c.characterName || c.characterId;
          }),
          ...(params.detectedCharacters || []),
        ]
          .map((n) => (n || '').trim())
          .filter(Boolean)
      )
    );
    const activeKnownCharacterNames = Array.from(
      new Set(
        [
          ...characters.map((c) => c.name),
          ...activePresentCharacterNames,
          ...(params.storyMemory?.relationships || []).flatMap((r) => r.participants || []),
          ...(params.storyMemory?.events || []).flatMap((e) => e.participants || []),
          ...(playerCharacterProfile?.name ? [playerCharacterProfile.name] : []),
        ]
          .map((n) => (n || '').trim())
          .filter(Boolean)
      )
    );
    const activeConversationContext = extractActiveConversationContext({
      playerAction: resolvedPlayerActionText,
      history: priorHistory,
      presentCharacterNames: activePresentCharacterNames,
      allKnownCharacterNames: activeKnownCharacterNames,
      protagonistName: playerCharacterProfile?.name || undefined,
    });
    const activeConversationPrompt = buildAuthoritativeActiveConversationBlock({
      activeContext: activeConversationContext,
      currentSceneName: params.currentLocationName || currentScene?.name,
    });
    const playerAuthorityPrompt = buildPlayerCharacterAuthorityPromptSection({
      playerCharacterProfile,
      activeBook,
    });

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
        manualLocationOverride: params.locationTransitionTarget
          ? false
          : params.manualLocationOverride,
        locationTransitionTarget: params.locationTransitionTarget,
        history: priorHistory,
        includedTurnIds,
        playerAction: resolvedPlayerActionText,
        playerActionKind: resolvedCanonicalAction.kind,
        continuationDirective: resolvedContinuationDirective,
        activeConversationPrompt,
        playerAuthorityPrompt,
        playerActionId: params.playerActionId,
        isRetry: Boolean(params.isRetry),
        aiDirectionCoreText: aiDirectionCoreSection || undefined,
        aiDirectionDynamicText: aiDirectionDynamicSection || undefined,
        aiDirectionReport,
        premise: aiConfig?.storyPremise,
        storyBibleText,
        characterProfiles,
        storySoFarSummary,
        continuityRules,
        storyMemoryPrompt: storyMemoryPrompt || undefined,
        worldMapPrompt,
        memoryRetrieval,
        dialogueSuggestionPrompt,
        dialogueSuggestionContext: dialogueGrounding.diagnosticContext,
        timelineSnapshot: resolvedTimeline,
        continuityCorrectionFeedback,
        repetitionCorrectionFeedback: params.repetitionCorrectionFeedback,
        canonKnowledgePrompt: canonKnowledgePrompt || undefined,
        canonRetrieval,
        gameBibleText,
        playerCharacterProfile,
        activeBook,
        interactions: params.interactions,
        activeInteraction: params.activeInteraction ?? params.previousTurn?.activeInteraction ?? null,
        requestId,
        bookId,
        timeouts,
        baseDiagnostics: diagnostics,
        onTelemetry,
        onStreamText: params.onStreamText,
        signal: params.signal,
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
        currentLocationName: params.currentLocationName,
        manualLocationOverride: params.locationTransitionTarget
          ? false
          : params.manualLocationOverride,
        locationTransitionTarget: params.locationTransitionTarget,
        history: priorHistory,
        playerAction: resolvedPlayerActionText,
        playerActionKind: resolvedCanonicalAction.kind,
        continuationDirective: resolvedContinuationDirective,
        activeConversationPrompt,
        playerAuthorityPrompt,
        aiDirectionCoreText: aiDirectionCoreSection || undefined,
        aiDirectionDynamicText: aiDirectionDynamicSection || undefined,
        aiDirectionReport,
        premise: aiConfig?.storyPremise,
        storyBibleText,
        characterProfiles,
        storySoFarSummary,
        continuityRules,
        storyMemoryPrompt: storyMemoryPrompt || undefined,
        worldMapPrompt,
        memoryRetrieval,
        dialogueSuggestionPrompt,
        dialogueSuggestionContext: dialogueGrounding.diagnosticContext,
        timelineSnapshot: resolvedTimeline,
        continuityCorrectionFeedback,
        repetitionCorrectionFeedback: params.repetitionCorrectionFeedback,
        canonKnowledgePrompt: canonKnowledgePrompt || undefined,
        canonRetrieval,
        gameBibleText,
        playerCharacterProfile,
        activeBook,
        registeredInteractions: interactionPrompt.serialized,
        activeInteraction: params.activeInteraction ?? params.previousTurn?.activeInteraction ?? null,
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
        onStreamText: params.onStreamText,
        signal: params.signal,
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
      const recentContextText = (params.history || [])
        .slice(-3)
        .map((t) => [t.narration, t.dialogue].filter(Boolean).join(' ').trim())
        .filter(Boolean)
        .join(' ');
      const aiDirectionTextForEval =
        aiDirectionCombinedSection || formatAiDirectionPromptSection(params.aiDirection);

      const sanitizedTurn = this.resolveAndSanitizeTurn(
        apiResult.rawTurn,
        backgrounds,
        characters,
        currentScene,
        playerCharacterProfile,
        activeBook,
        {
          savedScenes: params.savedScenes,
          authoritativeLocation: params.authoritativeLocation,
          manualLocationOverride: params.locationTransitionTarget
            ? false
            : params.manualLocationOverride,
          currentLocationName: params.currentLocationName,
          currentLocationDescription: params.currentLocationDescription,
          playerAction: params.playerAction,
          aiDirectionText: aiDirectionTextForEval,
          recentContextText,
          interactions: params.interactions,
          activeInteraction: params.activeInteraction ?? params.previousTurn?.activeInteraction ?? null,
          previousTurn: params.previousTurn,
          mapLocations: params.mapLocations,
          locationTransitionTarget: params.locationTransitionTarget,
          turnId: `turn_${requestId}`,
        }
      );
      const completedAt = Date.now();
      sanitizedTurn.diagnostics = {
        ...diagnostics,
        ...(apiResult.diagnostics || {}),
        ...(sanitizedTurn.activeInteraction?.interactionId
          ? { activeInteractionId: sanitizedTurn.activeInteraction.interactionId }
          : {}),
        ...(sanitizedTurn.interactionDecision
          ? { interactionDecision: sanitizedTurn.interactionDecision }
          : {}),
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
    currentLocationName?: string;
    manualLocationOverride?: boolean;
    locationTransitionTarget?: ExplicitLocationTransitionTarget;
    history: { speaker: string; dialogue: string; narration?: string }[];
    playerAction?: string;
    playerActionKind?: PlayerActionKind;
    continuationDirective?: string;
    activeConversationPrompt?: string;
    playerAuthorityPrompt?: string;
    aiDirectionText?: string;
    aiDirectionCoreText?: string;
    aiDirectionDynamicText?: string;
    aiDirectionReport?: AiDirectionAssemblyReport;
    premise?: string;
    storyBibleText?: string;
    characterProfiles?: any[];
    storySoFarSummary?: string;
    continuityRules?: string[];
    storyMemoryPrompt?: string;
    worldMapPrompt?: string;
    memoryRetrieval?: MemoryRetrievalResult;
    dialogueSuggestionPrompt?: string;
    dialogueSuggestionContext?: DialogueSuggestionContextDiagnostic;
    timelineSnapshot?: StoryTimelineSnapshot;
    continuityCorrectionFeedback?: string;
    repetitionCorrectionFeedback?: string;
    canonKnowledgePrompt?: string;
    canonRetrieval?: CanonRetrievalResult;
    gameBibleText?: string;
    playerCharacterProfile?: any;
    activeBook?: BookRecord | null;
    registeredInteractions?: ReturnType<typeof formatInteractionsForPrompt>['serialized'];
    activeInteraction?: ActiveInteractionState | null;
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
    onStreamText?: (accumulatedText: string, delta: string) => void;
    signal?: AbortSignal;
    onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
    fetchImpl?: typeof fetch;
  }): Promise<{ rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> }> {
    const locationTransitionPrompt = params.locationTransitionTarget
      ? formatExplicitLocationTransitionPromptDirective({
          target: params.locationTransitionTarget,
          currentLocationName: params.currentLocationName || params.currentScene?.name,
          currentBackgroundId: params.currentScene?.backgroundId,
        })
      : '';

    const requestPayload = {
      registeredBackgrounds: params.backgrounds.map((b) => {
        const org = resolveBackgroundOrganization(b);
        return {
          id: b.id,
          name: b.name,
          physicalLocation: org.physicalLocation,
          category: org.category,
          visualVariant: org.visualVariant || undefined,
          description: b.description || undefined,
          aliases: b.aliases || undefined,
          tags: b.tags,
        };
      }),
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
          outfitsDescription: formatCharacterOutfitsForPrompt(c, params.activeBook),
        };
      }),
      currentScene: params.currentScene,
      ...(params.manualLocationOverride ? { manualLocationOverride: true } : {}),
      history: params.history,
      playerAction: params.playerAction,
      ...(params.playerActionKind ? { playerActionKind: params.playerActionKind } : {}),
      ...(params.continuationDirective
        ? { continuationDirective: params.continuationDirective }
        : {}),
      ...(params.activeConversationPrompt
        ? { activeConversationPrompt: params.activeConversationPrompt }
        : {}),
      ...(params.playerAuthorityPrompt
        ? { playerAuthorityPrompt: params.playerAuthorityPrompt }
        : {}),
      ...(params.locationTransitionTarget
        ? {
            locationTransitionTarget: params.locationTransitionTarget,
            locationTransitionPrompt,
          }
        : {}),
      ...(params.aiDirectionCoreText ? { aiDirectionCoreText: params.aiDirectionCoreText } : {}),
      ...(params.aiDirectionDynamicText
        ? { aiDirectionDynamicText: params.aiDirectionDynamicText }
        : {}),
      ...(params.aiDirectionText ? { aiDirectionText: params.aiDirectionText } : {}),
      storyPremise: params.premise,
      storyBibleText: params.storyBibleText,
      characterProfiles: params.characterProfiles,
      storySoFarSummary: params.storySoFarSummary,
      continuityRules: params.continuityRules,
      ...(params.storyMemoryPrompt ? { storyMemoryPrompt: params.storyMemoryPrompt } : {}),
      ...(params.worldMapPrompt ? { worldMapPrompt: params.worldMapPrompt } : {}),
      ...(params.dialogueSuggestionPrompt
        ? { dialogueSuggestionPrompt: params.dialogueSuggestionPrompt }
        : {}),
      ...(params.continuityCorrectionFeedback
        ? { continuityCorrectionFeedback: params.continuityCorrectionFeedback }
        : {}),
      ...(params.repetitionCorrectionFeedback
        ? { repetitionCorrectionFeedback: params.repetitionCorrectionFeedback }
        : {}),
      ...(params.canonKnowledgePrompt ? { canonKnowledgePrompt: params.canonKnowledgePrompt } : {}),
      gameBibleText: params.gameBibleText,
      playerCharacterProfile: params.playerCharacterProfile,
      ...(params.registeredInteractions && params.registeredInteractions.length > 0
        ? { registeredInteractions: params.registeredInteractions }
        : {}),
      ...(params.activeInteraction ? { activeInteraction: params.activeInteraction } : {}),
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
          omittedMemoriesCount: params.memoryRetrieval?.omittedMemories?.length || 0,
          charactersScoped: params.memoryRetrieval?.charactersScoped || [],
          summaryPreview: params.memoryRetrieval?.summaryPreview || '',
          sectionChars: params.storyMemoryPrompt?.length || 0,
          promptSection: params.storyMemoryPrompt || '',
          timelineSnapshot: params.timelineSnapshot,
          dialogueSuggestionContext: params.dialogueSuggestionContext,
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
      onStreamText: params.onStreamText,
      signal: params.signal,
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

    const fallbackGeminiSnapshot: AssembledPromptSnapshot = {
      provider: 'gemini',
      model: rawData._diagnostics?.model || params.baseDiagnostics.model,
      systemPromptChars:
        rawData._diagnostics?.promptBreakdown?.systemChars ??
        params.promptBreakdown.systemChars + (params.aiDirectionCoreText?.length || 0),
      systemPromptTokensEst: estimateTokenCount(
        'x'.repeat(
          rawData._diagnostics?.promptBreakdown?.systemChars ??
            params.promptBreakdown.systemChars + (params.aiDirectionCoreText?.length || 0)
        )
      ),
      userPromptChars: Math.max(
        0,
        (rawData._diagnostics?.promptChars ?? params.promptBreakdown.totalPromptChars) -
          (rawData._diagnostics?.promptBreakdown?.systemChars ??
            params.promptBreakdown.systemChars)
      ),
      userPromptTokensEst: Math.ceil(
        Math.max(
          0,
          (rawData._diagnostics?.promptChars ?? params.promptBreakdown.totalPromptChars) -
            (rawData._diagnostics?.promptBreakdown?.systemChars ??
              params.promptBreakdown.systemChars)
        ) / 3.85
      ),
      historyChars:
        rawData._diagnostics?.promptBreakdown?.historyChars ??
        params.promptBreakdown.historyChars,
      historyTokensEst: Math.ceil(
        (rawData._diagnostics?.promptBreakdown?.historyChars ??
          params.promptBreakdown.historyChars) / 3.85
      ),
      totalPromptChars: rawData._diagnostics?.promptChars ?? params.promptBreakdown.totalPromptChars,
      totalPromptTokensEst: Math.ceil(
        (rawData._diagnostics?.promptChars ?? params.promptBreakdown.totalPromptChars) / 3.85
      ),
      sections: [
        {
          key: 'system',
          label: 'System Instructions & Asset Registry',
          chars:
            rawData._diagnostics?.promptBreakdown?.systemChars ??
            params.promptBreakdown.systemChars,
          estimatedTokens: Math.ceil(
            (rawData._diagnostics?.promptBreakdown?.systemChars ??
              params.promptBreakdown.systemChars) / 3.85
          ),
          placement: 'system',
        },
        ...(params.aiDirectionCoreText
          ? [
              {
                key: 'aiDirectionCore',
                label: 'AI Direction — Layer A (Core)',
                chars: params.aiDirectionCoreText.length,
                estimatedTokens: estimateTokenCount(params.aiDirectionCoreText),
                placement: 'system' as const,
              },
            ]
          : []),
        ...(params.canonKnowledgePrompt
          ? [
              {
                key: 'canon_facts',
                label: 'Canon Facts & Book Authority',
                chars: params.canonKnowledgePrompt.length,
                estimatedTokens: estimateTokenCount(params.canonKnowledgePrompt),
                placement: 'user' as const,
              },
            ]
          : []),
        ...(params.aiDirectionDynamicText
          ? [
              {
                key: 'aiDirectionDynamic',
                label: 'AI Direction — Layer B/C (Contextual & Temporary)',
                chars: params.aiDirectionDynamicText.length,
                estimatedTokens: estimateTokenCount(params.aiDirectionDynamicText),
                placement: 'user' as const,
              },
            ]
          : []),
      ],
      aiDirectionCorePlacedInSystem: Boolean(params.aiDirectionCoreText),
      aiDirectionDynamicPlacedInUser: Boolean(params.aiDirectionDynamicText),
      aiDirectionDuplicatedInPrompt: false,
      systemPrefixStableForCaching: true,
    };

    return {
      rawTurn: rawData,
      diagnostics: {
        ...diagnostics,
        ...(rawData._diagnostics || {}),
        aiDirectionReport: params.aiDirectionReport,
        canonFactsReport: params.canonRetrieval?.canonFactsReport,
        assembledPromptSnapshot:
          rawData._diagnostics?.assembledPromptSnapshot || fallbackGeminiSnapshot,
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
    locationTransitionTarget?: ExplicitLocationTransitionTarget;
    history: HistoryTurnInput[];
    includedTurnIds: string[];
    playerAction?: string;
    playerActionKind?: PlayerActionKind;
    continuationDirective?: string;
    activeConversationPrompt?: string;
    playerAuthorityPrompt?: string;
    playerActionId?: string;
    isRetry?: boolean;
    aiDirectionText?: string;
    aiDirectionCoreText?: string;
    aiDirectionDynamicText?: string;
    aiDirectionReport?: AiDirectionAssemblyReport;
    premise?: string;
    storyBibleText?: string;
    characterProfiles?: any[];
    storySoFarSummary?: string;
    continuityRules?: string[];
    storyMemoryPrompt?: string;
    worldMapPrompt?: string;
    memoryRetrieval?: MemoryRetrievalResult;
    dialogueSuggestionPrompt?: string;
    dialogueSuggestionContext?: DialogueSuggestionContextDiagnostic;
    timelineSnapshot?: StoryTimelineSnapshot;
    continuityCorrectionFeedback?: string;
    repetitionCorrectionFeedback?: string;
    canonKnowledgePrompt?: string;
    canonRetrieval?: CanonRetrievalResult;
    gameBibleText?: string;
    playerCharacterProfile?: any;
    activeBook?: BookRecord | null;
    interactions?: InteractionAsset[];
    activeInteraction?: ActiveInteractionState | null;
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
    onStreamText?: (accumulatedText: string, delta: string) => void;
    signal?: AbortSignal;
    onDebugRequestPayload?: (payload: Record<string, unknown>) => void;
    fetchImpl?: typeof fetch;
  }): Promise<{ rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> }> {
    const bgList = formatRegisteredLocationsForPrompt(params.backgrounds);
    const charList = params.characters
      .map((c) => {
        const exprs = getAvailableCharacterExpressions(c, undefined, params.activeBook);
        const outfitsInfo = formatCharacterOutfitsForPrompt(c, params.activeBook);
        return `"${c.id}" (${c.name}): expressions=[${exprs.join(', ')}], outfits=[${outfitsInfo}]`;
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

    const narrativeStylePrompt = buildSharedNarrativeStyleInstruction(narrativeMode);
    // Layer A (Core Directions ONLY) goes into stable System Prompt for DeepSeek KV prefix caching.
    // Layer B (Contextual) + Layer C (Temporary) go into User Prompt ONLY — zero duplication.
    const activeAiDirectionSystemBlock =
      params.aiDirectionCoreText !== undefined
        ? params.aiDirectionCoreText.trim()
        : buildActiveAiDirectionSystemBlock(params.aiDirectionText);

    const playerProfileSection = formatPlayerProfilePromptSection(params.playerCharacterProfile);

    const deepSeekInteractionPrompt = formatInteractionsForPrompt({
      interactions: params.interactions || [],
      characters: params.characters,
      activeBook: params.activeBook,
      activeInteraction: params.activeInteraction || null,
      playerCharacterProfile: params.playerCharacterProfile,
    });
    const interactionRulesBlock = deepSeekInteractionPrompt.rulesSection
      ? `\n${deepSeekInteractionPrompt.rulesSection}`
      : '';
    const interactionContextBlock = deepSeekInteractionPrompt.contextSection
      ? `\n${deepSeekInteractionPrompt.contextSection}`
      : '';

    const systemPrompt = `You are the lead visual novel narrative engine and director.
PRIORITY ORDER (STRICT HIERARCHY):
1. System and application safety rules and strict JSON formatting constraints.
2. GAME BIBLE rules and mandatory gameplay constraints.
3. Explicit BOOK-SPECIFIC CANON FACTS, CONFIRMED BOOK AU OVERRIDES, and imported STORY BIBLE continuity rules have absolute narrative authority. Do not contradict established facts, romantic feelings, relationship statuses, motivations, identities, affiliations, or world rules.
4. ACTIVE CONVERSATION CONTINUITY (AUTHORITATIVE FOR THIS RESPONSE): The immediately preceding dialogue exchange, CURRENT SCENE, and latest PLAYER ACTION define what the characters are discussing and responding to RIGHT NOW. Every response MUST directly address the player's latest statement and the active conversational topic without restarting, replaying, or ignoring what was just said. Treat every prior conversation message as COMPLETED, IMMUTABLE CANON — NEVER repeat dialogue already spoken and NEVER re-ask already-answered questions.
5. Established character personalities, voices, Story Memory, and chronologically resolved relationship states enrich and ground the response — they MUST NEVER hijack, override, or derail the active conversation onto an unrelated older conflict, family drama, or [BACKGROUND ONLY] subplot unless the player or immediate scene explicitly introduces it. Distinguish internal romantic feelings, active pursuit, established relationships, rejected advances, relationship decisions, and unresolved emotional conflicts accurately; never treat a chronologically superseded choice as still open, and never erase genuine underlying feelings without story evidence.
6. ADDITIONAL PLAYER DIRECTION (if provided) is HIGH-PRIORITY out-of-character guidance for writing style, dialogue delivery, tone, pacing, and scene direction. Actively follow it on every turn (including Continue Scene) and let it override default stylistic habits or the phrasing style of earlier conversation turns. Never confuse it with the protagonist's in-game action; only defer if a specific instruction directly contradicts priorities 1–4, in which case preserve the higher-priority rule/canon while still honoring every non-conflicting part of the direction. Prior assistant turns in message history show readable story beats for context; YOUR response MUST strictly be valid JSON ONLY matching the schema below.

${CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK}

${NATURAL_DIALOGUE_CRAFT_RULES}

${EXPRESSIVE_VOICE_AND_VOCAL_CUES_RULES}${
      activeAiDirectionSystemBlock ? `\n\n${activeAiDirectionSystemBlock}` : ''
    }
${
  playerProfileSection
    ? `\nPLAYER CHARACTER IDENTITY (TREAT AS AUTHORITATIVE CANON — characters must accurately address and react to the protagonist's name, Hogwarts house, wand, appearance, blood status, and backstory):\n${playerProfileSection
        .trim()
        .slice(0, 4500)}\n`
    : ''
}${
  params.playerAuthorityPrompt
    ? `\n${params.playerAuthorityPrompt}\n`
    : `\n${buildPlayerCharacterAuthorityPromptSection({
        playerCharacterProfile: params.playerCharacterProfile,
        activeBook: params.activeBook,
      })}\n`
}
${narrativeStylePrompt}

SCENE & CHARACTER ASSET RULES:
- Registered Physical Locations & Visual Variants:
${bgList}
- Existing Registered Characters: ${charList || 'none registered yet'}.
${
  protagonistChar
    ? `- PROTAGONIST SPRITE: "${protagonistChar.id}" (${protagonistChar.name}). Available protagonist expressions: [${protagonistExprList.join(', ')}]. Set "protagonistExpression" strictly using one of those available expressions. DEFAULT protagonistExpression to "neutral" unless the protagonist's own narrative actions, spoken words, or PLAYER ACTION clearly warrant a change — NEVER default the protagonist to "laughing", "happy", or "smiling" simply because another character laughs or the scene is lighthearted.\n`
    : `- PROTAGONIST EXPRESSION: Default "protagonistExpression" to "neutral". Only change it (e.g. "happy", "sad", "angry", "surprised", "embarrassed", "intrigued", "uncertain") when the protagonist's own actions, dialogue, or PLAYER ACTION justify a change — never infer player laughter/smiling from another character's mood.\n`
}- If the scene takes place in one of the Registered Physical Locations above, set "backgroundId" to the exact variant ID that best matches the current time of day / scene lighting.
- HOWEVER, NEVER restrict or alter the narrative to fit existing assets, and NEVER substitute an unrelated registered location! If characters physically travel to and arrive at a NEW location not in Registered Physical Locations, output a descriptive snake_case "backgroundId" (e.g. "kings_cross_station"), plus "locationName" (e.g. "King's Cross Station") and a brief "locationDescription".
- BEAT CHARACTER PRESENCE & STAGING (STRICT): List EVERY character physically present and visible in this exact scene inside "characters" — INCLUDING silent occupants sitting, reading, skipping stones, watching, or standing nearby (do NOT omit non-speaking physical occupants). EXCLUDE characters left behind at previous locations, characters who physically walked out/departed, and characters merely mentioned in dialogue or memory.
- If a speaking or present character matches one of the Registered Characters above, use their exact "characterId" and one of their listed expressions.
- If a NEW character appears or speaks who is NOT yet in Registered Characters, STILL include them in "characters" using a descriptive snake_case "characterId" (e.g. "luna_lovegood"), their display "characterName" (e.g. "Luna Lovegood"), "expression" (e.g. "neutral"), "position", and "isSpeaking".
- Position must be "left", "center", or "right". Never invent image file paths or URLs.
- CONTEXTUAL OUTFITS (STRICT): Each character's "outfits" list shows their available appearances and when to wear them. Keep characters in their "default" outfit during normal classes, corridors, meals, or unrelated scenes. Only switch to a specific outfit (e.g., Quidditch uniform) via "outfitUpdates" (or character "outfitId") when the current scene/narrative genuinely establishes that activity, and revert to "default" as soon as that activity ends. Never invent outfit IDs.${interactionContextBlock ? `\n${interactionContextBlock}` : ''}${interactionRulesBlock ? `\n${interactionRulesBlock}` : ''}

EMOTIONAL STATE VS. VOCAL DELIVERY VS. FACIAL EXPRESSION RULES (STRICT):
- Separate INTERNAL EMOTIONAL STATE ("emotion": what the speaker personally feels — e.g. "serious", "concerned", "sympathetic", "relieved", "sincere", "vulnerable", "tender", "affectionate", "happy", "excited", "amused", "playful", "sarcastic", "disappointed", "sad", "exhausted", "angry", "frustrated", "irritated", "afraid", "nervous", "anxious", "shy", "embarrassed", "surprised", "curious", "skeptical", "confident", "neutral"), VOCAL DELIVERY (optional "vocalDelivery": how they speak — e.g. "calm", "controlled", "measured", "conversational", "soft", "quiet", "whispering", "firm", "hesitant", "assertive", "shouting", "polite", "cheerful", "composed"), and VISUAL FACIAL EXPRESSION ("expression": strictly one of that character's listed available expressions).
- Match facial actions accurately: NEVER map a grin or smile to "raised_eyebrow" or "laughing", and NEVER map a raised eyebrow to "grinning" or "happy". If the narrative describes a grin, smile, laugh, or raised eyebrow, choose that character's exact matching expression (or "neutral" if unavailable).
- Evaluate EACH character's emotion and facial expression strictly from THAT SPECIFIC CHARACTER's own dialogue, facial actions, and personality — NEVER confuse a third party's described feelings (e.g. "he'll be angry") or a tense/violent topic with the speaker's own emotion, and NEVER copy another character's laughter/anxiety onto a bystander or the protagonist.
- Calm, rational, analytical, or matter-of-fact explanations MUST use "neutral" or "serious" (with calm/controlled vocalDelivery) — NEVER "angry", "uncertain", "worried", or "confused".
- NEVER treat a plain question mark (?) as "confused", serious/direct speech or calm disagreement as "angry", shouting in excitement as "angry", a serious setting as "sad", or a mild realization as "surprised"/"shocked".
- A character's facial expression must match their spoken dialogue and actions unless sarcasm, deception, or concealed emotion is explicitly written into that character's prose.
- PERSISTENCE: Retain an expression across consecutive dialogue segments within the same beat only when the emotion has not shifted, and return cleanly to "neutral" in new turns when prose returns to neutral.

SCENE TRANSITION & LOCATION RULES (STRICT):
- Include explicit "sceneUpdate" metadata on EVERY response:
  "sceneUpdate": {
    "transition": true | false,
    "location": "Current specific physical location name",
    "previousLocation": "Previous physical location name (only when transition is true)",
    "locationId": "Exact registered backgroundId (matching time-of-day variant if available) or snake_case ID for this physical location",
    "sceneDescription": "Brief visual summary of this physical environment",
    "reason": "physical_arrival" | "in_transit" | "within_same_location" | "dialogue_mention" | "memory_recall" | "uncertain" | "scene_continuity",
    "transitionStage": "arrival" | "established_presence" | "departure_or_movement" | "travel_intention" | "location_mention" | "memory_or_hypothetical" | "same_location" | "uncertain",
    "evidenceSource": "narration" | "dialogue" | "both" | "context" | "none",
    "supportingEvidence": "Short direct quote or concrete cue from narration or dialogue",
    "interpretation": "Brief explanation of why location changed or stayed the same",
    "confidence": "high" | "medium" | "low",
    "arrivalSegmentIndex": 0
  }
- Evaluate the FULL story context across narration, dialogue from ALL characters, recent beats, authoritative current location, prior travel intentions/departures, and established travel progress. Valid location evidence may come from narration, dialogue, or both together.
- Distinguish these categories accurately:
  1. ARRIVAL ("transition": true, "reason": "physical_arrival", "transitionStage": "arrival"): Characters physically leave the current location and ARRIVE AT a different physical location in this beat — whether established through narration ("They enter the Hospital Wing."), dialogue ("We made it to the Hospital Wing!"), or both.
  2. ESTABLISHED PRESENCE ("transition": true, "reason": "physical_arrival", "transitionStage": "established_presence"): Dialogue and/or narration clearly establishes that the characters are now physically at/inside the destination (e.g., "We're finally here. Madam Pomfrey is waiting.").
  3. TRAVEL INTENTION ("transition": false, "reason": "in_transit", "transitionStage": "travel_intention"): Characters propose or intend to go somewhere ("Come on, let's go to the Hospital Wing.") without arriving yet. Keep CURRENT SCENE.
  4. DEPARTURE OR MOVEMENT ("transition": false, "reason": "in_transit", "transitionStage": "departure_or_movement"): Characters depart or head toward a destination ("They leave the common room and head towards the Hospital Wing.") without arriving yet. Keep CURRENT SCENE until arrival is established.
  5. LOCATION MENTION ("transition": false, "reason": "dialogue_mention", "transitionStage": "location_mention"): Characters merely mention, discuss, or suggest visiting another place someday ("We should visit the Hospital Wing sometime.") without moving there.
  6. MEMORY OR HYPOTHETICAL ("transition": false, "reason": "memory_recall", "transitionStage": "memory_or_hypothetical"): A place is remembered, imagined, described, or discussed hypothetically while characters remain physically in the current location.
  7. SAME LOCATION ("transition": false, "reason": "within_same_location" | "scene_continuity", "transitionStage": "same_location"): Characters move within the same room/building, or only another NPC enters/leaves.
  8. UNCERTAIN ("transition": false, "reason": "uncertain", "transitionStage": "uncertain", "confidence": "low"): Arrival is genuinely ambiguous; do not force a location switch.
- Preserve SPECIFIC sub-locations rather than generic parent labels (e.g. "Great Hall Corridor", "Great Hall", "Hogwarts Library", "Black Lake" rather than collapsing them to "Hogwarts Castle").
- MULTI-SEGMENT ARRIVAL & CAST TIMING: If characters begin this turn in CURRENT SCENE and physically arrive at a new destination or characters enter/leave mid-response across multiple "segments", set the starting location/characters on earlier segments and attach "sceneUpdate": { "transition": true, "location": "...", "locationId": "...", "reason": "physical_arrival", "transitionStage": "arrival" } and/or per-segment "characters": [...] on the EXACT segment where the arrival or cast change happens (and set "arrivalSegmentIndex" to that 0-based segment index).

NARRATIVE VS. SPOKEN DIALOGUE SEPARATION RULES (STRICT):
- Distinguish Narration from Spoken Dialogue carefully:
  * NARRATION = environmental descriptions, physical actions, movements, facial expressions, body language, atmosphere, scene transitions, written notes/signs, and internal thoughts (even if italicized or framed mentally).
  * SPOKEN DIALOGUE = ONLY words actually spoken aloud by a character (including short one-sentence lines or protagonist lines).
- NEVER put spoken dialogue (even one short line like "Deputy Headmistress. Emergency.") inside "narrative".
- NEVER put narration, actions, internal thoughts, written signs, or speaker prefixes ("Draco:") inside spoken "text".
- NEVER attribute spoken dialogue to "Narrator", "", or "assistant". Attribute NPC speech to the speaking character's display name.
- DO NOT invent unprompted spoken dialogue, speeches, or personal-history revelations for "${
      protagonistChar?.name || params.playerCharacterProfile?.name || 'You'
    }". Only attribute a spoken line to "${
      protagonistChar?.name || params.playerCharacterProfile?.name || 'You'
    }" if the player explicitly wrote/selected those spoken words in PLAYER ACTION — never fabricate additional protagonist speech or backstory.
- NEVER repeat the player's submitted PLAYER ACTION word-for-word as AI narration.
- If narration and NPC dialogue alternate multiple times (e.g. narration -> NPC speech -> narration -> NPC speech -> trailing narration), EITHER return a chronological "segments" array:
  "segments": [
    { "type": "narration", "text": "...", "sceneUpdate": { "transition": false }, "characters": [] },
    { "type": "dialogue", "speaker": "Character Name", "text": "Spoken words ONLY", "emotion": "neutral", "vocalDelivery": "natural", "expression": "neutral", "protagonistEmotion": "neutral", "protagonistExpression": "neutral" }
  ]
  OR use "narrative" + chronological "dialogue": [{ "speaker": "...", "text": "...", "emotion": "...", "vocalDelivery": "...", "expression": "...", "narrative": "..." }].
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
    "reason": "scene_continuity",
    "transitionStage": "same_location",
    "evidenceSource": "none",
    "supportingEvidence": "Short direct quote from narration or dialogue when proposing a transition or travel",
    "interpretation": "Brief explanation of transition assessment",
    "confidence": "high"
  },
  "protagonistEmotion": "neutral",
  "protagonistExpression": "neutral",
  "characters": [
    { "characterId": "...", "characterName": "...", "emotion": "neutral", "expression": "...", "outfitId": "Optional: \"default\" or exact listed outfit ID", "position": "left" | "center" | "right", "isSpeaking": true | false }
  ],
  "narrative": "Third-person narration ONLY (empty string \"\" if using segments or if none).",
  "dialogue": [
    {
      "speaker": "Character Display Name",
      "text": "Spoken words ONLY",
      "emotion": "Speaker internal emotional state (what the speaker feels, NOT someone else's described emotion)",
      "vocalDelivery": "Optional: how the speaker delivers the line (e.g. calm, controlled, measured, conversational, soft, quiet, whispering, firm, polite, cheerful, composed, shouting)",
      "expression": "Speaker available expression slug",
      "protagonistEmotion": "Optional protagonist internal emotional state for this beat",
      "protagonistExpression": "Optional protagonist reaction expression slug for this beat",
      "narrative": "Optional narrative prose occurring immediately before this line (for interleaved narration between speakers)."
    }
  ],
  "choices": [ { "text": "Exact player choice text displayed on the button and sent verbatim when clicked" } ],
  "memoryUpdates": {
    "agreements": [
      { "participants": ["Name1", "Name2"], "proposer": "...", "accepter": "...", "summary": "...", "conditions": ["..."], "obligations": ["..."], "status": "proposed" | "active" | "fulfilled" | "broken" | "rejected", "reason": "..." }
    ],
    "facts": [
      { "category": "revealed_info" | "secret" | "discovery" | "decision" | "settled_fact", "summary": "...", "subjects": ["..."], "knownBy": ["ONLY characters physically present or explicitly told"], "doNotRequestion": true }
    ],
    "events": [
      { "category": "event" | "consequence" | "conflict" | "unresolved_task" | "class_attendance" | "milestone", "subjectName": "Optional class/milestone name", "inBookDate": "Optional in-book date when event actually OCCURRED", "inBookTimeOfDay": "Optional morning/afternoon/evening/night", "temporalConfidence": "confirmed" | "inferred" | "unknown", "temporalStatus": "historical" | "ongoing" | "recurring" | "current", "isRecallOnly": false, "recalledBy": "Optional speaker if merely remembering an earlier event", "location": "Optional location", "summary": "...", "consequences": ["..."], "participants": ["..."], "witnessedBy": ["..."], "resolved": false }
    ],
    "relationships": [
      { "participants": ["Name1", "Name2"], "type": "trust" | "conflict" | "alliance" | "betrayal" | "romantic" | "shared_experience", "stateKind": "romantic_feeling" | "romantic_pursuit" | "established_relationship" | "rejected_advance" | "relationship_decision" | "unresolved_conflict" | "general", "summary": "...", "impact": "..." }
    ]
  },
  "timeProposal": {
    "action": "none" | "advance_minutes" | "advance_hours" | "advance_days" | "set_time" | "set_period" | "uncertain",
    "minutesDelta": 0,
    "hoursDelta": 0,
    "daysDelta": 0,
    "targetTime": "Optional HH:mm 24h time if explicitly reached",
    "targetTimeOfDay": "Optional morning | afternoon | evening | night",
    "narrativeCue": "Brief quote/reason for time movement",
    "confidence": "explicit" | "inferred" | "vague"
  },
  "scheduleUpdates": [
    {
      "type": "attended" | "missed" | "cancelled" | "rescheduled" | "special_event",
      "subject": "Optional subject/activity name",
      "date": "Optional YYYY-MM-DD",
      "startTime": "Optional HH:mm",
      "endTime": "Optional HH:mm",
      "location": "Optional room/place",
      "reason": "Brief factual explanation"
    }
  ],
  "outfitUpdates": [
    {
      "characterId": "registered characterId",
      "outfitId": "\"default\" or exact listed outfit ID",
      "reason": "Narrative reason for changing into or out of this outfit"
    }
  ]${
    deepSeekInteractionPrompt.schemaField
      ? `,\n${deepSeekInteractionPrompt.schemaField.replace(/,\s*$/, '')}`
      : ''
  }
}
MEMORY UPDATES, TIME ENGINE & TEMPORAL ACCURACY RULES (STRICT):
- APPLICATION OWNS TIME & SCHEDULES: You do NOT invent dates, weekdays, or timetable classes. If no meaningful fictional time passed in this turn, set "timeProposal.action": "none" (or omit). Never advance the day for chapter/scene changes alone.
- If the story explicitly depicts minutes/hours passing, arriving at a class/meal/sleep, or a multi-day skip, propose it in "timeProposal" with honest "confidence" ("vague" for ambiguous cues like "later").
- When an actual scheduled class or activity is attended, missed, cancelled, or rescheduled in-scene, report it in "scheduleUpdates". Never report future plans as already "attended".
- PLANNED FUTURE EVENTS ARE PLAYER-MANAGED: Never invent, reschedule, cancel, delete, or auto-complete items in the player's Planned Events list; only reference them naturally in dialogue/narration when contextually relevant.
- Only populate "memoryUpdates" entries for genuinely NEW facts/events/agreements or EXPLICIT status changes established in THIS turn (omit or keep arrays empty if nothing changed; NEVER invent or hallucinate deals).
- Strictly distinguish an unaccepted proposal ("status": "proposed") from an explicitly accepted deal ("status": "active").
- When the protagonist actively attends or participates in a lesson/class (e.g. Charms, Potions, Transfiguration, DADA, Herbology), record a "class_attendance" event with "subjectName" and "location".
- TEMPORAL ACCURACY (CRITICAL): The date/time an event is REMEMBERED OR DISCUSSED ("recalledAt") must NEVER be confused with the date/time it ACTUALLY HAPPENED ("occurredAt").
  * If characters recall or discuss a past event (e.g., walking up the staircase twice yesterday), attribute it to its original historical date ("yesterday", "earlier", or its exact "Occurred:" date) — NEVER say "twice tonight" or attribute past occurrences to today/tonight.
  * When an historical event's date is marked unknown, refer to it neutrally ("earlier", "previously") — NEVER invent a date or substitute CURRENT STORY TIME.
  * When characters ONLY remember or talk about an earlier event without a new occurrence happening now, set "isRecallOnly": true on the event update (or omit duplicating it as a new present event) so it logs a recall timestamp without creating a duplicate today-dated event.
- Strictly obey AUTHORITATIVE STORY MEMORY knowledge boundaries: characters marked DOES NOT KNOW were NOT present and MUST NOT mention, reference, or act on secrets or private deals they have not witnessed or been told in-scene.`;

    const gameBibleSection = params.gameBibleText
      ? `=== 0. GAME BIBLE & OPERATIONAL INSTRUCTIONS ===\n${params.gameBibleText.slice(0, 6000)}\n\n`
      : '';

    const canonKnowledgeSection = params.canonKnowledgePrompt || '';
    const canonSectionAlreadyHasBookRules = canonKnowledgeSection.includes(
      '[BOOK-SPECIFIC CANON FACTS & RULES'
    );
    const cleanedContinuityRules = (params.continuityRules || [])
      .map((r) => String(r || '').trim())
      .filter(Boolean);
    const standaloneRulesText =
      !canonSectionAlreadyHasBookRules && cleanedContinuityRules.length > 0
        ? `Explicit Book Canon Facts & Continuity Rules:\n${cleanedContinuityRules
            .map((r) => `- ${r}`)
            .join('\n')}`
        : '';

    const storyBibleSection =
      params.storyBibleText || standaloneRulesText
        ? `=== 1. STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===\n${
            params.storyBibleText ? `${params.storyBibleText.slice(0, 6000)}\n` : ''
          }${standaloneRulesText ? `${standaloneRulesText}\n` : ''}\n`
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

    const priorMessages = this.buildDeepSeekPriorMessages(params.history);

    const recentConversationSection = `=== 4. RECENT CONVERSATION & IMMEDIATE EXCHANGE ===\n${
      priorMessages.length > 0
        ? `(${priorMessages.length} completed chronological turn message(s) provided above covering ${params.history.length} beat(s). Do NOT repeat, replay, or re-ask any already-answered questions from those prior turns.)`
        : 'Starting conversation.'
    }${params.activeConversationPrompt ? `\n\n${params.activeConversationPrompt}` : ''}\n\n`;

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
        ? `\nManual Location Lock: Active (user manually corrected/verified this physical location — treat "${resolvedSceneLocName}" as the authoritative current setting, ignore outdated earlier locations in prior conversation history, keep "sceneUpdate.transition": false unless characters physically travel to and arrive at a new location, and NEVER treat mentioning, remembering, or imagining another place as a physical location change).`
        : ''
    }\nCharacters: ${JSON.stringify(params.currentScene?.characters || [])}\n\n`;

    const playerActionSection = `=== 6. PLAYER ACTION ===\n"${
      params.playerAction || CONTINUE_SCENE_CANONICAL_TEXT
    }"`;

    const continuationDirectiveChunk = params.continuationDirective
      ? `\n\n${params.continuationDirective}`
      : '';
    const locationTransitionDirective = params.locationTransitionTarget
      ? `\n\n${formatExplicitLocationTransitionPromptDirective({
          target: params.locationTransitionTarget,
          currentLocationName: resolvedSceneLocName,
          currentBackgroundId: params.currentScene?.backgroundId,
        })}`
      : '';
    // Only Layer B (Contextual) & Layer C (Temporary) are placed in the user message — Layer A Core is already in System Prompt (zero duplication)
    const dynamicAiDirectionBody =
      params.aiDirectionDynamicText !== undefined
        ? params.aiDirectionDynamicText.trim()
        : params.aiDirectionCoreText !== undefined
        ? ''
        : (params.aiDirectionText || '').trim();
    const hasAnyActiveDirection = Boolean(activeAiDirectionSystemBlock || dynamicAiDirectionBody);
    const aiDirectionChunk = dynamicAiDirectionBody ? `\n\n${dynamicAiDirectionBody}` : '';
    const dialogueSuggestionChunk = params.dialogueSuggestionPrompt
      ? `\n\n${params.dialogueSuggestionPrompt}`
      : '';
    const correctionChunk = params.continuityCorrectionFeedback
      ? `\n\n${params.continuityCorrectionFeedback}`
      : '';
    const repetitionCorrectionChunk = params.repetitionCorrectionFeedback
      ? `\n\n${params.repetitionCorrectionFeedback}`
      : '';
    const jsonOutputReminder = `\n\n[CONTINUATION DIRECTIVE]: Respond DIRECTLY to the latest PLAYER ACTION and the IMMEDIATE PRECEDING EXCHANGE above — NEVER ignore the active conversation or abruptly switch to an unrelated older Story Memory conflict or [BACKGROUND ONLY] subplot. Respect chronologically established relationship decisions (distinguishing internal feelings from relationship status and never treating superseded choices as still open), AUTHORITATIVE STORY TIMELINE, completed classes/milestones, active agreements, settled facts, character knowledge boundaries, NATURAL CONVERSATIONAL DIALOGUE RULES,${
      hasAnyActiveDirection
        ? ' ACTIVE PLAYER DIRECTION (actively apply every non-conflicting Core, Contextual, and Temporary instruction above),'
        : ''
    } and player dialogue suggestion perspective rules above. Advance the scene chronologically without repeating prior narration or dialogue. Respond ONLY with a single valid JSON object matching the required schema.`;

    const playerProfilePromptChunk = playerProfileSection ? `${playerProfileSection.slice(0, 4500)}\n\n` : '';
    const worldMapSection = params.worldMapPrompt ? `${params.worldMapPrompt.slice(0, 5000)}\n\n` : '';
    const userPrompt = `${gameBibleSection}${playerProfilePromptChunk}${storyBibleSection}${canonKnowledgeSection}${profilesSection}${storySoFarSection}${storyMemorySection}${recentConversationSection}${currentSceneSection}${worldMapSection}${playerActionSection}${continuationDirectiveChunk}${locationTransitionDirective}${aiDirectionChunk}${dialogueSuggestionChunk}${correctionChunk}${repetitionCorrectionChunk}${jsonOutputReminder}`;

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
    const totalAiDirectionChars =
      activeAiDirectionSystemBlock.length + dynamicAiDirectionBody.length;
    const totalDeepSeekChars = messages.reduce((sum, m) => sum + m.content.length, 0);
    const totalDeepSeekTokensEst = messages.reduce(
      (sum, m) => sum + estimateTokenCount(m.content),
      0
    );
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
      aiDirectionChars: totalAiDirectionChars,
      aiDirectionCoreChars: activeAiDirectionSystemBlock.length,
      aiDirectionDynamicChars: dynamicAiDirectionBody.length,
      storyMemoryChars: storyMemorySection.length,
      canonKnowledgeChars: canonKnowledgeSection.length,
      continuityContextChars:
        (params.dialogueSuggestionPrompt?.length || 0) +
        (params.continuityCorrectionFeedback?.length || 0),
      totalPromptChars: totalDeepSeekChars,
      estimatedTotalPromptTokens: totalDeepSeekTokensEst,
      estimatedAiDirectionTokens:
        estimateTokenCount(activeAiDirectionSystemBlock) +
        estimateTokenCount(dynamicAiDirectionBody),
    };
    const deepSeekSections: PromptSectionSnapshot[] = [
      {
        key: 'system_core',
        label: 'System Prompt & Asset Rules',
        chars: Math.max(0, systemPrompt.length - activeAiDirectionSystemBlock.length),
        estimatedTokens: Math.max(
          0,
          estimateTokenCount(systemPrompt) - estimateTokenCount(activeAiDirectionSystemBlock)
        ),
        placement: 'system',
      },
      ...(activeAiDirectionSystemBlock
        ? [
            {
              key: 'ai_direction_core',
              label: 'AI Direction — Layer A (Core)',
              chars: activeAiDirectionSystemBlock.length,
              estimatedTokens: estimateTokenCount(activeAiDirectionSystemBlock),
              placement: 'system' as const,
            },
          ]
        : []),
      ...(historyCharCount > 0
        ? [
            {
              key: 'history',
              label: 'Conversation History Turns',
              chars: historyCharCount,
              estimatedTokens: normalizedPriorMessages.reduce(
                (s, m) => s + estimateTokenCount(m.content),
                0
              ),
              placement: 'history' as const,
            },
          ]
        : []),
      ...(gameBibleSection
        ? [
            {
              key: 'game_bible',
              label: 'Game Bible',
              chars: gameBibleSection.length,
              estimatedTokens: estimateTokenCount(gameBibleSection),
              placement: 'user' as const,
            },
          ]
        : []),
      ...(storyBibleSection
        ? [
            {
              key: 'story_bible',
              label: 'Story Bible & Continuity Rules',
              chars: storyBibleSection.length,
              estimatedTokens: estimateTokenCount(storyBibleSection),
              placement: 'user' as const,
            },
          ]
        : []),
      ...(canonKnowledgeSection
        ? [
            {
              key: 'canon_facts',
              label: 'Canon Facts & Book Authority',
              chars: canonKnowledgeSection.length,
              estimatedTokens: estimateTokenCount(canonKnowledgeSection),
              placement: 'user' as const,
            },
          ]
        : []),
      ...(storyMemorySection
        ? [
            {
              key: 'story_memory',
              label: 'Story Memory & Timeline',
              chars: storyMemorySection.length,
              estimatedTokens: estimateTokenCount(storyMemorySection),
              placement: 'user' as const,
            },
          ]
        : []),
      ...(dynamicAiDirectionBody
        ? [
            {
              key: 'ai_direction_dynamic',
              label: 'AI Direction — Layer B/C (Contextual & Temporary)',
              chars: dynamicAiDirectionBody.length,
              estimatedTokens: estimateTokenCount(dynamicAiDirectionBody),
              placement: 'user' as const,
            },
          ]
        : []),
      {
        key: 'scene_action',
        label: 'Current Scene, Action & Output Directives',
        chars:
          currentSceneSection.length +
          playerActionSection.length +
          continuationDirectiveChunk.length +
          dialogueSuggestionChunk.length +
          jsonOutputReminder.length,
        estimatedTokens: estimateTokenCount(
          `${currentSceneSection}${playerActionSection}${continuationDirectiveChunk}${dialogueSuggestionChunk}${jsonOutputReminder}`
        ),
        placement: 'user',
      },
    ];
    const deepSeekPromptSnapshot: AssembledPromptSnapshot = {
      provider: 'deepseek',
      model: params.model,
      systemPromptChars: systemPrompt.length,
      systemPromptTokensEst: estimateTokenCount(systemPrompt),
      userPromptChars: userPrompt.length,
      userPromptTokensEst: estimateTokenCount(userPrompt),
      historyChars: historyCharCount,
      historyTokensEst: normalizedPriorMessages.reduce(
        (s, m) => s + estimateTokenCount(m.content),
        0
      ),
      totalPromptChars: totalDeepSeekChars,
      totalPromptTokensEst: totalDeepSeekTokensEst,
      sections: deepSeekSections,
      aiDirectionCorePlacedInSystem: Boolean(activeAiDirectionSystemBlock),
      aiDirectionDynamicPlacedInUser: Boolean(dynamicAiDirectionBody),
      aiDirectionDuplicatedInPrompt: false,
      systemPrefixStableForCaching: true,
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
          omittedMemoriesCount: params.memoryRetrieval?.omittedMemories?.length || 0,
          charactersScoped: params.memoryRetrieval?.charactersScoped || [],
          summaryPreview: params.memoryRetrieval?.summaryPreview || '',
          sectionChars: storyMemorySection.length,
          promptSection: storyMemorySection,
          timelineSnapshot: params.timelineSnapshot,
          dialogueSuggestionContext: params.dialogueSuggestionContext,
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
      onStreamText: params.onStreamText,
      signal: params.signal,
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
        canonFactsReport: params.canonRetrieval?.canonFactsReport,
        messagesSentCount: messages.length,
        historyTurnsCount: params.history.length,
        includedTurnIds: params.includedTurnIds,
        redactedRequestPreview,
        rawResponsePreview: redactSensitiveDetails(String(rawPreviewSource)).slice(0, 450),
        promptChars: rawData._diagnostics?.promptChars || promptChars,
        promptBreakdown: rawData._diagnostics?.promptBreakdown || deepSeekPromptBreakdown,
        aiDirectionReport: params.aiDirectionReport,
        assembledPromptSnapshot: deepSeekPromptSnapshot,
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
      mapLocations?: MapLocationRecord[];
      authoritativeLocation?: BookAuthoritativeLocationState | null;
      manualLocationOverride?: boolean;
      currentLocationName?: string;
      currentLocationDescription?: string;
      playerAction?: string;
      aiDirectionText?: string;
      recentContextText?: string;
      interactions?: InteractionAsset[];
      activeInteraction?: ActiveInteractionState | null;
      previousTurn?: StoryTurn | null;
      locationTransitionTarget?: ExplicitLocationTransitionTarget;
      turnId?: string;
    }
  ): StoryTurn {
    const fallbackWarnings: string[] = [];
    const protagonistAsset = identifyProtagonistCharacter(
      characters,
      playerCharacterProfile,
      activeBook
    );
    const protagonistName =
      (typeof playerCharacterProfile?.name === 'string' && playerCharacterProfile.name.trim()) ||
      (typeof activeBook?.playerCharacterProfile?.name === 'string' &&
        activeBook.playerCharacterProfile.name.trim()) ||
      protagonistAsset?.name ||
      null;
    const protagonistAliases = Array.from(
      new Set(
        [
          ...(protagonistAsset?.aliases || []),
          ...(protagonistAsset?.name ? [protagonistAsset.name] : []),
          ...(activeBook?.playerCharacterProfile?.name
            ? [activeBook.playerCharacterProfile.name]
            : []),
        ].filter((a): a is string => typeof a === 'string' && a.trim().length >= 2)
      )
    );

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
    const intraTurnSegExprs: Record<string, string> = {};
    const baseSegments =
      Array.isArray(rawTurn?.segments) && rawTurn.segments.length > 0
        ? rawTurn.segments.map((seg: any, idx: number) => {
            const dedupedSeg = DeepSeekParser.deduplicateNarrativeAndDialogue(
              seg.narration ? DeepSeekParser.cleanProse(seg.narration) : undefined,
              seg.text ? DeepSeekParser.cleanProse(seg.text) : ''
            );
            const rawSegSpeaker = typeof seg.speaker === 'string' ? seg.speaker.trim() : '';
            const lowerSegSpeaker = rawSegSpeaker.toLowerCase();
            const safeSegSpeaker =
              lowerSegSpeaker &&
              lowerSegSpeaker !== 'you' &&
              lowerSegSpeaker !== 'player' &&
              lowerSegSpeaker !== 'protagonist' &&
              isPronounOrNarrativeFragment(rawSegSpeaker)
                ? ''
                : rawSegSpeaker;
            const rawSegCharId = typeof seg.characterId === 'string' ? seg.characterId.trim() : '';
            const safeSegCharId =
              rawSegCharId &&
              rawSegCharId.toLowerCase() !== 'you' &&
              rawSegCharId.toLowerCase() !== 'player' &&
              rawSegCharId.toLowerCase() !== 'protagonist' &&
              isPronounOrNarrativeFragment(rawSegCharId)
                ? undefined
                : seg.characterId;
            const segSpeaker = dedupedSeg.dialogue ? safeSegSpeaker : '';
            let resolvedSegExpression = seg.expression;
            const matchedSegChar =
              segSpeaker && dedupedSeg.dialogue
                ? resolveCharacterAsset(safeSegCharId || segSpeaker, segSpeaker, characters)
                : null;
            const isSegProt = Boolean(
              protagonistAsset && matchedSegChar && matchedSegChar.id === protagonistAsset.id
            );
            if (matchedSegChar && dedupedSeg.dialogue) {
              const existingSegCharPlacement = existingScenePlacementByCharIdLookup(
                matchedSegChar.id,
                currentScene?.characters,
                characters
              );
              const prevInTurn = idx > 0 ? intraTurnSegExprs[matchedSegChar.id] : undefined;
              const segSelection = selectCharacterExpressionForBeat({
                character: matchedSegChar,
                isProtagonist: isSegProt,
                isSpeaking: true,
                requestedExpression: seg.expression,
                requestedEmotion: seg.emotion,
                dialogueText: dedupedSeg.dialogue,
                narrationText: dedupedSeg.narration,
                playerAction: isSegProt ? locationOptions?.playerAction : undefined,
                allCharacters: characters,
                previousExpression: prevInTurn,
                outfitId: existingSegCharPlacement?.outfitId,
                activeBook,
                preferPersistenceOnNeutralBeat: Boolean(idx > 0 && !seg.expression && prevInTurn),
              });
              resolvedSegExpression = segSelection.selectedExpression;
              intraTurnSegExprs[matchedSegChar.id] = segSelection.selectedExpression;
            }
            let resolvedSegProtExpression = seg.protagonistExpression;
            if (protagonistAsset && seg.protagonistExpression) {
              const existingProtPlacement = existingScenePlacementByCharIdLookup(
                protagonistAsset.id,
                currentScene?.characters,
                characters
              );
              resolvedSegProtExpression = selectCharacterExpressionForBeat({
                character: protagonistAsset,
                isProtagonist: true,
                isSpeaking: isSegProt,
                requestedExpression: seg.protagonistExpression,
                requestedEmotion: seg.protagonistEmotion,
                dialogueText: isSegProt ? dedupedSeg.dialogue : '',
                narrationText: dedupedSeg.narration,
                playerAction: locationOptions?.playerAction,
                allCharacters: characters,
                outfitId: existingProtPlacement?.outfitId,
                activeBook,
              }).selectedExpression;
            }
            return {
              ...seg,
              id: seg.id || `seg_${idx}_${Date.now()}`,
              speaker: segSpeaker,
              text: dedupedSeg.dialogue,
              narration: dedupedSeg.narration,
              characterId: safeSegCharId,
              expression: resolvedSegExpression,
              ...(seg.emotion ? { emotion: seg.emotion } : {}),
              ...(seg.vocalDelivery ? { vocalDelivery: seg.vocalDelivery } : {}),
              protagonistExpression: resolvedSegProtExpression,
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
    //    contextual AI understanding, time-of-day variants, manual overrides, and segment arrival chronology)
    const resolvedLocation = resolveTurnSceneTransition({
      rawTurn: baseSegments ? { ...rawTurn, segments: baseSegments } : rawTurn,
      currentScene,
      previousTurn: locationOptions?.previousTurn || null,
      authoritativeLocation: locationOptions?.authoritativeLocation,
      backgrounds,
      savedScenes: locationOptions?.savedScenes,
      mapLocations: locationOptions?.mapLocations,
      activeBook,
      manualLocationOverride: locationOptions?.manualLocationOverride,
      currentLocationName: locationOptions?.currentLocationName,
      currentLocationDescription: locationOptions?.currentLocationDescription,
      locationTransitionTarget: locationOptions?.locationTransitionTarget,
      protagonistName: protagonistName || undefined,
      protagonistAliases: protagonistAliases.length > 0 ? protagonistAliases : undefined,
      aiDirectionText: locationOptions?.aiDirectionText,
      playerAction: locationOptions?.playerAction,
      timeOfDay:
        activeBook?.timeEngine?.timeOfDay || activeBook?.storyTimeline?.currentTimeOfDay,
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

    // Evaluate contextual outfits for this turn using resolved location, narrative cues, and validated AI proposals
    const rawScheduleProposalsEarly = Array.isArray(rawTurn?.scheduleUpdates)
      ? rawTurn.scheduleUpdates
      : Array.isArray(rawTurn?.scheduleProposals)
      ? rawTurn.scheduleProposals
      : undefined;
    const attendedLessonSubject = rawScheduleProposalsEarly?.find(
      (s: any) => s && (s.type === 'attended' || s.type === 'special_event') && s.subject
    )?.subject;
    const allSegmentsNarrative = (segments || [])
      .map((s: any) => [s.narration, s.text].filter(Boolean).join(' '))
      .join(' ');
    const sceneOutfitSignals = detectSceneOutfitContext({
      backgroundId: targetBgId,
      locationName: resolvedLocationName || undefined,
      locationDescription: rawLocationDescription,
      narration: [narration, allSegmentsNarrative].filter(Boolean).join(' '),
      dialogue,
      playerAction: locationOptions?.playerAction,
      timeOfDay:
        activeBook?.timeEngine?.timeOfDay || activeBook?.storyTimeline?.currentTimeOfDay,
      weekday: activeBook?.timeEngine?.currentWeekday,
      activeLessonSubject: attendedLessonSubject,
    });
    const fullTurnNarrativeText = [
      locationOptions?.playerAction,
      narration,
      allSegmentsNarrative,
      dialogue,
    ]
      .filter(Boolean)
      .join(' ');

    const aiOutfitProposalByCharId = new Map<string, TurnOutfitProposal>();
    if (Array.isArray(rawTurn?.outfitUpdates)) {
      for (const prop of rawTurn.outfitUpdates) {
        if (!prop || typeof prop !== 'object' || !prop.outfitId) continue;
        const matched = resolveCharacterAsset(
          prop.characterId || prop.characterName || '',
          prop.characterName || prop.characterId || '',
          characters
        );
        if (matched) {
          aiOutfitProposalByCharId.set(matched.id, {
            characterId: matched.id,
            characterName: matched.name,
            outfitId: String(prop.outfitId).trim(),
            ...(prop.reason ? { reason: String(prop.reason).trim() } : {}),
          });
        }
      }
    }
    if (Array.isArray(rawTurn?.characters)) {
      for (const ch of rawTurn.characters) {
        if (!ch || typeof ch !== 'object' || !ch.outfitId) continue;
        const matched = resolveCharacterAsset(
          ch.characterId || ch.characterName || '',
          ch.characterName || ch.characterId || '',
          characters
        );
        if (matched && !aiOutfitProposalByCharId.has(matched.id)) {
          aiOutfitProposalByCharId.set(matched.id, {
            characterId: matched.id,
            characterName: matched.name,
            outfitId: String(ch.outfitId).trim(),
            reason: 'Proposed in character slot',
          });
        }
      }
    }

    const resolvedOutfitBgAsset =
      backgrounds.find((b) => b.id === targetBgId) || null;
    const resolvedOutfitSceneEnv =
      targetBgId && currentScene?.backgroundId === targetBgId
        ? currentScene.environment
        : undefined;

    const outfitDecisionsByCharId = new Map<string, TurnOutfitDecisionRecord>();
    const evaluateOutfitForChar = (
      char: CharacterAsset,
      slotOutfitHint?: string
    ): TurnOutfitDecisionRecord => {
      const existing = outfitDecisionsByCharId.get(char.id);
      if (existing) return existing;
      const decision = evaluateCharacterOutfitForScene({
        character: char,
        activeBook,
        sceneSignals: sceneOutfitSignals,
        fullTurnNarrative: fullTurnNarrativeText,
        aiProposal: aiOutfitProposalByCharId.get(char.id) || null,
        turnOutfitHint: slotOutfitHint,
        background: resolvedOutfitBgAsset,
        sceneEnvironment: resolvedOutfitSceneEnv,
        locationName: resolvedLocationName || undefined,
        locationDescription: rawLocationDescription,
        backgroundId: targetBgId,
      });
      outfitDecisionsByCharId.set(char.id, decision);
      return decision;
    };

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
    const lowerRawSpeaker = rawSpeaker.toLowerCase();
    if (
      invalidSpeakers.includes(lowerRawSpeaker) ||
      (lowerRawSpeaker !== 'you' &&
        lowerRawSpeaker !== 'player' &&
        lowerRawSpeaker !== 'protagonist' &&
        isPronounOrNarrativeFragment(rawSpeaker))
    ) {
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
        (isNonSpriteSpeaker(rawCharId || rawCharName, protagonistName) ||
          (rawCharName && isNonSpriteSpeaker(rawCharName, protagonistName)))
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
            }
          : existingPlacement
          ? {
              scale: existingPlacement.scale,
              yOffset: existingPlacement.yOffset,
              flipped: existingPlacement.flipped,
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
        const combinedTurnNarration =
          segments && segments.length > 0
            ? segments.map((s: any) => s.narration).filter(Boolean).join(' ')
            : narration;
        const charNarrationForCheck = charIsSpeaking
          ? narration || combinedTurnNarration
          : matchingSpokenSeg?.narration || combinedTurnNarration || narration;
        const isSpeakingAnywhereInTurn = charIsSpeaking || Boolean(matchingSpokenSeg);

        const outfitDecision = evaluateOutfitForChar(
          matchedChar,
          typeof charItem.outfitId === 'string' ? charItem.outfitId : undefined
        );
        const targetOutfitId = outfitDecision.resolvedOutfitId;

        const availableExpressions = getAvailableCharacterExpressions(
          matchedChar,
          targetOutfitId,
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
          playerAction: isRegisteredProtagonist ? locationOptions?.playerAction : undefined,
          allCharacters: characters,
          previousExpression: undefined,
          outfitId: targetOutfitId,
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
          ...(targetOutfitId ? { outfitId: targetOutfitId } : {}),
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
        const speakerOutfitDecision = matchedSpeakerChar
          ? evaluateOutfitForChar(matchedSpeakerChar)
          : undefined;
        const targetSpeakerOutfitId = speakerOutfitDecision?.resolvedOutfitId;
        const resolvedAutoExpr = matchedSpeakerChar
          ? selectCharacterExpressionForBeat({
              character: matchedSpeakerChar,
              isProtagonist: Boolean(protagonistAsset && matchedSpeakerChar.id === protagonistAsset.id),
              isSpeaking: true,
              requestedExpression: segReqExpr || matchedSpeakerChar.defaultExpression || 'neutral',
              requestedEmotion: segReqEmotion,
              dialogueText: matchingSeg?.text || dialogue,
              narrationText: matchingSeg?.narration || narration,
              playerAction:
                protagonistAsset && matchedSpeakerChar.id === protagonistAsset.id
                  ? locationOptions?.playerAction
                  : undefined,
              allCharacters: characters,
              previousExpression: undefined,
              outfitId: targetSpeakerOutfitId,
              activeBook,
            }).selectedExpression
          : segReqExpr || 'neutral';

        sanitizedCharacters.push({
          characterId: speakerSlug,
          characterName: matchedSpeakerChar?.name || spkName,
          expression: resolvedAutoExpr,
          ...(targetSpeakerOutfitId ? { outfitId: targetSpeakerOutfitId } : {}),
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
              }
            : {}),
          isSpeaking: spkName.toLowerCase() === speaker.toLowerCase(),
        });
      }
    }

    // Evaluate any character referenced in AI outfitUpdates or protagonist/book active non-default outfits
    // so outfit reversion/validation applies even if the character isn't listed inside characters[]
    for (const [propCharId] of aiOutfitProposalByCharId.entries()) {
      const charAsset = characters.find((c) => c.id === propCharId);
      if (charAsset) evaluateOutfitForChar(charAsset);
    }
    if (protagonistAsset) {
      evaluateOutfitForChar(protagonistAsset);
    }
    if (activeBook?.characterAgeStates) {
      for (const ch of characters) {
        if (!outfitDecisionsByCharId.has(ch.id)) {
          const st = activeBook.characterAgeStates[ch.id];
          if (st?.activeOutfitId) {
            evaluateOutfitForChar(ch);
          }
        }
      }
    }

    // Sanitize choices: single canonical `text` value (never substitute hidden promptHint wording)
    let choices: StoryChoice[] = [];
    if (Array.isArray(rawTurn?.choices) && rawTurn.choices.length > 0) {
      choices = rawTurn.choices
        .map((c: any, index: number) => {
          const canonicalText = (
            typeof c === 'string'
              ? DeepSeekParser.unescapeText(c)
              : DeepSeekParser.unescapeText(c?.text || '')
          ).trim();
          return {
            id: (typeof c === 'object' && typeof c?.id === 'string' && c.id.trim()) || `choice_${index}_${Date.now()}`,
            text: canonicalText,
          };
        })
        .filter((c: StoryChoice) => c.text.length > 0);
    } else if (extractedChoices.length > 0) {
      choices = extractedChoices.map((c) => ({
        id: c.id,
        text: c.text.trim(),
      }));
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
      const combinedTurnNarration =
        segments && segments.length > 0
          ? segments.map((s: any) => s.narration).filter(Boolean).join(' ')
          : narration;
      return selectCharacterExpressionForBeat({
        character: protagonistAsset,
        isProtagonist: true,
        isSpeaking: isProtSpeaking,
        requestedExpression: rawProtExpr,
        requestedEmotion: resolvedProtagonistEmotion,
        dialogueText: isProtSpeaking ? dialogue : '',
        narrationText: narration || combinedTurnNarration,
        playerAction: locationOptions?.playerAction,
        allCharacters: characters,
        activeBook,
      }).selectedExpression;
    })();

    const rawScheduleProposals = Array.isArray(rawTurn?.scheduleUpdates)
      ? rawTurn.scheduleUpdates
      : Array.isArray(rawTurn?.scheduleProposals)
      ? rawTurn.scheduleProposals
      : undefined;
    const allOutfitDecisions = Array.from(outfitDecisionsByCharId.values());
    const acceptedOutfitUpdates = allOutfitDecisions
      .filter((d) => d.aiProposalAccepted && d.aiProposedOutfitId)
      .map((d) => ({
        characterId: d.characterId,
        characterName: d.characterName,
        outfitId: d.resolvedOutfitId || 'default',
        reason: d.reason,
      }));

    const previousTurnWithInteraction: StoryTurn | null = locationOptions?.previousTurn
      ? {
          ...locationOptions.previousTurn,
          ...(locationOptions.activeInteraction !== undefined
            ? { activeInteraction: locationOptions.activeInteraction }
            : {}),
        }
      : locationOptions?.activeInteraction
      ? ({
          backgroundId: currentScene?.backgroundId || targetBgId,
          lighting: currentScene?.lighting,
          locationName: locationOptions?.currentLocationName,
          locationDescription: locationOptions?.currentLocationDescription,
          characters: currentScene?.characters || [],
          speaker: '',
          dialogue: '',
          activeInteraction: locationOptions.activeInteraction,
        } as StoryTurn)
      : null;

    const beatReconciliation = reconcileTurnBeatSceneStates({
      segments,
      rawTurnCharacters: rawChars,
      sanitizedTurnCharacters: sanitizedCharacters,
      topLevelDialogue: dialogue,
      topLevelNarration: narration,
      topLevelSpeaker: speaker,
      didTurnTransition: resolvedLocation.didTransition,
      turnBackgroundId: targetBgId,
      turnLocationName: resolvedLocationName || undefined,
      turnLocationDescription: rawLocationDescription,
      turnSceneId: resolvedLocation.sceneId,
      turnTransitionReason: resolvedLocation.sceneUpdate?.reason,
      previousTurn: locationOptions?.previousTurn || null,
      currentScene,
      allCharacters: characters,
      activeBook,
      playerCharacterProfile,
      protagonist: protagonistAsset,
      playerAction: locationOptions?.playerAction,
      evaluateOutfitForChar: (char, hint) => evaluateOutfitForChar(char, hint).resolvedOutfitId,
    });

    const reconciledSegments = beatReconciliation.segments || segments;
    const reconciledCharacters = beatReconciliation.reconciledTurnCharacters;

    const authoritativeLocationNameForInteraction =
      resolvedLocation.authoritativeLocation?.physicalLocationName ||
      resolvedLocationName ||
      undefined;
    const authoritativeBgIdForInteraction =
      resolvedLocation.authoritativeLocation?.backgroundId || targetBgId;

    const interactionEval = evaluateTurnInteractionLifecycle({
      rawInteractionUpdate: rawTurn?.interactionUpdate,
      availableInteractions: locationOptions?.interactions || [],
      activeBook,
      allCharacters: characters,
      resolvedTurnCharacters: reconciledCharacters,
      playerCharacterProfile,
      currentScene,
      previousTurn: previousTurnWithInteraction,
      narration,
      dialogue,
      speaker,
      speakerCharacterId: reconciledSegments?.[0]?.characterId,
      segments: reconciledSegments,
      playerAction: locationOptions?.playerAction,
      aiDirectionText: locationOptions?.aiDirectionText,
      recentContextText: locationOptions?.recentContextText,
      sceneTransition: Boolean(resolvedLocation.sceneUpdate?.transition || resolvedLocation.didTransition),
      sceneTransitionReason: resolvedLocation.sceneUpdate?.reason,
      resolvedSceneId: resolvedLocation.sceneId,
      resolvedBackgroundId: authoritativeBgIdForInteraction,
      resolvedLocationName: authoritativeLocationNameForInteraction,
      resolvedLocationDescription: rawLocationDescription,
      resolvedLighting: currentScene?.lighting,
      turnId: locationOptions?.turnId,
    });

    const segmentsWithInteractions =
      Array.isArray(reconciledSegments) &&
      reconciledSegments.length > 0 &&
      interactionEval.segmentActiveInteractions.length === reconciledSegments.length
        ? reconciledSegments.map((seg, idx) => {
            const activeInter = interactionEval.segmentActiveInteractions[idx] ?? null;
            const segDecision = interactionEval.segmentDecisions[idx];
            return {
              ...seg,
              activeInteraction: activeInter,
              ...(segDecision ? { interactionDecision: segDecision } : {}),
              ...(seg.beatSceneState
                ? {
                    beatSceneState: {
                      ...seg.beatSceneState,
                      activeInteractionId: activeInter?.interactionId ?? null,
                    },
                  }
                : {}),
            };
          })
        : reconciledSegments;

    // Preserve pre-interaction underlying location & scene state cleanly:
    // - While Type B full_scene is active, never overwrite underlying location with the interaction's ID/label,
    //   AND never revert a genuine physical location change back to an older previousSceneState!
    // - When an interaction ENDS without a physical travel transition, restore the saved scene state cleanly.
    let finalSceneId = resolvedLocation.sceneId;
    let finalBackgroundId = targetBgId;
    let finalLocationName = resolvedLocationName || undefined;
    let finalLocationDescription = rawLocationDescription;
    let finalLighting = currentScene?.lighting;
    let finalCharacters = reconciledCharacters;

    const didPhysicalLocationChangeRelativeToSnapshot = (
      snap?: { backgroundId?: string; locationName?: string } | null
    ): boolean => {
      if (!snap) return false;
      return hasAuthoritativeLocationChangedBetween({
        previousBackgroundId: snap.backgroundId,
        previousLocationName: snap.locationName,
        currentBackgroundId: authoritativeBgIdForInteraction,
        currentLocationName: authoritativeLocationNameForInteraction,
      });
    };

    if (
      interactionEval.activeInteraction?.interactionType === 'full_scene' &&
      interactionEval.activeInteraction.previousSceneState &&
      !resolvedLocation.sceneUpdate?.transition &&
      !resolvedLocation.didTransition &&
      !resolvedLocation.manualLocationOverride &&
      !didPhysicalLocationChangeRelativeToSnapshot(
        interactionEval.activeInteraction.previousSceneState
      )
    ) {
      const prevSnap = interactionEval.activeInteraction.previousSceneState;
      if (prevSnap.backgroundId) {
        finalBackgroundId = prevSnap.backgroundId;
        finalSceneId = prevSnap.sceneId ?? finalSceneId;
        finalLocationName = prevSnap.locationName ?? finalLocationName;
        finalLocationDescription = prevSnap.locationDescription ?? finalLocationDescription;
        finalLighting = prevSnap.lighting ?? finalLighting;
      }
    } else if (
      interactionEval.decision.action === 'end' &&
      interactionEval.restoredSceneSnapshot &&
      !resolvedLocation.sceneUpdate?.transition &&
      !resolvedLocation.didTransition &&
      !resolvedLocation.manualLocationOverride &&
      !didPhysicalLocationChangeRelativeToSnapshot(interactionEval.restoredSceneSnapshot)
    ) {
      const snap = interactionEval.restoredSceneSnapshot;
      if (snap.backgroundId) {
        finalBackgroundId = snap.backgroundId;
        finalSceneId = snap.sceneId ?? finalSceneId;
        finalLocationName = snap.locationName ?? finalLocationName;
        finalLocationDescription = snap.locationDescription ?? finalLocationDescription;
        finalLighting = snap.lighting ?? finalLighting;
      }
      if (snap.characters.length > 0) {
        if (finalCharacters.length === 0) {
          finalCharacters = snap.characters.map((c) => ({ ...c, isSpeaking: false }));
        } else if (interactionEval.decision.interactionType === 'full_scene') {
          const combinedBeatProse = [
            locationOptions?.playerAction,
            narration,
            ...(reconciledSegments || []).map((s: any) => s.narration).filter(Boolean),
          ]
            .filter(Boolean)
            .join(' ');
          const presentIds = new Set(finalCharacters.map((c) => c.characterId));
          const restoredBystanders = snap.characters
            .filter((sc) => {
              if (presentIds.has(sc.characterId)) return false;
              const nm = sc.characterName || sc.characterId;
              if (
                nm &&
                new RegExp(
                  `\\b${nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^.]{0,40}\\b(?:left\\s+the|walked\\s+out|departed|already\\s+gone)\\b`,
                  'i'
                ).test(combinedBeatProse)
              ) {
                return false;
              }
              return true;
            })
            .map((sc) => ({ ...sc, isSpeaking: false }));
          if (restoredBystanders.length > 0) {
            finalCharacters = [...finalCharacters, ...restoredBystanders];
          }
        }
      }
    }

    const finalTurnBeatSceneState = {
      ...beatReconciliation.turnBeatSceneState,
      activeInteractionId: interactionEval.activeInteraction?.interactionId ?? null,
    };

    return {
      ...(finalSceneId ? { sceneId: finalSceneId } : {}),
      backgroundId: finalBackgroundId,
      ...(finalLighting ? { lighting: finalLighting } : {}),
      locationName: finalLocationName,
      locationDescription: finalLocationDescription,
      sceneUpdate: resolvedLocation.sceneUpdate,
      ...(resolvedLocation.manualLocationOverride ? { manualLocationOverride: true } : {}),
      locationSource: resolvedLocation.locationSource,
      locationVersion: resolvedLocation.locationVersion,
      locationDecision: resolvedLocation.locationDecision,
      authoritativeLocation: resolvedLocation.authoritativeLocation,
      beatSceneState: finalTurnBeatSceneState,
      characters: finalCharacters,
      speaker,
      dialogue,
      narration,
      ...((typeof rawTurn?.emotion === 'string' && rawTurn.emotion.trim()) ||
      segmentsWithInteractions?.[0]?.emotion
        ? {
            emotion:
              (typeof rawTurn?.emotion === 'string' && rawTurn.emotion.trim()) ||
              segmentsWithInteractions?.[0]?.emotion,
          }
        : {}),
      ...((typeof rawTurn?.vocalDelivery === 'string' && rawTurn.vocalDelivery.trim()) ||
      segmentsWithInteractions?.[0]?.vocalDelivery
        ? {
            vocalDelivery:
              (typeof rawTurn?.vocalDelivery === 'string' && rawTurn.vocalDelivery.trim()) ||
              segmentsWithInteractions?.[0]?.vocalDelivery,
          }
        : {}),
      protagonistExpression: resolvedProtagonistExpression,
      ...(resolvedProtagonistEmotion ? { protagonistEmotion: resolvedProtagonistEmotion } : {}),
      choices,
      segments: segmentsWithInteractions,
      isDecisionPoint,
      soundCue: rawTurn?.soundCue,
      fallbackWarnings: fallbackWarnings.length > 0 ? fallbackWarnings : undefined,
      ...(rawTurn?.memoryUpdates && typeof rawTurn.memoryUpdates === 'object'
        ? { memoryUpdates: rawTurn.memoryUpdates as TurnMemoryUpdatePayload }
        : {}),
      ...(rawTurn?.timeProposal && typeof rawTurn.timeProposal === 'object'
        ? { timeProposal: rawTurn.timeProposal }
        : {}),
      ...(rawScheduleProposals && rawScheduleProposals.length > 0
        ? { scheduleProposals: rawScheduleProposals }
        : {}),
      ...(acceptedOutfitUpdates.length > 0 ? { outfitUpdates: acceptedOutfitUpdates } : {}),
      ...(allOutfitDecisions.length > 0 ? { outfitDecisions: allOutfitDecisions } : {}),
      ...(interactionEval.acceptedProposal
        ? { interactionUpdate: interactionEval.acceptedProposal }
        : {}),
      activeInteraction: interactionEval.activeInteraction,
      ...(interactionEval.decision.action !== 'none' ||
      interactionEval.decision.aiProposalRejectionReason ||
      (interactionEval.decision.candidateEvaluations?.length ?? 0) > 0 ||
      Boolean(locationOptions?.interactions?.length)
        ? { interactionDecision: interactionEval.decision }
        : {}),
    };
  }

  /**
   * Side-effect-free "Detect again" scene re-evaluation using the active AI provider (Gemini or DeepSeek).
   * Never advances the story, generates narrative prose, or mutates location/story state.
   */
  public static async redetectInteractionForCurrentScene(params: {
    aiConfig: AiProviderConfig;
    interactions: InteractionAsset[];
    characters: CharacterAsset[];
    activeBook?: BookRecord | null;
    playerCharacterProfile?: PlayerCharacterProfile | null;
    currentScene?: SceneConfig | null;
    currentTurn: StoryTurn;
    currentSegment?: StoryBeatSegment | null;
    recentTurns?: Array<{
      speaker?: string;
      narration?: string;
      dialogue?: string;
      locationName?: string;
    }>;
    aiDirection?: AiDirectionConfig | null;
    currentActiveInteraction?: ActiveInteractionState | null;
    playerAction?: string;
    turnId?: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  }): Promise<{
    activeInteraction: ActiveInteractionState | null;
    decision: TurnInteractionDecisionRecord;
    proposal: any;
    provider: 'gemini' | 'deepseek';
    model: string;
  }> {
    const {
      aiConfig,
      interactions,
      characters,
      activeBook,
      playerCharacterProfile,
      currentScene,
      currentTurn,
      currentSegment,
      recentTurns = [],
      aiDirection,
      currentActiveInteraction = null,
      playerAction = '',
      turnId,
      signal,
      fetchImpl = fetch,
    } = params;

    const serializedInteractions = serializeInteractionsForPrompt({
      interactions,
      characters,
      activeBook,
      activeInteraction: currentActiveInteraction,
      playerCharacterProfile,
    });

    const aiDirectionText = formatAiDirectionPromptSection(aiDirection);
    const currentNarration = (currentSegment?.narration || currentTurn.narration || '').trim();
    const currentDialogue = (currentSegment?.text || currentTurn.dialogue || '').trim();
    const currentSpeaker = (currentSegment?.speaker || currentTurn.speaker || '').trim();
    const currentSpeakerCharacterId = currentSegment?.characterId;
    const currentLocationName =
      currentSegment?.beatSceneState?.locationName ||
      currentSegment?.locationName ||
      currentTurn.authoritativeLocation?.physicalLocationName ||
      currentTurn.locationName ||
      (currentScene?.name &&
      currentScene.name !== 'Runtime Scene' &&
      currentScene.name !== 'Current Story Scene'
        ? currentScene.name
        : '');
    const currentBackgroundId =
      currentSegment?.beatSceneState?.locationId ||
      currentSegment?.backgroundId ||
      currentTurn.authoritativeLocation?.backgroundId ||
      currentTurn.backgroundId ||
      currentScene?.backgroundId ||
      '';
    const stagedCharacters =
      currentSegment?.beatSceneState?.presentCharacters &&
      currentSegment.beatSceneState.presentCharacters.length > 0
        ? currentSegment.beatSceneState.presentCharacters
        : currentTurn.characters || [];
    const stagedCharacterNames = stagedCharacters
      .map((c) => c.characterName || c.characterId)
      .filter(Boolean);

    const recentBeats = recentTurns.slice(-4).map((t) => ({
      speaker: t.speaker,
      narration: t.narration,
      dialogue: t.dialogue,
      locationName: t.locationName,
    }));
    const recentContextText = recentBeats
      .map((b) => [b.narration, b.dialogue].filter(Boolean).join(' ').trim())
      .filter(Boolean)
      .join(' ');

    const protagonistChar = identifyProtagonistCharacter(
      characters,
      playerCharacterProfile,
      activeBook
    );
    const serializedCharacters = characters.map((c) => ({
      id: c.id,
      name: c.name,
      isProtagonist: Boolean(protagonistChar && c.id === protagonistChar.id),
      aliases: c.aliases || [],
    }));

    const provider: 'gemini' | 'deepseek' =
      aiConfig.provider === 'deepseek' ? 'deepseek' : 'gemini';

    const response = await fetchImpl('/api/story/detect-interaction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        model: provider === 'deepseek' ? aiConfig.deepseekModel || 'deepseek-chat' : 'gemini-4-hydrogen',
        ...(provider === 'deepseek'
          ? {
              deepseekApiKey: aiConfig.deepseekApiKey || '',
              deepseekBaseURL: aiConfig.deepseekBaseUrl || 'https://api.deepseek.com',
            }
          : {}),
        registeredInteractions: serializedInteractions,
        characters: serializedCharacters,
        currentLocationName,
        currentBackgroundId,
        currentNarration,
        currentDialogue,
        currentSpeaker,
        playerAction,
        stagedCharacterNames,
        recentBeats,
        aiDirectionText,
        activeInteraction: currentActiveInteraction,
      }),
      signal,
    });

    const data: any = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || `Scene detection request failed (HTTP ${response.status}).`);
    }

    const rawProposal = data?.proposal || { action: 'none' };

    // Validate the AI's fresh scene evaluation through the exact same application-level validator
    // (pass previousTurn: null so Detect Again evaluates the current scene cleanly without stale carryover)
    const evalResult = evaluateInteractionLifecycle({
      rawInteractionUpdate: rawProposal,
      availableInteractions: interactions,
      activeBook,
      allCharacters: characters,
      resolvedTurnCharacters: stagedCharacters,
      playerCharacterProfile,
      currentScene,
      previousTurn: null,
      narration: currentNarration,
      dialogue: currentDialogue,
      speaker: currentSpeaker || undefined,
      speakerCharacterId: currentSpeakerCharacterId,
      playerAction,
      aiDirectionText,
      recentContextText,
      decisionSourceOverride: 'ai_redetect',
      sceneTransition: false,
      resolvedSceneId: currentTurn.sceneId || currentScene?.id,
      resolvedBackgroundId: currentBackgroundId,
      resolvedLocationName: currentLocationName || undefined,
      resolvedLocationDescription: currentTurn.locationDescription,
      resolvedLighting: currentTurn.lighting || currentScene?.lighting,
      turnId,
    });

    // Preserve previous scene snapshot if one was already captured before an earlier Type B/A activation
    const existingSnapshot = currentActiveInteraction?.previousSceneState;
    const finalActive =
      evalResult.activeInteraction && existingSnapshot
        ? { ...evalResult.activeInteraction, previousSceneState: existingSnapshot }
        : evalResult.activeInteraction;

    return {
      activeInteraction: finalActive,
      decision: evalResult.decision,
      proposal: rawProposal,
      provider: data?.provider === 'deepseek' ? 'deepseek' : provider,
      model: data?.model || (provider === 'deepseek' ? aiConfig.deepseekModel || 'deepseek-chat' : 'gemini-4-hydrogen'),
    };
  }

  /**
   * Pre-packaged simulation responses for zero-API testing.
   */
  static getPresetSimulationTurn(presetId: string, backgrounds: BackgroundAsset[], characters: CharacterAsset[]): StoryTurn {
    const defaultBg = backgrounds[0]?.id || '';
    const secondBg = backgrounds[1]?.id || defaultBg;
    const primaryChar = characters[0];
    const secondaryChar = characters[1];
    const primaryName = primaryChar?.name || 'Companion';
    const secondaryName = secondaryChar?.name || 'Traveler';

    if (presetId === 'tense_exchange') {
      return this.resolveAndSanitizeTurn(
        {
          backgroundId: defaultBg,
          characters: [
            ...(primaryChar
              ? [{ characterId: primaryChar.id, expression: 'uncertain' as const, position: 'right' as const, isSpeaking: true }]
              : []),
            ...(secondaryChar
              ? [{ characterId: secondaryChar.id, expression: 'angry' as const, position: 'left' as const, isSpeaking: false }]
              : []),
          ],
          speaker: primaryName,
          dialogue:
            "You think you have every variable accounted for, don't you? You still haven't seen what waits behind that door.",
          narration:
            'Lantern light flickers along the timber walls as the room falls sharply quiet.',
          choices: [
            { text: '"Then tell me the whole truth."', promptHint: 'Ask them to explain honestly' },
            { text: '"I can handle whatever is waiting."', promptHint: 'Stand your ground with confidence' },
          ],
        },
        backgrounds,
        characters
      );
    }

    if (presetId === 'tavern_gathering') {
      return this.resolveAndSanitizeTurn(
        {
          backgroundId: secondBg,
          characters: [
            ...(secondaryChar
              ? [{ characterId: secondaryChar.id, expression: 'happy' as const, position: 'center' as const, isSpeaking: true }]
              : []),
            ...(primaryChar
              ? [{ characterId: primaryChar.id, expression: 'neutral' as const, position: 'right' as const, isSpeaking: false }]
              : []),
          ],
          speaker: secondaryName,
          dialogue:
            'I saved us the corner table before the evening crowd arrived — and brought the map you asked for.',
          narration:
            'Warm amber light glows across the bustling hall as voices and clinking glasses rise around you.',
          choices: [
            { text: 'Unroll the map and study the route', promptHint: 'Inspect the map closely' },
            { text: 'Ask who else knows about tonight', promptHint: 'Check for quiet risks' },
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
        characters: primaryChar
          ? [{ characterId: primaryChar.id, expression: 'surprised', position: 'center', isSpeaking: true }]
          : [],
        speaker: primaryChar ? primaryName : 'Narrator',
        dialogue: 'Did you hear that sound coming from down the corridor?',
        narration: 'Silence settles over the room as long shadows stretch across the floor.',
        choices: [
          { text: 'Step closer and investigate', promptHint: 'Check the hallway cautiously' },
          { text: 'Stay put and listen quietly', promptHint: 'Wait and observe from cover' },
        ],
      },
      backgrounds,
      characters
    );
  }
}
