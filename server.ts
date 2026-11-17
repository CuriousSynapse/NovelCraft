import express, { Request, Response } from 'express';
import http from 'http';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);



async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = parseInt(process.env.PORT || '3000', 10);
  const isProd = process.env.NODE_ENV === 'production';
  const isHmrDisabled = process.env.DISABLE_HMR === 'true';

  app.use(express.json({ limit: '50mb' }));

  // AI Story Generation endpoint (Gemini with multi-model fallback and procedural safety)
  app.post('/api/story/generate', async (req: Request, res: Response) => {
    const { 
      registeredBackgrounds, 
      registeredCharacters, 
      currentScene, 
      history, 
      playerAction,
      storyPremise,
      storyBibleText,
      characterProfiles,
      storySoFarSummary,
      continuityRules,
      gameBibleText,
      playerCharacterProfile,
      narrativeMode = 'novel_roleplay',
    } = req.body;

    if (!registeredBackgrounds || !registeredCharacters) {
      return res.status(400).json({ error: 'Missing registered assets registry' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error: 'Gemini API key is not configured on the server (GEMINI_API_KEY is missing). Please set GEMINI_API_KEY or configure DeepSeek in AI Settings.',
        realApiCalled: false,
        isMock: false,
      });
    }

    // Format strict asset registry constraints for the AI
    const backgroundsList = registeredBackgrounds.map((bg: any) => 
      `- ID: "${bg.id}" (Name: ${bg.name}, Tags: ${bg.tags?.join(', ') || 'none'})`
    ).join('\n');

    const charactersList = registeredCharacters.map((char: any) => {
      const expressions = Object.keys(char.expressions || {}).join(', ');
      return `- ID: "${char.id}" (Name: ${char.name}, Available Expressions: [${expressions}])`;
    }).join('\n');

    // Section 0: Game Bible & Operational Instructions (Mechanics, Character Rules, Starting Scene)
    const gameBibleSection = gameBibleText ? `=== GAME BIBLE & OPERATIONAL INSTRUCTIONS ===
${gameBibleText.slice(0, 6000)}` : '';

    // Section 0B: Player Character Profile
    const playerProfileSection = playerCharacterProfile ? `=== PROTAGONIST / PLAYER CHARACTER PROFILE ===
Name: ${playerCharacterProfile.name}
Creation Mode: ${playerCharacterProfile.creationMethod || 'Custom'}
Starting Scene: ${playerCharacterProfile.startingScene || 'Default'}
Attributes:
${Object.entries(playerCharacterProfile.attributes || {}).map(([k, v]) => `• ${k}: ${v}`).join('\n')}` : '';

    // Section 1: Story Bible & Canon
    const storyBibleSection = storyBibleText ? `=== STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===
${storyBibleText.slice(0, 6000)}
${(continuityRules && continuityRules.length > 0) ? `\nExplicit Continuity Rules:\n${continuityRules.map((r: string) => `- ${r}`).join('\n')}` : ''}` : '';

    // Section 2: Character Profiles
    const profilesSection = (characterProfiles && characterProfiles.length > 0) ? `=== CHARACTER PROFILES ===
${characterProfiles.map((cp: any) => `• ${cp.name}: ${cp.personality || ''} ${cp.facts ? cp.facts.join('; ') : ''}`).join('\n')}` : '';

    // Section 3: Story So Far
    const storySoFarSection = storySoFarSummary ? `=== STORY SO FAR ===
${storySoFarSummary}` : '';

    // Section 4: Recent Conversation
    const recentConvo = (history || [])
      .slice(-10)
      .map((h: any) => {
        const lines: string[] = [];
        if (h.narration) lines.push(`[Narrative]: ${h.narration}`);
        if (h.dialogue) {
          lines.push(h.speaker && h.speaker !== 'Narrator' ? `${h.speaker}: "${h.dialogue}"` : h.dialogue);
        }
        return lines.join('\n');
      })
      .filter(Boolean)
      .join('\n');

    // Section 5: Current Scene
    const currentSceneDesc = `=== CURRENT SCENE ===
Location/Background ID: "${currentScene?.backgroundId || 'none'}"
Characters on stage: ${JSON.stringify(currentScene?.characters || [])}`;

    // Section 6: Player Action
    const playerActionSection = `=== PLAYER ACTION ===
"${playerAction || 'Continue the scene directly'}"`;

    let narrativeStyleInstruction = '';
    if (narrativeMode === 'interactive_dialogue') {
      narrativeStyleInstruction = `MODE: Interactive Dialogue
- Generate short, reactive dialogue exchanges.
- Present prompt opportunities frequently to keep the player tightly involved in conversation pacing.`;
    } else if (narrativeMode === 'free_flow') {
      narrativeStyleInstruction = `MODE: Free-flowing Roleplay
- Provide continuous, uninterrupted novel prose.
- Do NOT generate forced choices; allow the scene to flow continuously until the player chooses to intervene. Choices array should be empty [].`;
    } else {
      // Default: novel_roleplay
      narrativeStyleInstruction = `MODE: Novel-style Roleplay (DEFAULT)
- You are the narrative engine of an immersive, long-running interactive novel.
- Continue the existing story with rich, immersive prose across multiple paragraphs.
- Do NOT treat every character sentence as the end of a turn.
- When the player makes a decision, develop its consequences naturally. Write multiple paragraphs of narration, dialogue, character reactions, and interactions where appropriate.
- Allow characters to interact with one another independently of the player. Do not make every character wait for the player to initiate every conversation.
- Preserve established character personalities, motivations, relationships, memories, and previous events.
- Avoid rushing through emotional moments. Do not artificially shorten responses to one or two sentences.
- The player should feel as though they are participating in a real novel rather than clicking through isolated dialogue exchanges.

DECISION POINTS & CHOICES:
- Do NOT automatically generate choices after every single response.
- Only present choices when the scene reaches a meaningful decision point (e.g. a direct dilemma, pivotal question asked of the player, or critical fork in the narrative).
- If the scene has reached a meaningful decision point, generate 3 to 5 contextually relevant choices.
- If the scene is in natural flow or ongoing conversation without an immediate forced decision, return an empty choices list: [].`;
    }

    const systemInstruction = `You are the lead narrative director and scenographer of a cinematic visual novel engine.
Your task is to advance the story dynamically by generating the next story beat.

PRIORITY ORDER & CANON ENFORCEMENT:
1. Explicit canon, continuity rules, and character facts in the imported STORY BIBLE are AUTHORITATIVE. Follow them above all else and never contradict established facts.
2. The recent conversation and current continuation point establish what has happened most recently. You MUST continue the existing story directly from this exact continuation point without restarting the plot, ignoring prior events, or resetting character dynamics.
3. The current scene and latest player action define where the story directly continues.
4. Maintain authentic character voices, nuanced relationships, and atmospheric visual novel pacing.

${narrativeStyleInstruction}

CRITICAL ASSET & LOCATION RULES:
1. Prefer "backgroundId" from the registered backgrounds list when the scene takes place in one of those exact locations.
2. When the narrative naturally transitions to a NEW location NOT in the registered backgrounds list (e.g., King's Cross Station, Diagon Alley, Hogsmeade, a new building or planet), create a clean snake_case "backgroundId" (e.g. "kings_cross_station"), set "locationName" to its proper display title (e.g. "King's Cross Station"), and provide a concise factual "locationDescription" derived strictly from the scene context. NEVER substitute an unrelated registered location ID.
3. For characters, prefer exact "characterId" from the registered characters list when matching an existing character. If a NEW named NPC appears on stage who is not registered yet, use a clean snake_case "characterId" (e.g. "luna_lovegood") and include their "characterName" (e.g. "Luna Lovegood").
4. For each placed character, "expression" MUST be a valid mood label (preferring registered expressions for registered characters, or standard moods like "neutral", "happy", "sad", "angry", "surprised", "uncertain", "affectionate").
5. "position" must be strictly one of: "left", "center", "right".
6. 1 to 3 characters can be placed on stage.
7. The AI must never invent image file paths or URLs.

REGISTERED BACKGROUNDS:
${backgroundsList}

REGISTERED CHARACTERS & EXPRESSIONS:
${charactersList}

${storyPremise ? `OVERARCHING PREMISE:\n${storyPremise}` : ''}
`;

    const prompt = `[CONTEXT SECTIONS]

${gameBibleSection ? `${gameBibleSection}\n\n` : ''}${playerProfileSection ? `${playerProfileSection}\n\n` : ''}${storyBibleSection ? `${storyBibleSection}\n\n` : ''}${profilesSection ? `${profilesSection}\n\n` : ''}${storySoFarSection ? `${storySoFarSection}\n\n` : ''}=== RECENT CONVERSATION ===
${recentConvo || 'Story beginning.'}

${currentSceneDesc}

${playerActionSection}

Generate the next dramatic beat continuing seamlessly from the current scene while strictly respecting the Story Bible.

NARRATIVE VS. SPOKEN DIALOGUE SEPARATION RULES (STRICT):
- Put ALL environmental descriptions, character movements, actions, facial expressions, body language, internal thoughts, atmosphere, and scene transitions inside "narrative" (or per-line "narrative" if narration intervenes between two speakers).
- NEVER include spoken character dialogue inside "narrative".
- Put ONLY words spoken aloud by characters inside the "dialogue" array in chronological order. NEVER include action descriptions, narrative prose, or speaker prefixes ("Draco:") inside "text".
- Do NOT repeat or duplicate narrative content inside "dialogue".
- If NO character speaks aloud in this beat (pure narration or silent character action), set "dialogue": [] and set "isSpeaking": false for all characters in "characters".
- If multiple characters speak in one response, include separate entries in "dialogue" in exact chronological order, and set "isSpeaking": true only for characters who actually speak.
- Generate "choices" (when a decision point is reached) from the full context of both narrative and dialogue combined.

Respond ONLY with valid JSON following this structure:
{
  "backgroundId": "registered_or_new_snake_case_location_id",
  "locationName": "Proper Location Display Name",
  "locationDescription": "Brief factual description of the location from story context",
  "characters": [
    {
      "characterId": "registered_or_new_snake_case_char_id",
      "characterName": "Proper Character Name",
      "expression": "neutral",
      "position": "left" | "center" | "right",
      "isSpeaking": true | false
    }
  ],
  "narrative": "Third-person narration ONLY (empty string \"\" if none).",
  "dialogue": [
    {
      "speaker": "Character Display Name",
      "text": "Spoken words ONLY",
      "narrative": "Optional narrative prose occurring immediately before this line (for interleaved narration between speakers)."
    }
  ],
  "choices": [
    { "text": "Choice 1 text", "promptHint": "Action hint" }
  ]
}`;

    if (apiKey) {
      const candidateModels = ['gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-pro', 'gemini-flash-latest'];
      const ai = new GoogleGenAI();

      for (const model of candidateModels) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              temperature: 0.75,
              maxOutputTokens: 4096,
            },
          });

          const responseText = response.text?.trim() || '{}';
          let parsed;
          try {
            parsed = JSON.parse(responseText);
          } catch {
            const jsonMatch = responseText.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              parsed = JSON.parse(jsonMatch[0]);
            }
          }

          if (
            parsed &&
            (parsed.narrative !== undefined ||
              parsed.narration !== undefined ||
              parsed.dialogue !== undefined ||
              parsed.blocks !== undefined ||
              parsed.speaker)
          ) {
            parsed._diagnostics = {
              requestId: req.body.requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              provider: 'gemini',
              model,
              realApiCalled: true,
              apiStatus: 200,
              isMock: false,
              isFallback: false,
              isCached: false,
              providerResponsePreview: responseText.slice(0, 100),
              timestamp: Date.now(),
            };
            return res.json(parsed);
          }
        } catch (modelErr: any) {
          console.warn(`[NovelCraft] Model ${model} unavailable: ${modelErr.message?.slice(0, 100)}`);
        }
      }
    }

    return res.status(502).json({
      error: 'Gemini AI generation failed. The model was unable to generate narrative content for this scene.',
      realApiCalled: true,
      isMock: false,
    });
  });

  // DeepSeek proxy endpoint with Thinking Mode and extended token limits
  app.post('/api/story/deepseek-proxy', async (req: Request, res: Response) => {
    try {
      const {
        apiKey,
        baseURL,
        model,
        messages,
        thinkingMode = false,
        reasoningEffort = 'high',
        maxTokens = 4096,
        bookId = 'active_book',
        requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      } = req.body;

      const effectiveApiKey = (apiKey && typeof apiKey === 'string' && apiKey.trim())
        ? apiKey.trim()
        : process.env.DEEPSEEK_API_KEY;

      if (!effectiveApiKey) {
        return res.status(400).json({
          error: 'DeepSeek API Key is missing. Please configure your DeepSeek API Key in AI Settings (⚙️ icon) or switch to Gemini Flash (Built-in).',
          realApiCalled: false,
          isMock: false,
        });
      }

      const targetUrl = `${baseURL || 'https://api.deepseek.com'}/v1/chat/completions`;
      const isThinking = Boolean(thinkingMode || model === 'deepseek-reasoner');
      const targetModel = isThinking && (!model || model === 'deepseek-chat') ? 'deepseek-reasoner' : (model || 'deepseek-chat');

      const requestPayload: any = {
        model: targetModel,
        messages,
        max_tokens: Math.max(maxTokens, 4096),
      };

      if (isThinking) {
        requestPayload.thinking = { type: 'enabled' };
        if (reasoningEffort) {
          requestPayload.reasoning_effort = reasoningEffort;
        }
        // Note: Do NOT set response_format: { type: 'json_object' } for deepseek-reasoner,
        // as DeepSeek returns 400 Bad Request on reasoning models if response_format is passed.
      } else {
        requestPayload.thinking = { type: 'disabled' };
        requestPayload.temperature = 0.75;
      }

      console.log(`[NovelCraft] Calling DeepSeek at ${targetUrl} (model: ${targetModel}, thinking: ${isThinking ? `enabled [${reasoningEffort}]` : 'disabled'}, max_tokens: ${requestPayload.max_tokens})`);

      const dsRes = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${effectiveApiKey}`,
        },
        body: JSON.stringify(requestPayload),
      });

      if (!dsRes.ok) {
        const errText = await dsRes.text();
        let parsedMessage = errText;
        try {
          const parsedJson = JSON.parse(errText);
          if (parsedJson?.error?.message) {
            parsedMessage = parsedJson.error.message;
          }
        } catch {
          // ignore
        }

        console.warn(`[NovelCraft] DeepSeek API returned status ${dsRes.status}: ${parsedMessage}`);

        let userFriendly = `DeepSeek API returned HTTP ${dsRes.status}: ${parsedMessage}`;
        const isInsufficient = dsRes.status === 402 || parsedMessage.toLowerCase().includes('insufficient balance');

        if (isInsufficient) {
          userFriendly = `DeepSeek Account Balance Depleted (HTTP 402): Your DeepSeek account has ran out of credits (${parsedMessage}). You can top up your balance at platform.deepseek.com or switch to the built-in Gemini Flash engine with 1-click.`;
        } else if (dsRes.status === 401) {
          userFriendly = `DeepSeek Authentication Failed (HTTP 401): Invalid or expired API Key. Please verify your key in AI Settings or switch to Gemini.`;
        } else if (dsRes.status === 429) {
          userFriendly = `DeepSeek Rate Limit Exceeded (HTTP 429): Rate limit reached. Please wait a moment or switch to Gemini.`;
        }

        return res.status(dsRes.status).json({
          error: userFriendly,
          rawError: parsedMessage,
          isInsufficientBalance: isInsufficient,
          realApiCalled: true,
          apiStatus: dsRes.status,
          isMock: false,
        });
      }

      const data: any = await dsRes.json();
      const choice = data.choices?.[0];
      const message = choice?.message;
      const finishReason = choice?.finish_reason;
      
      // CRITICAL: Extract reasoning_content separately; it must NEVER leak into visible content
      const reasoningContent = message?.reasoning_content || '';
      let content = message?.content;

      if (typeof content !== 'string') {
        return res.status(502).json({ error: 'DeepSeek API response did not contain narrative text content.' });
      }

      // Strip any internal <think>...</think> tags if present in content
      content = content.replace(/<think[\s\S]*?>[\s\S]*?<\/think>/gi, '').trim();

      // Check if wrapped in markdown code fence
      const fenceMatch = content.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      let unwrappedContent = content;
      if (fenceMatch && fenceMatch[1]) {
        unwrappedContent = fenceMatch[1].trim();
      }

      let parsed: any;
      try {
        parsed = JSON.parse(unwrappedContent);
      } catch {
        const jsonMatch = unwrappedContent.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            parsed = JSON.parse(jsonMatch[0]);
          } catch {
            parsed = { dialogue: content, speaker: 'Narrator', rawContent: content };
          }
        } else {
          parsed = { dialogue: content, speaker: 'Narrator', rawContent: content };
        }
      }

      // Attach metadata for diagnostics without exposing reasoning content into visible prose
      parsed.finishReason = finishReason;
      parsed.modelUsed = data.model || targetModel;
      parsed.hasReasoning = Boolean(reasoningContent && reasoningContent.length > 0);
      parsed.reasoningLength = reasoningContent.length;

      // Section 6: Real Generation Diagnostics
      parsed._diagnostics = {
        requestId,
        bookId,
        provider: 'deepseek',
        model: data.model || targetModel,
        realApiCalled: true,
        apiStatus: dsRes.status,
        isMock: false,
        isFallback: false,
        isCached: false,
        providerResponsePreview: content.slice(0, 100),
        timestamp: Date.now(),
      };

      return res.json(parsed);
    } catch (err: any) {
      console.error('[NovelCraft] DeepSeek proxy exception:', err);
      return res.status(500).json({ error: err.message || 'DeepSeek proxy failed' });
    }
  });

  // Optional Image Generation endpoint for Scene / Character Initialization
  app.post('/api/assets/generate-image', async (req: Request, res: Response) => {
    const { prompt, kind = 'background', aspectRatio } = req.body || {};
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'A descriptive prompt is required to generate an image.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error: 'Server image generation is not configured (GEMINI_API_KEY is missing). You can still upload an image or pick one from the Asset Library.',
        unavailable: true,
      });
    }

    try {
      const ai = new GoogleGenAI();
      const targetAspectRatio = aspectRatio || (kind === 'character' ? '3:4' : '16:9');
      const fullPrompt =
        kind === 'character'
          ? `Visual novel character bust/three-quarter sprite portrait, clean studio framing centered upper body, expressive face, rich painterly illustration style: ${prompt.trim()}`
          : `Cinematic visual novel scene background illustration, atmospheric lighting, no text or UI overlays, detailed environment: ${prompt.trim()}`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: {
          parts: [{ text: fullPrompt }],
        },
        config: {
          imageConfig: {
            aspectRatio: targetAspectRatio,
          },
        },
      });

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mimeType = part.inlineData.mimeType || 'image/png';
          const dataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
          return res.json({ dataUrl, mimeType });
        }
      }

      return res.status(502).json({
        error: 'Image model returned no image data. Please upload an image or choose one from the library.',
      });
    } catch (err: any) {
      console.warn('[NovelCraft] Asset image generation unavailable:', err?.message || err);
      return res.status(err?.status || 502).json({
        error: `AI image generation unavailable (${err?.message?.slice(0, 140) || 'API error'}). Upload an image file or select an existing library asset instead.`,
        unavailable: true,
      });
    }
  });

  // Fish Audio TTS Configuration Status
  app.get('/api/tts/status', (_req: Request, res: Response) => {
    const envKeyConfigured = Boolean(
      process.env.FISH_AUDIO_API_KEY && process.env.FISH_AUDIO_API_KEY.trim().length > 0
    );
    return res.json({ envKeyConfigured });
  });

  // Fish Audio Text-to-Speech Proxy (avoids browser CORS issues and reads server FISH_AUDIO_API_KEY)
  app.post('/api/tts/fish-audio', async (req: Request, res: Response) => {
    try {
      const { text, reference_id, format = 'mp3', apiKey, model } = req.body || {};

      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Dialogue text is required for TTS generation.' });
      }

      const envKey = process.env.FISH_AUDIO_API_KEY?.trim();
      const userKey = typeof apiKey === 'string' ? apiKey.trim() : '';
      const effectiveApiKey = userKey || envKey || '';

      if (!effectiveApiKey) {
        return res.status(401).json({
          error:
            'Not enough Fish Audio API credits (or invalid API key). Please check your Fish Audio balance or update your API key.',
          isAuthOrCreditError: true,
        });
      }

      const allowedModels = new Set(['s2-pro', 's2.1-pro-free']);
      const effectiveModel =
        typeof model === 'string' && allowedModels.has(model.trim())
          ? model.trim()
          : 's2-pro';

      const upstreamRes = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${effectiveApiKey}`,
          'Content-Type': 'application/json',
          model: effectiveModel,
        },
        body: JSON.stringify({
          text: text.trim(),
          reference_id: reference_id || '',
          format: format || 'mp3',
        }),
      });

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text();
        let parsedMessage = errText;
        try {
          const parsedJson = JSON.parse(errText);
          parsedMessage = parsedJson?.message || parsedJson?.detail || parsedJson?.error || errText;
        } catch {
          // ignore non-JSON upstream error body
        }

        const isAuthOrCreditError =
          upstreamRes.status === 401 ||
          upstreamRes.status === 402 ||
          upstreamRes.status === 429;

        return res.status(upstreamRes.status).json({
          error: isAuthOrCreditError
            ? 'Not enough Fish Audio API credits (or invalid API key). Please check your Fish Audio balance or update your API key.'
            : parsedMessage || `Fish Audio TTS request failed (HTTP ${upstreamRes.status}).`,
          rawError: parsedMessage,
          status: upstreamRes.status,
          isAuthOrCreditError,
        });
      }

      const audioBuffer = Buffer.from(await upstreamRes.arrayBuffer());
      res.setHeader('Content-Type', upstreamRes.headers.get('content-type') || 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(audioBuffer);
    } catch (err: any) {
      console.error('[NovelCraft] Fish Audio TTS proxy exception:', err);
      return res.status(502).json({
        error:
          'Unable to reach Fish Audio TTS service due to a network or CORS error. Please try again.',
        rawError: err?.message || 'Upstream fetch failed',
      });
    }
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[NovelCraft] Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[NovelCraft] Failed to start server:', err);
  process.exit(1);
});
