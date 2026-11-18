import {
  BackgroundAsset,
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
} from '../types/vn';
import { DeepSeekParser } from './deepseekParser';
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
  boundedHistorySlice,
  executeTimedStreamRequest,
  redactSensitiveDetails,
  resolveTimeoutConfig,
  StoryGenerationError,
  TimeoutSettings,
} from './streamReliability';

export interface GenerateStoryBeatParams {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  currentScene?: SceneConfig | null;
  history: { speaker: string; dialogue: string; narration?: string }[];
  playerAction?: string;
  aiConfig?: AiProviderConfig | null;
  storyBibleText?: string;
  characterProfiles?: any[];
  storySoFarSummary?: string;
  continuityRules?: string[];
  gameBibleText?: string;
  playerCharacterProfile?: any;
  requestId?: string;
  bookId?: string;
  onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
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
      aiConfig,
      storyBibleText,
      characterProfiles,
      storySoFarSummary,
      continuityRules,
      gameBibleText,
      playerCharacterProfile,
      onTelemetry,
      fetchImpl,
      timeoutOverrides,
    } = params;

    const timeouts = resolveTimeoutConfig(aiConfig, timeoutOverrides);
    const boundedHistory = boundedHistorySlice(history || []);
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

    const safeRecentHistoryExcerpt = boundedHistory
      .slice(-4)
      .map((h) => {
        const parts: string[] = [];
        if (h.narration) parts.push(`[Narrative]: ${h.narration.slice(0, 80)}`);
        if (h.dialogue) parts.push(`${h.speaker ? `${h.speaker}: ` : ''}${h.dialogue.slice(0, 100)}`);
        return parts.join('\n');
      })
      .filter(Boolean)
      .join('\n');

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
      storySoFarSummary ? `[Story Summary]: ${storySoFarSummary.slice(0, 200)}...` : '',
      `[Character Profiles Included]: ${characterProfiles?.length || 0} characters`,
      `[Recent Turns in Context Window]: ${boundedHistory.length} turns`,
      safeRecentHistoryExcerpt ? `[Recent Context]:\n${safeRecentHistoryExcerpt}` : '',
      `[Current Location/Scene Background]: ${currentScene?.backgroundId || 'Default'}`,
      `[Latest Player Action Submitted]: "${playerAction || 'Continue scene'}"`,
      `[Instruction]: Continue directly from continuation point respecting canon without plot restart.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const requestId =
      params.requestId || `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const bookId = params.bookId || currentScene?.id || 'active_book';

    const playerProfileFormatted = formatPlayerProfilePromptSection(playerCharacterProfile);
    const estimatedHistoryChars = boundedHistory.reduce(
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
      clientPromptBreakdown.playerActionChars;

    const diagnostics: AiRequestDiagnostics = {
      requestId,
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
      includedRecentTurnsCount: boundedHistory.length,
      lastPlayerAction: playerAction || 'Continue scene',
      promptChars: clientPromptBreakdown.totalPromptChars,
      promptBreakdown: clientPromptBreakdown,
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
        history: boundedHistory,
        playerAction,
        premise: aiConfig?.storyPremise,
        storyBibleText,
        characterProfiles,
        storySoFarSummary,
        continuityRules,
        gameBibleText,
        playerCharacterProfile,
        requestId,
        bookId,
        timeouts,
        baseDiagnostics: diagnostics,
        onTelemetry,
        fetchImpl,
      });
    } else if (provider === 'gemini') {
      apiResult = await this.callServerGeminiApi({
        backgrounds,
        characters,
        currentScene,
        history: boundedHistory,
        playerAction,
        premise: aiConfig?.storyPremise,
        storyBibleText,
        characterProfiles,
        storySoFarSummary,
        continuityRules,
        gameBibleText,
        playerCharacterProfile,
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
        currentScene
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
    premise?: string;
    storyBibleText?: string;
    characterProfiles?: any[];
    storySoFarSummary?: string;
    continuityRules?: string[];
    gameBibleText?: string;
    playerCharacterProfile?: any;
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
    fetchImpl?: typeof fetch;
  }): Promise<{ rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> }> {
    const requestPayload = {
      registeredBackgrounds: params.backgrounds.map((b) => ({
        id: b.id,
        name: b.name,
        tags: b.tags,
      })),
      registeredCharacters: params.characters.map((c) => ({
        id: c.id,
        name: c.name,
        expressions: c.expressions,
      })),
      currentScene: params.currentScene,
      history: params.history,
      playerAction: params.playerAction,
      storyPremise: params.premise,
      storyBibleText: params.storyBibleText,
      characterProfiles: params.characterProfiles,
      storySoFarSummary: params.storySoFarSummary,
      continuityRules: params.continuityRules,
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

  private static async callDeepSeekApi(params: {
    apiKey: string;
    baseURL: string;
    model: string;
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    currentScene?: SceneConfig | null;
    history: { speaker: string; dialogue: string; narration?: string }[];
    playerAction?: string;
    premise?: string;
    storyBibleText?: string;
    characterProfiles?: any[];
    storySoFarSummary?: string;
    continuityRules?: string[];
    gameBibleText?: string;
    playerCharacterProfile?: any;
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
    fetchImpl?: typeof fetch;
  }): Promise<{ rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> }> {
    const bgList = params.backgrounds.map((b) => `"${b.id}" (${b.name})`).join(', ');
    const charList = params.characters
      .map((c) => `"${c.id}" (${c.name}): [${Object.keys(c.expressions).join(', ')}]`)
      .join('; ');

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
PRIORITY ORDER:
1. The imported STORY BIBLE and CANON have absolute top priority. Do not contradict established facts, relationship statuses, or world rules.
2. The RECENT CONVERSATION and CURRENT SCENE establish where the story currently is. Continue directly from the current moment without restarting the plot.
3. Maintain authentic character voices, established relationship dynamics, and visual novel pacing.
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
- If the scene takes place in one of the Registered Backgrounds above, set "backgroundId" to that exact ID.
- HOWEVER, NEVER restrict or alter the narrative to fit existing assets! If characters travel to or are in a NEW location not in Registered Backgrounds (e.g. King's Cross Station, a train compartment, a street cafe, etc.), output a descriptive snake_case "backgroundId" (e.g. "kings_cross_station"), plus "locationName" (e.g. "King's Cross Station") and a brief "locationDescription".
- If a speaking or present character matches one of the Registered Characters above, use their exact "characterId" and one of their listed expressions.
- If a NEW character appears or speaks who is NOT yet in Registered Characters, STILL include them in "characters" using a descriptive snake_case "characterId" (e.g. "luna_lovegood"), their display "characterName" (e.g. "Luna Lovegood"), "expression" (e.g. "neutral"), "position", and "isSpeaking".
- Position must be "left", "center", or "right". Never invent image file paths or URLs.

NARRATIVE VS. SPOKEN DIALOGUE SEPARATION RULES (STRICT):
- Put ALL environmental descriptions, character movements, actions, facial expressions, body language, internal thoughts, atmosphere, and scene transitions inside "narrative" (or per-line "narrative" if narration intervenes between two speakers).
- NEVER include spoken character dialogue inside "narrative".
- Put ONLY words spoken aloud by characters inside the "dialogue" array in chronological order. NEVER include action descriptions, narrative prose, or speaker prefixes ("Draco:") inside "text".
- Do NOT repeat or duplicate narrative content inside "dialogue".
- If NO character speaks aloud in this beat (pure narration or silent character action), set "dialogue": [] and set "isSpeaking": false for all characters in "characters".
- If multiple characters speak in one response, include separate entries in "dialogue" in exact chronological order, and set "isSpeaking": true only for characters who actually speak.
- Generate "choices" (when a decision point is reached) from the full context of both narrative and dialogue combined.

Respond with valid JSON ONLY:
{
  "backgroundId": "...",
  "locationName": "Human-readable Location Name",
  "locationDescription": "Brief visual summary of this location",
  "characters": [
    { "characterId": "...", "characterName": "...", "expression": "...", "position": "left" | "center" | "right", "isSpeaking": true | false }
  ],
  "narrative": "Third-person narration ONLY (empty string \"\" if none).",
  "dialogue": [
    {
      "speaker": "Character Display Name",
      "text": "Spoken words ONLY",
      "narrative": "Optional narrative prose occurring immediately before this line (for interleaved narration between speakers)."
    }
  ],
  "choices": [ { "text": "...", "promptHint": "..." } ]
}`;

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

    const recentConversationSection = `=== 4. RECENT CONVERSATION ===\n${
      params.history
        .map((h) => {
          const lines: string[] = [];
          if (h.narration) lines.push(`[Narrative]: ${h.narration}`);
          if (h.dialogue) {
            lines.push(
              h.speaker && h.speaker !== 'Narrator' ? `${h.speaker}: "${h.dialogue}"` : h.dialogue
            );
          }
          return lines.join('\n');
        })
        .filter(Boolean)
        .join('\n') || 'Starting conversation.'
    }\n\n`;

    const currentSceneSection = `=== 5. CURRENT SCENE ===\nLocation: "${
      params.currentScene?.backgroundId || 'none'
    }"\nCharacters: ${JSON.stringify(params.currentScene?.characters || [])}\n\n`;

    const playerActionSection = `=== 6. PLAYER ACTION ===\n"${
      params.playerAction || 'Continue the scene'
    }"`;

    const playerProfilePromptChunk = playerProfileSection ? `${playerProfileSection.slice(0, 4500)}\n\n` : '';
    const userPrompt = `${gameBibleSection}${playerProfilePromptChunk}${storyBibleSection}${profilesSection}${storySoFarSection}${recentConversationSection}${currentSceneSection}${playerActionSection}`;

    const deepSeekPromptBreakdown: PromptSizeBreakdown = {
      systemChars: systemPrompt.length,
      gameBibleChars: gameBibleSection.length,
      storyBibleChars: storyBibleSection.length,
      playerProfileChars: playerProfilePromptChunk.length,
      characterProfilesChars: profilesSection.length,
      summaryChars: storySoFarSection.length,
      historyChars: recentConversationSection.length,
      sceneChars: currentSceneSection.length,
      playerActionChars: playerActionSection.length,
      totalPromptChars: systemPrompt.length + userPrompt.length,
    };
    const promptChars = deepSeekPromptBreakdown.totalPromptChars;
    const requestPrepDurationMs = Math.max(0, Date.now() - params.prepStartedAt);

    const { rawData, diagnostics } = await executeTimedStreamRequest({
      url: '/api/story/deepseek-proxy',
      body: {
        apiKey: params.apiKey,
        baseURL: params.baseURL,
        model: params.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        thinkingMode: params.thinkingMode,
        reasoningEffort: params.reasoningEffort,
        narrativeMode,
        maxTokens: params.maxTokens || 4096,
        stream: params.stream,
        requestTimeoutMs: params.timeouts.totalTimeoutMs,
        inactivityTimeoutMs: params.timeouts.inactivityTimeoutMs,
        requestId: params.requestId,
        bookId: params.bookId,
      },
      provider: 'deepseek',
      model: params.model,
      requestId: params.requestId,
      baseDiagnostics: params.baseDiagnostics,
      timeouts: params.timeouts,
      promptChars,
      promptBreakdown: deepSeekPromptBreakdown,
      requestPrepDurationMs,
      fetchImpl: params.fetchImpl,
      onTelemetry: params.onTelemetry,
    });

    const sanitizedTurn = DeepSeekParser.sanitizeLiveResponse(rawData, params.characters);
    return {
      rawTurn: sanitizedTurn,
      diagnostics: {
        ...diagnostics,
        ...(rawData._diagnostics || {}),
        promptChars: rawData._diagnostics?.promptChars || promptChars,
        promptBreakdown: rawData._diagnostics?.promptBreakdown || deepSeekPromptBreakdown,
        providerResponsePreview:
          rawData._diagnostics?.providerResponsePreview ||
          (sanitizedTurn.dialogue || sanitizedTurn.narration || '').slice(0, 100),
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
    currentScene?: SceneConfig | null
  ): StoryTurn {
    const fallbackWarnings: string[] = [];

    // Normalize structured schema ({ narrative, dialogue: [...] }, { blocks: [...] }, etc.)
    // when rawTurnInput has not yet gone through sanitizeLiveResponse (e.g. Gemini API or direct calls)
    const needsStructuredNormalization =
      rawTurnInput &&
      typeof rawTurnInput === 'object' &&
      (Array.isArray(rawTurnInput.dialogue) ||
        Array.isArray(rawTurnInput.blocks) ||
        typeof rawTurnInput.narrative === 'string');

    const rawTurn = needsStructuredNormalization
      ? {
          ...rawTurnInput,
          ...DeepSeekParser.sanitizeLiveResponse(rawTurnInput, characters),
        }
      : rawTurnInput;

    // 1. Resolve Background without unrelated substitution
    const rawBgId = typeof rawTurn?.backgroundId === 'string' ? rawTurn.backgroundId.trim() : '';
    const rawLocationName =
      typeof rawTurn?.locationName === 'string'
        ? rawTurn.locationName.trim()
        : typeof rawTurn?.backgroundName === 'string'
        ? rawTurn.backgroundName.trim()
        : '';
    const rawLocationDescription =
      typeof rawTurn?.locationDescription === 'string'
        ? rawTurn.locationDescription.trim()
        : undefined;

    let targetBgId = rawBgId;
    let resolvedLocationName = rawLocationName;

    if (!rawBgId && !rawLocationName) {
      // Only continue in currentScene if AI did not specify any backgroundId or locationName
      targetBgId = currentScene?.backgroundId || backgrounds[0]?.id || 'default_bg';
      const curMatch = resolveBackgroundAsset(targetBgId, undefined, backgrounds);
      if (curMatch) {
        targetBgId = curMatch.id;
        resolvedLocationName = curMatch.name;
      }
    } else {
      const matchedBg = resolveBackgroundAsset(rawBgId, rawLocationName, backgrounds);
      if (matchedBg) {
        targetBgId = matchedBg.id;
        resolvedLocationName = matchedBg.name;
      } else {
        // Keep the canonical missing scene slug & display name so the placeholder and prompt appear cleanly
        const canonicalId = normalizeAssetSlug(rawBgId || rawLocationName);
        targetBgId = canonicalId || rawBgId || 'unknown_location';
        resolvedLocationName = rawLocationName || prettifyAssetName(targetBgId);
      }
    }

    // Extract clean spoken dialogue, narration, and multi-beat segments BEFORE character speaking checks
    const cleanedText =
      typeof rawTurn?.dialogue === 'string'
        ? DeepSeekParser.cleanProse(rawTurn.dialogue)
        : DeepSeekParser.cleanProse(rawTurn?.content || '');
    const { cleanDialogue, choices: extractedChoices } = DeepSeekParser.extractChoices(cleanedText);
    const segments = Array.isArray(rawTurn?.segments) && rawTurn.segments.length > 0
      ? rawTurn.segments.map((seg: any, idx: number) => ({
          id: seg.id || `seg_${idx}_${Date.now()}`,
          speaker: seg.speaker || '',
          text: seg.text ? DeepSeekParser.cleanProse(seg.text) : '',
          narration: seg.narration ? DeepSeekParser.cleanProse(seg.narration) : undefined,
          characterId: seg.characterId,
          expression: seg.expression,
        }))
      : undefined;

    const rawNarrationStr = rawTurn?.narration
      ? DeepSeekParser.cleanProse(rawTurn.narration)
      : segments?.[0]?.narration;
    let dialogue = cleanDialogue.trim();
    let narration = rawNarrationStr ? rawNarrationStr.trim() : undefined;

    // Never duplicate identical narrative inside dialogue
    if (narration && dialogue && dialogue.toLowerCase() === narration.toLowerCase()) {
      dialogue = '';
    }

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

      if (isNonSpriteSpeaker(rawCharId || rawCharName)) {
        continue;
      }

      const matchedChar = resolveCharacterAsset(rawCharId, rawCharName, characters);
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

        const availableExpressions = Object.keys(matchedChar.expressions);
        let targetExpression = charItem.expression || matchedChar.defaultExpression || 'neutral';

        if (availableExpressions.length > 0 && !availableExpressions.includes(targetExpression)) {
          const fallbackExpr =
            matchedChar.defaultExpression || availableExpressions[0] || 'neutral';
          fallbackWarnings.push(
            `Expression "${targetExpression}" not yet uploaded for "${matchedChar.name}". Showing "${fallbackExpr}".`
          );
          targetExpression = fallbackExpr;
        }

        const charIsSpeaking = hasInitialSpeech
          ? Boolean(charItem.isSpeaking ?? matchesInitialSpeaker(matchedChar.name, matchedChar.id))
          : false;

        sanitizedCharacters.push({
          characterId: matchedChar.id,
          characterName: matchedChar.name,
          expression: targetExpression,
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
        'Narrator'
      : '';

    // Ensure every speaking NPC (initial speaker + any speakers in multi-speaker segments) is staged
    const spokenSpeakerNames = new Set<string>();
    if (hasInitialSpeech && speaker && !isNonSpriteSpeaker(speaker)) {
      spokenSpeakerNames.add(speaker);
    }
    if (segments) {
      for (const seg of segments) {
        if (seg.text && seg.text.trim() && seg.speaker && !isNonSpriteSpeaker(seg.speaker)) {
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

        sanitizedCharacters.push({
          characterId: speakerSlug,
          characterName: matchedSpeakerChar?.name || spkName,
          expression: matchedSpeakerChar?.defaultExpression || 'neutral',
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

    return {
      backgroundId: targetBgId,
      locationName: resolvedLocationName || undefined,
      locationDescription: rawLocationDescription,
      characters: sanitizedCharacters,
      speaker,
      dialogue,
      narration,
      choices,
      segments,
      isDecisionPoint,
      soundCue: rawTurn?.soundCue,
      fallbackWarnings: fallbackWarnings.length > 0 ? fallbackWarnings : undefined,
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
