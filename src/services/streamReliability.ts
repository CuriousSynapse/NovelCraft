import {
  AiFailureCategory,
  AiFailureState,
  AiProviderConfig,
  AiRequestDiagnostics,
  ChunkTimingMetrics,
  LiveGenerationTelemetry,
  PromptSizeBreakdown,
} from '../types/vn';

export const DEFAULT_REQUEST_TIMEOUT_SECONDS = 180;
export const MIN_REQUEST_TIMEOUT_SECONDS = 45;
export const MAX_REQUEST_TIMEOUT_SECONDS = 360;

export const DEFAULT_STREAM_INACTIVITY_SECONDS = 60;
export const MIN_STREAM_INACTIVITY_SECONDS = 20;
export const MAX_STREAM_INACTIVITY_SECONDS = 180;

export const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
export const DEFAULT_PROCESSING_TIMEOUT_MS = 15_000;

export interface TimeoutSettings {
  totalTimeoutMs: number;
  inactivityTimeoutMs: number;
  connectTimeoutMs: number;
  processingTimeoutMs: number;
}

export function resolveTimeoutConfig(
  aiConfig?: Partial<AiProviderConfig> | null,
  overrides?: Partial<TimeoutSettings>
): TimeoutSettings {
  const configuredReqSec =
    typeof aiConfig?.requestTimeoutSeconds === 'number' &&
    Number.isFinite(aiConfig.requestTimeoutSeconds)
      ? Math.min(
          MAX_REQUEST_TIMEOUT_SECONDS,
          Math.max(MIN_REQUEST_TIMEOUT_SECONDS, aiConfig.requestTimeoutSeconds)
        )
      : DEFAULT_REQUEST_TIMEOUT_SECONDS;

  const configuredInactivitySec =
    typeof aiConfig?.streamInactivityTimeoutSeconds === 'number' &&
    Number.isFinite(aiConfig.streamInactivityTimeoutSeconds)
      ? Math.min(
          MAX_STREAM_INACTIVITY_SECONDS,
          Math.max(MIN_STREAM_INACTIVITY_SECONDS, aiConfig.streamInactivityTimeoutSeconds)
        )
      : DEFAULT_STREAM_INACTIVITY_SECONDS;

  const totalTimeoutMs =
    overrides?.totalTimeoutMs ?? configuredReqSec * 1000;
  const inactivityTimeoutMs =
    overrides?.inactivityTimeoutMs ?? Math.min(totalTimeoutMs, configuredInactivitySec * 1000);
  const connectTimeoutMs =
    overrides?.connectTimeoutMs ?? Math.min(DEFAULT_CONNECT_TIMEOUT_MS, totalTimeoutMs);
  const processingTimeoutMs =
    overrides?.processingTimeoutMs ?? DEFAULT_PROCESSING_TIMEOUT_MS;

  return {
    totalTimeoutMs,
    inactivityTimeoutMs,
    connectTimeoutMs,
    processingTimeoutMs,
  };
}

/**
 * Redacts API keys, Bearer tokens, and query key parameters so diagnostics never leak secrets.
 */
export function redactSensitiveDetails(input?: string | null): string {
  if (!input) return '';
  return String(input)
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-[REDACTED]')
    .replace(/\bAIza[A-Za-z0-9_-]{12,}\b/g, 'AIza[REDACTED]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

export function formatFailureCategoryLabel(category?: AiFailureCategory): string {
  switch (category) {
    case 'connection_timeout':
      return 'Connection / First-Token Timeout';
    case 'response_timeout':
      return 'Stream / Response Timeout';
    case 'processing_timeout':
      return 'Application Processing Timeout';
    case 'network_error':
      return 'Network Disconnected';
    case 'persistence_error':
      return 'Local Save / Storage Error';
    case 'provider_error':
    default:
      return 'AI Provider Error';
  }
}

export function formatFailureStateLabel(state?: AiFailureState): string {
  switch (state) {
    case 'not_submitted':
      return 'A · Request Not Submitted';
    case 'no_first_chunk':
      return 'B · Request Submitted, No Response Received (0 Chunks)';
    case 'stream_stalled':
      return 'C · Response Started, Stream Stalled';
    case 'parsing_failed':
      return 'D · Stream Completed, Parsing Failed';
    case 'persistence_failed':
      return 'E · Response Received, Persistence Failed';
    default:
      return 'B · Request Submitted, No Response Received';
  }
}

export function inferFailureState(params: {
  explicitState?: AiFailureState;
  category: AiFailureCategory;
  realApiCalled?: boolean;
  chunksReceived?: number;
  thoughtChunksReceived?: number;
}): AiFailureState {
  if (params.explicitState) return params.explicitState;
  if (params.category === 'persistence_error') return 'persistence_failed';
  if (params.category === 'processing_timeout') return 'parsing_failed';
  if (params.realApiCalled === false) return 'not_submitted';
  const totalModelChunks =
    (params.chunksReceived || 0) + (params.thoughtChunksReceived || 0);
  if (totalModelChunks > 0) return 'stream_stalled';
  return 'no_first_chunk';
}

export function computeChunkTimingMetrics(gapsMs: number[]): ChunkTimingMetrics | undefined {
  if (!Array.isArray(gapsMs) || gapsMs.length === 0) return undefined;
  let minGapMs = Infinity;
  let maxGapMs = 0;
  let sum = 0;
  for (const g of gapsMs) {
    const val = Math.max(0, Math.round(g));
    if (val < minGapMs) minGapMs = val;
    if (val > maxGapMs) maxGapMs = val;
    sum += val;
  }
  const lastGapMs = Math.max(0, Math.round(gapsMs[gapsMs.length - 1]));
  return {
    minGapMs: minGapMs === Infinity ? 0 : minGapMs,
    maxGapMs,
    avgGapMs: Math.round(sum / gapsMs.length),
    lastGapMs,
    sampleCount: gapsMs.length,
  };
}

export class StoryGenerationError extends Error {
  public readonly category: AiFailureCategory;
  public readonly failureState: AiFailureState;
  public readonly diagnostics: AiRequestDiagnostics;
  public readonly status?: number;
  public readonly isInsufficientBalance?: boolean;

  constructor(
    message: string,
    options: {
      category: AiFailureCategory;
      failureState?: AiFailureState;
      diagnostics: AiRequestDiagnostics;
      status?: number;
      isInsufficientBalance?: boolean;
    }
  ) {
    super(redactSensitiveDetails(message));
    this.name = 'StoryGenerationError';
    this.category = options.category;
    this.failureState = inferFailureState({
      explicitState: options.failureState || options.diagnostics.failureState,
      category: options.category,
      realApiCalled: options.diagnostics.realApiCalled,
      chunksReceived: options.diagnostics.chunksReceived,
      thoughtChunksReceived: options.diagnostics.thoughtChunksReceived,
    });
    this.diagnostics = {
      ...options.diagnostics,
      failureCategory: options.category,
      failureState: this.failureState,
      errorDetails: redactSensitiveDetails(options.diagnostics.errorDetails || message),
    };
    this.status = options.status;
    this.isInsufficientBalance = options.isInsufficientBalance;
  }
}

export function isLikelyNetworkError(err: any): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '').toUpperCase();
  if (name === 'TypeError' && (msg.includes('fetch') || msg.includes('network'))) {
    return true;
  }
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_network') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT'
  );
}

/**
 * Bounds recent conversation turns for prompt generation without stripping recent emotional/plot detail.
 * Preserves turn/message IDs and roles so multi-turn request builders and diagnostics stay accurate.
 */
export function boundedHistorySlice<
  T extends { id?: string; role?: 'user' | 'assistant'; turnId?: string; speaker: string; dialogue: string; narration?: string }
>(
  history: T[],
  maxTurns: number = 10,
  maxCharsPerTurn: number = 1200,
  maxTotalHistoryChars: number = 9000
): T[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  const recent = history.slice(-maxTurns);
  const clippedReversed: T[] = [];
  let runningTotal = 0;

  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i];
    const cleanDialogue = (turn.dialogue || '').slice(0, maxCharsPerTurn);
    const remainingForNarration = Math.max(200, maxCharsPerTurn - cleanDialogue.length);
    const cleanNarration = turn.narration
      ? turn.narration.slice(0, remainingForNarration)
      : undefined;
    const itemSize = cleanDialogue.length + (cleanNarration?.length || 0);

    if (clippedReversed.length > 0 && runningTotal + itemSize > maxTotalHistoryChars) {
      break;
    }

    clippedReversed.push({
      ...(turn.id ? { id: turn.id } : {}),
      ...(turn.role ? { role: turn.role } : {}),
      ...(turn.turnId ? { turnId: turn.turnId } : {}),
      speaker: turn.speaker || '',
      dialogue: cleanDialogue,
      ...(cleanNarration ? { narration: cleanNarration } : {}),
    } as T);
    runningTotal += itemSize;
  }

  return clippedReversed.reverse();
}

export interface TimedStreamRequestParams {
  url: string;
  body: Record<string, unknown>;
  provider: 'gemini' | 'deepseek';
  model: string;
  requestId: string;
  baseDiagnostics: AiRequestDiagnostics;
  timeouts: TimeoutSettings;
  promptChars?: number;
  promptBreakdown?: PromptSizeBreakdown;
  requestPrepDurationMs?: number;
  fetchImpl?: typeof fetch;
  onTelemetry?: (telemetry: LiveGenerationTelemetry) => void;
  onStreamText?: (accumulatedText: string, delta: string) => void;
  signal?: AbortSignal;
}

export interface TimedStreamResult {
  rawData: any;
  diagnostics: AiRequestDiagnostics;
}

/**
 * Executes a story generation request with streaming SSE progress tracking and distinct
 * Connection, No-First-Token, Stream Inactivity, Total Ceiling, and Application Processing timeouts.
 */
export async function executeTimedStreamRequest(
  params: TimedStreamRequestParams
): Promise<TimedStreamResult> {
  const {
    url,
    body,
    provider,
    model,
    requestId,
    baseDiagnostics,
    timeouts,
    promptChars,
    promptBreakdown,
    requestPrepDurationMs,
    fetchImpl = fetch,
    onTelemetry,
    onStreamText,
    signal: externalSignal,
  } = params;

  const startedAt = baseDiagnostics.startedAt || Date.now();
  const submittedAt = Date.now();
  let responseEstablishedAt: number | undefined;
  let responseEstablishedMs: number | undefined;
  let firstChunkAt: number | undefined;
  let timeToFirstChunkMs: number | undefined;
  let lastModelChunkAt: number | undefined;
  const chunkGapsMs: number[] = [];

  let lastActivityAt = submittedAt;
  let streamingActive = Boolean(body?.stream);
  let chunksReceived = 0;
  let thoughtChunksReceived = 0;
  let charsReceived = 0;
  let accumulatedStreamText = '';
  let effectiveModel = model;
  let apiStatus: number | string = 'PENDING';
  let abortCategory: AiFailureCategory | null = null;
  let abortFailureState: AiFailureState | undefined;
  let abortReason = '';
  let abortedByExternalSignal = false;
  let statusNote: string | undefined;

  const controller = new AbortController();
  const handleExternalAbort = () => {
    abortedByExternalSignal = true;
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      handleExternalAbort();
    } else {
      externalSignal.addEventListener('abort', handleExternalAbort, { once: true });
    }
  }

  const emitTelemetry = (phase: LiveGenerationTelemetry['phase']) => {
    onTelemetry?.({
      requestId,
      provider,
      model: effectiveModel,
      startedAt,
      elapsedMs: Math.max(0, Date.now() - startedAt),
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
      streamingActive,
      chunksReceived,
      thoughtChunksReceived,
      charsReceived,
      phase,
      lastActivityAt,
      promptChars,
      requestPrepDurationMs,
      submittedAt,
      responseEstablishedMs,
      timeToFirstChunkMs,
      chunkTimings: computeChunkTimingMetrics(chunkGapsMs),
      statusNote,
    });
  };

  const buildSnapshotDiagnostics = (
    extra?: Partial<AiRequestDiagnostics>
  ): AiRequestDiagnostics => {
    const now = Date.now();
    const totalGenMs = Math.max(0, now - startedAt);
    return {
      ...baseDiagnostics,
      requestId,
      provider,
      model: effectiveModel,
      startedAt,
      submittedAt,
      completedAt: now,
      elapsedMs: totalGenMs,
      totalGenerationDurationMs: totalGenMs,
      requestPrepDurationMs,
      responseEstablishedMs,
      timeToFirstChunkMs,
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
      streamingActive,
      chunksReceived,
      thoughtChunksReceived,
      charsReceived,
      chunkTimings: computeChunkTimingMetrics(chunkGapsMs),
      promptChars,
      promptBreakdown,
      apiStatus,
      ...(extra || {}),
    };
  };

  emitTelemetry('connecting');

  // 1. Total ceiling guard
  const totalTimer = setTimeout(() => {
    if (!controller.signal.aborted) {
      const totalObservedChunks = chunksReceived + thoughtChunksReceived;
      abortCategory = totalObservedChunks > 0 ? 'response_timeout' : 'connection_timeout';
      abortFailureState = totalObservedChunks > 0 ? 'stream_stalled' : 'no_first_chunk';
      abortReason =
        totalObservedChunks > 0
          ? `Story generation exceeded maximum configured limit of ${Math.round(
              timeouts.totalTimeoutMs / 1000
            )}s (${totalObservedChunks} chunks received before stall).`
          : `No-first-token timeout: request submitted, zero model chunks received within ${Math.round(
              timeouts.totalTimeoutMs / 1000
            )}s limit.`;
      controller.abort();
    }
  }, timeouts.totalTimeoutMs);

  // 2. Connection / HTTP headers guard (until HTTP response opens)
  let connectTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    if (!controller.signal.aborted) {
      abortCategory = 'connection_timeout';
      abortFailureState = 'no_first_chunk';
      abortReason = `Timed out waiting ${Math.round(
        timeouts.connectTimeoutMs / 1000
      )}s to establish a connection with ${provider.toUpperCase()}.`;
      controller.abort();
    }
  }, timeouts.connectTimeoutMs);

  // 3. Model chunk / response inactivity guard
  // NOTE: Heartbeats keep sockets open, so ONLY real model chunks (or explicit fallback transitions) reset the model-progress deadline.
  let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  const resetInactivityTimer = () => {
    if (inactivityTimer) {
      clearTimeout(inactivityTimer);
    }
    inactivityTimer = setTimeout(() => {
      if (!controller.signal.aborted) {
        const totalObservedChunks = chunksReceived + thoughtChunksReceived;
        abortCategory = 'response_timeout';
        if (totalObservedChunks === 0) {
          abortFailureState = 'no_first_chunk';
          abortReason = `No-first-token timeout: request was submitted to ${provider.toUpperCase()} (${effectiveModel}), but 0 chunks arrived within ${Math.round(
            timeouts.inactivityTimeoutMs / 1000
          )}s.`;
        } else {
          abortFailureState = 'stream_stalled';
          abortReason = `Response stream stalled with no new model chunks for ${Math.round(
            timeouts.inactivityTimeoutMs / 1000
          )}s after ${totalObservedChunks} chunk(s).`;
        }
        controller.abort();
      }
    }, timeouts.inactivityTimeoutMs);
  };

  const cleanupTimers = () => {
    clearTimeout(totalTimer);
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
    if (inactivityTimer) {
      clearTimeout(inactivityTimer);
      inactivityTimer = null;
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', handleExternalAbort);
    }
  };

  try {
    let res: globalThis.Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        },
        signal: controller.signal,
        body: JSON.stringify(body),
      });
    } catch (err: any) {
      cleanupTimers();
      if (abortedByExternalSignal || externalSignal?.aborted) {
        const abortErr = new Error('Story generation cancelled.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (err?.name === 'AbortError' && abortCategory) {
        throw new StoryGenerationError(abortReason, {
          category: abortCategory,
          failureState: abortFailureState || 'no_first_chunk',
          diagnostics: buildSnapshotDiagnostics({
            realApiCalled: true,
            apiStatus: 'TIMEOUT',
            errorDetails: abortReason,
          }),
        });
      }
      if (isLikelyNetworkError(err)) {
        const netMsg =
          'Network connection was interrupted or offline. Your story progress has been preserved.';
        throw new StoryGenerationError(netMsg, {
          category: 'network_error',
          failureState: 'not_submitted',
          diagnostics: buildSnapshotDiagnostics({
            realApiCalled: false,
            apiStatus: 'NETWORK_ERROR',
            errorDetails: redactSensitiveDetails(err?.message || netMsg),
          }),
        });
      }
      throw new StoryGenerationError(
        err?.message || 'Unable to reach story generation service.',
        {
          category: 'network_error',
          failureState: 'not_submitted',
          diagnostics: buildSnapshotDiagnostics({
            realApiCalled: false,
            apiStatus: 'ERROR',
            errorDetails: redactSensitiveDetails(err?.message || 'Request failed'),
          }),
        }
      );
    }

    // Headers arrived: record response establishment time
    responseEstablishedAt = Date.now();
    responseEstablishedMs = Math.max(0, responseEstablishedAt - submittedAt);
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
    apiStatus = res.status;
    resetInactivityTimer();

    if (!res.ok) {
      cleanupTimers();
      const errBody = await res.json().catch(() => ({}));
      const rawErrMsg =
        errBody?.error || `${provider.toUpperCase()} API returned HTTP ${res.status}`;
      const inferredCategory: AiFailureCategory =
        errBody?.failureCategory ||
        (res.status === 504 ? 'response_timeout' : 'provider_error');
      const inferredState: AiFailureState =
        errBody?.failureState ||
        (errBody?.realApiCalled === false ? 'not_submitted' : 'no_first_chunk');
      throw new StoryGenerationError(rawErrMsg, {
        category: inferredCategory,
        failureState: inferredState,
        status: res.status,
        isInsufficientBalance: Boolean(errBody?.isInsufficientBalance || res.status === 402),
        diagnostics: buildSnapshotDiagnostics({
          realApiCalled: errBody?.realApiCalled ?? true,
          apiStatus: res.status,
          errorDetails: redactSensitiveDetails(rawErrMsg),
          ...(errBody?.promptBreakdown ? { promptBreakdown: errBody.promptBreakdown } : {}),
        }),
      });
    }

    const contentType = res.headers?.get?.('content-type') || '';
    const isSse = contentType.includes('text/event-stream') && Boolean(res.body);

    if (!isSse) {
      streamingActive = false;
      emitTelemetry('generating');
      let rawData: any;
      try {
        rawData = await Promise.race([
          res.json(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('PROCESSING_TIMEOUT')), timeouts.processingTimeoutMs)
          ),
        ]);
      } catch (parseErr: any) {
        cleanupTimers();
        if (parseErr?.message === 'PROCESSING_TIMEOUT') {
          const procMsg = 'Story response parsing exceeded application processing timeout.';
          throw new StoryGenerationError(procMsg, {
            category: 'processing_timeout',
            failureState: 'parsing_failed',
            diagnostics: buildSnapshotDiagnostics({
              realApiCalled: true,
              errorDetails: procMsg,
            }),
          });
        }
        throw new StoryGenerationError('Story generation returned unreadable JSON.', {
          category: 'provider_error',
          failureState: 'parsing_failed',
          diagnostics: buildSnapshotDiagnostics({
            realApiCalled: true,
            errorDetails: redactSensitiveDetails(parseErr?.message || 'Invalid JSON response'),
          }),
        });
      }

      cleanupTimers();
      const serverDiags = rawData?._diagnostics || {};
      const completedDiags = buildSnapshotDiagnostics({
        realApiCalled: true,
        streamingActive: Boolean(serverDiags.streamingActive),
        ...serverDiags,
        requestPrepDurationMs: serverDiags.requestPrepDurationMs ?? requestPrepDurationMs,
        submittedAt: serverDiags.submittedAt ?? submittedAt,
        responseEstablishedMs: serverDiags.responseEstablishedMs ?? responseEstablishedMs,
        completedAt: Date.now(),
        elapsedMs: Math.max(0, Date.now() - startedAt),
        totalGenerationDurationMs: Math.max(0, Date.now() - startedAt),
      });
      return { rawData, diagnostics: completedDiags };
    }

    // SSE Streaming reader
    streamingActive = true;
    emitTelemetry('streaming');

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completedPayload: any = null;
    let streamErrorPayload: any = null;
    let serverPromptBreakdown: PromptSizeBreakdown | undefined = promptBreakdown;
    let serverRequestPrepMs: number | undefined = requestPrepDurationMs;
    let serverResponseEstablishedMs: number | undefined = responseEstablishedMs;
    let serverFirstChunkMs: number | undefined;

    const recordModelChunkArrival = (now: number) => {
      if (firstChunkAt === undefined) {
        firstChunkAt = now;
        timeToFirstChunkMs = Math.max(0, now - submittedAt);
      }
      if (lastModelChunkAt !== undefined) {
        chunkGapsMs.push(Math.max(0, now - lastModelChunkAt));
      }
      lastModelChunkAt = now;
    };

    const processSseFrame = (frameText: string) => {
      const lines = frameText.split(/\r?\n/);
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith(':')) continue; // SSE comment heartbeat
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const rawJson = dataLines.join('\n');
      let data: any;
      try {
        data = JSON.parse(rawJson);
      } catch {
        return;
      }

      const now = Date.now();
      lastActivityAt = now;

      if (eventName === 'meta') {
        if (data?.model) effectiveModel = data.model;
        if (typeof data?.streamingActive === 'boolean') {
          streamingActive = data.streamingActive;
        }
        if (data?.promptBreakdown) {
          serverPromptBreakdown = data.promptBreakdown;
        }
        if (typeof data?.requestPrepDurationMs === 'number') {
          serverRequestPrepMs = data.requestPrepDurationMs;
        }
        if (typeof data?.responseEstablishedMs === 'number') {
          serverResponseEstablishedMs = data.responseEstablishedMs;
          responseEstablishedMs = data.responseEstablishedMs;
        }
        if (typeof data?.statusNote === 'string') {
          statusNote = data.statusNote;
        }
        // When server explicitly transitions to a fallback model, allow a fresh first-token window
        if (data?.isModelFallback) {
          resetInactivityTimer();
        }
        emitTelemetry('generating');
      } else if (eventName === 'progress') {
        const isHeartbeat = Boolean(data?.isHeartbeat);
        const prevTotalChunks = chunksReceived + thoughtChunksReceived;

        if (typeof data?.chunksReceived === 'number') {
          chunksReceived = data.chunksReceived;
        } else if (!isHeartbeat && data?.phase !== 'thinking') {
          chunksReceived += 1;
        }
        if (typeof data?.thoughtChunksReceived === 'number') {
          thoughtChunksReceived = data.thoughtChunksReceived;
        } else if (!isHeartbeat && data?.phase === 'thinking') {
          thoughtChunksReceived += 1;
        }
        if (typeof data?.charsReceived === 'number') {
          charsReceived = data.charsReceived;
        }
        if (data?.model) effectiveModel = data.model;
        if (typeof data?.responseEstablishedMs === 'number') {
          serverResponseEstablishedMs = data.responseEstablishedMs;
          responseEstablishedMs = data.responseEstablishedMs;
        }
        if (typeof data?.timeToFirstChunkMs === 'number') {
          serverFirstChunkMs = data.timeToFirstChunkMs;
          timeToFirstChunkMs = data.timeToFirstChunkMs;
        }
        if (typeof data?.statusNote === 'string') {
          statusNote = data.statusNote;
        }
        if (typeof data?.textDelta === 'string' && data.textDelta.length > 0) {
          accumulatedStreamText += data.textDelta;
          onStreamText?.(accumulatedStreamText, data.textDelta);
        }
        streamingActive = typeof data?.streamingActive === 'boolean' ? data.streamingActive : true;

        const nextTotalChunks = chunksReceived + thoughtChunksReceived;
        if (!isHeartbeat && nextTotalChunks > prevTotalChunks) {
          recordModelChunkArrival(now);
          resetInactivityTimer();
        } else if (data?.isFallbackTransition) {
          resetInactivityTimer();
        }

        emitTelemetry(data?.phase === 'thinking' ? 'thinking' : 'streaming');
      } else if (eventName === 'complete') {
        if (typeof data?.chunksReceived === 'number') {
          chunksReceived = data.chunksReceived;
        }
        if (typeof data?.thoughtChunksReceived === 'number') {
          thoughtChunksReceived = data.thoughtChunksReceived;
        }
        if (typeof data?.charsReceived === 'number') {
          charsReceived = data.charsReceived;
        }
        if (!completedPayload) {
          completedPayload = data?.payload ?? data;
        }
        resetInactivityTimer();
      } else if (eventName === 'error') {
        streamErrorPayload = data;
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        lastActivityAt = Date.now();
        buffer += decoder.decode(value, { stream: true });

        let boundaryIdx = buffer.search(/\r?\n\r?\n/);
        while (boundaryIdx !== -1) {
          const frame = buffer.slice(0, boundaryIdx);
          const sepMatch = buffer.slice(boundaryIdx).match(/^\r?\n\r?\n/);
          buffer = buffer.slice(boundaryIdx + (sepMatch ? sepMatch[0].length : 2));
          if (frame.trim()) {
            processSseFrame(frame);
          }
          if (streamErrorPayload || completedPayload) break;
          boundaryIdx = buffer.search(/\r?\n\r?\n/);
        }

        if (streamErrorPayload || completedPayload) {
          try {
            await reader.cancel();
          } catch {
            // ignore reader cancel failure
          }
          break;
        }
      }

      if (!completedPayload && !streamErrorPayload && buffer.trim()) {
        processSseFrame(buffer);
      }
    } catch (streamErr: any) {
      cleanupTimers();
      if (abortedByExternalSignal || externalSignal?.aborted) {
        const abortErr = new Error('Story generation cancelled.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const totalObservedChunks = chunksReceived + thoughtChunksReceived;
      if (streamErr?.name === 'AbortError' && abortCategory) {
        throw new StoryGenerationError(abortReason, {
          category: abortCategory,
          failureState: abortFailureState || (totalObservedChunks > 0 ? 'stream_stalled' : 'no_first_chunk'),
          diagnostics: buildSnapshotDiagnostics({
            realApiCalled: true,
            apiStatus: 'TIMEOUT',
            promptBreakdown: serverPromptBreakdown,
            requestPrepDurationMs: serverRequestPrepMs,
            responseEstablishedMs: serverResponseEstablishedMs,
            timeToFirstChunkMs: serverFirstChunkMs ?? timeToFirstChunkMs,
            errorDetails: abortReason,
          }),
        });
      }
      if (isLikelyNetworkError(streamErr)) {
        const netMsg =
          'Network connection was lost while streaming story generation. Your story progress has been preserved.';
        throw new StoryGenerationError(netMsg, {
          category: 'network_error',
          failureState: totalObservedChunks > 0 ? 'stream_stalled' : 'no_first_chunk',
          diagnostics: buildSnapshotDiagnostics({
            realApiCalled: true,
            apiStatus: 'NETWORK_DISCONNECT',
            promptBreakdown: serverPromptBreakdown,
            requestPrepDurationMs: serverRequestPrepMs,
            responseEstablishedMs: serverResponseEstablishedMs,
            timeToFirstChunkMs: serverFirstChunkMs ?? timeToFirstChunkMs,
            errorDetails: redactSensitiveDetails(streamErr?.message || netMsg),
          }),
        });
      }
      throw new StoryGenerationError(
        streamErr?.message || 'Stream interrupted unexpectedly.',
        {
          category: 'network_error',
          failureState: totalObservedChunks > 0 ? 'stream_stalled' : 'no_first_chunk',
          diagnostics: buildSnapshotDiagnostics({
            realApiCalled: true,
            apiStatus: 'STREAM_ERROR',
            promptBreakdown: serverPromptBreakdown,
            requestPrepDurationMs: serverRequestPrepMs,
            responseEstablishedMs: serverResponseEstablishedMs,
            timeToFirstChunkMs: serverFirstChunkMs ?? timeToFirstChunkMs,
            errorDetails: redactSensitiveDetails(streamErr?.message || 'Stream interrupted'),
          }),
        }
      );
    }

    cleanupTimers();

    if (streamErrorPayload) {
      const errMsg = streamErrorPayload.error || 'AI story stream failed.';
      const category: AiFailureCategory =
        streamErrorPayload.failureCategory ||
        (streamErrorPayload.status === 504 ? 'response_timeout' : 'provider_error');
      const errChunks =
        typeof streamErrorPayload.chunksReceived === 'number'
          ? streamErrorPayload.chunksReceived
          : chunksReceived;
      const errThoughts =
        typeof streamErrorPayload.thoughtChunksReceived === 'number'
          ? streamErrorPayload.thoughtChunksReceived
          : thoughtChunksReceived;
      const errState: AiFailureState =
        streamErrorPayload.failureState ||
        inferFailureState({
          category,
          realApiCalled: streamErrorPayload.realApiCalled ?? true,
          chunksReceived: errChunks,
          thoughtChunksReceived: errThoughts,
        });

      throw new StoryGenerationError(errMsg, {
        category,
        failureState: errState,
        status: streamErrorPayload.status,
        isInsufficientBalance: Boolean(
          streamErrorPayload.isInsufficientBalance || streamErrorPayload.status === 402
        ),
        diagnostics: buildSnapshotDiagnostics({
          realApiCalled: streamErrorPayload.realApiCalled ?? true,
          apiStatus: streamErrorPayload.status || 502,
          model: streamErrorPayload.model || effectiveModel,
          chunksReceived: errChunks,
          thoughtChunksReceived: errThoughts,
          promptBreakdown: streamErrorPayload.promptBreakdown || serverPromptBreakdown,
          requestPrepDurationMs:
            streamErrorPayload.requestPrepDurationMs ?? serverRequestPrepMs,
          responseEstablishedMs:
            streamErrorPayload.responseEstablishedMs ?? serverResponseEstablishedMs,
          timeToFirstChunkMs:
            streamErrorPayload.timeToFirstChunkMs ?? serverFirstChunkMs ?? timeToFirstChunkMs,
          chunkTimings:
            streamErrorPayload.chunkTimings || computeChunkTimingMetrics(chunkGapsMs),
          errorDetails: redactSensitiveDetails(errMsg),
        }),
      });
    }

    if (!completedPayload) {
      const totalObservedChunks = chunksReceived + thoughtChunksReceived;
      const incompleteMsg =
        totalObservedChunks > 0
          ? `Story generation stream disconnected after ${totalObservedChunks} chunk(s) before completing a valid response.`
          : 'Story generation stream ended with 0 chunks before producing a response.';
      throw new StoryGenerationError(incompleteMsg, {
        category: 'response_timeout',
        failureState: totalObservedChunks > 0 ? 'stream_stalled' : 'no_first_chunk',
        diagnostics: buildSnapshotDiagnostics({
          realApiCalled: true,
          apiStatus: 'INCOMPLETE_STREAM',
          promptBreakdown: serverPromptBreakdown,
          requestPrepDurationMs: serverRequestPrepMs,
          responseEstablishedMs: serverResponseEstablishedMs,
          timeToFirstChunkMs: serverFirstChunkMs ?? timeToFirstChunkMs,
          errorDetails: incompleteMsg,
        }),
      });
    }

    const serverDiags = completedPayload?._diagnostics || {};
    const finalElapsedMs = Math.max(0, Date.now() - startedAt);
    const completedDiags = buildSnapshotDiagnostics({
      realApiCalled: true,
      streamingActive:
        typeof serverDiags.streamingActive === 'boolean' ? serverDiags.streamingActive : streamingActive,
      chunksReceived: serverDiags.chunksReceived ?? chunksReceived,
      thoughtChunksReceived: serverDiags.thoughtChunksReceived ?? thoughtChunksReceived,
      charsReceived: serverDiags.charsReceived ?? charsReceived,
      promptBreakdown: serverDiags.promptBreakdown || serverPromptBreakdown,
      requestPrepDurationMs: serverDiags.requestPrepDurationMs ?? serverRequestPrepMs,
      responseEstablishedMs: serverDiags.responseEstablishedMs ?? serverResponseEstablishedMs,
      timeToFirstChunkMs:
        serverDiags.timeToFirstChunkMs ?? serverFirstChunkMs ?? timeToFirstChunkMs,
      chunkTimings: serverDiags.chunkTimings || computeChunkTimingMetrics(chunkGapsMs),
      ...serverDiags,
      completedAt: Date.now(),
      elapsedMs: finalElapsedMs,
      totalGenerationDurationMs: finalElapsedMs,
    });

    return { rawData: completedPayload, diagnostics: completedDiags };
  } finally {
    cleanupTimers();
  }
}

