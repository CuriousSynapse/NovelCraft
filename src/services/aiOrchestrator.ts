import {
  BackgroundAsset,
  CharacterAsset,
  StoryTurn,
  AiProviderConfig,
  SceneConfig,
  StoryChoice,
  AiRequestDiagnostics,
} from '../types/vn';
import { DeepSeekParser } from './deepseekParser';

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
    } = params;

    const availableBgIds = backgrounds.map((b) => b.id);
    const availableCharMap = new Map<string, string[]>();
    characters.forEach((c) => {
      availableCharMap.set(c.id, Object.keys(c.expressions));
    });

    let rawTurn: any;

    const provider = aiConfig?.provider || 'gemini';
    const modelName = provider === 'deepseek'
      ? (aiConfig?.deepseekModel || 'deepseek-chat')
      : 'gemini-2.5-flash';

    const safeStoryBibleExcerpt = storyBibleText
      ? storyBibleText.slice(0, 300).trim() + (storyBibleText.length > 300 ? '...' : '')
      : 'None attached';

    const safeRecentHistoryExcerpt = (history || [])
      .slice(-4)
      .map((h) => `${h.speaker}: ${h.dialogue.slice(0, 100)}`)
      .join('\n');

    const promptPreview = [
      `[AI Provider]: ${provider.toUpperCase()} (${modelName})`,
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

    const diagnostics: AiRequestDiagnostics = {
      timestamp: Date.now(),
      provider,
      model: modelName,
      includedStoryBible: Boolean(storyBibleText && storyBibleText.trim().length > 0),
      storyBibleLength: storyBibleText ? storyBibleText.length : 0,
      includedSummary: Boolean(storySoFarSummary && storySoFarSummary.trim().length > 0),
      includedRulesCount: continuityRules ? continuityRules.length : 0,
      includedCharacterProfilesCount: characterProfiles ? characterProfiles.length : 0,
      includedRecentTurnsCount: history ? history.length : 0,
      lastPlayerAction: playerAction || 'Continue scene',
      promptPreview,
    };

    try {
      if (provider === 'deepseek' && aiConfig?.deepseekApiKey) {
        // Call DeepSeek via proxy or direct API
        rawTurn = await this.callDeepSeekApi({
          apiKey: aiConfig.deepseekApiKey,
          baseURL: aiConfig.deepseekBaseUrl || 'https://api.deepseek.com',
          model: aiConfig.deepseekModel || 'deepseek-chat',
          backgrounds,
          characters,
          currentScene,
          history,
          playerAction,
          premise: aiConfig.storyPremise,
          storyBibleText,
          characterProfiles,
          storySoFarSummary,
          continuityRules,
        });
      } else {
        // Call Built-in Server Gemini route
        rawTurn = await this.callServerGeminiApi({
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
        });
      }
    } catch (err: any) {
      console.warn('[NovelCraft] Story API returned error, applying dynamic registered asset fallback beat:', err);
      rawTurn = this.generateLocalFallbackBeat(backgrounds, characters, currentScene, playerAction);
    }

    // Resolve IDs against asset library with sensible fallbacks and attach diagnostics
    const sanitizedTurn = this.resolveAndSanitizeTurn(rawTurn, backgrounds, characters, currentScene);
    sanitizedTurn.diagnostics = diagnostics;
    return sanitizedTurn;
  }

  private static generateLocalFallbackBeat(
    backgrounds: BackgroundAsset[],
    characters: CharacterAsset[],
    currentScene?: SceneConfig | null,
    playerAction?: string
  ) {
    const bg = backgrounds.find((b) => b.id === currentScene?.backgroundId) || backgrounds[0];
    const char = characters[0] || { id: 'draco', name: 'Draco Malfoy', expressions: { neutral: {}, uncertain: {} } };
    const char2 = characters[1];
    const expressions = Object.keys(char.expressions || {});

    let chosenExpr = expressions.includes('uncertain') ? 'uncertain' : expressions[0] || 'neutral';
    let dialogue = "Keep your voice down. The castle whispers have a way of reaching ears that shouldn't hear them.";
    const actionLower = (playerAction || '').toLowerCase();

    if (actionLower.includes('wand') || actionLower.includes('spell') || actionLower.includes('alohomora')) {
      chosenExpr = expressions.includes('angry') ? 'angry' : chosenExpr;
      dialogue = "Lower your wand before you trigger the protective wards!";
    } else if (actionLower.includes('look') || actionLower.includes('search') || actionLower.includes('step')) {
      chosenExpr = expressions.includes('surprised') ? 'surprised' : chosenExpr;
      dialogue = "Look closely at the stonework there—notice the subtle runes etched along the archway?";
    }

    return {
      backgroundId: bg?.id || 'bedroom_night',
      characters: [
        {
          characterId: char.id,
          expression: chosenExpr,
          position: 'right',
          isSpeaking: true,
        },
        ...(char2 ? [{
          characterId: char2.id,
          expression: Object.keys(char2.expressions || {})[0] || 'neutral',
          position: 'left',
          isSpeaking: false,
        }] : []),
      ],
      speaker: char.name || 'Draco',
      dialogue,
      narration: 'A cool draft sweeps through the corridor as the shadows shift subtly.',
      choices: [
        { text: 'Inquire further into what they are guarding', promptHint: 'Ask about the secrets' },
        { text: 'Suggest stepping back to safety', promptHint: 'Take a cautious approach' },
      ],
      fallbackNotice: 'Story advanced using local narrative continuity.',
    };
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
  }): Promise<any> {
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
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Server returned status ${res.status}`);
    }

    return await res.json();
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
  }): Promise<any> {
    const bgList = params.backgrounds.map((b) => `"${b.id}" (${b.name})`).join(', ');
    const charList = params.characters
      .map((c) => `"${c.id}" (${c.name}): [${Object.keys(c.expressions).join(', ')}]`)
      .join('; ');

    const systemPrompt = `You are a visual novel writer and scenographer.
PRIORITY ORDER:
1. The imported STORY BIBLE and CANON have absolute top priority. Do not contradict established facts, relationship statuses, or world rules.
2. The RECENT CONVERSATION and CURRENT SCENE establish where the story currently is. Continue directly from the current moment.
3. Maintain authentic character voices, established relationship dynamics, and visual novel pacing.

CRITICAL ASSET RESTRICTION: You MUST only choose backgroundId from: [${bgList}].
You MUST only choose characterId from registered characters and expression from their specific available expressions:
${charList}.
Position must be "left", "center", or "right".
Never invent file names or URLs. Respond with valid JSON only:
{
  "backgroundId": "...",
  "characters": [
    { "characterId": "...", "expression": "...", "position": "left" | "center" | "right", "isSpeaking": true }
  ],
  "speaker": "...",
  "dialogue": "...",
  "narration": "...",
  "choices": [ { "text": "...", "promptHint": "..." } ]
}`;

    const storyBibleSection = params.storyBibleText
      ? `=== 1. STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===\n${params.storyBibleText.slice(0, 3500)}\n${(params.continuityRules || []).map((r) => `- ${r}`).join('\n')}\n\n`
      : '';

    const profilesSection = (params.characterProfiles && params.characterProfiles.length > 0)
      ? `=== 2. CHARACTER PROFILES ===\n${params.characterProfiles.map((cp) => `• ${cp.name}: ${cp.personality || ''} ${cp.facts ? cp.facts.join('; ') : ''}`).join('\n')}\n\n`
      : '';

    const storySoFarSection = params.storySoFarSummary
      ? `=== 3. STORY SO FAR ===\n${params.storySoFarSummary}\n\n`
      : '';

    const recentConversationSection = `=== 4. RECENT CONVERSATION ===\n${params.history.slice(-8).map((h) => `${h.speaker}: ${h.dialogue}${h.narration ? ` *${h.narration}*` : ''}`).join('\n') || 'Starting conversation.'}\n\n`;

    const currentSceneSection = `=== 5. CURRENT SCENE ===\nLocation: "${params.currentScene?.backgroundId || 'none'}"\nCharacters: ${JSON.stringify(params.currentScene?.characters || [])}\n\n`;

    const playerActionSection = `=== 6. PLAYER ACTION ===\n"${params.playerAction || 'Continue the scene'}"`;

    const userPrompt = `${storyBibleSection}${profilesSection}${storySoFarSection}${recentConversationSection}${currentSceneSection}${playerActionSection}`;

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
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `DeepSeek API returned error ${res.status}`);
    }

    const rawData = await res.json();
    return DeepSeekParser.sanitizeLiveResponse(rawData);
  }

  /**
   * Strictly validates returned asset IDs and applies sensible fallbacks
   * so the visual novel game never breaks if an AI hallucinated or typo'd an asset.
   */
  public static resolveAndSanitizeTurn(
    rawTurn: any,
    backgrounds: BackgroundAsset[],
    characters: CharacterAsset[],
    currentScene?: SceneConfig | null
  ): StoryTurn {
    const fallbackWarnings: string[] = [];

    // 1. Resolve Background
    let targetBgId = rawTurn?.backgroundId;
    const bgExists = backgrounds.some((b) => b.id === targetBgId);

    if (!bgExists) {
      const fallbackBgId = currentScene?.backgroundId || backgrounds[0]?.id || 'default_bg';
      fallbackWarnings.push(
        `AI requested backgroundId "${targetBgId || 'undefined'}" which is not in the library. Fallback used: "${fallbackBgId}".`
      );
      targetBgId = fallbackBgId;
    }

    // 2. Resolve Characters & Expressions
    const sanitizedCharacters: {
      characterId: string;
      expression: string;
      position: 'left' | 'center' | 'right';
      isSpeaking?: boolean;
    }[] = [];

    const rawChars = Array.isArray(rawTurn?.characters) ? rawTurn.characters : [];

    for (const charItem of rawChars) {
      const targetCharId = charItem.characterId;
      const matchedChar = characters.find((c) => c.id === targetCharId);

      if (!matchedChar) {
        fallbackWarnings.push(
          `AI requested characterId "${targetCharId}" not found in registered characters. Omitted from stage.`
        );
        continue;
      }

      const availableExpressions = Object.keys(matchedChar.expressions);
      let targetExpression = charItem.expression;

      if (!availableExpressions.includes(targetExpression)) {
        const fallbackExpr =
          matchedChar.defaultExpression || availableExpressions[0] || 'neutral';
        fallbackWarnings.push(
          `AI requested expression "${targetExpression}" for character "${targetCharId}" (available: ${availableExpressions.join(', ')}). Fallback used: "${fallbackExpr}".`
        );
        targetExpression = fallbackExpr;
      }

      let position: 'left' | 'center' | 'right' = 'center';
      if (['left', 'center', 'right'].includes(charItem.position)) {
        position = charItem.position;
      } else {
        position = matchedChar.defaultPosition || 'center';
      }

      sanitizedCharacters.push({
        characterId: targetCharId,
        expression: targetExpression,
        position,
        isSpeaking: Boolean(charItem.isSpeaking ?? (rawTurn?.speaker === matchedChar.name)),
      });
    }

    // Ensure speaker name has a default and is free from metadata like ASSISTANT
    const invalidSpeakers = ['assistant', 'user', 'system', 'model', 'deepseek', 'deepseek-chat', 'deepseek-reasoner'];
    let rawSpeaker = rawTurn?.speaker?.trim() || '';
    if (invalidSpeakers.includes(rawSpeaker.toLowerCase())) {
      rawSpeaker = '';
    }
    const speaker = rawSpeaker || (sanitizedCharacters[0] ? characters.find(c => c.id === sanitizedCharacters[0].characterId)?.name : 'Narrator') || 'Narrator';

    // Extract and sanitize dialogue, ensuring no raw JSON or THINK blocks
    const cleanedText = DeepSeekParser.cleanProse(rawTurn?.dialogue || rawTurn?.content || '');
    const { cleanDialogue, choices: extractedChoices } = DeepSeekParser.extractChoices(cleanedText);

    const dialogue = cleanDialogue.trim() || 'The corridor falls quiet as the tension lingers.';
    const narration = rawTurn?.narration ? DeepSeekParser.cleanProse(rawTurn.narration) : undefined;

    // Sanitize choices
    let choices: StoryChoice[] = [];
    if (Array.isArray(rawTurn?.choices) && rawTurn.choices.length > 0) {
      choices = rawTurn.choices.map((c: any, index: number) => ({
        id: `choice_${index}_${Date.now()}`,
        text: typeof c === 'string' ? DeepSeekParser.unescapeText(c) : DeepSeekParser.unescapeText(c.text || 'Continue...'),
        promptHint: typeof c === 'object' && c.promptHint ? DeepSeekParser.unescapeText(c.promptHint) : undefined,
      }));
    } else if (extractedChoices.length > 0) {
      choices = extractedChoices;
    } else {
      choices = [
        { id: 'choice_1', text: 'Respond cautiously' },
        { id: 'choice_2', text: 'Press for answers' },
      ];
    }

    return {
      backgroundId: targetBgId,
      characters: sanitizedCharacters,
      speaker,
      dialogue,
      narration,
      choices,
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
