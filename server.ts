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

// Procedural fallback beat generator if external model API experiences temporary outages (e.g. 503 high demand)
function generateProceduralStoryBeat(
  registeredBackgrounds: any[],
  registeredCharacters: any[],
  currentScene: any,
  playerAction?: string
) {
  const bg = registeredBackgrounds.find((b: any) => b.id === currentScene?.backgroundId) || registeredBackgrounds[0];
  const char = registeredCharacters[0] || { id: 'draco', name: 'Draco Malfoy', expressions: { neutral: {}, uncertain: {} } };
  const char2 = registeredCharacters[1];

  const expressions = Object.keys(char.expressions || {});
  const actionLower = (playerAction || '').toLowerCase();

  let chosenExpr = 'neutral';
  let dialogue = '';
  let narration = '';

  if (actionLower.includes('wand') || actionLower.includes('alohomora') || actionLower.includes('spell') || actionLower.includes('fight')) {
    chosenExpr = expressions.includes('angry') ? 'angry' : expressions.includes('surprised') ? 'surprised' : expressions[0] || 'neutral';
    dialogue = `Put that wand away! Do you want to alert the prefects and have us both expelled before midnight?`;
    narration = `The ambient torchlight shivers against the stone walls as magic crackles in the air.`;
  } else if (actionLower.includes('look') || actionLower.includes('search') || actionLower.includes('approach') || actionLower.includes('step')) {
    chosenExpr = expressions.includes('uncertain') ? 'uncertain' : expressions.includes('neutral') ? 'neutral' : expressions[0] || 'neutral';
    dialogue = `Be careful where you tread. The floorboards here are older than the castle's foundation.`;
    narration = `Shadows lengthen along the gothic masonry as you inspect your surroundings.`;
  } else if (actionLower.includes('draco') || actionLower.includes('talk') || actionLower.includes('why') || actionLower.includes('explain')) {
    chosenExpr = expressions.includes('uncertain') ? 'uncertain' : expressions.includes('neutral') ? 'neutral' : expressions[0] || 'neutral';
    dialogue = `I told you before—some secrets aren't meant to be dragged into the light. But since you're already here...`;
    narration = `A brief hesitation passes over his guarded expression before he lowers his gaze.`;
  } else {
    chosenExpr = expressions.includes('surprised') ? 'surprised' : expressions[0] || 'neutral';
    dialogue = `You never cease to surprise me with your recklessness. What exactly is your plan now?`;
    narration = `The silence of the castle returns, heavy with anticipation.`;
  }

  const stagedChars: any[] = [
    {
      characterId: char.id,
      expression: chosenExpr,
      position: 'right',
      isSpeaking: true,
    },
  ];

  if (char2) {
    const char2Exprs = Object.keys(char2.expressions || {});
    stagedChars.push({
      characterId: char2.id,
      expression: char2Exprs.includes('neutral') ? 'neutral' : char2Exprs[0] || 'neutral',
      position: 'left',
      isSpeaking: false,
    });
  }

  return {
    backgroundId: bg?.id || 'bedroom_night',
    characters: stagedChars,
    speaker: char.name || 'Character',
    dialogue,
    narration,
    choices: [
      { text: 'Press forward with your inquiry', promptHint: 'Ask for the truth directly' },
      { text: 'Lower your guard and listen', promptHint: 'Adopt a sympathetic tone' },
    ],
    fallbackNotice: 'Generated via local narrative director while AI service experiences high demand.',
  };
}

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
    } = req.body;

    if (!registeredBackgrounds || !registeredCharacters) {
      return res.status(400).json({ error: 'Missing registered assets registry' });
    }

    const apiKey = process.env.GEMINI_API_KEY;

    // Format strict asset registry constraints for the AI
    const backgroundsList = registeredBackgrounds.map((bg: any) => 
      `- ID: "${bg.id}" (Name: ${bg.name}, Tags: ${bg.tags?.join(', ') || 'none'})`
    ).join('\n');

    const charactersList = registeredCharacters.map((char: any) => {
      const expressions = Object.keys(char.expressions || {}).join(', ');
      return `- ID: "${char.id}" (Name: ${char.name}, Available Expressions: [${expressions}])`;
    }).join('\n');

    // Section 1: Story Bible & Canon
    const storyBibleSection = storyBibleText ? `=== STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===
${storyBibleText.slice(0, 4000)}
${(continuityRules && continuityRules.length > 0) ? `\nExplicit Continuity Rules:\n${continuityRules.map((r: string) => `- ${r}`).join('\n')}` : ''}` : '';

    // Section 2: Character Profiles
    const profilesSection = (characterProfiles && characterProfiles.length > 0) ? `=== CHARACTER PROFILES ===
${characterProfiles.map((cp: any) => `• ${cp.name}: ${cp.personality || ''} ${cp.facts ? cp.facts.join('; ') : ''}`).join('\n')}` : '';

    // Section 3: Story So Far
    const storySoFarSection = storySoFarSummary ? `=== STORY SO FAR ===
${storySoFarSummary}` : '';

    // Section 4: Recent Conversation
    const recentConvo = (history || []).slice(-8).map((h: any) => `${h.speaker || 'Narrator'}: ${h.dialogue}${h.narration ? ` *${h.narration}*` : ''}`).join('\n');

    // Section 5: Current Scene
    const currentSceneDesc = `=== CURRENT SCENE ===
Location/Background ID: "${currentScene?.backgroundId || 'none'}"
Characters on stage: ${JSON.stringify(currentScene?.characters || [])}`;

    // Section 6: Player Action
    const playerActionSection = `=== PLAYER ACTION ===
"${playerAction || 'Continue the scene directly'}"`;

    const systemInstruction = `You are the lead narrative director and scenographer of a cinematic visual novel engine.
Your task is to advance the story dynamically by generating the next story beat.

PRIORITY ORDER & CANON ENFORCEMENT:
1. Explicit canon, continuity rules, and character facts in the imported STORY BIBLE are AUTHORITATIVE. Follow them above all else and never contradict established facts.
2. The recent conversation and current continuation point establish what has happened most recently. You MUST continue the existing story directly from this exact continuation point without restarting the plot, ignoring prior events, or resetting character dynamics.
3. The current scene and latest player action define where the story directly continues.
4. Maintain authentic character voices, nuanced relationships, and atmospheric visual novel pacing.

CRITICAL ASSET RESTRICTION RULES:
1. You may ONLY select "backgroundId" from the registered background IDs list below. NEVER invent or hallucinate new background IDs.
2. You may ONLY select "characterId" from the registered character IDs list below. NEVER invent character IDs.
3. For each placed character, "expression" MUST be one of the explicitly registered available expressions for that character.
4. "position" must be strictly one of: "left", "center", "right".
5. 1 to 3 characters can be placed on stage.
6. The AI must never invent image file paths, URLs, or attempt to generate images. Only return the registered asset IDs.

REGISTERED BACKGROUNDS:
${backgroundsList}

REGISTERED CHARACTERS & EXPRESSIONS:
${charactersList}

${storyPremise ? `OVERARCHING PREMISE:\n${storyPremise}` : ''}
`;

    const prompt = `[CONTEXT SECTIONS]

${storyBibleSection ? `${storyBibleSection}\n\n` : ''}${profilesSection ? `${profilesSection}\n\n` : ''}${storySoFarSection ? `${storySoFarSection}\n\n` : ''}=== RECENT CONVERSATION ===
${recentConvo || 'Story beginning.'}

${currentSceneDesc}

${playerActionSection}

Generate the next dramatic beat continuing seamlessly from the current scene while strictly respecting the Story Bible. Respond ONLY with valid JSON following this exact structure:
{
  "backgroundId": "registered_bg_id",
  "characters": [
    {
      "characterId": "registered_char_id",
      "expression": "registered_expression_id",
      "position": "left" | "center" | "right",
      "isSpeaking": true | false
    }
  ],
  "speaker": "Character Name or Narrator",
  "dialogue": "Spoken dialogue or thought",
  "narration": "Optional atmospheric sensory description",
  "choices": [
    { "text": "Choice 1 text", "promptHint": "Action hint" },
    { "text": "Choice 2 text", "promptHint": "Action hint" }
  ]
}`;

    if (apiKey) {
      // Models to try in sequence if one experiences temporary capacity issues
      const candidateModels = ['gemini-3.1-flash-lite', 'gemini-flash-latest', 'gemini-3.8-flash'];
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

          if (parsed && (parsed.dialogue || parsed.speaker)) {
            return res.json(parsed);
          }
        } catch (modelErr: any) {
          console.warn(`[NovelCraft] Model ${model} unavailable: ${modelErr.message?.slice(0, 100)}`);
          // Continue to next model in list
        }
      }
    }

    // If external models are temporarily unavailable or rate-limited, provide seamless procedural beat
    console.log('[NovelCraft] Serving dynamic fallback narrative beat with registered assets');
    const fallbackBeat = generateProceduralStoryBeat(
      registeredBackgrounds,
      registeredCharacters,
      currentScene,
      playerAction
    );
    return res.json(fallbackBeat);
  });

  // DeepSeek proxy endpoint
  app.post('/api/story/deepseek-proxy', async (req: Request, res: Response) => {
    try {
      const { apiKey, baseURL, model, messages } = req.body;
      const targetUrl = `${baseURL || 'https://api.deepseek.com'}/v1/chat/completions`;

      const dsRes = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: model || 'deepseek-chat',
          messages,
          response_format: { type: 'json_object' },
          temperature: 0.7,
        }),
      });

      if (!dsRes.ok) {
        const errText = await dsRes.text();
        return res.status(dsRes.status).json({ error: `DeepSeek API error: ${errText}` });
      }

      const data: any = await dsRes.json();
      const choice = data.choices?.[0];
      const message = choice?.message;
      
      // Exclude reasoning_content and extract only user-visible content
      let content = message?.content;
      if (typeof content !== 'string') {
        return res.status(502).json({ error: 'DeepSeek API response did not contain narrative text content.' });
      }

      // Strip <think> tags if present in content
      content = content.replace(/<think[\s\S]*?>[\s\S]*?<\/think>/gi, '').trim();

      // Check if wrapped in markdown code fence
      const fenceMatch = content.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      if (fenceMatch && fenceMatch[1]) {
        content = fenceMatch[1].trim();
      }

      let parsed: any;
      try {
        parsed = JSON.parse(content);
      } catch {
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            parsed = JSON.parse(jsonMatch[0]);
          } catch {
            parsed = { dialogue: content, speaker: 'Narrator' };
          }
        } else {
          parsed = { dialogue: content, speaker: 'Narrator' };
        }
      }

      return res.json(parsed);
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'DeepSeek proxy failed' });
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
