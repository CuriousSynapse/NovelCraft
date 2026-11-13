import {
  BackgroundAsset,
  CharacterAsset,
  StoryTurn,
  AiProviderConfig,
  SceneConfig,
  StoryChoice,
  AiRequestDiagnostics,
  NarrativeMode,
} from '../types/vn';
import { DeepSeekParser } from './deepseekParser';
import {
  normalizeAssetSlug,
  prettifyAssetName,
  resolveBackgroundAsset,
  resolveCharacterAsset,
  isNonSpriteSpeaker,
} from './assetMatcher';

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
    } = params;

    const availableBgIds = backgrounds.map((b) => b.id);
    const availableCharMap = new Map<string, string[]>();
    characters.forEach((c) => {
      availableCharMap.set(c.id, Object.keys(c.expressions));
    });

    let rawTurn: any;

    const provider = aiConfig?.provider || 'gemini';
    const isDeepSeekThinking = Boolean(aiConfig?.thinkingMode || aiConfig?.deepseekModel === 'deepseek-reasoner');
    const modelName = provider === 'deepseek'
      ? (isDeepSeekThinking && (!aiConfig?.deepseekModel || aiConfig?.deepseekModel === 'deepseek-chat') ? 'deepseek-reasoner' : (aiConfig?.deepseekModel || 'deepseek-chat'))
      : 'gemini-2.5-flash';

    const narrativeMode = aiConfig?.narrativeMode || 'novel_roleplay';

    const safeStoryBibleExcerpt = storyBibleText
      ? storyBibleText.slice(0, 400).trim() + (storyBibleText.length > 400 ? '...' : '')
      : 'None attached';

    const safeRecentHistoryExcerpt = (history || [])
      .slice(-4)
      .map((h) => `${h.speaker}: ${h.dialogue.slice(0, 100)}`)
      .join('\n');

    const promptPreview = [
      `[AI Provider]: ${provider.toUpperCase()} (${modelName})`,
      `[Narrative Mode]: ${narrativeMode === 'novel_roleplay' ? 'Novel-style Roleplay (Extended Scene Beats)' : narrativeMode === 'interactive_dialogue' ? 'Interactive Dialogue (Fast Turns)' : 'Free-flowing Roleplay'}`,
      provider === 'deepseek' ? `[Thinking Mode]: ${isDeepSeekThinking ? `Enabled (Reasoning Effort: ${aiConfig?.reasoningEffort || 'high'})` : 'Disabled'}` : '',
      `[Authoritative Story Bible Attached]: ${storyBibleText ? `Yes (${storyBibleText.length} chars, ${continuityRules?.length || 0} explicit rules)` : 'No'}`,
      storyBibleText ? `[Story Bible Excerpt]:\n${safeStoryBibleExcerpt}` : '',
      storySoFarSummary ? `[Story Summary]: ${storySoFarSummary.slice(0, 200)}...` : '',
      `[Character Profiles Included]: ${characterProfiles?.length || 0} characters`,
      `[Recent Turns in Context Window]: ${(history || []).length} turns`,
      safeRecentHistoryExcerpt ? `[Recent Context]:\n${safeRecentHistoryExcerpt}` : '',
      `[Current Location/Scene Background]: ${currentScene?.backgroundId || 'Default'}`,
      `[Latest Player Action Submitted]: "${playerAction || 'Continue scene'}"`,
      `[Instruction]: Continue directly from continuation point respecting canon without plot restart.`
    ].filter(Boolean).join('\n\n');

    const requestId = params.requestId || `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const bookId = currentScene?.id || 'active_book';

    const diagnostics: AiRequestDiagnostics = {
      requestId,
      bookId,
      timestamp: Date.now(),
      provider,
      model: modelName,
      realApiCalled: false,
      isMock: false,
      isFallback: false,
      isCached: false,
      includedStoryBible: Boolean(storyBibleText && storyBibleText.trim().length > 0),
      storyBibleLength: storyBibleText ? storyBibleText.length : 0,
      includedSummary: Boolean(storySoFarSummary && storySoFarSummary.trim().length > 0),
      includedRulesCount: continuityRules ? continuityRules.length : 0,
      includedCharacterProfilesCount: characterProfiles ? characterProfiles.length : 0,
      includedRecentTurnsCount: history ? history.length : 0,
      lastPlayerAction: playerAction || 'Continue scene',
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
        backgrounds,
        characters,
        currentScene,
        history,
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
      });
    } else if (provider === 'gemini') {
      apiResult = await this.callServerGeminiApi({
        backgrounds,
        characters,
        currentScene,
        history,
        playerAction,
        premise: aiConfig?.storyPremise,
        storyBibleText,
        characterProfiles,
        storySoFarSummary,
        continuityRules,
        gameBibleText,
        playerCharacterProfile,
        narrativeMode,
        requestId,
        bookId,
      });
    } else {
      throw new Error(`Unsupported AI provider: "${provider}". Please choose DeepSeek or Gemini in AI Settings.`);
    }

    // Resolve IDs against asset library with sensible fallbacks and attach diagnostics
    const sanitizedTurn = this.resolveAndSanitizeTurn(apiResult.rawTurn, backgrounds, characters, currentScene);
    sanitizedTurn.diagnostics = {
      ...diagnostics,
      ...(apiResult.diagnostics || {}),
      realApiCalled: true,
      isMock: false,
      isFallback: false,
      isCached: false,
    };
    sanitizedTurn.narrativeMode = narrativeMode;
    return sanitizedTurn;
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
    requestId?: string;
    bookId?: string;
  }): Promise<{ rawTurn: any; diagnostics?: Partial<AiRequestDiagnostics> }> {
    const res = await fetch('/api/story/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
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
        requestId: params.requestId,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Gemini generation returned status ${res.status}`);
    }

    const rawData = await res.json();
    return {
      rawTurn: rawData,
      diagnostics: rawData._diagnostics || {
        requestId: params.requestId,
        bookId: params.bookId,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        realApiCalled: true,
        apiStatus: res.status,
        isMock: false,
        isFallback: false,
        isCached: false,
        providerResponsePreview: (rawData.dialogue || rawData.content || '').slice(0, 100),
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
    requestId?: string;
    bookId?: string;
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
      // Default: Novel-style Roleplay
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

    const systemPrompt = `You are the lead visual novel narrative engine and director.
PRIORITY ORDER:
1. The imported STORY BIBLE and CANON have absolute top priority. Do not contradict established facts, relationship statuses, or world rules.
2. The RECENT CONVERSATION and CURRENT SCENE establish where the story currently is. Continue directly from the current moment without restarting the plot.
3. Maintain authentic character voices, established relationship dynamics, and visual novel pacing.

${narrativeStylePrompt}

SCENE & CHARACTER ASSET RULES:
- Existing Registered Backgrounds: [${bgList || 'none registered yet'}].
- Existing Registered Characters: ${charList || 'none registered yet'}.
- If the scene takes place in one of the Registered Backgrounds above, set "backgroundId" to that exact ID.
- HOWEVER, NEVER restrict or alter the narrative to fit existing assets! If characters travel to or are in a NEW location not in Registered Backgrounds (e.g. King's Cross Station, a train compartment, a street cafe, etc.), output a descriptive snake_case "backgroundId" (e.g. "kings_cross_station"), plus "locationName" (e.g. "King's Cross Station") and a brief "locationDescription".
- If a speaking or present character matches one of the Registered Characters above, use their exact "characterId" and one of their listed expressions.
- If a NEW character appears or speaks who is NOT yet in Registered Characters, STILL include them in "characters" using a descriptive snake_case "characterId" (e.g. "luna_lovegood"), their display "characterName" (e.g. "Luna Lovegood"), "expression" (e.g. "neutral"), "position", and "isSpeaking".
- Position must be "left", "center", or "right". Never invent image file paths or URLs. Respond with valid JSON only:
{
  "backgroundId": "...",
  "locationName": "Human-readable Location Name",
  "locationDescription": "Brief visual summary of this location",
  "characters": [
    { "characterId": "...", "characterName": "...", "expression": "...", "position": "left" | "center" | "right", "isSpeaking": true }
  ],
  "speaker": "...",
  "dialogue": "...",
  "narration": "...",
  "choices": [ { "text": "...", "promptHint": "..." } ]
}`;

    const gameBibleSection = params.gameBibleText
      ? `=== 0. GAME BIBLE & OPERATIONAL INSTRUCTIONS ===\n${params.gameBibleText.slice(0, 6000)}\n\n`
      : '';

    const playerProfileSection = params.playerCharacterProfile
      ? `=== 0B. PROTAGONIST / PLAYER CHARACTER PROFILE ===\nName: ${params.playerCharacterProfile.name}\nCreation Mode: ${params.playerCharacterProfile.creationMethod || 'Custom'}\nStarting Scene: ${params.playerCharacterProfile.startingScene || 'Default'}\nAttributes:\n${Object.entries(params.playerCharacterProfile.attributes || {}).map(([k, v]) => `• ${k}: ${v}`).join('\n')}\n\n`
      : '';

    const storyBibleSection = params.storyBibleText
      ? `=== 1. STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===\n${params.storyBibleText.slice(0, 6000)}\n${(params.continuityRules || []).map((r) => `- ${r}`).join('\n')}\n\n`
      : '';

    const profilesSection = (params.characterProfiles && params.characterProfiles.length > 0)
      ? `=== 2. CHARACTER PROFILES ===\n${params.characterProfiles.map((cp) => `• ${cp.name}: ${cp.personality || ''} ${cp.facts ? cp.facts.join('; ') : ''}`).join('\n')}\n\n`
      : '';

    const storySoFarSection = params.storySoFarSummary
      ? `=== 3. STORY SO FAR ===\n${params.storySoFarSummary}\n\n`
      : '';

    const recentConversationSection = `=== 4. RECENT CONVERSATION ===\n${params.history.slice(-10).map((h) => `${h.speaker}: ${h.dialogue}${h.narration ? ` *${h.narration}*` : ''}`).join('\n') || 'Starting conversation.'}\n\n`;

    const currentSceneSection = `=== 5. CURRENT SCENE ===\nLocation: "${params.currentScene?.backgroundId || 'none'}"\nCharacters: ${JSON.stringify(params.currentScene?.characters || [])}\n\n`;

    const playerActionSection = `=== 6. PLAYER ACTION ===\n"${params.playerAction || 'Continue the scene'}"`;

    const userPrompt = `${gameBibleSection}${playerProfileSection}${storyBibleSection}${profilesSection}${storySoFarSection}${recentConversationSection}${currentSceneSection}${playerActionSection}`;

    const res = await fetch('/api/story/deepseek-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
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
        requestId: params.requestId,
        bookId: params.bookId,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const errorMsg = err.error || `DeepSeek API returned error ${res.status}`;
      const apiErr = new Error(errorMsg);
      (apiErr as any).status = res.status;
      (apiErr as any).isInsufficientBalance = Boolean(err.isInsufficientBalance || res.status === 402);
      throw apiErr;
    }

    const rawData = await res.json();
    const sanitizedTurn = DeepSeekParser.sanitizeLiveResponse(rawData, params.characters);
    return {
      rawTurn: sanitizedTurn,
      diagnostics: rawData._diagnostics || {
        requestId: params.requestId,
        bookId: params.bookId,
        provider: 'deepseek',
        model: params.model,
        realApiCalled: true,
        apiStatus: res.status,
        isMock: false,
        isFallback: false,
        isCached: false,
        providerResponsePreview: (sanitizedTurn.dialogue || sanitizedTurn.narration || '').slice(0, 100),
      },
    };
  }

  /**
   * Resolves AI-returned scene & character IDs against the accessible library via canonical ID + aliases.
   * CRITICAL: Never substitutes an unrelated background (e.g. Great Hall) for an uninitialized location,
   * and never drops or replaces a missing character with another character's sprite.
   */
  public static resolveAndSanitizeTurn(
    rawTurn: any,
    backgrounds: BackgroundAsset[],
    characters: CharacterAsset[],
    currentScene?: SceneConfig | null
  ): StoryTurn {
    const fallbackWarnings: string[] = [];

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

    // 2. Resolve Characters & Expressions without dropping missing characters
    const sanitizedCharacters: {
      characterId: string;
      characterName?: string;
      expression: string;
      position: 'left' | 'center' | 'right';
      isSpeaking?: boolean;
    }[] = [];

    const rawChars = Array.isArray(rawTurn?.characters) ? rawTurn.characters : [];
    const seenCharKeys = new Set<string>();

    for (const charItem of rawChars) {
      const rawCharId = typeof charItem?.characterId === 'string' ? charItem.characterId.trim() : '';
      const rawCharName = typeof charItem?.characterName === 'string' ? charItem.characterName.trim() : '';
      if (!rawCharId && !rawCharName) continue;

      if (isNonSpriteSpeaker(rawCharId || rawCharName)) {
        continue;
      }

      const matchedChar = resolveCharacterAsset(rawCharId, rawCharName, characters);

      let position: 'left' | 'center' | 'right' = 'center';
      if (['left', 'center', 'right'].includes(charItem?.position)) {
        position = charItem.position;
      } else if (matchedChar?.defaultPosition) {
        position = matchedChar.defaultPosition;
      }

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

        sanitizedCharacters.push({
          characterId: matchedChar.id,
          characterName: matchedChar.name,
          expression: targetExpression,
          position,
          isSpeaking: Boolean(charItem.isSpeaking ?? (rawTurn?.speaker === matchedChar.name)),
        });
      } else {
        // Missing/uninitialized character: preserve on stage with silhouette & display name!
        const canonicalCharId = normalizeAssetSlug(rawCharId || rawCharName);
        if (!canonicalCharId || seenCharKeys.has(canonicalCharId)) continue;
        seenCharKeys.add(canonicalCharId);

        const displayName = rawCharName || prettifyAssetName(rawCharId);
        sanitizedCharacters.push({
          characterId: canonicalCharId,
          characterName: displayName,
          expression: charItem.expression || 'neutral',
          position,
          isSpeaking: Boolean(charItem.isSpeaking ?? (rawTurn?.speaker === displayName)),
        });
      }
    }

    // Ensure speaker name has a default and is free from metadata like ASSISTANT
    const invalidSpeakers = ['assistant', 'user', 'system', 'model', 'deepseek', 'deepseek-chat', 'deepseek-reasoner'];
    let rawSpeaker = rawTurn?.speaker?.trim() || '';
    if (invalidSpeakers.includes(rawSpeaker.toLowerCase())) {
      rawSpeaker = '';
    }
    const speaker =
      rawSpeaker ||
      sanitizedCharacters[0]?.characterName ||
      (sanitizedCharacters[0]
        ? characters.find((c) => c.id === sanitizedCharacters[0].characterId)?.name
        : 'Narrator') ||
      'Narrator';

    // If an NPC speaker is named in speaker field and wasn't added in rawChars, add them to stage
    if (speaker && !isNonSpriteSpeaker(speaker)) {
      const matchedSpeakerChar = resolveCharacterAsset(speaker, speaker, characters);
      const speakerSlug = matchedSpeakerChar?.id || normalizeAssetSlug(speaker);
      if (speakerSlug && !seenCharKeys.has(speakerSlug)) {
        seenCharKeys.add(speakerSlug);
        const usedPositions = new Set(sanitizedCharacters.map((c) => c.position));
        const chosenPos: 'left' | 'center' | 'right' = !usedPositions.has('center')
          ? 'center'
          : !usedPositions.has('right')
          ? 'right'
          : 'left';

        sanitizedCharacters.push({
          characterId: speakerSlug,
          characterName: matchedSpeakerChar?.name || speaker,
          expression: matchedSpeakerChar?.defaultExpression || 'neutral',
          position: matchedSpeakerChar?.defaultPosition || chosenPos,
          isSpeaking: true,
        });
      }
    }

    // Extract and sanitize dialogue, ensuring no raw JSON or THINK blocks
    const cleanedText = DeepSeekParser.cleanProse(rawTurn?.dialogue || rawTurn?.content || '');
    const { cleanDialogue, choices: extractedChoices } = DeepSeekParser.extractChoices(cleanedText);

    const dialogue = cleanDialogue.trim() || 'The corridor falls quiet as the tension lingers.';
    const narration = rawTurn?.narration ? DeepSeekParser.cleanProse(rawTurn.narration) : undefined;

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
      segments: rawTurn?.segments,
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
