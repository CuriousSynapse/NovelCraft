import express, { Request, Response } from 'express';
import http from 'http';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function clampTimeoutMs(value: unknown, fallbackMs: number, minMs: number, maxMs: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallbackMs;
  return Math.min(maxMs, Math.max(minMs, Math.round(num)));
}

function writeSseEvent(res: Response, event: string, data: unknown): boolean {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function summarizeChunkGaps(gapsMs: number[]) {
  if (!gapsMs.length) return undefined;
  let minGapMs = Infinity;
  let maxGapMs = 0;
  let sum = 0;
  for (const g of gapsMs) {
    const val = Math.max(0, Math.round(g));
    if (val < minGapMs) minGapMs = val;
    if (val > maxGapMs) maxGapMs = val;
    sum += val;
  }
  return {
    minGapMs: minGapMs === Infinity ? 0 : minGapMs,
    maxGapMs,
    avgGapMs: Math.round(sum / gapsMs.length),
    lastGapMs: Math.max(0, Math.round(gapsMs[gapsMs.length - 1])),
    sampleCount: gapsMs.length,
  };
}

function extractGeminiChunkParts(chunk: any): { textDelta: string; thoughtDelta: string } {
  let textDelta = '';
  let thoughtDelta = '';
  const parts = chunk?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts) && parts.length > 0) {
    for (const part of parts) {
      if (typeof part?.text === 'string' && part.text.length > 0) {
        if (part?.thought === true) {
          thoughtDelta += part.text;
        } else {
          textDelta += part.text;
        }
      }
    }
  } else if (typeof chunk?.text === 'string' && chunk.text.length > 0) {
    textDelta = chunk.text;
  }
  return { textDelta, thoughtDelta };
}

function withPromiseTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeoutError: () => Error
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(onTimeoutError());
    }, Math.max(50, timeoutMs));
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function nextIteratorChunkWithTimeout<T>(
  iterator: AsyncIterator<T>,
  waitMs: number,
  deadlineAt: number,
  isAborted: () => boolean,
  hasAnyChunkSoFar: () => boolean
): Promise<IteratorResult<T>> {
  const remainingCeilingMs = Math.max(100, deadlineAt - Date.now());
  const effectiveWaitMs = Math.min(waitMs, remainingCeilingMs);

  return new Promise<IteratorResult<T>>((resolve, reject) => {
    if (isAborted()) {
      reject(Object.assign(new Error('Request aborted by client'), { name: 'AbortError' }));
      return;
    }

    const timer = setTimeout(() => {
      const hitCeiling = Date.now() >= deadlineAt - 50;
      const gotChunks = hasAnyChunkSoFar();
      const err: any = new Error(
        hitCeiling
          ? 'Story generation exceeded maximum configured time limit.'
          : !gotChunks
          ? `No-first-token timeout: no chunks arrived within ${Math.round(effectiveWaitMs / 1000)}s.`
          : `Response stream stalled with no new chunks for ${Math.round(effectiveWaitMs / 1000)}s.`
      );
      err.failureCategory = gotChunks ? 'response_timeout' : 'connection_timeout';
      err.failureState = gotChunks ? 'stream_stalled' : 'no_first_chunk';
      err.isTimeout = true;
      err.isNoFirstChunk = !gotChunks;
      reject(err);
    }, effectiveWaitMs);

    iterator.next().then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function readStreamChunkWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  inactivityTimeoutMs: number,
  deadlineAt: number,
  isAborted: () => boolean,
  hasAnyChunkSoFar?: () => boolean
): Promise<{ value?: Uint8Array; done: boolean }> {
  const remainingCeilingMs = Math.max(100, deadlineAt - Date.now());
  const effectiveWaitMs = Math.min(inactivityTimeoutMs, remainingCeilingMs);

  return new Promise((resolve, reject) => {
    if (isAborted()) {
      reject(Object.assign(new Error('Request aborted by client'), { name: 'AbortError' }));
      return;
    }

    const timer = setTimeout(() => {
      const hitCeiling = Date.now() >= deadlineAt - 50;
      const gotChunks = hasAnyChunkSoFar ? hasAnyChunkSoFar() : false;
      const err: any = new Error(
        hitCeiling
          ? 'DeepSeek story generation exceeded maximum configured time limit.'
          : !gotChunks
          ? `DeepSeek no-first-token timeout: zero tokens arrived within ${Math.round(effectiveWaitMs / 1000)}s.`
          : `DeepSeek response stream stalled with no new tokens for ${Math.round(effectiveWaitMs / 1000)}s.`
      );
      err.failureCategory = 'response_timeout';
      err.failureState = gotChunks ? 'stream_stalled' : 'no_first_chunk';
      err.isTimeout = true;
      reject(err);
    }, effectiveWaitMs);

    reader.read().then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function parseJsonTurnResponse(responseText: string): any {
  let clean = (responseText || '').trim() || '{}';
  const fenceMatch = clean.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch && fenceMatch[1]) {
    clean = fenceMatch[1].trim();
  }
  try {
    return JSON.parse(clean);
  } catch {
    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[0]);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function hasValidTurnProse(parsed: any): boolean {
  return Boolean(
    parsed &&
      ((typeof parsed.narrative === 'string' && parsed.narrative.trim()) ||
        (typeof parsed.narration === 'string' && parsed.narration.trim()) ||
        (typeof parsed.dialogue === 'string' && parsed.dialogue.trim()) ||
        (Array.isArray(parsed.segments) &&
          parsed.segments.some(
            (s: any) =>
              s &&
              (s.text || s.narration || s.narrative || s.dialogue || s.content) &&
              String(s.text || s.narration || s.narrative || s.dialogue || s.content).trim()
          )) ||
        (Array.isArray(parsed.dialogue) &&
          parsed.dialogue.some(
            (d: any) =>
              (typeof d === 'string' && d.trim()) ||
              (d &&
                typeof d === 'object' &&
                ((d.text && String(d.text).trim()) || (d.narrative && String(d.narrative).trim())))
          )) ||
        (Array.isArray(parsed.blocks) &&
          parsed.blocks.some((b: any) => b && (b.text || b.content) && String(b.text || b.content).trim())))
  );
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = parseInt(process.env.PORT || '3000', 10);
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '50mb' }));

  // Independent minimal Gemini diagnostic endpoint (does not touch active book or story history)
  app.post('/api/story/diagnostic', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const {
      model: requestedModel = 'auto',
      stream = true,
      prompt = 'Write one short sentence describing a Hogwarts classroom.',
      timeoutMs = 20_000,
    } = req.body || {};

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        success: false,
        provider: 'gemini',
        model: requestedModel,
        streamingActive: false,
        chunksReceived: 0,
        totalDurationMs: Date.now() - startedAt,
        failureState: 'not_submitted',
        failureCategory: 'provider_error',
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
    }

    const effectiveTimeoutMs = clampTimeoutMs(timeoutMs, 20_000, 3_000, 90_000);
    const candidateModels =
      requestedModel === 'gemini-3.1-flash-lite'
        ? ['gemini-3.1-flash-lite']
        : requestedModel === 'gemini-4-hydrogen'
        ? ['gemini-4-hydrogen']
        : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const prepFinishedAt = Date.now();
    const requestPrepDurationMs = Math.max(0, prepFinishedAt - startedAt);
    const submittedAt = Date.now();
    let lastError: any = null;
    let lastFailureState: string = 'no_first_chunk';

    for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
      const model = candidateModels[mIdx];
      const hasFallback = mIdx < candidateModels.length - 1;
      const modelDeadline =
        submittedAt + (hasFallback ? Math.min(8_000, Math.floor(effectiveTimeoutMs * 0.5)) : effectiveTimeoutMs);
      const controller = new AbortController();
      const attemptStartedAt = Date.now();
      let chunksReceived = 0;
      let thoughtChunksReceived = 0;
      let responseEstablishedMs: number | undefined;
      let timeToFirstChunkMs: number | undefined;
      let lastChunkAt: number | undefined;
      const chunkGapsMs: number[] = [];

      const modelConfig: Record<string, any> = {
        abortSignal: controller.signal,
      };
      if (model === 'gemini-4-hydrogen') {
        modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      try {
        if (!stream) {
          const response = await withPromiseTimeout(
            ai.models.generateContent({
              model,
              contents: String(prompt),
              config: modelConfig,
            }),
            Math.max(500, modelDeadline - Date.now()),
            () => {
              controller.abort();
              const e: any = new Error(`Non-streaming diagnostic timed out on ${model}.`);
              e.isTimeout = true;
              e.failureCategory = 'response_timeout';
              e.failureState = 'no_first_chunk';
              return e;
            }
          );
          const now = Date.now();
          return res.json({
            success: true,
            provider: 'gemini',
            model,
            requestedModel,
            streamingActive: false,
            fallbackUsed: mIdx > 0,
            samplePrompt: String(prompt),
            sampleResponseText: (response.text || '').trim().slice(0, 400),
            requestPrepDurationMs,
            submittedAt,
            responseEstablishedMs: now - attemptStartedAt,
            timeToFirstChunkMs: undefined,
            chunksReceived: 0,
            thoughtChunksReceived: 0,
            totalDurationMs: now - startedAt,
          });
        }

        const streamAsyncIterable = await withPromiseTimeout(
          ai.models.generateContentStream({
            model,
            contents: String(prompt),
            config: modelConfig,
          }),
          Math.max(500, modelDeadline - Date.now()),
          () => {
            controller.abort();
            const e: any = new Error(
              `No-first-token timeout: ${model} did not open stream within ${Math.round(
                (modelDeadline - attemptStartedAt) / 1000
              )}s.`
            );
            e.isTimeout = true;
            e.failureCategory = 'connection_timeout';
            e.failureState = 'no_first_chunk';
            return e;
          }
        );

        responseEstablishedMs = Date.now() - attemptStartedAt;
        const iterator = streamAsyncIterable[Symbol.asyncIterator]();
        let assembledText = '';

        while (true) {
          const step = await nextIteratorChunkWithTimeout(
            iterator,
            Math.max(500, modelDeadline - Date.now()),
            modelDeadline,
            () => false,
            () => chunksReceived + thoughtChunksReceived > 0
          );
          if (step.done) break;
          const now = Date.now();
          const { textDelta, thoughtDelta } = extractGeminiChunkParts(step.value);
          if (textDelta || thoughtDelta) {
            if (timeToFirstChunkMs === undefined) {
              timeToFirstChunkMs = now - attemptStartedAt;
            }
            if (lastChunkAt !== undefined) {
              chunkGapsMs.push(now - lastChunkAt);
            }
            lastChunkAt = now;
            if (thoughtDelta) thoughtChunksReceived += 1;
            if (textDelta) {
              chunksReceived += 1;
              assembledText += textDelta;
            }
          }
        }

        if (!assembledText.trim()) {
          const parseErr: any = new Error(`${model} completed stream with empty text output.`);
          parseErr.failureCategory = 'provider_error';
          parseErr.failureState = 'parsing_failed';
          throw parseErr;
        }

        return res.json({
          success: true,
          provider: 'gemini',
          model,
          requestedModel,
          streamingActive: true,
          fallbackUsed: mIdx > 0,
          samplePrompt: String(prompt),
          sampleResponseText: assembledText.trim().slice(0, 400),
          requestPrepDurationMs,
          submittedAt,
          responseEstablishedMs,
          timeToFirstChunkMs,
          chunksReceived,
          thoughtChunksReceived,
          chunkTimings: summarizeChunkGaps(chunkGapsMs),
          totalDurationMs: Date.now() - startedAt,
        });
      } catch (err: any) {
        controller.abort();
        lastError = err;
        lastFailureState =
          err?.failureState || (chunksReceived + thoughtChunksReceived > 0 ? 'stream_stalled' : 'no_first_chunk');
        if (chunksReceived + thoughtChunksReceived > 0 && lastFailureState === 'stream_stalled') {
          break;
        }
      }
    }

    return res.status(Number(lastError?.status) || 502).json({
      success: false,
      provider: 'gemini',
      model: candidateModels[candidateModels.length - 1],
      requestedModel,
      streamingActive: Boolean(stream),
      samplePrompt: String(prompt),
      requestPrepDurationMs,
      submittedAt,
      chunksReceived: 0,
      totalDurationMs: Date.now() - startedAt,
      failureState: lastFailureState,
      failureCategory: lastError?.failureCategory || 'provider_error',
      error: String(lastError?.message || 'Gemini diagnostic request failed.').slice(0, 300),
    });
  });

  // AI Story Generation endpoint (Gemini with streaming SSE, first-token guard, fallback, and buffered mode)
  app.post('/api/story/generate', async (req: Request, res: Response) => {
    const prepStartedAt = Date.now();
    const {
      registeredBackgrounds,
      registeredCharacters,
      currentScene,
      history,
      playerAction,
      aiDirectionText,
      storyPremise,
      storyBibleText,
      characterProfiles,
      storySoFarSummary,
      continuityRules,
      storyMemoryPrompt,
      canonKnowledgePrompt,
      gameBibleText,
      playerCharacterProfile,
      narrativeMode = 'novel_roleplay',
      model: requestedModel = 'auto',
      stream = false,
      requestTimeoutMs,
      inactivityTimeoutMs,
      firstTokenTimeoutMs,
      bookId = 'active_book',
      requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    } = req.body;

    if (!registeredBackgrounds || !registeredCharacters) {
      return res.status(400).json({
        error: 'Missing registered assets registry',
        realApiCalled: false,
        failureCategory: 'provider_error',
        failureState: 'not_submitted',
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error:
          'Gemini API key is not configured on the server (GEMINI_API_KEY is missing). Please set GEMINI_API_KEY or configure DeepSeek in AI Settings.',
        realApiCalled: false,
        isMock: false,
        failureCategory: 'provider_error',
        failureState: 'not_submitted',
      });
    }

    const effectiveTotalTimeoutMs = clampTimeoutMs(requestTimeoutMs, 180_000, 30_000, 360_000);
    const effectiveInactivityTimeoutMs = clampTimeoutMs(
      inactivityTimeoutMs,
      60_000,
      20_000,
      180_000
    );

    // Format strict asset registry constraints for the AI
    const backgroundsList = registeredBackgrounds
      .map((bg: any) => `- ID: "${bg.id}" (Name: ${bg.name}, Tags: ${bg.tags?.join(', ') || 'none'})`)
      .join('\n');

    const charactersList = registeredCharacters
      .map((char: any) => {
        const expressions = Object.keys(char.expressions || {}).join(', ');
        return `- ID: "${char.id}" (Name: ${char.name}, Available Expressions: [${expressions}])`;
      })
      .join('\n');

    // Section 0: Game Bible & Operational Instructions
    const gameBibleSection = gameBibleText
      ? `=== GAME BIBLE & OPERATIONAL INSTRUCTIONS ===\n${String(gameBibleText).slice(0, 6000)}`
      : '';

    // Section 0B: Player Character Profile (bounded safely to preserve latency)
    const playerProfileSection = playerCharacterProfile
      ? playerCharacterProfile.rawProfileText &&
        typeof playerCharacterProfile.rawProfileText === 'string' &&
        playerCharacterProfile.rawProfileText.trim()
        ? `=== PROTAGONIST / PLAYER CHARACTER PROFILE ===\nPlayer / Protagonist Name: ${
            playerCharacterProfile.name || 'Protagonist'
          }\nFull Character Profile (AUTHORITATIVE — characters and narration MUST accurately address and react to the protagonist's house, wand, appearance, blood status, and backstory):\n${playerCharacterProfile.rawProfileText
            .trim()
            .slice(0, 4500)}`
        : `=== PROTAGONIST / PLAYER CHARACTER PROFILE ===\nName: ${
            playerCharacterProfile.name
          }\nCreation Mode: ${playerCharacterProfile.creationMethod || 'Custom'}\nStarting Scene: ${
            playerCharacterProfile.startingScene || 'Default'
          }\nAttributes:\n${Object.entries(playerCharacterProfile.attributes || {})
            .map(([k, v]) => `• ${k}: ${v}`)
            .join('\n')}`
      : '';

    // Section 1: Story Bible & Canon
    const storyBibleSection = storyBibleText
      ? `=== STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===\n${String(storyBibleText).slice(
          0,
          6000
        )}${
          continuityRules && continuityRules.length > 0
            ? `\nExplicit Continuity Rules:\n${continuityRules
                .slice(0, 30)
                .map((r: string) => `- ${r}`)
                .join('\n')}`
            : ''
        }`
      : '';

    // Section 2: Character Profiles
    const profilesSection =
      characterProfiles && characterProfiles.length > 0
        ? `=== CHARACTER PROFILES ===\n${characterProfiles
            .slice(0, 20)
            .map(
              (cp: any) =>
                `• ${cp.name}: ${String(cp.personality || '').slice(0, 240)} ${
                  cp.facts ? cp.facts.slice(0, 6).join('; ') : ''
                }`
            )
            .join('\n')}`
        : '';

    // Section 3: Story So Far
    const storySoFarSection = storySoFarSummary
      ? `=== STORY SO FAR ===\n${String(storySoFarSummary).slice(0, 2500)}`
      : '';

    const storyMemorySection =
      typeof storyMemoryPrompt === 'string' && storyMemoryPrompt.trim()
        ? storyMemoryPrompt.trim().slice(0, 7500)
        : '';

    const canonKnowledgeSection =
      typeof canonKnowledgePrompt === 'string' && canonKnowledgePrompt.trim()
        ? canonKnowledgePrompt.trim().slice(0, 3200)
        : '';

    // Section 4: Recent Conversation (last 10 turns, individually clipped to bound prompt size)
    const recentConvo = (history || [])
      .slice(-10)
      .map((h: any) => {
        const lines: string[] = [];
        if (h.narration) lines.push(`[Narrative]: ${String(h.narration).slice(0, 900)}`);
        if (h.dialogue) {
          const dlg = String(h.dialogue).slice(0, 900);
          lines.push(h.speaker && h.speaker !== 'Narrator' ? `${h.speaker}: "${dlg}"` : dlg);
        }
        return lines.join('\n');
      })
      .filter(Boolean)
      .join('\n');

    // Section 5: Current Scene
    const currentSceneDesc = `=== CURRENT SCENE ===\nPhysical Location: "${
      currentScene?.name || currentScene?.backgroundId || 'Unspecified'
    }"\nLocation/Background ID: "${
      currentScene?.backgroundId || 'none'
    }"\nCharacters on stage: ${JSON.stringify(currentScene?.characters || [])}`;

    // Section 6: Player Action
    const playerActionSection = `=== PLAYER ACTION ===\n"${playerAction || 'Continue the scene directly'}"`;

    // Section 7: Optional Additional Player Direction (supplementary guidance only, strictly separate from playerAction)
    const aiDirectionSection =
      typeof aiDirectionText === 'string' && aiDirectionText.trim()
        ? aiDirectionText.trim().slice(0, 2800)
        : '';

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

PRIORITY ORDER & CANON ENFORCEMENT (STRICT HIERARCHY):
1. System and application safety rules and valid JSON output constraints.
2. GAME BIBLE rules and mandatory gameplay constraints.
3. Explicit canon, continuity rules, and character facts in the imported STORY BIBLE are AUTHORITATIVE. Follow them above all else and never contradict established facts.
4. Established character personalities, authentic voices, and nuanced relationships.
5. The recent conversation, current continuation point, current scene, and latest PLAYER ACTION define where the story directly continues without restarting the plot, ignoring prior events, or resetting character dynamics.
6. ADDITIONAL PLAYER DIRECTION (if provided) is supplementary out-of-character guidance for style, pacing, and interpretation of THIS response ONLY. Never treat it as the protagonist's in-game action or dialogue, and if any direction conflicts with priorities 1–4, preserve the higher-priority rule/canon and satisfy the direction only as far as possible without contradicting it.

${narrativeStyleInstruction}

CRITICAL ASSET & LOCATION RULES:
1. Prefer "backgroundId" from the registered backgrounds list when the scene takes place in one of those exact locations.
2. When the narrative physically transitions to a NEW location NOT in the registered backgrounds list (e.g., King's Cross Station, Diagon Alley, Hogsmeade, a new building or planet), create a clean snake_case "backgroundId" (e.g. "kings_cross_station"), set "locationName" to its proper display title (e.g. "King's Cross Station"), and provide a concise factual "locationDescription" derived strictly from the scene context. NEVER substitute an unrelated registered location ID.
3. EXPLICIT SCENE TRANSITIONS ("sceneUpdate"): Include "sceneUpdate": { "transition": true|false, "location": "...", "previousLocation": "...", "locationId": "...", "sceneDescription": "...", "reason": "physical_arrival"|"within_same_location"|"dialogue_mention"|"memory_recall"|"scene_continuity", "arrivalSegmentIndex": 0 }.
   - Set "sceneUpdate.transition": true ONLY when characters PHYSICALLY MOVE TO AND ARRIVE AT a different room, building, street, or distinct area.
   - Set "sceneUpdate.transition": false (keeping CURRENT SCENE's location/backgroundId) when characters only move within the SAME room, merely mention another place in dialogue/thought, or recall a memory/flashback of another place.
   - Preserve SPECIFIC sub-locations (e.g. "Hogwarts Corridor", "Great Hall", "Hogwarts Library", "Platform 9¾" instead of collapsing to generic "Hogwarts Castle" or "King's Cross Station").
   - If arrival occurs mid-response across multi-beat "segments", place "sceneUpdate" on the arrival segment (and set "arrivalSegmentIndex").
4. For characters, prefer exact "characterId" from the registered characters list when matching an existing character. If a NEW named NPC appears on stage who is not registered yet, use a clean snake_case "characterId" (e.g. "luna_lovegood") and include their "characterName" (e.g. "Luna Lovegood").
5. EMOTIONAL STATE VS. FACIAL EXPRESSION RULES (STRICT):
   - Separate INTERNAL EMOTIONAL STATE ("emotion": e.g. "happy", "amused", "frustrated", "sad", "nervous", "embarrassed", "angry", "curious", "confident", "confused", "neutral") from VISUAL FACIAL EXPRESSION ("expression": strictly one of that character's listed Available Expressions, or standard sprite mood if unregistered).
   - Determine EACH character's emotion and expression solely from THAT character's own dialogue, physical actions, personality, and previous beat — NEVER project overall scene tension, dark atmosphere, or another character's anxiety onto someone who is speaking calmly.
   - Calm, logical, analytical, or matter-of-fact explanations MUST use "neutral" (or composed/thoughtful/confident if available for that character) — NEVER "uncertain", "worried", or "confused".
   - Do NOT equate questions with "confused", calm disagreement with "angry", a serious situation with "sad", or a mild remark with "surprised".
   - Only use an expression contrasting the dialogue when sarcasm, deception, or concealed emotion is explicitly written in prose.
   - Retain a character's previous expression across consecutive sentences/beats when their emotional state has not meaningfully shifted.
6. "position" must be strictly one of: "left", "center", "right".
7. ONLY include characters physically present in this exact scene inside "characters" (do NOT carry over characters from previous locations who are no longer present).
8. Set "protagonistEmotion" and "protagonistExpression" (and optional per-line fields) to reflect the protagonist's emotional reaction, strictly preferring an available expression slug from the protagonist's registered character entry if present.
9. The AI must never invent image file paths or URLs.

REGISTERED BACKGROUNDS:
${backgroundsList}

REGISTERED CHARACTERS & EXPRESSIONS:
${charactersList}

${storyPremise ? `OVERARCHING PREMISE:\n${storyPremise}` : ''}
`;

    const prompt = `[CONTEXT SECTIONS]

${gameBibleSection ? `${gameBibleSection}\n\n` : ''}${playerProfileSection ? `${playerProfileSection}\n\n` : ''}${storyBibleSection ? `${storyBibleSection}\n\n` : ''}${canonKnowledgeSection ? `${canonKnowledgeSection}\n\n` : ''}${profilesSection ? `${profilesSection}\n\n` : ''}${storySoFarSection ? `${storySoFarSection}\n\n` : ''}${storyMemorySection ? `${storyMemorySection}\n\n` : ''}=== RECENT CONVERSATION ===
${recentConvo || 'Story beginning.'}

${currentSceneDesc}

${playerActionSection}${aiDirectionSection ? `\n\n${aiDirectionSection}` : ''}

Generate the next dramatic beat continuing seamlessly from the current scene while strictly respecting the Story Bible and AUTHORITATIVE STORY MEMORY (honor active deals/obligations, settled facts, and strict character knowledge boundaries).

NARRATIVE VS. SPOKEN DIALOGUE SEPARATION RULES (STRICT):
- Distinguish Narration from Spoken Dialogue carefully:
  * NARRATION = environmental descriptions, physical actions, movements, facial expressions, body language, atmosphere, scene transitions, written notes/signs, and internal thoughts (even if italicized or framed mentally).
  * SPOKEN DIALOGUE = ONLY words actually spoken aloud by a character (including short one-sentence lines or protagonist lines).
- NEVER put spoken dialogue (even one short line like "Deputy Headmistress. Emergency.") inside "narrative".
- NEVER put narration, actions, internal thoughts, written signs, or speaker prefixes ("Draco:") inside spoken "text".
- NEVER attribute spoken dialogue to "Narrator", "", or "assistant". Attribute protagonist speech to "${
      playerCharacterProfile?.name || 'You'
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

Respond ONLY with valid JSON following this structure:
{
  "backgroundId": "registered_or_new_snake_case_location_id",
  "locationName": "Proper Location Display Name",
  "locationDescription": "Brief factual description of the location from story context",
  "sceneUpdate": {
    "transition": false,
    "location": "Current Physical Location Name",
    "previousLocation": "Previous location name only if transition is true",
    "locationId": "registered_or_new_snake_case_location_id",
    "sceneDescription": "Brief factual description of the current physical location",
    "reason": "scene_continuity"
  },
  "protagonistEmotion": "neutral",
  "protagonistExpression": "neutral",
  "characters": [
    {
      "characterId": "registered_or_new_snake_case_char_id",
      "characterName": "Proper Character Name",
      "emotion": "neutral",
      "expression": "neutral",
      "position": "left" | "center" | "right",
      "isSpeaking": true | false
    }
  ],
  "narrative": "Third-person narration ONLY (empty string \"\" if using segments or if none).",
  "dialogue": [
    {
      "speaker": "Character Display Name",
      "text": "Spoken words ONLY",
      "emotion": "Speaker internal emotional state",
      "expression": "Speaker available expression slug",
      "protagonistEmotion": "Optional protagonist internal emotional state for this beat",
      "protagonistExpression": "Optional protagonist emotional reaction expression slug for this beat",
      "narrative": "Optional narrative prose occurring immediately before this line (for interleaved narration between speakers)."
    }
  ],
  "choices": [
    { "text": "Choice 1 text", "promptHint": "Action hint" }
  ],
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
}`;

    const promptBreakdown = {
      systemChars: systemInstruction.length,
      gameBibleChars: gameBibleSection.length,
      storyBibleChars: storyBibleSection.length,
      playerProfileChars: playerProfileSection.length,
      characterProfilesChars: profilesSection.length,
      summaryChars: storySoFarSection.length,
      storyMemoryChars: storyMemorySection.length,
      historyChars: recentConvo.length,
      sceneChars: currentSceneDesc.length,
      playerActionChars: playerActionSection.length,
      aiDirectionChars: aiDirectionSection.length,
      totalPromptChars: systemInstruction.length + prompt.length,
    };
    const promptChars = promptBreakdown.totalPromptChars;
    const requestPrepDurationMs = Math.max(0, Date.now() - prepStartedAt);

    const candidateModels =
      requestedModel === 'gemini-3.1-flash-lite'
        ? ['gemini-3.1-flash-lite']
        : requestedModel === 'gemini-4-hydrogen'
        ? ['gemini-4-hydrogen']
        : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

    const startedAt = Date.now();
    const deadlineAt = startedAt + effectiveTotalTimeoutMs;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const mapGeminiError = (err: any) => {
      const rawErrMsg = String(err?.message || '');
      const statusCode = Number(err?.status || err?.code) || (err?.isTimeout ? 504 : 502);
      const failureCategory = err?.failureCategory || (err?.isTimeout ? 'response_timeout' : 'provider_error');
      const failureState = err?.failureState;
      let userMessage =
        'Gemini AI generation failed. The model was unable to generate narrative content for this scene.';

      if (err?.isTimeout) {
        userMessage = rawErrMsg || 'Gemini story generation timed out. Please try again.';
      } else if (
        statusCode === 403 ||
        statusCode === 400 ||
        rawErrMsg.includes('API_KEY_INVALID') ||
        rawErrMsg.includes('PERMISSION_DENIED')
      ) {
        userMessage =
          'Gemini API authentication error. Please verify your GEMINI_API_KEY in Settings > Secrets.';
      } else if (statusCode === 429 || rawErrMsg.includes('RESOURCE_EXHAUSTED')) {
        userMessage =
          'Gemini API rate limit or quota exceeded (HTTP 429). Please wait a moment or switch to Flash Lite / DeepSeek.';
      } else if (statusCode === 503 || rawErrMsg.includes('UNAVAILABLE')) {
        userMessage =
          'Gemini model is temporarily unavailable due to high demand (HTTP 503). Please retry or use Flash Lite.';
      } else if (rawErrMsg) {
        userMessage = `Gemini AI generation failed: ${rawErrMsg.slice(0, 220)}`;
      }
      return {
        statusCode: statusCode >= 400 && statusCode < 600 ? statusCode : 502,
        userMessage,
        failureCategory,
        failureState,
      };
    };

    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      // CRITICAL: Listen on response 'close', NOT req.on('close'), because req closes
      // immediately after express.json() reads the POST body (~2ms) while res is still open!
      let clientClosed = false;
      const upstreamAbortControllers = new Set<AbortController>();
      res.on('close', () => {
        if (!res.writableFinished) {
          clientClosed = true;
          for (const ctrl of upstreamAbortControllers) {
            ctrl.abort();
          }
        }
      });

      writeSseEvent(res, 'meta', {
        requestId,
        provider: 'gemini',
        model: candidateModels[0],
        startedAt,
        submittedAt: Date.now(),
        requestPrepDurationMs,
        streamingActive: true,
        timeoutLimitMs: effectiveTotalTimeoutMs,
        inactivityLimitMs: effectiveInactivityTimeoutMs,
        promptChars,
        promptBreakdown,
      });

      let lastError: any = null;
      let lastModelTried = candidateModels[0];
      let chunksReceived = 0;
      let thoughtChunksReceived = 0;
      let charsReceived = 0;
      let responseEstablishedMs: number | undefined;
      let timeToFirstChunkMs: number | undefined;
      const chunkGapsMs: number[] = [];

      for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
        const model = candidateModels[mIdx];
        lastModelTried = model;
        const hasFallbackModel = mIdx < candidateModels.length - 1;
        if (clientClosed || Date.now() >= deadlineAt) break;

        // Per-model first-token budget: if primary model stalls with 0 chunks (headers or first chunk)
        // and a faster fallback model (gemini-3.1-flash-lite) is available, fail over cleanly within ~15s!
        const defaultFirstTokenWaitMs = hasFallbackModel
          ? Math.min(15_000, Math.floor(effectiveInactivityTimeoutMs * 0.4))
          : effectiveInactivityTimeoutMs;
        const effectiveFirstTokenWaitMs = clampTimeoutMs(
          firstTokenTimeoutMs,
          defaultFirstTokenWaitMs,
          3_000,
          effectiveInactivityTimeoutMs
        );

        const modelAttemptStart = Date.now();
        const modelController = new AbortController();
        upstreamAbortControllers.add(modelController);
        let heartbeatHandle: ReturnType<typeof setInterval> | null = null;
        let modelChunks = 0;
        let modelThoughts = 0;
        let lastChunkAt: number | undefined;

        try {
          if (mIdx > 0) {
            writeSseEvent(res, 'meta', {
              requestId,
              provider: 'gemini',
              model,
              isModelFallback: true,
              statusNote: `${candidateModels[mIdx - 1]} unavailable or stalled with 0 chunks; failing over to ${model}`,
              streamingActive: true,
            });
          }

          writeSseEvent(res, 'progress', {
            model,
            phase: 'connecting',
            isHeartbeat: true,
            isFallbackTransition: mIdx > 0,
            chunksReceived,
            thoughtChunksReceived,
            charsReceived,
            elapsedMs: Date.now() - startedAt,
            streamingActive: true,
            statusNote:
              mIdx > 0
                ? `Falling back to ${model}...`
                : `Submitting streaming request to ${model}...`,
          });

          heartbeatHandle = setInterval(() => {
            if (!clientClosed) {
              writeSseEvent(res, 'progress', {
                model,
                phase: modelChunks > 0 ? 'streaming' : 'thinking',
                isHeartbeat: true,
                chunksReceived,
                thoughtChunksReceived,
                charsReceived,
                elapsedMs: Date.now() - startedAt,
                streamingActive: true,
              });
            }
          }, 4000);

          const modelConfig: Record<string, any> = {
            systemInstruction,
            responseMimeType: 'application/json',
            abortSignal: modelController.signal,
          };
          if (model === 'gemini-4-hydrogen') {
            modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const streamAsyncIterable = await withPromiseTimeout(
            ai.models.generateContentStream({
              model,
              contents: prompt,
              config: modelConfig,
            }),
            Math.min(effectiveFirstTokenWaitMs, Math.max(500, deadlineAt - Date.now())),
            () => {
              modelController.abort();
              const err: any = new Error(
                `No-first-token timeout: ${model} did not open a response stream within ${Math.round(
                  effectiveFirstTokenWaitMs / 1000
                )}s.`
              );
              err.isTimeout = true;
              err.failureCategory = 'connection_timeout';
              err.failureState = 'no_first_chunk';
              return err;
            }
          );

          responseEstablishedMs = Date.now() - modelAttemptStart;
          const iterator = streamAsyncIterable[Symbol.asyncIterator]();
          let fullText = '';

          while (true) {
            const anyChunkSoFar = modelChunks + modelThoughts > 0;
            const waitLimitMs = anyChunkSoFar
              ? effectiveInactivityTimeoutMs
              : effectiveFirstTokenWaitMs;
            const step = await nextIteratorChunkWithTimeout(
              iterator,
              waitLimitMs,
              deadlineAt,
              () => clientClosed,
              () => modelChunks + modelThoughts > 0
            );
            if (step.done) break;

            const now = Date.now();
            const { textDelta, thoughtDelta } = extractGeminiChunkParts(step.value);

            if (thoughtDelta) {
              if (timeToFirstChunkMs === undefined) {
                timeToFirstChunkMs = now - modelAttemptStart;
              }
              if (lastChunkAt !== undefined) {
                chunkGapsMs.push(now - lastChunkAt);
              }
              lastChunkAt = now;
              modelThoughts += 1;
              thoughtChunksReceived += 1;
              writeSseEvent(res, 'progress', {
                model,
                phase: 'thinking',
                isHeartbeat: false,
                chunksReceived,
                thoughtChunksReceived,
                charsReceived,
                responseEstablishedMs,
                timeToFirstChunkMs,
                elapsedMs: now - startedAt,
                streamingActive: true,
              });
            }

            if (textDelta) {
              if (timeToFirstChunkMs === undefined) {
                timeToFirstChunkMs = now - modelAttemptStart;
              }
              if (lastChunkAt !== undefined) {
                chunkGapsMs.push(now - lastChunkAt);
              }
              lastChunkAt = now;
              fullText += textDelta;
              modelChunks += 1;
              chunksReceived += 1;
              charsReceived = fullText.length;
              writeSseEvent(res, 'progress', {
                model,
                phase: 'streaming',
                isHeartbeat: false,
                chunksReceived,
                thoughtChunksReceived,
                charsReceived,
                responseEstablishedMs,
                timeToFirstChunkMs,
                elapsedMs: now - startedAt,
                streamingActive: true,
              });
            }
          }

          if (heartbeatHandle) {
            clearInterval(heartbeatHandle);
            heartbeatHandle = null;
          }
          upstreamAbortControllers.delete(modelController);

          if (clientClosed) {
            return res.end();
          }

          const parsed = parseJsonTurnResponse(fullText);
          if (parsed && hasValidTurnProse(parsed)) {
            const completedAt = Date.now();
            const chunkTimings = summarizeChunkGaps(chunkGapsMs);
            parsed._diagnostics = {
              requestId,
              bookId,
              provider: 'gemini',
              model,
              realApiCalled: true,
              apiStatus: 200,
              isMock: false,
              isFallback: mIdx > 0,
              isCached: false,
              providerResponsePreview: fullText.trim().slice(0, 100),
              timestamp: completedAt,
              startedAt,
              submittedAt: modelAttemptStart,
              completedAt,
              elapsedMs: completedAt - startedAt,
              totalGenerationDurationMs: completedAt - startedAt,
              requestPrepDurationMs,
              responseEstablishedMs,
              timeToFirstChunkMs,
              chunkTimings,
              timeoutLimitMs: effectiveTotalTimeoutMs,
              inactivityLimitMs: effectiveInactivityTimeoutMs,
              streamingActive: true,
              chunksReceived,
              thoughtChunksReceived,
              charsReceived,
              promptChars,
              promptBreakdown,
            };
            writeSseEvent(res, 'complete', {
              payload: parsed,
              chunksReceived,
              thoughtChunksReceived,
              charsReceived,
            });
            return res.end();
          }

          const parseErr: any = new Error(
            fullText.trim()
              ? 'Gemini stream completed, but output JSON/prose parsing failed.'
              : 'Gemini stream completed with empty response (0 output characters).'
          );
          parseErr.failureCategory = 'provider_error';
          parseErr.failureState = fullText.trim() ? 'parsing_failed' : 'no_first_chunk';
          throw parseErr;
        } catch (modelErr: any) {
          modelController.abort();
          upstreamAbortControllers.delete(modelController);
          if (heartbeatHandle) {
            clearInterval(heartbeatHandle);
            heartbeatHandle = null;
          }
          lastError = modelErr;
          const gotAnyChunk = modelChunks + modelThoughts > 0;
          if (!lastError.failureState) {
            lastError.failureState = gotAnyChunk ? 'stream_stalled' : 'no_first_chunk';
          }
          // Stop trying further fallback models only if client closed OR partial content already arrived mid-stream
          if (clientClosed || gotAnyChunk) {
            break;
          }
        }
      }

      if (clientClosed) {
        return res.end();
      }

      const mapped = mapGeminiError(lastError);
      const totalObservedChunks = chunksReceived + thoughtChunksReceived;
      const finalFailureState =
        mapped.failureState || (totalObservedChunks > 0 ? 'stream_stalled' : 'no_first_chunk');
      console.error(
        `[NovelCraft] Gemini streaming story generation failed (${finalFailureState}):`,
        mapped.userMessage
      );
      writeSseEvent(res, 'error', {
        error: mapped.userMessage,
        status: mapped.statusCode,
        model: lastModelTried,
        failureCategory: mapped.failureCategory,
        failureState: finalFailureState,
        realApiCalled: true,
        isMock: false,
        chunksReceived,
        thoughtChunksReceived,
        requestPrepDurationMs,
        responseEstablishedMs,
        timeToFirstChunkMs,
        chunkTimings: summarizeChunkGaps(chunkGapsMs),
        promptBreakdown,
      });
      return res.end();
    }

    // Controlled non-streaming path (stream: false — never pretends streaming was active)
    let lastError: any = null;
    for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
      const model = candidateModels[mIdx];
      const modelController = new AbortController();
      const attemptStartedAt = Date.now();
      try {
        const hasFallbackModel = mIdx < candidateModels.length - 1;
        const remainingMs = Math.max(1000, deadlineAt - Date.now());
        const waitMs = hasFallbackModel ? Math.min(20_000, remainingMs) : remainingMs;
        const modelConfig: Record<string, any> = {
          systemInstruction,
          responseMimeType: 'application/json',
          abortSignal: modelController.signal,
        };
        if (model === 'gemini-4-hydrogen') {
          modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }

        const response = await withPromiseTimeout(
          ai.models.generateContent({
            model,
            contents: prompt,
            config: modelConfig,
          }),
          waitMs,
          () => {
            modelController.abort();
            const tErr: any = new Error(
              `Non-streaming Gemini request timed out on ${model} after ${Math.round(
                waitMs / 1000
              )}s.`
            );
            tErr.isTimeout = true;
            tErr.failureCategory = 'response_timeout';
            tErr.failureState = 'no_first_chunk';
            return tErr;
          }
        );

        const responseEstablishedMs = Date.now() - attemptStartedAt;
        const responseText = response.text?.trim() || '{}';
        const parsed = parseJsonTurnResponse(responseText);

        if (parsed && hasValidTurnProse(parsed)) {
          const completedAt = Date.now();
          parsed._diagnostics = {
            requestId,
            bookId,
            provider: 'gemini',
            model,
            realApiCalled: true,
            apiStatus: 200,
            isMock: false,
            isFallback: true,
            isCached: false,
            providerResponsePreview: responseText.slice(0, 100),
            timestamp: completedAt,
            startedAt,
            submittedAt: attemptStartedAt,
            completedAt,
            elapsedMs: completedAt - startedAt,
            totalGenerationDurationMs: completedAt - startedAt,
            requestPrepDurationMs,
            responseEstablishedMs,
            timeoutLimitMs: effectiveTotalTimeoutMs,
            inactivityLimitMs: effectiveInactivityTimeoutMs,
            streamingActive: false,
            chunksReceived: 0,
            charsReceived: responseText.length,
            promptChars,
            promptBreakdown,
          };
          return res.json(parsed);
        }

        const parseErr: any = new Error(
          'Gemini non-streaming response returned unreadable JSON or empty prose.'
        );
        parseErr.failureCategory = 'provider_error';
        parseErr.failureState = 'parsing_failed';
        lastError = parseErr;
      } catch (modelErr: any) {
        modelController.abort();
        lastError = modelErr;
        if (modelErr?.failureState === 'parsing_failed') break;
      }
    }

    const mapped = mapGeminiError(lastError);
    console.error('[NovelCraft] Gemini non-streaming story generation failed:', mapped.userMessage);
    return res.status(mapped.statusCode).json({
      error: mapped.userMessage,
      failureCategory: mapped.failureCategory,
      failureState: mapped.failureState || 'no_first_chunk',
      realApiCalled: true,
      isMock: false,
      promptBreakdown,
    });
  });

  // DeepSeek proxy endpoint with SSE streaming, Thinking Mode, layered timeouts, and extended token limits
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
        stream = false,
        requestTimeoutMs,
        inactivityTimeoutMs,
        bookId = 'active_book',
        requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        playerActionId,
        isRetry = false,
      } = req.body;

      const effectiveApiKey =
        apiKey && typeof apiKey === 'string' && apiKey.trim()
          ? apiKey.trim()
          : process.env.DEEPSEEK_API_KEY;

      if (!effectiveApiKey) {
        return res.status(400).json({
          error:
            'DeepSeek API Key is missing. Please configure your DeepSeek API Key in AI Settings (⚙️ icon) or switch to Gemini Flash (Built-in).',
          realApiCalled: false,
          isMock: false,
          failureCategory: 'provider_error',
          failureState: 'not_submitted',
        });
      }

      const effectiveTotalTimeoutMs = clampTimeoutMs(requestTimeoutMs, 180_000, 30_000, 360_000);
      const effectiveInactivityTimeoutMs = clampTimeoutMs(
        inactivityTimeoutMs,
        60_000,
        20_000,
        180_000
      );
      const effectiveConnectTimeoutMs = Math.min(30_000, effectiveTotalTimeoutMs);
      const startedAt = Date.now();
      const deadlineAt = startedAt + effectiveTotalTimeoutMs;

      const promptChars = Array.isArray(messages)
        ? messages.reduce((sum: number, m: any) => sum + String(m?.content || '').length, 0)
        : 0;

      const targetUrl = `${baseURL || 'https://api.deepseek.com'}/v1/chat/completions`;
      const isThinking = Boolean(thinkingMode || model === 'deepseek-reasoner');
      const targetModel =
        isThinking && (!model || model === 'deepseek-chat')
          ? 'deepseek-reasoner'
          : model || 'deepseek-chat';

      const requestPayload: any = {
        model: targetModel,
        messages,
        max_tokens: Math.max(maxTokens, 4096),
        stream: Boolean(stream),
      };

      if (isThinking) {
        requestPayload.thinking = { type: 'enabled' };
        if (reasoningEffort) {
          requestPayload.reasoning_effort = reasoningEffort;
        }
      } else {
        requestPayload.thinking = { type: 'disabled' };
        requestPayload.temperature = 0.75;
      }

      const formatDeepSeekError = async (dsRes: globalThis.Response) => {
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

        let userFriendly = `DeepSeek API returned HTTP ${dsRes.status}: ${parsedMessage}`;
        const isInsufficient =
          dsRes.status === 402 || parsedMessage.toLowerCase().includes('insufficient balance');

        if (isInsufficient) {
          userFriendly = `DeepSeek Account Balance Depleted (HTTP 402): Your DeepSeek account has ran out of credits (${parsedMessage}). You can top up your balance at platform.deepseek.com or switch to the built-in Gemini Flash engine with 1-click.`;
        } else if (dsRes.status === 401) {
          userFriendly =
            'DeepSeek Authentication Failed (HTTP 401): Invalid or expired API Key. Please verify your key in AI Settings or switch to Gemini.';
        } else if (dsRes.status === 429) {
          userFriendly =
            'DeepSeek Rate Limit Exceeded (HTTP 429): Rate limit reached. Please wait a moment or switch to Gemini.';
        }
        return { userFriendly, parsedMessage, isInsufficient };
      };

      const parseDeepSeekAssembledContent = (
        rawContent: string,
        reasoningContent: string,
        finishReason: any,
        modelUsed: string,
        status: number,
        extras: {
          streamingActive: boolean;
          chunksReceived?: number;
          thoughtChunksReceived?: number;
          charsReceived?: number;
          requestPrepDurationMs?: number;
          submittedAt?: number;
          responseEstablishedMs?: number;
          timeToFirstChunkMs?: number;
          chunkTimings?: any;
          providerResponseId?: string;
        }
      ) => {
        const content = (rawContent || '').replace(/<think[\s\S]*?>[\s\S]*?<\/think>/gi, '').trim();
        if (!content) {
          return {
            errorStatus: 502,
            errorPayload: {
              error: 'DeepSeek API returned an empty response with no narrative or dialogue content.',
              emptyResponse: true,
              failureCategory: 'provider_error',
              failureState: 'parsing_failed',
            },
          };
        }

        const fenceMatch = content.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
        const unwrappedContent = fenceMatch && fenceMatch[1] ? fenceMatch[1].trim() : content;
        const looksLikeJson =
          unwrappedContent.startsWith('{') ||
          unwrappedContent.startsWith('[') ||
          content.startsWith('```json');

        let parsed: any;
        try {
          parsed = JSON.parse(unwrappedContent);
        } catch {
          const jsonMatch = unwrappedContent.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            try {
              parsed = JSON.parse(jsonMatch[0]);
            } catch {
              if (looksLikeJson) {
                return {
                  errorStatus: 502,
                  errorPayload: {
                    error: 'DeepSeek returned malformed or truncated JSON. Please try again.',
                    malformedJson: true,
                    failureCategory: 'provider_error',
                    failureState: 'parsing_failed',
                  },
                };
              }
              parsed = { dialogue: content, speaker: 'Narrator', rawContent: content };
            }
          } else if (looksLikeJson) {
            return {
              errorStatus: 502,
              errorPayload: {
                error: 'DeepSeek returned incomplete or malformed JSON. Please try again.',
                malformedJson: true,
                failureCategory: 'provider_error',
                failureState: 'parsing_failed',
              },
            };
          } else {
            parsed = { dialogue: content, speaker: 'Narrator', rawContent: content };
          }
        }

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return {
            errorStatus: 502,
            errorPayload: {
              error: 'DeepSeek response was not a valid story turn object.',
              malformedJson: true,
              failureCategory: 'provider_error',
              failureState: 'parsing_failed',
            },
          };
        }

        const completedAt = Date.now();
        parsed.finishReason = finishReason;
        parsed.modelUsed = modelUsed || targetModel;
        parsed.hasReasoning = Boolean(reasoningContent && reasoningContent.length > 0);
        parsed.reasoningLength = reasoningContent.length;
        parsed._diagnostics = {
          requestId,
          ...(typeof playerActionId === 'string' && playerActionId ? { playerActionId } : {}),
          ...(extras.providerResponseId ? { providerResponseId: extras.providerResponseId } : {}),
          isRetry: Boolean(isRetry),
          bookId,
          provider: 'deepseek',
          model: modelUsed || targetModel,
          realApiCalled: true,
          apiStatus: status,
          isMock: false,
          isFallback: !extras.streamingActive,
          isCached: false,
          messagesSentCount: Array.isArray(messages) ? messages.length : 0,
          providerResponsePreview: content.slice(0, 100),
          rawResponsePreview: content.slice(0, 450),
          timestamp: completedAt,
          startedAt,
          submittedAt: extras.submittedAt,
          completedAt,
          elapsedMs: completedAt - startedAt,
          totalGenerationDurationMs: completedAt - startedAt,
          requestPrepDurationMs: extras.requestPrepDurationMs,
          responseEstablishedMs: extras.responseEstablishedMs,
          timeToFirstChunkMs: extras.timeToFirstChunkMs,
          chunkTimings: extras.chunkTimings,
          timeoutLimitMs: effectiveTotalTimeoutMs,
          inactivityLimitMs: effectiveInactivityTimeoutMs,
          streamingActive: extras.streamingActive,
          chunksReceived: extras.chunksReceived,
          thoughtChunksReceived: extras.thoughtChunksReceived,
          charsReceived: extras.charsReceived,
          promptChars,
        };
        return { parsed };
      };

      console.log(
        `[NovelCraft] Calling DeepSeek at ${targetUrl} (model: ${targetModel}, thinking: ${
          isThinking ? `enabled [${reasoningEffort}]` : 'disabled'
        }, stream: ${Boolean(stream)}, timeoutMs: ${effectiveTotalTimeoutMs}, promptChars: ${promptChars})`
      );

      const requestPrepDurationMs = Date.now() - startedAt;

      if (stream) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        let clientClosed = false;
        const upstreamController = new AbortController();
        res.on('close', () => {
          if (!res.writableFinished) {
            clientClosed = true;
            upstreamController.abort();
          }
        });

        const submittedAt = Date.now();
        writeSseEvent(res, 'meta', {
          requestId,
          provider: 'deepseek',
          model: targetModel,
          startedAt,
          submittedAt,
          requestPrepDurationMs,
          streamingActive: true,
          timeoutLimitMs: effectiveTotalTimeoutMs,
          inactivityLimitMs: effectiveInactivityTimeoutMs,
          promptChars,
        });

        let heartbeatHandle: ReturnType<typeof setInterval> | null = setInterval(() => {
          if (!clientClosed) {
            writeSseEvent(res, 'progress', {
              model: targetModel,
              phase: chunksReceived > 0 ? 'streaming' : 'connecting',
              isHeartbeat: true,
              chunksReceived,
              thoughtChunksReceived,
              charsReceived: assembledContent.length + assembledReasoning.length,
              elapsedMs: Date.now() - startedAt,
              streamingActive: true,
            });
          }
        }, 4000);

        let chunksReceived = 0;
        let thoughtChunksReceived = 0;
        let assembledContent = '';
        let assembledReasoning = '';

        // Connection phase timeout until DeepSeek response headers arrive
        const connectTimer = setTimeout(() => upstreamController.abort(), effectiveConnectTimeoutMs);
        let dsRes: globalThis.Response;
        try {
          dsRes = await fetch(targetUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${effectiveApiKey}`,
            },
            body: JSON.stringify(requestPayload),
            signal: upstreamController.signal,
          });
        } catch (connErr: any) {
          clearTimeout(connectTimer);
          if (heartbeatHandle) clearInterval(heartbeatHandle);
          if (clientClosed) return res.end();
          const isTimeout = connErr?.name === 'AbortError';
          writeSseEvent(res, 'error', {
            error: isTimeout
              ? `Timed out waiting ${Math.round(effectiveConnectTimeoutMs / 1000)}s to connect to DeepSeek API.`
              : connErr?.message || 'Unable to connect to DeepSeek API.',
            status: isTimeout ? 504 : 502,
            failureCategory: isTimeout ? 'connection_timeout' : 'network_error',
            failureState: 'no_first_chunk',
            requestPrepDurationMs,
            realApiCalled: true,
          });
          return res.end();
        }
        clearTimeout(connectTimer);
        const responseEstablishedMs = Date.now() - submittedAt;

        if (!dsRes.ok) {
          if (heartbeatHandle) clearInterval(heartbeatHandle);
          const { userFriendly, isInsufficient } = await formatDeepSeekError(dsRes);
          writeSseEvent(res, 'error', {
            error: userFriendly,
            status: dsRes.status,
            isInsufficientBalance: isInsufficient,
            failureCategory: 'provider_error',
            failureState: 'no_first_chunk',
            requestPrepDurationMs,
            responseEstablishedMs,
            realApiCalled: true,
          });
          return res.end();
        }

        if (!dsRes.body) {
          if (heartbeatHandle) clearInterval(heartbeatHandle);
          writeSseEvent(res, 'error', {
            error: 'DeepSeek streaming response did not include a readable body.',
            status: 502,
            failureCategory: 'provider_error',
            failureState: 'no_first_chunk',
            requestPrepDurationMs,
            responseEstablishedMs,
            realApiCalled: true,
          });
          return res.end();
        }

        const reader = dsRes.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';
        let finishReason: any = null;
        let modelUsed = targetModel;
        let providerResponseId: string | undefined;
        let lastProgressEmit = 0;
        let timeToFirstChunkMs: number | undefined;
        let lastChunkAt: number | undefined;
        const chunkGapsMs: number[] = [];

        try {
          while (true) {
            const { value, done } = await readStreamChunkWithTimeout(
              reader,
              effectiveInactivityTimeoutMs,
              deadlineAt,
              () => clientClosed,
              () => chunksReceived + thoughtChunksReceived > 0
            );
            if (done) break;
            sseBuffer += decoder.decode(value, { stream: true });

            const lines = sseBuffer.split(/\r?\n/);
            sseBuffer = lines.pop() || '';

            let receivedThinkingDelta = false;
            let receivedContentDelta = false;

            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line || !line.startsWith('data:')) continue;
              const payloadStr = line.slice(5).trim();
              if (payloadStr === '[DONE]') continue;
              let chunkJson: any;
              try {
                chunkJson = JSON.parse(payloadStr);
              } catch {
                continue;
              }
              if (!providerResponseId && typeof chunkJson?.id === 'string' && chunkJson.id) {
                providerResponseId = chunkJson.id;
              }
              if (chunkJson?.model) modelUsed = chunkJson.model;
              const choice = chunkJson?.choices?.[0];
              if (choice?.finish_reason) finishReason = choice.finish_reason;
              const delta = choice?.delta || {};
              const nowChunk = Date.now();
              if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
                assembledReasoning += delta.reasoning_content;
                receivedThinkingDelta = true;
                thoughtChunksReceived += 1;
                if (timeToFirstChunkMs === undefined) timeToFirstChunkMs = nowChunk - submittedAt;
                if (lastChunkAt !== undefined) chunkGapsMs.push(nowChunk - lastChunkAt);
                lastChunkAt = nowChunk;
              }
              if (typeof delta.content === 'string' && delta.content) {
                assembledContent += delta.content;
                receivedContentDelta = true;
                chunksReceived += 1;
                if (timeToFirstChunkMs === undefined) timeToFirstChunkMs = nowChunk - submittedAt;
                if (lastChunkAt !== undefined) chunkGapsMs.push(nowChunk - lastChunkAt);
                lastChunkAt = nowChunk;
              }
            }

            const now = Date.now();
            if ((receivedThinkingDelta || receivedContentDelta) && now - lastProgressEmit >= 250) {
              lastProgressEmit = now;
              writeSseEvent(res, 'progress', {
                model: modelUsed,
                phase: receivedContentDelta ? 'streaming' : 'thinking',
                isHeartbeat: false,
                chunksReceived,
                thoughtChunksReceived,
                charsReceived: assembledContent.length + assembledReasoning.length,
                responseEstablishedMs,
                timeToFirstChunkMs,
                elapsedMs: now - startedAt,
                streamingActive: true,
              });
            }
          }
        } catch (streamErr: any) {
          if (heartbeatHandle) clearInterval(heartbeatHandle);
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          if (clientClosed) return res.end();
          const isTimeout = Boolean(streamErr?.isTimeout || streamErr?.name === 'AbortError');
          const totalGot = chunksReceived + thoughtChunksReceived;
          writeSseEvent(res, 'error', {
            error:
              streamErr?.message ||
              (isTimeout
                ? 'DeepSeek story stream timed out. Please try again.'
                : 'DeepSeek stream disconnected unexpectedly.'),
            status: isTimeout ? 504 : 502,
            failureCategory: isTimeout ? 'response_timeout' : 'network_error',
            failureState: streamErr?.failureState || (totalGot > 0 ? 'stream_stalled' : 'no_first_chunk'),
            chunksReceived,
            thoughtChunksReceived,
            requestPrepDurationMs,
            responseEstablishedMs,
            timeToFirstChunkMs,
            chunkTimings: summarizeChunkGaps(chunkGapsMs),
            realApiCalled: true,
          });
          return res.end();
        }

        if (heartbeatHandle) clearInterval(heartbeatHandle);
        if (clientClosed) return res.end();

        const chunkTimings = summarizeChunkGaps(chunkGapsMs);
        const result = parseDeepSeekAssembledContent(
          assembledContent,
          assembledReasoning,
          finishReason,
          modelUsed,
          dsRes.status,
          {
            streamingActive: true,
            chunksReceived,
            thoughtChunksReceived,
            charsReceived: assembledContent.length,
            requestPrepDurationMs,
            submittedAt,
            responseEstablishedMs,
            timeToFirstChunkMs,
            chunkTimings,
            providerResponseId,
          }
        );

        if ('errorPayload' in result) {
          writeSseEvent(res, 'error', {
            ...result.errorPayload,
            status: result.errorStatus,
            chunksReceived,
            thoughtChunksReceived,
            requestPrepDurationMs,
            responseEstablishedMs,
            timeToFirstChunkMs,
            chunkTimings,
            realApiCalled: true,
          });
          return res.end();
        }

        writeSseEvent(res, 'complete', {
          payload: result.parsed,
          providerResponseId,
          chunksReceived,
          thoughtChunksReceived,
          charsReceived: assembledContent.length,
        });
        return res.end();
      }

      // Non-streaming JSON mode (configurable timeout)
      const submittedAt = Date.now();
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), effectiveTotalTimeoutMs);
      let dsRes: globalThis.Response;
      try {
        dsRes = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${effectiveApiKey}`,
          },
          body: JSON.stringify(requestPayload),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutHandle);
      }
      const responseEstablishedMs = Date.now() - submittedAt;

      if (!dsRes.ok) {
        const { userFriendly, parsedMessage, isInsufficient } = await formatDeepSeekError(dsRes);
        console.warn(`[NovelCraft] DeepSeek API returned status ${dsRes.status}: ${parsedMessage}`);
        return res.status(dsRes.status).json({
          error: userFriendly,
          rawError: parsedMessage,
          isInsufficientBalance: isInsufficient,
          failureCategory: 'provider_error',
          failureState: 'no_first_chunk',
          realApiCalled: true,
          apiStatus: dsRes.status,
          isMock: false,
        });
      }

      const data: any = await dsRes.json();
      const choice = data.choices?.[0];
      const message = choice?.message;
      const result = parseDeepSeekAssembledContent(
        typeof message?.content === 'string' ? message.content : '',
        message?.reasoning_content || '',
        choice?.finish_reason,
        data.model || targetModel,
        dsRes.status,
        {
          streamingActive: false,
          chunksReceived: 0,
          thoughtChunksReceived: 0,
          requestPrepDurationMs,
          submittedAt,
          responseEstablishedMs,
          providerResponseId: typeof data?.id === 'string' && data.id ? data.id : undefined,
        }
      );

      if ('errorPayload' in result) {
        return res.status(result.errorStatus ?? 502).json(result.errorPayload);
      }

      return res.json(result.parsed);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        console.warn('[NovelCraft] DeepSeek upstream request timed out.');
        return res.status(504).json({
          error: 'DeepSeek API request timed out. Please try again.',
          failureCategory: 'response_timeout',
        });
      }
      console.error('[NovelCraft] DeepSeek proxy exception:', err);
      return res.status(500).json({
        error: err.message || 'DeepSeek proxy failed',
        failureCategory: 'provider_error',
      });
    }
  });

  // Conservative AI-Assisted Historical Story Memory Batch Extraction (Gemini)
  app.post('/api/story/memory-backfill', async (req: Request, res: Response) => {
    const { systemPrompt, userPrompt, timeoutMs = 45_000 } = req.body || {};
    if (!userPrompt || typeof userPrompt !== 'string' || !userPrompt.trim()) {
      return res.status(400).json({ error: 'userPrompt is required for memory backfill extraction.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error: 'Gemini API key is not configured on the server (GEMINI_API_KEY is missing).',
        unavailable: true,
      });
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const effectiveTimeoutMs = clampTimeoutMs(timeoutMs, 45_000, 10_000, 90_000);
      const result = await withPromiseTimeout(
        ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          config: {
            ...(typeof systemPrompt === 'string' && systemPrompt.trim()
              ? { systemInstruction: systemPrompt }
              : {}),
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        effectiveTimeoutMs,
        () => new Error('Memory backfill request timed out.')
      );

      const rawText = result?.text || '{}';
      const parsed = parseJsonTurnResponse(rawText);
      if (!parsed || typeof parsed !== 'object') {
        return res.status(502).json({ error: 'Gemini returned non-JSON memory backfill output.' });
      }
      return res.json({ parsed });
    } catch (err: any) {
      console.warn('[NovelCraft] Memory backfill extraction error:', err?.message || err);
      return res.status(err?.status || 502).json({
        error: err?.message || 'Memory backfill extraction failed.',
      });
    }
  });

  // Optional External Canon Reference Lookup via Gemini + Google Search Grounding
  app.post('/api/canon/lookup', async (req: Request, res: Response) => {
    const {
      query,
      universeName = 'Harry Potter',
      preferredSources = ['Official Wizarding World (harrypotter.com)', 'The Harry Potter Lexicon (hp-lexicon.org)'],
      timeoutMs = 30_000,
    } = req.body || {};

    if (!query || typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({ error: 'A query string is required for canon lookup.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error: 'External canon lookup is unavailable because GEMINI_API_KEY is not configured on the server.',
        unavailable: true,
      });
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = `You are a strict fictional-universe canon archivist for "${String(universeName).slice(0, 120)}".
Prefer authoritative primary sources (${Array.isArray(preferredSources) ? preferredSources.join(', ') : 'official canon sources'}).
CRITICAL ACCURACY RULES:
1. Extract ONLY verifiable canonical facts supported by search results.
2. NEVER treat fan theories, fanfiction tropes, headcanons, or unconfirmed rumors as established canon.
3. If an attribute is unverified or disputed across sources, omit it or place a note inside "uncertainNotes" and set "isCertain": false.
4. Return a valid JSON object ONLY matching:
{
  "canonicalName": "Official name",
  "category": "character"|"house"|"family"|"location"|"object_spell"|"historical_event"|"timeline",
  "summary": "1-3 sentence strictly factual canonical summary",
  "attributes": { "key": "value" },
  "isCertain": true|false,
  "uncertainNotes": "Optional note if any part is disputed or unverified"
}`;

      const effectiveTimeoutMs = clampTimeoutMs(timeoutMs, 30_000, 10_000, 60_000);
      const result = await withPromiseTimeout(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Look up authoritative canon facts for "${query.trim()}" in the "${universeName}" universe. Exclude fan theories and unverified speculation.`,
          config: {
            systemInstruction,
            tools: [{ googleSearch: {} }],
          },
        }),
        effectiveTimeoutMs,
        () => new Error('External canon lookup timed out.')
      );

      const rawText = result?.text || '{}';
      const parsed = parseJsonTurnResponse(rawText) || {};
      const chunks = result?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const sources = chunks
        .map((ch: any) => ch?.web)
        .filter((w: any) => w?.uri)
        .map((w: any) => {
          const uri = String(w.uri);
          const lowerUri = uri.toLowerCase();
          const isAuthoritative =
            lowerUri.includes('harrypotter.com') ||
            lowerUri.includes('wizardingworld.com') ||
            lowerUri.includes('hp-lexicon.org') ||
            lowerUri.includes('bloomsbury.com') ||
            lowerUri.includes('jkrowling.com');
          const isCommunityForum =
            lowerUri.includes('reddit.com') ||
            lowerUri.includes('tumblr.com') ||
            lowerUri.includes('archiveofourown') ||
            lowerUri.includes('fanfiction.net') ||
            lowerUri.includes('quora.com');
          return {
            title: String(w.title || uri),
            url: uri,
            sourceType: lowerUri.includes('wizardingworld') || lowerUri.includes('harrypotter.com')
              ? 'wizarding_world'
              : lowerUri.includes('hp-lexicon')
              ? 'hp_lexicon'
              : 'web_search',
            reliability: isCommunityForum
              ? 'community_uncertain'
              : isAuthoritative
              ? 'authoritative'
              : 'secondary',
            retrievedAt: Date.now(),
          };
        });

      return res.json({
        canonicalName: parsed.canonicalName || query.trim(),
        category: parsed.category || 'character',
        summary: parsed.summary || '',
        attributes: parsed.attributes && typeof parsed.attributes === 'object' ? parsed.attributes : {},
        isCertain: Boolean(parsed.isCertain !== false && sources.some((s: any) => s.reliability !== 'community_uncertain')),
        uncertainNotes: parsed.uncertainNotes || '',
        sourceReferences: sources,
      });
    } catch (err: any) {
      console.warn('[NovelCraft] Canon lookup error:', err?.message || err);
      return res.status(err?.status || 502).json({
        error: err?.message || 'External canon lookup failed.',
      });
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
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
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

      const allowedModels = new Set(['s2-pro', 's2.1-pro-free', 'drama-3']);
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
