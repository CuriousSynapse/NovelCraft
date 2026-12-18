import express, { type Request, type Response } from 'express';
import http from 'http';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  buildInteractionPromptSection,
  buildInteractionRedetectPrompt,
} from './src/services/interactionPromptBuilder.ts';
import {
  EXPRESSIVE_VOICE_AND_VOCAL_CUES_RULES,
  NATURAL_DIALOGUE_CRAFT_RULES,
  buildActiveAiDirectionSystemBlock,
  buildSharedNarrativeStyleInstruction,
} from './src/services/dialogueStyleService.ts';
import { CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK } from './src/services/canonFactsAuthority.ts';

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

interface ParsedGeminiError {
  statusCode: number;
  apiStatus?: string;
  errorCode:
    | 'PREPAYMENT_CREDITS_DEPLETED'
    | 'QUOTA_EXCEEDED'
    | 'AUTH_ERROR'
    | 'MODEL_NOT_FOUND'
    | 'SERVICE_UNAVAILABLE'
    | 'TIMEOUT'
    | 'PROVIDER_ERROR';
  userMessage: string;
  rawInnerMessage: string;
  isInsufficientBalance: boolean;
  isTerminalAuthOrBilling: boolean;
  failureCategory: 'response_timeout' | 'connection_timeout' | 'provider_error';
  failureState?: string;
}

function parseGeminiApiError(err: any, featureLabel = 'Gemini AI request'): ParsedGeminiError {
  const rawErrMsg = String(err?.message || err || '').trim();
  let parsedCode = Number(err?.status || err?.code || 0) || 0;
  let apiStatus = typeof err?.status === 'string' ? err.status : '';
  let innerMsg = rawErrMsg;

  const jsonStart = rawErrMsg.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawErrMsg.slice(jsonStart));
      const errObj = parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
      if (typeof errObj?.code === 'number' && !parsedCode) {
        parsedCode = errObj.code;
      } else if (typeof errObj?.code === 'number' && errObj.code >= 400) {
        parsedCode = errObj.code;
      }
      if (typeof errObj?.status === 'string' && errObj.status) {
        apiStatus = errObj.status;
      }
      if (typeof errObj?.message === 'string' && errObj.message.trim()) {
        innerMsg = errObj.message.trim();
      }
    } catch {
      // Keep rawErrMsg when not JSON
    }
  }

  const lowerMsg = `${innerMsg} ${rawErrMsg}`.toLowerCase();
  const failureCategory =
    err?.failureCategory || (err?.isTimeout ? 'response_timeout' : 'provider_error');
  const failureState = err?.failureState;

  if (err?.isTimeout) {
    return {
      statusCode: 504,
      apiStatus,
      errorCode: 'TIMEOUT',
      userMessage: innerMsg || `${featureLabel} timed out. Please try again.`,
      rawInnerMessage: innerMsg,
      isInsufficientBalance: false,
      isTerminalAuthOrBilling: false,
      failureCategory,
      failureState,
    };
  }

  if (
    parsedCode === 402 ||
    lowerMsg.includes('prepayment credits are depleted') ||
    lowerMsg.includes('credits are depleted') ||
    lowerMsg.includes('billing#prepay')
  ) {
    return {
      statusCode: 402,
      apiStatus: apiStatus || 'RESOURCE_EXHAUSTED',
      errorCode: 'PREPAYMENT_CREDITS_DEPLETED',
      userMessage:
        'Gemini API prepayment credits are depleted (HTTP 402). Manage your project billing at https://ai.studio/projects or select a billing-enabled GEMINI_API_KEY in Settings > Secrets.',
      rawInnerMessage: innerMsg,
      isInsufficientBalance: true,
      isTerminalAuthOrBilling: true,
      failureCategory: 'provider_error',
      failureState,
    };
  }

  if (
    parsedCode === 401 ||
    parsedCode === 403 ||
    (parsedCode === 400 && (lowerMsg.includes('api key') || lowerMsg.includes('api_key'))) ||
    rawErrMsg.includes('API_KEY_INVALID') ||
    rawErrMsg.includes('PERMISSION_DENIED') ||
    apiStatus === 'PERMISSION_DENIED'
  ) {
    return {
      statusCode: parsedCode === 400 ? 400 : 403,
      apiStatus: apiStatus || 'PERMISSION_DENIED',
      errorCode: 'AUTH_ERROR',
      userMessage:
        'Gemini API authentication error. Please verify your GEMINI_API_KEY in Settings > Secrets.',
      rawInnerMessage: innerMsg,
      isInsufficientBalance: false,
      isTerminalAuthOrBilling: true,
      failureCategory: 'provider_error',
      failureState,
    };
  }

  if (parsedCode === 429 || apiStatus === 'RESOURCE_EXHAUSTED' || lowerMsg.includes('quota')) {
    return {
      statusCode: 429,
      apiStatus: apiStatus || 'RESOURCE_EXHAUSTED',
      errorCode: 'QUOTA_EXCEEDED',
      userMessage:
        'Gemini API rate limit or quota exceeded (HTTP 429). Please wait a moment, verify billing/quota in Settings > Secrets, or switch to Flash Lite / DeepSeek.',
      rawInnerMessage: innerMsg,
      isInsufficientBalance: false,
      isTerminalAuthOrBilling: false,
      failureCategory: 'provider_error',
      failureState,
    };
  }

  if (parsedCode === 404 || apiStatus === 'NOT_FOUND') {
    return {
      statusCode: 404,
      apiStatus: apiStatus || 'NOT_FOUND',
      errorCode: 'MODEL_NOT_FOUND',
      userMessage: `Requested Gemini model was not found or is unsupported (${innerMsg.slice(0, 140)}).`,
      rawInnerMessage: innerMsg,
      isInsufficientBalance: false,
      isTerminalAuthOrBilling: false,
      failureCategory: 'provider_error',
      failureState,
    };
  }

  if (parsedCode === 503 || apiStatus === 'UNAVAILABLE' || rawErrMsg.includes('UNAVAILABLE')) {
    return {
      statusCode: 503,
      apiStatus: apiStatus || 'UNAVAILABLE',
      errorCode: 'SERVICE_UNAVAILABLE',
      userMessage:
        'Gemini model is temporarily unavailable due to high demand (HTTP 503). Please retry or use Flash Lite.',
      rawInnerMessage: innerMsg,
      isInsufficientBalance: false,
      isTerminalAuthOrBilling: false,
      failureCategory: 'provider_error',
      failureState,
    };
  }

  return {
    statusCode: parsedCode >= 400 && parsedCode < 600 ? parsedCode : 502,
    apiStatus,
    errorCode: 'PROVIDER_ERROR',
    userMessage: innerMsg
      ? `${featureLabel} failed: ${innerMsg.slice(0, 220)}`
      : `${featureLabel} failed. Please try again.`,
    rawInnerMessage: innerMsg,
    isInsufficientBalance: false,
    isTerminalAuthOrBilling: false,
    failureCategory,
    failureState,
  };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const getArgValue = (flag: string): string | undefined => {
    const idx = process.argv.indexOf(flag);
    if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('-')) {
      return process.argv[idx + 1];
    }
    const eq = process.argv.find((arg) => arg.startsWith(`${flag}=`));
    return eq ? eq.slice(flag.length + 1) : undefined;
  };
  const isProd =
    process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start';
  const cliPort = getArgValue('--port') || getArgValue('-p');
  const cliHost = getArgValue('--host');
  const envPort = process.env.PORT;
  // In dev inside Cloud Run/AI Studio, PORT=8080 may be inherited from nginx; dev must listen on 3000.
  const rawPort = cliPort || (!isProd && envPort === '8080' ? '3000' : envPort) || '3000';
  const PORT = parseInt(rawPort, 10) || 3000;
  const HOST = cliHost && cliHost !== 'true' ? cliHost : '0.0.0.0';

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
        if (
          parseGeminiApiError(err, 'Gemini diagnostic').isTerminalAuthOrBilling ||
          (chunksReceived + thoughtChunksReceived > 0 && lastFailureState === 'stream_stalled')
        ) {
          break;
        }
      }
    }

    const mappedDiag = parseGeminiApiError(lastError, 'Gemini diagnostic');
    return res.status(mappedDiag.statusCode).json({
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
      failureCategory: mappedDiag.failureCategory,
      isInsufficientBalance: mappedDiag.isInsufficientBalance,
      errorCode: mappedDiag.errorCode,
      error: mappedDiag.userMessage,
    });
  });

  // AI Story Generation endpoint (Gemini with streaming SSE, first-token guard, fallback, and buffered mode)
  app.post('/api/story/generate', async (req: Request, res: Response) => {
    const prepStartedAt = Date.now();
    const {
      registeredBackgrounds,
      registeredCharacters,
      currentScene,
      manualLocationOverride,
      history,
      playerAction,
      playerActionKind,
      continuationDirective,
      activeConversationPrompt,
      playerAuthorityPrompt,
      locationTransitionTarget,
      locationTransitionPrompt,
      aiDirectionText,
      aiDirectionCoreText,
      aiDirectionDynamicText,
      storyPremise,
      storyBibleText,
      characterProfiles,
      storySoFarSummary,
      continuityRules,
      storyMemoryPrompt,
      worldMapPrompt,
      dialogueSuggestionPrompt,
      continuityCorrectionFeedback,
      repetitionCorrectionFeedback,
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
      registeredInteractions = [],
      activeInteraction = null,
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

    // Format strict asset registry constraints grouped by Category -> Physical Location -> Visual Variants
    const backgroundsList = (() => {
      if (!Array.isArray(registeredBackgrounds) || registeredBackgrounds.length === 0) {
        return 'none registered yet';
      }
      const grouped = new Map<
        string,
        { category: string; physicalLocation: string; variants: string[]; desc?: string; aliases: Set<string> }
      >();
      for (const bg of registeredBackgrounds) {
        const phys = String(bg.physicalLocation || bg.name || bg.id || '').trim();
        const cat = String(bg.category || 'Other / Custom').trim();
        const key = `${cat.toLowerCase()}::${phys.toLowerCase()}`;
        const variantStr = bg.visualVariant
          ? `"${bg.id}" (${bg.visualVariant})`
          : `"${bg.id}"`;
        const existing = grouped.get(key);
        if (existing) {
          existing.variants.push(variantStr);
          if (!existing.desc && bg.description) existing.desc = String(bg.description).trim();
          for (const a of bg.aliases || []) existing.aliases.add(String(a).trim());
        } else {
          grouped.set(key, {
            category: cat,
            physicalLocation: phys,
            variants: [variantStr],
            desc: bg.description ? String(bg.description).trim() : undefined,
            aliases: new Set((bg.aliases || []).map((a: any) => String(a).trim()).filter(Boolean)),
          });
        }
      }
      return Array.from(grouped.values())
        .map((g) => {
          const aliasPart =
            g.aliases.size > 0 ? ` | Aliases: ${Array.from(g.aliases).slice(0, 4).join(', ')}` : '';
          const descPart = g.desc ? ` | Description: ${g.desc.slice(0, 140)}` : '';
          return `- [${g.category}] Physical Location: "${g.physicalLocation}" | Variants: [${g.variants.join(', ')}]${aliasPart}${descPart}`;
        })
        .join('\n');
    })();

    const charactersList = registeredCharacters
      .map((char: any) => {
        const expressions = Object.keys(char.expressions || {}).join(', ');
        const outfitsPart = char.outfitsDescription
          ? `, Outfits: [${char.outfitsDescription}]`
          : '';
        return `- ID: "${char.id}" (Name: ${char.name}, Available Expressions: [${expressions}]${outfitsPart})`;
      })
      .join('\n');

    const hasRegisteredInteractions =
      Array.isArray(registeredInteractions) && registeredInteractions.length > 0;
    const builtInteractionPrompt = hasRegisteredInteractions
      ? buildInteractionPromptSection({
          registeredInteractions,
          activeInteraction,
        })
      : { rulesSection: '', contextSection: '', schemaField: '' };
    const interactionsContextSection = builtInteractionPrompt.contextSection;
    const interactionsRulesSection = builtInteractionPrompt.rulesSection
      ? `\n\n${builtInteractionPrompt.rulesSection}`
      : '';
    const interactionsSchemaField = builtInteractionPrompt.schemaField
      ? `${builtInteractionPrompt.schemaField}\n`
      : '';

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

    // Preserve full Canon Facts section (raise ceiling from 3200 -> 24000 so Gemini never truncates Tier 1–2 Canon Facts differently from DeepSeek)
    const canonKnowledgeSection =
      typeof canonKnowledgePrompt === 'string' && canonKnowledgePrompt.trim()
        ? canonKnowledgePrompt.trim().slice(0, 24000)
        : '';

    const canonSectionAlreadyHasBookRules = canonKnowledgeSection.includes(
      '[BOOK-SPECIFIC CANON FACTS & RULES'
    );
    const cleanedContinuityRules = Array.isArray(continuityRules)
      ? continuityRules.map((r: unknown) => String(r || '').trim()).filter(Boolean)
      : [];
    const standaloneRulesBlock =
      !canonSectionAlreadyHasBookRules && cleanedContinuityRules.length > 0
        ? `Explicit Book Canon Facts & Continuity Rules:\n${cleanedContinuityRules
            .map((r: string) => `- ${r}`)
            .join('\n')}`
        : '';

    // Section 1: Story Bible & Canon (NEVER drop continuityRules when raw storyBibleText is empty)
    const storyBibleSection =
      storyBibleText || standaloneRulesBlock
        ? `=== STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ===\n${
            storyBibleText ? String(storyBibleText).slice(0, 6000) : ''
          }${storyBibleText && standaloneRulesBlock ? '\n' : ''}${standaloneRulesBlock}`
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
        ? storyMemoryPrompt.trim().slice(0, 14000)
        : '';

    const worldMapSection =
      typeof worldMapPrompt === 'string' && worldMapPrompt.trim()
        ? worldMapPrompt.trim().slice(0, 5000)
        : '';

    const dialogueSuggestionSection =
      typeof dialogueSuggestionPrompt === 'string' && dialogueSuggestionPrompt.trim()
        ? dialogueSuggestionPrompt.trim().slice(0, 3500)
        : '';

    const continuityCorrectionSection =
      typeof continuityCorrectionFeedback === 'string' && continuityCorrectionFeedback.trim()
        ? continuityCorrectionFeedback.trim().slice(0, 2000)
        : '';

    const continuationDirectiveSection =
      typeof continuationDirective === 'string' && continuationDirective.trim()
        ? continuationDirective.trim().slice(0, 2600)
        : playerActionKind === 'continue_scene'
        ? '=== INTERNAL CONTINUATION DIRECTIVE (NOT PLAYER DIALOGUE) ===\nThe player selected "Continue Scene". Move chronologically forward to the next story beat after the latest completed turn without repeating or paraphrasing the previous response.'
        : '';

    const repetitionCorrectionSection =
      typeof repetitionCorrectionFeedback === 'string' && repetitionCorrectionFeedback.trim()
        ? repetitionCorrectionFeedback.trim().slice(0, 2600)
        : '';

    // Section 4: Recent Conversation (last 20 turns, individually clipped to bound prompt size)
    const recentConvo = (history || [])
      .slice(-20)
      .map((h: any) => {
        const lines: string[] = [];
        if (h.narration) lines.push(`[Narrative]: ${String(h.narration).slice(0, 1300)}`);
        if (h.dialogue) {
          const dlg = String(h.dialogue).slice(0, 1300);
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
    }"${
      manualLocationOverride
        ? `\nAUTHORITATIVE LOCATION LOCK: The user manually corrected the current physical location to "${
            currentScene?.name || currentScene?.backgroundId || 'this location'
          }". Keep sceneUpdate.transition=false and stay in this exact location unless the narrative genuinely establishes physical travel and arrival at a new destination.`
        : ''
    }\nCharacters on stage: ${JSON.stringify(currentScene?.characters || [])}`;

    // Section 6: Player Action (canonical text verbatim — internal continuation instructions stay strictly separate)
    const canonicalPlayerActionText =
      typeof playerAction === 'string' && playerAction.trim()
        ? playerAction.trim()
        : 'Continue Scene';
    const playerActionSection = `=== PLAYER ACTION ===\n"${canonicalPlayerActionText}"`;

    // Section 6B: Explicit Go To Location transition directive (when player used Go To Location)
    const locationTransitionSection =
      typeof locationTransitionPrompt === 'string' && locationTransitionPrompt.trim()
        ? locationTransitionPrompt.trim().slice(0, 2200)
        : locationTransitionTarget && typeof locationTransitionTarget === 'object' && locationTransitionTarget.destinationName
        ? `=== EXPLICIT PLAYER LOCATION TRANSITION REQUEST ===\nThe player explicitly chose to go to "${String(locationTransitionTarget.destinationName)}" (locationId: "${String(locationTransitionTarget.backgroundId || locationTransitionTarget.destinationId || '')}"). Narrate departing "${currentScene?.name || currentScene?.backgroundId || 'the previous location'}" and physically arriving at "${String(locationTransitionTarget.destinationName)}", emit "sceneUpdate": { "transition": true, "location": "${String(locationTransitionTarget.destinationName)}", "previousLocation": "${currentScene?.name || ''}", "locationId": "${String(locationTransitionTarget.backgroundId || locationTransitionTarget.destinationId || '')}", "reason": "physical_arrival" }, preserve fictional date/time unless travel realistically takes minutes, and do NOT teleport stationary NPCs from the previous location.`
        : '';

    // Section 7: Layered Additional Player Direction (Layer A Core -> System Prompt ONLY for caching; Layer B/C Dynamic -> User Prompt ONLY; zero duplication)
    const hasLayeredDirectionPayload =
      typeof aiDirectionCoreText === 'string' || typeof aiDirectionDynamicText === 'string';
    const legacyAiDirectionSection =
      !hasLayeredDirectionPayload && typeof aiDirectionText === 'string' && aiDirectionText.trim()
        ? aiDirectionText.trim().slice(0, 64_000)
        : '';
    const activeAiDirectionSystemBlock = hasLayeredDirectionPayload
      ? typeof aiDirectionCoreText === 'string'
        ? aiDirectionCoreText.trim().slice(0, 64_000)
        : ''
      : buildActiveAiDirectionSystemBlock(legacyAiDirectionSection);
    const aiDirectionSection = hasLayeredDirectionPayload
      ? typeof aiDirectionDynamicText === 'string'
        ? aiDirectionDynamicText.trim().slice(0, 64_000)
        : ''
      : legacyAiDirectionSection;
    const hasAnyActiveAiDirection = Boolean(activeAiDirectionSystemBlock || aiDirectionSection);
    const narrativeStyleInstruction = buildSharedNarrativeStyleInstruction(narrativeMode);

    const systemInstruction = `You are the lead narrative director and scenographer of a visual novel engine.
Your task is to advance the story dynamically by generating the next story beat.

PRIORITY ORDER & CANON ENFORCEMENT (STRICT HIERARCHY):
1. System and application safety rules and valid JSON output constraints.
2. GAME BIBLE rules and mandatory gameplay constraints.
3. Explicit BOOK-SPECIFIC CANON FACTS, CONFIRMED BOOK AU OVERRIDES, and continuity rules in the imported STORY BIBLE are AUTHORITATIVE. Follow them above all else and never contradict established facts, romantic feelings, relationships, motivations, identities, or affiliations.
4. ACTIVE CONVERSATION CONTINUITY (AUTHORITATIVE FOR THIS RESPONSE): The immediately preceding dialogue exchange, current scene, and latest PLAYER ACTION define what the characters are discussing and responding to RIGHT NOW. Every response MUST directly address the player's latest statement and the active conversational topic without restarting, replaying, or ignoring what was just said.
5. Established character personalities, authentic voices, Story Memory, and chronologically resolved relationship states enrich and ground the response — they MUST NEVER hijack, override, or derail the active conversation onto an unrelated older conflict, family drama, or [BACKGROUND ONLY] subplot unless the player or immediate scene explicitly introduces it. Distinguish internal romantic feelings, active pursuit, established relationships, rejected advances, relationship decisions, and unresolved emotional conflicts accurately; never treat a chronologically superseded choice as still open, and never erase genuine underlying feelings without story evidence.
6. ADDITIONAL PLAYER DIRECTION (if provided) is HIGH-PRIORITY out-of-character guidance for writing style, dialogue delivery, tone, pacing, and scene direction. Actively follow it on every turn (including Continue Scene) and let it override default stylistic habits or the phrasing style of earlier conversation turns. Never treat it as the protagonist's in-game action or dialogue; only defer if a specific instruction directly contradicts priorities 1–4, in which case preserve the higher-priority rule/canon while still honoring every non-conflicting part of the direction.

${CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK}

${NATURAL_DIALOGUE_CRAFT_RULES}

${EXPRESSIVE_VOICE_AND_VOCAL_CUES_RULES}${
      activeAiDirectionSystemBlock ? `\n\n${activeAiDirectionSystemBlock}` : ''
    }

${narrativeStyleInstruction}

CRITICAL ASSET & LOCATION RULES:
1. Prefer "backgroundId" from the registered physical locations list when the scene takes place in one of those locations, selecting the visual variant that best matches the time of day and lighting.
2. When the narrative physically transitions to a NEW location NOT in the registered physical locations list, create a clean snake_case "backgroundId" (e.g. "kings_cross_station"), set "locationName" to its proper display title (e.g. "King's Cross Station"), and provide a concise factual "locationDescription" derived strictly from the scene context. NEVER substitute an unrelated registered location ID.
3. EXPLICIT SCENE TRANSITIONS ("sceneUpdate"): Include "sceneUpdate": { "transition": true|false, "location": "...", "previousLocation": "...", "locationId": "...", "sceneDescription": "...", "reason": "physical_arrival"|"in_transit"|"within_same_location"|"dialogue_mention"|"memory_recall"|"uncertain"|"scene_continuity", "transitionStage": "arrival"|"established_presence"|"departure_or_movement"|"travel_intention"|"location_mention"|"memory_or_hypothetical"|"same_location"|"uncertain", "evidenceSource": "narration"|"dialogue"|"both"|"context"|"none", "supportingEvidence": "Short direct quote or concrete cue from narration or dialogue", "interpretation": "Brief explanation of why location changed or stayed the same", "confidence": "high"|"medium"|"low", "arrivalSegmentIndex": 0 }.
   - Evaluate FULL STORY CONTEXT across narration, dialogue from ALL characters, recent beats, authoritative current location, prior travel intentions/departures, and established progress. Valid location evidence may come from narration, dialogue, or both together.
   - Distinguish the 5 transition categories accurately:
     * ARRIVAL ("transition": true, "reason": "physical_arrival", "transitionStage": "arrival"): Characters physically enter or reach a different registered physical location in this beat — whether established through narration ("They enter the Hospital Wing."), dialogue ("We made it to the Hospital Wing!"), or both.
     * ESTABLISHED PRESENCE ("transition": true, "reason": "physical_arrival", "transitionStage": "established_presence"): Narration and/or dialogue clearly establishes that the characters are now physically inside/at the new destination (e.g., "We're finally here. Madam Pomfrey is waiting." after heading there).
     * TRAVEL INTENTION ("transition": false, "reason": "in_transit", "transitionStage": "travel_intention"): Characters express intent to go somewhere ("Come on, let's go to the Hospital Wing.") without arriving yet. Hold CURRENT SCENE.
     * DEPARTURE OR MOVEMENT ("transition": false, "reason": "in_transit", "transitionStage": "departure_or_movement"): Characters leave or head toward a destination ("They leave the common room and head towards the Hospital Wing.") without arriving yet. Hold CURRENT SCENE.
     * LOCATION MENTION / MEMORY / HYPOTHETICAL ("transition": false, "reason": "dialogue_mention"|"memory_recall", "transitionStage": "location_mention"|"memory_or_hypothetical"): Characters discuss, remember, imagine, or hypothetically plan visiting another place ("We should visit the Hospital Wing sometime.") without moving there. Hold CURRENT SCENE.
     * SAME LOCATION ("transition": false, "reason": "within_same_location"|"scene_continuity", "transitionStage": "same_location"): Characters remain in the same room/area, or only another NPC enters/leaves.
     * UNCERTAIN ("transition": false, "reason": "uncertain", "transitionStage": "uncertain", "confidence": "low"): Arrival is genuinely ambiguous; do not force a location switch.
   - Preserve SPECIFIC sub-locations (e.g. "Great Hall Corridor", "Great Hall", "Hogwarts Library", "Black Lake" instead of collapsing to generic "Hogwarts Castle").
   - If arrival occurs mid-response across multi-beat "segments", place "sceneUpdate" on the arrival segment (and set "arrivalSegmentIndex").
4. For characters, prefer exact "characterId" from the registered characters list when matching an existing character. If a NEW named NPC appears on stage who is not registered yet, use a clean snake_case "characterId" (e.g. "luna_lovegood") and include their "characterName" (e.g. "Luna Lovegood").
5. EMOTIONAL STATE VS. VOCAL DELIVERY VS. FACIAL EXPRESSION RULES (STRICT):
   - Separate INTERNAL EMOTIONAL STATE ("emotion": what the speaker personally feels — e.g. "serious", "concerned", "sympathetic", "relieved", "sincere", "vulnerable", "tender", "affectionate", "happy", "excited", "amused", "playful", "sarcastic", "disappointed", "sad", "exhausted", "angry", "frustrated", "irritated", "afraid", "nervous", "anxious", "shy", "embarrassed", "surprised", "curious", "skeptical", "confident", "neutral"), VOCAL DELIVERY (optional "vocalDelivery": how they speak — e.g. "calm", "controlled", "measured", "conversational", "soft", "quiet", "whispering", "firm", "hesitant", "assertive", "shouting", "polite", "cheerful", "composed"), and VISUAL FACIAL EXPRESSION ("expression": strictly one of that character's listed Available Expressions, or standard sprite mood if unregistered).
   - Match facial actions accurately: NEVER map a grin or smile to "raised_eyebrow" or "laughing", and NEVER map a raised eyebrow to "grinning" or "happy". If the narrative describes a grin, smile, laugh, or raised eyebrow, choose that character's exact matching expression (or "neutral" if unavailable).
   - Determine EACH character's emotion and expression solely from THAT character's own dialogue, facial actions, and personality — NEVER confuse a third party's described feelings (e.g. "he'll be angry") or a tense/violent topic with the speaker's own emotion, and NEVER project another character's laughter/anxiety onto a bystander or the protagonist.
   - Calm, logical, analytical, or matter-of-fact explanations MUST use "neutral" or "serious" (with calm/controlled vocalDelivery) — NEVER "angry", "uncertain", "worried", or "confused".
   - Do NOT equate questions with "confused", serious/direct speech or calm disagreement with "angry", shouting in excitement with "angry", a serious situation with "sad", or a mild remark with "surprised".
   - Only use an expression contrasting the dialogue when sarcasm, deception, or concealed emotion is explicitly written in prose.
   - Retain an expression across consecutive segments within the same beat only when emotional state has not shifted, and return cleanly to "neutral" in new turns when prose returns to neutral.
6. "position" must be strictly one of: "left", "center", "right".
7. BEAT CHARACTER PRESENCE & STAGING (STRICT): Include EVERY character physically present and visible in this exact scene inside "characters" — INCLUDING silent characters sitting, reading, skipping stones, watching, or standing nearby (do NOT omit non-speaking physical occupants). EXCLUDE characters left behind at an earlier location, characters who physically walked out/departed, and characters merely mentioned in dialogue or memory.
   - If character arrival/departure or location transition happens mid-response across multi-beat "segments", include optional "characters": [ { "characterId": "...", "characterName": "...", "expression": "...", "position": "left" | "center" | "right", "isSpeaking": true | false } ] and/or "sceneUpdate" on the specific segment where the change occurs.
8. Set "protagonistEmotion" and "protagonistExpression" (and optional per-line fields) ONLY when the protagonist's own narrative actions, spoken words, or PLAYER ACTION justify a reaction — DEFAULT "protagonistExpression" to "neutral" and NEVER default the protagonist to "laughing", "happy", or "smiling" simply because another character laughs or the scene is lighthearted.
9. CONTEXTUAL OUTFITS (STRICT): Keep each character in their "default" outfit during normal classes, corridors, meals, or unrelated scenes. Only propose a non-default outfit from that character's listed Outfits (via "outfitUpdates" or character "outfitId") when the current scene/narrative clearly justifies it (e.g., Quidditch uniform only during Quidditch practice/match, sleepwear only for bedtime/dorm). Once that activity ends, switch back to "default". Never invent outfit IDs.
10. The AI must never invent image file paths or URLs.${interactionsRulesSection}

REGISTERED BACKGROUNDS:
${backgroundsList}

REGISTERED CHARACTERS & EXPRESSIONS:
${charactersList}

${interactionsContextSection ? `${interactionsContextSection}\n\n` : ''}${storyPremise ? `OVERARCHING PREMISE:\n${storyPremise}` : ''}
`;

    const activeConversationSection =
      typeof activeConversationPrompt === 'string' && activeConversationPrompt.trim()
        ? activeConversationPrompt.trim().slice(0, 6000)
        : '';

    const protagonistDisplayName =
      typeof playerCharacterProfile?.name === 'string' && playerCharacterProfile.name.trim()
        ? playerCharacterProfile.name.trim()
        : 'Player';

    const playerAuthoritySection =
      typeof playerAuthorityPrompt === 'string' && playerAuthorityPrompt.trim()
        ? playerAuthorityPrompt.trim().slice(0, 4000)
        : [
            `=== PLAYER-CHARACTER FACT AUTHORITY & AGENCY RULES (STRICT — MANDATORY) ===`,
            `1. STRICT AUTHORITY FOR ${protagonistDisplayName.toUpperCase()}'S PERSONAL HISTORY: Never invent family members, parents/relatives, family conflicts, childhood events, origins, travels, past meetings, or personal history for ${protagonistDisplayName} unless explicitly established in the Player Character Profile, Book Canon, Story Bible, verified Story Memory, or PLAYER ACTION. Never blend or transfer an NPC's family conflicts/memories onto ${protagonistDisplayName}. Leave unestablished details unknown.`,
            `2. STRICT PLAYER-CHARACTER AGENCY: Never manufacture unprompted spoken dialogue, speeches, confessions, or unilateral major decisions for ${protagonistDisplayName}. Only reflect spoken words explicitly supplied by the player in PLAYER ACTION; otherwise write NPC dialogue and grounded narration only.`,
            `3. MEMORY PROVENANCE: Never record speculative claims, rumors, or unestablished personal history as confirmed settled facts in "memoryUpdates".`,
          ].join('\n');

    const prompt = `[CONTEXT SECTIONS]

${gameBibleSection ? `${gameBibleSection}\n\n` : ''}${playerProfileSection ? `${playerProfileSection}\n\n` : ''}${playerAuthoritySection ? `${playerAuthoritySection}\n\n` : ''}${storyBibleSection ? `${storyBibleSection}\n\n` : ''}${canonKnowledgeSection ? `${canonKnowledgeSection}\n\n` : ''}${profilesSection ? `${profilesSection}\n\n` : ''}${storySoFarSection ? `${storySoFarSection}\n\n` : ''}${storyMemorySection ? `${storyMemorySection}\n\n` : ''}=== RECENT CONVERSATION ===
${recentConvo || 'Story beginning.'}${activeConversationSection ? `\n\n${activeConversationSection}` : ''}

${currentSceneDesc}${worldMapSection ? `\n\n${worldMapSection}` : ''}

${playerActionSection}${continuationDirectiveSection ? `\n\n${continuationDirectiveSection}` : ''}${aiDirectionSection ? `\n\n${aiDirectionSection}` : ''}${locationTransitionSection ? `\n\n${locationTransitionSection}` : ''}${dialogueSuggestionSection ? `\n\n${dialogueSuggestionSection}` : ''}${continuityCorrectionSection ? `\n\n${continuityCorrectionSection}` : ''}${repetitionCorrectionSection ? `\n\n${repetitionCorrectionSection}` : ''}

Generate the next chronological beat continuing seamlessly AFTER the latest completed turn. Respond DIRECTLY to the latest PLAYER ACTION and the IMMEDIATE PRECEDING EXCHANGE above — NEVER ignore the active conversation or abruptly switch to an unrelated older Story Memory conflict or [BACKGROUND ONLY] subplot. Respect chronologically established relationship decisions (distinguishing internal feelings from relationship status and never treating superseded choices as still open), Story Bible, AUTHORITATIVE STORY TIMELINE, completed classes/milestones, STORY MEMORY (honor active deals/obligations, settled facts, and strict character knowledge boundaries), NATURAL CONVERSATIONAL DIALOGUE RULES,${
      hasAnyActiveAiDirection
        ? ' ACTIVE PLAYER DIRECTION (actively apply every non-conflicting Core, Contextual, and Temporary instruction above),'
        : ''
    } and PLAYER PERSPECTIVE rules for "choices". Never repeat or replay the immediately preceding narration or dialogue.

NARRATIVE VS. SPOKEN DIALOGUE SEPARATION RULES (STRICT):
- Distinguish Narration from Spoken Dialogue carefully:
  * NARRATION = environmental descriptions, physical actions, movements, facial expressions, body language, atmosphere, scene transitions, written notes/signs, and internal thoughts (even if italicized or framed mentally).
  * SPOKEN DIALOGUE = ONLY words actually spoken aloud by a character (including short one-sentence lines or protagonist lines).
- NEVER put spoken dialogue (even one short line like "Deputy Headmistress. Emergency.") inside "narrative".
- NEVER put narration, actions, internal thoughts, written signs, or speaker prefixes ("Draco:") inside spoken "text".
- NEVER attribute spoken dialogue to "Narrator", "", or "assistant". Attribute NPC speech to the speaking character's display name.
- DO NOT invent unprompted spoken dialogue, speeches, or personal-history revelations for "${
      playerCharacterProfile?.name || 'You'
    }". Only attribute a spoken line to "${
      playerCharacterProfile?.name || 'You'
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
    {
      "characterId": "registered_or_new_snake_case_char_id",
      "characterName": "Proper Character Name",
      "emotion": "neutral",
      "expression": "neutral",
      "outfitId": "Optional: \"default\" or exact listed outfit ID when scene context calls for an outfit change",
      "position": "left" | "center" | "right",
      "isSpeaking": true | false
    }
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
      "protagonistExpression": "Optional protagonist emotional reaction expression slug for this beat",
      "narrative": "Optional narrative prose occurring immediately before this line (for interleaved narration between speakers)."
    }
  ],
  "choices": [
    { "text": "Exact player choice text displayed on the button and submitted verbatim when selected" }
  ],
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
  ${interactionsSchemaField}"outfitUpdates": [
    {
      "characterId": "registered characterId",
      "outfitId": "\"default\" or exact listed outfit ID",
      "reason": "Narrative justification for wearing or reverting this outfit"
    }
  ]
}

TIME ENGINE, SCHEDULE & TEMPORAL ACCURACY RULES (STRICT):
- APPLICATION OWNS TIME & SCHEDULES: Never invent dates, weekdays, or timetable classes. Only propose explicit narrative time progression via "timeProposal" (set "action": "none" if negligible time passes; never advance days on chapter/scene labels alone; use "confidence": "vague" for ambiguous cues).
- Report actually attended, missed, cancelled, or rescheduled scheduled classes in "scheduleUpdates". Never log future anticipated classes as attended.
- PLANNED FUTURE EVENTS ARE PLAYER-MANAGED: Never invent, reschedule, cancel, delete, or auto-complete items in the player's Planned Events list; only reference them naturally in dialogue/narration when contextually relevant.
- The date/time an event is REMEMBERED OR DISCUSSED ("recalledAt") must NEVER be confused with the date/time it ACTUALLY HAPPENED ("occurredAt").
- If characters recall or discuss a past event (e.g., walking up the staircase twice yesterday), attribute it to its original historical date ("yesterday", "earlier", or its exact "Occurred:" date) — NEVER say "twice tonight" or attribute past occurrences to today/tonight.
- When an historical event's date is marked unknown, refer to it neutrally ("earlier", "previously") — NEVER invent a date or substitute CURRENT STORY TIME.
- When characters ONLY remember or talk about an earlier event without a new occurrence happening now, set "isRecallOnly": true on the event update (or omit duplicating it as a new present event) so it logs a recall timestamp without creating a duplicate today-dated event.
- Strictly obey AUTHORITATIVE STORY MEMORY knowledge boundaries: characters marked DOES NOT KNOW were NOT present and MUST NOT mention, reference, or act on secrets or private deals they have not witnessed or been told in-scene.`;

    const estimateServerTokens = (txt: string) =>
      txt ? Math.max(1, Math.ceil(txt.trim().length / 3.85)) : 0;
    const totalDirectionChars =
      (hasLayeredDirectionPayload
        ? activeAiDirectionSystemBlock.length + aiDirectionSection.length
        : aiDirectionSection.length);
    const promptBreakdown = {
      systemChars: systemInstruction.length,
      gameBibleChars: gameBibleSection.length,
      storyBibleChars: storyBibleSection.length,
      playerProfileChars: playerProfileSection.length,
      characterProfilesChars: profilesSection.length,
      summaryChars: storySoFarSection.length,
      storyMemoryChars: storyMemorySection.length,
      canonKnowledgeChars: canonKnowledgeSection.length,
      continuityContextChars:
        dialogueSuggestionSection.length +
        continuityCorrectionSection.length +
        continuationDirectiveSection.length +
        repetitionCorrectionSection.length,
      historyChars: recentConvo.length,
      sceneChars: currentSceneDesc.length + worldMapSection.length,
      playerActionChars: playerActionSection.length,
      aiDirectionChars: totalDirectionChars,
      aiDirectionCoreChars: activeAiDirectionSystemBlock.length,
      aiDirectionDynamicChars: aiDirectionSection.length,
      ...(hasRegisteredInteractions
        ? {
            interactionAssetsChars:
              interactionsContextSection.length + interactionsRulesSection.length,
          }
        : {}),
      totalPromptChars: systemInstruction.length + prompt.length,
      estimatedTotalPromptTokens:
        estimateServerTokens(systemInstruction) + estimateServerTokens(prompt),
      estimatedAiDirectionTokens:
        estimateServerTokens(activeAiDirectionSystemBlock) +
        (hasLayeredDirectionPayload ? estimateServerTokens(aiDirectionSection) : 0),
    };
    const buildGeminiAssembledSnapshot = (modelName: string) => ({
      provider: 'gemini' as const,
      model: modelName,
      systemPromptChars: systemInstruction.length,
      systemPromptTokensEst: estimateServerTokens(systemInstruction),
      userPromptChars: prompt.length,
      userPromptTokensEst: estimateServerTokens(prompt),
      historyChars: recentConvo.length,
      historyTokensEst: estimateServerTokens(recentConvo),
      totalPromptChars: systemInstruction.length + prompt.length,
      totalPromptTokensEst:
        estimateServerTokens(systemInstruction) + estimateServerTokens(prompt),
      sections: [
        {
          key: 'system_core',
          label: 'System Instructions & Asset Registry',
          chars: Math.max(0, systemInstruction.length - activeAiDirectionSystemBlock.length),
          estimatedTokens: estimateServerTokens(
            systemInstruction.slice(
              0,
              Math.max(0, systemInstruction.length - activeAiDirectionSystemBlock.length)
            )
          ),
          placement: 'system' as const,
        },
        ...(activeAiDirectionSystemBlock
          ? [
              {
                key: 'ai_direction_core',
                label: 'AI Direction — Layer A (Core)',
                chars: activeAiDirectionSystemBlock.length,
                estimatedTokens: estimateServerTokens(activeAiDirectionSystemBlock),
                placement: 'system' as const,
              },
            ]
          : []),
        ...(gameBibleSection
          ? [
              {
                key: 'game_bible',
                label: 'Game Bible',
                chars: gameBibleSection.length,
                estimatedTokens: estimateServerTokens(gameBibleSection),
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
                estimatedTokens: estimateServerTokens(storyBibleSection),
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
                estimatedTokens: estimateServerTokens(canonKnowledgeSection),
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
                estimatedTokens: estimateServerTokens(storyMemorySection),
                placement: 'user' as const,
              },
            ]
          : []),
        ...(recentConvo
          ? [
              {
                key: 'history',
                label: 'Recent Conversation',
                chars: recentConvo.length,
                estimatedTokens: estimateServerTokens(recentConvo),
                placement: 'history' as const,
              },
            ]
          : []),
        ...(aiDirectionSection
          ? [
              {
                key: 'ai_direction_dynamic',
                label: 'AI Direction — Layer B/C (Contextual & Temporary)',
                chars: aiDirectionSection.length,
                estimatedTokens: estimateServerTokens(aiDirectionSection),
                placement: 'user' as const,
              },
            ]
          : []),
        {
          key: 'scene_action',
          label: 'Current Scene, Action & Output Schema',
          chars:
            currentSceneDesc.length +
            playerActionSection.length +
            continuationDirectiveSection.length +
            dialogueSuggestionSection.length,
          estimatedTokens: estimateServerTokens(
            `${currentSceneDesc}${playerActionSection}${continuationDirectiveSection}${dialogueSuggestionSection}`
          ),
          placement: 'user' as const,
        },
      ],
      aiDirectionCorePlacedInSystem: Boolean(activeAiDirectionSystemBlock),
      aiDirectionDynamicPlacedInUser: Boolean(aiDirectionSection),
      aiDirectionDuplicatedInPrompt: !hasLayeredDirectionPayload && Boolean(legacyAiDirectionSection),
      systemPrefixStableForCaching: hasLayeredDirectionPayload || !legacyAiDirectionSection,
    });
    const buildGeminiProviderUsage = (modelName: string, usageMeta: any) => {
      const promptTokens =
        typeof usageMeta?.promptTokenCount === 'number' ? usageMeta.promptTokenCount : undefined;
      const cachedTokens =
        typeof usageMeta?.cachedContentTokenCount === 'number'
          ? usageMeta.cachedContentTokenCount
          : 0;
      const completionTokens =
        typeof usageMeta?.candidatesTokenCount === 'number'
          ? usageMeta.candidatesTokenCount
          : undefined;
      const totalTokens =
        typeof usageMeta?.totalTokenCount === 'number' ? usageMeta.totalTokenCount : undefined;
      const cacheHit = cachedTokens > 0;
      return {
        provider: 'gemini' as const,
        model: modelName,
        promptTokens,
        cachedPromptTokens: cachedTokens,
        uncachedPromptTokens:
          typeof promptTokens === 'number' ? Math.max(0, promptTokens - cachedTokens) : undefined,
        completionTokens,
        totalTokens,
        cacheSupported: true,
        cacheHit,
        cacheStatusLabel: cacheHit
          ? `Implicit Prefix Cache Hit (${cachedTokens.toLocaleString()} tokens cached)`
          : promptTokens !== undefined
          ? 'Implicit Prefix Caching Eligible (0 cached tokens reported)'
          : 'Implicit Prefix Caching Eligible (usage metadata unavailable)',
        measuredByProvider: promptTokens !== undefined,
      };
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

    const mapGeminiError = (err: any) => parseGeminiApiError(err, 'Gemini AI generation');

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
          let lastUsageMetadata: any = null;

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

            if (step.value && (step.value as any).usageMetadata) {
              lastUsageMetadata = (step.value as any).usageMetadata;
            }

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
                textDelta,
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
            const providerUsage = buildGeminiProviderUsage(model, lastUsageMetadata);
            parsed._diagnostics = {
              requestId,
              bookId,
              provider: 'gemini',
              model,
              realApiCalled: true,
              apiStatus: 200,
              isMock: false,
              isFallback: mIdx > 0,
              isCached: providerUsage.cacheHit,
              providerUsage,
              assembledPromptSnapshot: buildGeminiAssembledSnapshot(model),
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
          // Stop trying further fallback models if client closed, partial content arrived, or error is terminal auth/billing (e.g. 402/403)
          if (clientClosed || gotAnyChunk || mapGeminiError(modelErr).isTerminalAuthOrBilling) {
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
      if (!mapped.isTerminalAuthOrBilling) {
        console.warn(
          `[NovelCraft] Gemini streaming story generation failed (${finalFailureState}):`,
          mapped.userMessage
        );
      }
      writeSseEvent(res, 'error', {
        error: mapped.userMessage,
        errorCode: mapped.errorCode,
        isInsufficientBalance: mapped.isInsufficientBalance,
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
          const providerUsage = buildGeminiProviderUsage(model, (response as any)?.usageMetadata);
          parsed._diagnostics = {
            requestId,
            bookId,
            provider: 'gemini',
            model,
            realApiCalled: true,
            apiStatus: 200,
            isMock: false,
            isFallback: true,
            isCached: providerUsage.cacheHit,
            providerUsage,
            assembledPromptSnapshot: buildGeminiAssembledSnapshot(model),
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
        if (
          modelErr?.failureState === 'parsing_failed' ||
          mapGeminiError(modelErr).isTerminalAuthOrBilling
        ) {
          break;
        }
      }
    }

    const mapped = mapGeminiError(lastError);
    if (!mapped.isTerminalAuthOrBilling) {
      console.warn('[NovelCraft] Gemini non-streaming story generation failed:', mapped.userMessage);
    }
    return res.status(mapped.statusCode).json({
      error: mapped.userMessage,
      errorCode: mapped.errorCode,
      isInsufficientBalance: mapped.isInsufficientBalance,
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
        ...(stream ? { stream_options: { include_usage: true } } : {}),
      };

      if (isThinking) {
        requestPayload.thinking = { type: 'enabled' };
        if (reasoningEffort) {
          requestPayload.reasoning_effort = reasoningEffort;
        }
      } else {
        requestPayload.thinking = { type: 'disabled' };
        requestPayload.temperature = 0.75;
        requestPayload.frequency_penalty = 0.15;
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
          usage?: any;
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
        const rawUsage = extras.usage;
        const promptTokens =
          typeof rawUsage?.prompt_tokens === 'number' ? rawUsage.prompt_tokens : undefined;
        const cachedPromptTokens =
          typeof rawUsage?.prompt_cache_hit_tokens === 'number'
            ? rawUsage.prompt_cache_hit_tokens
            : typeof rawUsage?.prompt_tokens_details?.cached_tokens === 'number'
            ? rawUsage.prompt_tokens_details.cached_tokens
            : 0;
        const uncachedPromptTokens =
          typeof rawUsage?.prompt_cache_miss_tokens === 'number'
            ? rawUsage.prompt_cache_miss_tokens
            : typeof promptTokens === 'number'
            ? Math.max(0, promptTokens - cachedPromptTokens)
            : undefined;
        const completionTokens =
          typeof rawUsage?.completion_tokens === 'number' ? rawUsage.completion_tokens : undefined;
        const totalTokens =
          typeof rawUsage?.total_tokens === 'number' ? rawUsage.total_tokens : undefined;
        const cacheHit = cachedPromptTokens > 0;
        const providerUsage = {
          provider: 'deepseek' as const,
          model: modelUsed || targetModel,
          promptTokens,
          cachedPromptTokens,
          uncachedPromptTokens,
          completionTokens,
          totalTokens,
          cacheSupported: true,
          cacheHit,
          cacheStatusLabel: cacheHit
            ? `DeepSeek Prefix Cache Hit (${cachedPromptTokens.toLocaleString()} tokens cached)`
            : promptTokens !== undefined
            ? 'DeepSeek Prefix Cache Miss (0 cached tokens reported)'
            : 'DeepSeek Automatic Prefix Caching Supported (usage metadata unavailable)',
          measuredByProvider: promptTokens !== undefined,
        };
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
          isCached: cacheHit,
          providerUsage,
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
        let streamUsage: any = null;
        let lastProgressEmit = 0;
        let pendingContentDelta = '';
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
              if (chunkJson?.usage) streamUsage = chunkJson.usage;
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
                pendingContentDelta += delta.content;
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
              const emittedTextDelta = pendingContentDelta;
              pendingContentDelta = '';
              writeSseEvent(res, 'progress', {
                model: modelUsed,
                phase: receivedContentDelta ? 'streaming' : 'thinking',
                isHeartbeat: false,
                chunksReceived,
                thoughtChunksReceived,
                charsReceived: assembledContent.length + assembledReasoning.length,
                ...(emittedTextDelta ? { textDelta: emittedTextDelta } : {}),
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
            usage: streamUsage,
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
          usage: data?.usage,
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
      const mapped = parseGeminiApiError(err, 'Memory backfill extraction');
      if (!mapped.isTerminalAuthOrBilling) {
        console.warn('[NovelCraft] Memory backfill extraction error:', mapped.userMessage);
      }
      return res.status(mapped.statusCode).json({
        error: mapped.userMessage,
        errorCode: mapped.errorCode,
        isInsufficientBalance: mapped.isInsufficientBalance,
      });
    }
  });

  // Side-effect-free Interaction Scene Re-Detection ("Detect again") supporting both Gemini and DeepSeek
  app.post('/api/story/detect-interaction', async (req: Request, res: Response) => {
    try {
      const {
        provider = 'gemini',
        model,
        deepseekApiKey,
        deepseekBaseURL,
        registeredInteractions,
        characters = [],
        currentLocationName = '',
        currentBackgroundId = '',
        currentNarration = '',
        currentDialogue = '',
        currentSpeaker = '',
        playerAction = '',
        stagedCharacterNames = [],
        recentBeats = [],
        aiDirectionText = '',
        activeInteraction = null,
        timeoutMs = 30_000,
      } = req.body || {};

      if (!Array.isArray(registeredInteractions) || registeredInteractions.length === 0) {
        return res.json({
          provider: provider === 'deepseek' ? 'deepseek' : 'gemini',
          model: model || (provider === 'deepseek' ? 'deepseek-chat' : 'gemini-4-hydrogen'),
          proposal: {
            action: 'none',
            confidence: 'high',
            reason: 'No enabled interaction assets exist in this book.',
          },
        });
      }

      const safeCharacters = Array.isArray(characters) ? characters.slice(0, 80) : [];
      const safeRecentBeats = Array.isArray(recentBeats) ? recentBeats.slice(-5) : [];
      const safeStagedNames = Array.isArray(stagedCharacterNames)
        ? stagedCharacterNames.filter((n: unknown): n is string => typeof n === 'string').slice(0, 20)
        : [];

      const { systemInstruction, userPrompt } = buildInteractionRedetectPrompt({
        registeredInteractions: registeredInteractions.slice(0, 60),
        characters: safeCharacters,
        currentLocationName: typeof currentLocationName === 'string' ? currentLocationName : '',
        currentBackgroundId: typeof currentBackgroundId === 'string' ? currentBackgroundId : '',
        currentNarration: typeof currentNarration === 'string' ? currentNarration : '',
        currentDialogue: typeof currentDialogue === 'string' ? currentDialogue : '',
        currentSpeaker: typeof currentSpeaker === 'string' ? currentSpeaker : '',
        playerAction: typeof playerAction === 'string' ? playerAction : '',
        stagedCharacterNames: safeStagedNames,
        recentBeats: safeRecentBeats,
        aiDirectionText: typeof aiDirectionText === 'string' ? aiDirectionText : '',
        activeInteraction,
      });

      const effectiveTimeoutMs = clampTimeoutMs(timeoutMs, 30_000, 8_000, 60_000);

      if (provider === 'deepseek') {
        const effectiveApiKey =
          typeof deepseekApiKey === 'string' && deepseekApiKey.trim()
            ? deepseekApiKey.trim()
            : process.env.DEEPSEEK_API_KEY;
        if (!effectiveApiKey) {
          return res.status(400).json({
            error: 'DeepSeek API key is missing. Configure it in AI Settings or switch to Gemini.',
          });
        }

        // Strict URL allowlist check to prevent SSRF via untrusted baseURL
        let safeBaseUrl = 'https://api.deepseek.com';
        if (typeof deepseekBaseURL === 'string' && deepseekBaseURL.trim()) {
          try {
            const parsedUrl = new URL(deepseekBaseURL.trim());
            const host = parsedUrl.hostname.toLowerCase();
            if (
              parsedUrl.protocol === 'https:' &&
              (host === 'api.deepseek.com' || host.endsWith('.deepseek.com'))
            ) {
              safeBaseUrl = `${parsedUrl.protocol}//${parsedUrl.host}${parsedUrl.pathname.replace(/\/+$/, '')}`;
            } else {
              return res.status(400).json({ error: 'Invalid DeepSeek base URL host.' });
            }
          } catch {
            return res.status(400).json({ error: 'Invalid DeepSeek base URL format.' });
          }
        }

        const targetModel =
          typeof model === 'string' && model.trim() ? model.trim() : 'deepseek-chat';
        const abortCtrl = new AbortController();
        const timer = setTimeout(() => abortCtrl.abort(), effectiveTimeoutMs);
        try {
          const upstream = await fetch(`${safeBaseUrl}/v1/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${effectiveApiKey}`,
            },
            body: JSON.stringify({
              model: targetModel,
              messages: [
                { role: 'system', content: systemInstruction },
                { role: 'user', content: userPrompt },
              ],
              ...(targetModel === 'deepseek-chat'
                ? { response_format: { type: 'json_object' }, temperature: 0.1 }
                : {}),
              max_tokens: 1024,
              stream: false,
            }),
            signal: abortCtrl.signal,
          });
          clearTimeout(timer);

          if (!upstream.ok) {
            const errBody = await upstream.text().catch(() => '');
            return res.status(upstream.status).json({
              error: `DeepSeek scene detection failed (HTTP ${upstream.status}).`,
              details: errBody.slice(0, 300),
            });
          }

          const data: any = await upstream.json();
          const rawText = data?.choices?.[0]?.message?.content || '{}';
          const parsed = parseJsonTurnResponse(rawText);
          if (!parsed || typeof parsed !== 'object') {
            return res.status(502).json({ error: 'DeepSeek returned invalid JSON for scene detection.' });
          }
          return res.json({
            provider: 'deepseek',
            model: targetModel,
            proposal: parsed,
          });
        } catch (dsErr: any) {
          clearTimeout(timer);
          return res.status(dsErr?.name === 'AbortError' ? 504 : 502).json({
            error:
              dsErr?.name === 'AbortError'
                ? 'DeepSeek scene detection timed out.'
                : dsErr?.message || 'DeepSeek scene detection failed.',
          });
        }
      }

      // Default: Gemini server-side evaluation via @google/genai
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(400).json({
          error: 'Gemini API key is not configured on the server (GEMINI_API_KEY is missing).',
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const targetGeminiModel = 'gemini-4-hydrogen';
      const result = await withPromiseTimeout(
        ai.models.generateContent({
          model: targetGeminiModel,
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        }),
        effectiveTimeoutMs,
        () => new Error('Gemini scene detection timed out.')
      );

      const rawText = result?.text || '{}';
      const parsed = parseJsonTurnResponse(rawText);
      if (!parsed || typeof parsed !== 'object') {
        return res.status(502).json({ error: 'Gemini returned invalid JSON for scene detection.' });
      }
      return res.json({
        provider: 'gemini',
        model: targetGeminiModel,
        proposal: parsed,
      });
    } catch (err: any) {
      const mapped = parseGeminiApiError(err, 'Interaction scene re-detection');
      return res.status(mapped.statusCode).json({
        error: mapped.userMessage,
        errorCode: mapped.errorCode,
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
    const candidateModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
    let lastErr: any = null;

    for (let i = 0; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      const remainingMs = Math.max(5_000, Math.floor(effectiveTimeoutMs / (candidateModels.length - i)));
      try {
        const result = await withPromiseTimeout(
          ai.models.generateContent({
            model,
            contents: `Look up authoritative canon facts for "${query.trim()}" in the "${universeName}" universe. Exclude fan theories and unverified speculation.`,
            config: {
              systemInstruction,
              tools: [{ googleSearch: {} }],
              ...(model === 'gemini-4-hydrogen'
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          }),
          remainingMs,
          () => Object.assign(new Error('External canon lookup timed out.'), { isTimeout: true })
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
              sourceType:
                lowerUri.includes('wizardingworld') || lowerUri.includes('harrypotter.com')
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
          isCertain: Boolean(
            parsed.isCertain !== false && sources.some((s: any) => s.reliability !== 'community_uncertain')
          ),
          uncertainNotes: parsed.uncertainNotes || '',
          sourceReferences: sources,
        });
      } catch (err: any) {
        lastErr = err;
        const mapped = parseGeminiApiError(err, 'External canon lookup');
        if (mapped.isTerminalAuthOrBilling) {
          break;
        }
      }
    }

    const mapped = parseGeminiApiError(lastErr, 'External canon lookup');
    if (mapped.statusCode >= 500) {
      console.warn('[NovelCraft] Canon lookup transient failure:', mapped.userMessage);
    }
    return res.status(mapped.statusCode).json({
      error: mapped.userMessage,
      errorCode: mapped.errorCode,
      unavailable: mapped.isTerminalAuthOrBilling,
      isInsufficientBalance: mapped.isInsufficientBalance,
    });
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
      const mapped = parseGeminiApiError(err, 'AI image generation');
      if (mapped.statusCode >= 500) {
        console.warn('[NovelCraft] Asset image generation unavailable:', mapped.userMessage);
      }
      return res.status(mapped.statusCode).json({
        error: `${mapped.userMessage} You can still upload an image file or select an existing library asset.`,
        errorCode: mapped.errorCode,
        isInsufficientBalance: mapped.isInsufficientBalance,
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
      const {
        text,
        reference_id,
        format = 'mp3',
        apiKey,
        model,
        normalize,
        prosody,
        temperature,
        top_p,
        latency,
      } = req.body || {};

      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Dialogue text is required for TTS generation.' });
      }

      const trimmedText = text.trim();
      const inputUtf8Bytes = Buffer.byteLength(trimmedText, 'utf8');
      if (inputUtf8Bytes > 24_000) {
        return res.status(400).json({
          error: 'TTS text exceeds the maximum allowed request size (24 KB UTF-8).',
        });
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

      const allowedModels = new Set(['s2-pro', 's3-pro', 's2.1-pro-free', 'drama-3']);
      const requestedModel = typeof model === 'string' ? model.trim() : '';
      if (requestedModel && !allowedModels.has(requestedModel)) {
        return res.status(400).json({
          error: `Unsupported Fish Audio model "${requestedModel}".`,
        });
      }
      const effectiveModel = requestedModel || 's2-pro';

      const allowedFormats = new Set(['mp3', 'wav', 'opus']);
      const effectiveFormat =
        typeof format === 'string' && allowedFormats.has(format.trim().toLowerCase())
          ? format.trim().toLowerCase()
          : 'mp3';

      const cleanReferenceId =
        typeof reference_id === 'string' ? reference_id.trim().slice(0, 256) : '';

      const upstreamPayload: Record<string, unknown> = {
        text: trimmedText,
        reference_id: cleanReferenceId,
        format: effectiveFormat,
      };

      // Only attach verified S3 Pro structured parameters when targeting s3-pro
      if (effectiveModel === 's3-pro') {
        if (typeof normalize === 'boolean') {
          upstreamPayload.normalize = normalize;
        }
        if (typeof temperature === 'number' && Number.isFinite(temperature)) {
          upstreamPayload.temperature = Math.min(1.0, Math.max(0.1, temperature));
        }
        if (typeof top_p === 'number' && Number.isFinite(top_p)) {
          upstreamPayload.top_p = Math.min(1.0, Math.max(0.1, top_p));
        }
        if (latency === 'normal' || latency === 'balanced') {
          upstreamPayload.latency = latency;
        }
        if (prosody && typeof prosody === 'object' && !Array.isArray(prosody)) {
          const cleanProsody: Record<string, unknown> = {};
          const rawProsody = prosody as Record<string, unknown>;
          if (typeof rawProsody.speed === 'number' && Number.isFinite(rawProsody.speed)) {
            cleanProsody.speed = Math.min(2.0, Math.max(0.5, rawProsody.speed));
          }
          if (typeof rawProsody.volume === 'number' && Number.isFinite(rawProsody.volume)) {
            cleanProsody.volume = Math.min(20, Math.max(-20, rawProsody.volume));
          }
          if (typeof rawProsody.normalize_loudness === 'boolean') {
            cleanProsody.normalize_loudness = rawProsody.normalize_loudness;
          }
          if (Object.keys(cleanProsody).length > 0) {
            upstreamPayload.prosody = cleanProsody;
          }
        }
      }

      const upstreamRes = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${effectiveApiKey}`,
          'Content-Type': 'application/json',
          model: effectiveModel,
        },
        body: JSON.stringify(upstreamPayload),
      });

      const rawBilledHeader =
        upstreamRes.headers.get('x-fish-audio-billed-bytes') ||
        upstreamRes.headers.get('x-billed-bytes') ||
        upstreamRes.headers.get('x-usage-bytes');
      const parsedBilledBytes =
        rawBilledHeader !== null && Number.isFinite(Number(rawBilledHeader))
          ? Math.max(0, Math.round(Number(rawBilledHeader)))
          : undefined;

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
          rawError: typeof parsedMessage === 'string' ? parsedMessage.slice(0, 500) : '',
          status: upstreamRes.status,
          model: effectiveModel,
          inputUtf8Bytes,
          ...(parsedBilledBytes !== undefined ? { reportedBilledBytes: parsedBilledBytes } : {}),
          usageSource: parsedBilledBytes !== undefined ? 'provider_reported' : 'estimated_utf8_bytes',
          isAuthOrCreditError,
        });
      }

      const audioBuffer = Buffer.from(await upstreamRes.arrayBuffer());
      const defaultContentType =
        effectiveFormat === 'wav'
          ? 'audio/wav'
          : effectiveFormat === 'opus'
          ? 'audio/opus'
          : 'audio/mpeg';
      res.setHeader('Content-Type', upstreamRes.headers.get('content-type') || defaultContentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Fish-Audio-Model', effectiveModel);
      res.setHeader('X-Fish-Audio-Input-Bytes', String(inputUtf8Bytes));
      res.setHeader(
        'X-Fish-Audio-Usage-Source',
        parsedBilledBytes !== undefined ? 'provider_reported' : 'estimated_utf8_bytes'
      );
      if (parsedBilledBytes !== undefined) {
        res.setHeader('X-Fish-Audio-Billed-Bytes', String(parsedBilledBytes));
      }
      return res.send(audioBuffer);
    } catch (err: any) {
      console.error('[NovelCraft] Fish Audio TTS proxy exception:', err?.message || 'Unknown error');
      return res.status(502).json({
        error:
          'Unable to reach Fish Audio TTS service due to a network or CORS error. Please try again.',
        rawError: err?.message || 'Upstream fetch failed',
      });
    }
  });

  // Standalone minimal HTML callback for Supabase PKCE OAuth popups (AI Studio preview iframe).
  // Deliberately does NOT load the full SPA or exchange tokens here—browser storage partitioning
  // keeps the PKCE verifier and IndexedDB inside the opener iframe, so this page relays ONLY the
  // temporary PKCE authorization code (or error) back to window.opener via strict same-origin postMessage.
  app.get(['/auth/callback', '/auth/callback/'], (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.status(200).send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>NovelCraft — Completing Sign-In</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #020617;
        color: #e2e8f0;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        padding: 24px;
        box-sizing: border-box;
      }
      .card {
        max-width: 420px;
        width: 100%;
        background: #0f172a;
        border: 1px solid #1e293b;
        border-radius: 16px;
        padding: 24px;
        text-align: center;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 16px;
        font-weight: 600;
        color: #f8fafc;
      }
      p {
        margin: 0;
        font-size: 13px;
        line-height: 1.5;
        color: #94a3b8;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <h1 id="title">Completing sign-in…</h1>
      <p id="message">Returning safely to NovelCraft. This window should close automatically.</p>
    </div>
    <script>
      (function () {
        var titleEl = document.getElementById('title');
        var msgEl = document.getElementById('message');
        var searchParams = new URLSearchParams(window.location.search || '');
        var hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));

        var code = searchParams.get('code');
        var error = searchParams.get('error') || hashParams.get('error');
        var errorDescription =
          searchParams.get('error_description') || hashParams.get('error_description');

        // Scrub the temporary PKCE code from popup history immediately
        try {
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', window.location.pathname);
          }
        } catch (e) {}

        var payload = {
          type: 'NOVELCRAFT_OAUTH_CALLBACK',
          code: typeof code === 'string' && code.length > 0 ? code : null,
          error: typeof error === 'string' && error.length > 0 ? error : null,
          errorDescription:
            typeof errorDescription === 'string' && errorDescription.length > 0
              ? errorDescription
              : null
        };

        if (window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(payload, window.location.origin);
            if (payload.error) {
              if (titleEl) titleEl.textContent = 'Sign-in could not be completed';
              if (msgEl) msgEl.textContent = 'Returning the status to NovelCraft. You may close this window.';
            } else {
              if (titleEl) titleEl.textContent = 'Sign-in received';
              if (msgEl) msgEl.textContent = 'Closing this window automatically…';
            }
            window.close();
            setTimeout(function () {
              if (msgEl) msgEl.textContent = 'You can now close this window and return to NovelCraft.';
            }, 600);
            return;
          } catch (e) {
            if (titleEl) titleEl.textContent = 'Could not reach NovelCraft window';
            if (msgEl) {
              msgEl.textContent =
                'Please close this window and try signing in again from NovelCraft.';
            }
            return;
          }
        }

        if (titleEl) {
          titleEl.textContent = payload.error
            ? 'Sign-in cancelled or failed'
            : 'Connection to NovelCraft window lost';
        }
        if (msgEl) {
          msgEl.textContent = payload.error
            ? (payload.errorDescription || payload.error) + ' You can close this window.'
            : 'Your browser disconnected this popup from the NovelCraft preview window. Please close this window and try again, or sign in with Email & Password.';
        }
      })();
    </script>
  </body>
</html>`);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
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

  httpServer.on('error', (err) => {
    console.error('[NovelCraft] HTTP server error:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`[NovelCraft] Server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[NovelCraft] Failed to start server:', err);
  process.exit(1);
});
