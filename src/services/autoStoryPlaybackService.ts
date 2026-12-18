import {
  FishAudioStoredSettings,
  lookupRegisteredCharacterVoice,
  resolveCharacterTtsRouting,
} from '../config/characterVoices';
import {
  BookVoiceRoutingConfig,
  CharacterAsset,
  StoryMemoryState,
  StoryTurn,
} from '../types/vn';
import {
  normalizeComparisonKey,
  resolveCharacterAsset,
} from './assetMatcher';
import {
  DEFAULT_TTS_REQUEST_TIMEOUT_MS,
  FishAudioSegmentMode,
  FishAudioSequenceItem,
  FishAudioService,
  FishAudioTtsError,
  RecentDialogueTurnContext,
  stripMarkdownForNarrationTts,
  stripStageDirectionsForTts,
} from './fishAudioService';
import { buildTtsDeliveryPlan } from './ttsEmotionService';
import {
  ResolvedPlayerIdentity,
  isGenericPlayerRoleLabel,
  isPlayerReference,
} from './playerCharacterProfileService';
import { CONTINUE_SCENE_CANONICAL_TEXT } from './playerActionService';

export const AUTO_STORY_CONTINUE_PROMPT = CONTINUE_SCENE_CANONICAL_TEXT;

export const DEFAULT_PRELOAD_LOOKAHEAD = 3;
export const DEFAULT_PRELOAD_CONCURRENCY = 2;
export const DEFAULT_ERROR_FALLBACK_ADVANCE_MS = 2_400;

export type AutoPlaybackStatus =
  | 'stopped'
  | 'preparing'
  | 'playing'
  | 'paused'
  | 'waiting_for_player_input'
  | 'waiting_for_manual_progression'
  | 'generating_next'
  | 'error';

export type PreloadQueueItemStatus =
  | 'queued'
  | 'preparing'
  | 'ready'
  | 'error'
  | 'unavailable';

export type PlayerBoundaryReason =
  | 'player_dialogue'
  | 'player_choices'
  | 'missing_voice'
  | 'voice_disabled'
  | 'tts_error';

export interface AutoPlaybackAudioStep {
  kind: 'audio';
  segmentIndex: number;
  phase: FishAudioSegmentMode;
  beatKey: string;
  label: string;
  speaker?: string;
  item: FishAudioSequenceItem;
}

export interface AutoPlaybackPlayerBoundaryStep {
  kind: 'player_boundary';
  segmentIndex: number;
  reason: PlayerBoundaryReason;
  label: string;
  speaker?: string;
}

export interface AutoPlaybackContinueStep {
  kind: 'continue_generation';
  segmentIndex: number;
}

export type AutoPlaybackStep =
  | AutoPlaybackAudioStep
  | AutoPlaybackPlayerBoundaryStep
  | AutoPlaybackContinueStep;

export interface AutoPlaybackSnapshot {
  isActive: boolean;
  status: AutoPlaybackStatus;
  boundaryReason: PlayerBoundaryReason | null;
  activeBeatKey: string | null;
  activeMode: FishAudioSegmentMode | null;
  activeLabel: string | null;
  activeFromCache: boolean;
  nextAudioStatus: PreloadQueueItemStatus;
  nextAudioLabel: string | null;
  readyAheadCount: number;
  preparingAheadCount: number;
  errorMessage: string | null;
  isAuthOrCreditError: boolean;
  sessionToken: number;
  /** Zero-based index of the active Drama 3 performance segment (null when not in segmented performance) */
  activePerformanceSegmentIndex: number | null;
  /** Total speech segments in the active Drama 3 performance (0 when idle or single-segment) */
  activePerformanceSegmentCount: number;
}

export function createInitialAutoPlaybackSnapshot(): AutoPlaybackSnapshot {
  return {
    isActive: false,
    status: 'stopped',
    boundaryReason: null,
    activeBeatKey: null,
    activeMode: null,
    activeLabel: null,
    activeFromCache: false,
    nextAudioStatus: 'unavailable',
    nextAudioLabel: null,
    readyAheadCount: 0,
    preparingAheadCount: 0,
    errorMessage: null,
    isAuthOrCreditError: false,
    sessionToken: 0,
    activePerformanceSegmentIndex: null,
    activePerformanceSegmentCount: 0,
  };
}

/**
 * Determines whether a dialogue speaker refers to the player character (protagonist).
 * - Checks ONLY the speaker name / characterId, NEVER the dialogue content, so NPC dialogue
 *   addressed to the player (e.g. Draco saying "Fiona, what are you doing?") is NEVER mistaken
 *   for a player dialogue turn.
 * - Narration has no dialogue speaker and is ALWAYS played with the Narrator voice, even when
 *   describing the player's actions.
 */
export function isPlayerDialogueSpeaker(
  speaker: string | undefined | null,
  characterId: string | undefined | null,
  playerIdentity: ResolvedPlayerIdentity | null | undefined
): boolean {
  const trimmedSpeaker = (speaker || '').trim();
  const trimmedId = (characterId || '').trim();

  if (!trimmedSpeaker && !trimmedId) return false;
  if (trimmedSpeaker && normalizeComparisonKey(trimmedSpeaker) === 'narrator') {
    return false;
  }
  if (trimmedSpeaker && isGenericPlayerRoleLabel(trimmedSpeaker)) {
    return true;
  }
  if (trimmedId && isGenericPlayerRoleLabel(trimmedId)) {
    return true;
  }
  if (playerIdentity) {
    if (trimmedSpeaker && isPlayerReference(trimmedSpeaker, playerIdentity)) {
      return true;
    }
    if (trimmedId && isPlayerReference(trimmedId, playerIdentity)) {
      return true;
    }
  }
  return false;
}

export interface NormalizedTurnBeat {
  id: string;
  segmentIndex: number;
  narration: string;
  speaker: string;
  dialogue: string;
  characterId?: string;
  emotion?: string;
  expression?: string;
  vocalDelivery?: string;
}

export function getNormalizedTurnBeats(turn: StoryTurn): NormalizedTurnBeat[] {
  if (Array.isArray(turn.segments) && turn.segments.length > 0) {
    return turn.segments.map((seg, idx) => ({
      id: seg.id || `seg_${idx}`,
      segmentIndex: idx,
      narration: (seg.narration || '').trim(),
      speaker: (seg.speaker || '').trim(),
      dialogue: (seg.text || '').trim(),
      characterId: seg.characterId,
      emotion: seg.emotion,
      expression: seg.expression,
      vocalDelivery: seg.vocalDelivery,
    }));
  }

  return [
    {
      id: 'seg_0',
      segmentIndex: 0,
      narration: (turn.narration || '').trim(),
      speaker: (turn.speaker || '').trim(),
      dialogue: (turn.dialogue || '').trim(),
      emotion: turn.emotion,
      vocalDelivery: turn.vocalDelivery,
    },
  ];
}

export interface BuildAutoPlaybackPlanParams {
  turn: StoryTurn;
  turnAudioKey: string;
  currentSegmentIndex: number;
  isNarrativeDismissed: boolean;
  playerIdentity: ResolvedPlayerIdentity | null | undefined;
  characters: CharacterAsset[];
  bookId?: string | null;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  apiKey?: string;
  fishSettings?: FishAudioStoredSettings | null;
  messageToneOverrides?: Record<string, string>;
  customToneInputs?: Record<string, string>;
  recentHistory?: RecentDialogueTurnContext[];
  storyMemory?: StoryMemoryState | null;
}

function buildRelationshipHintsForSpeaker(
  speaker: string,
  storyMemory?: StoryMemoryState | null
): string[] {
  if (!storyMemory || !speaker) return [];
  const fullKey = normalizeComparisonKey(speaker);
  const firstToken = fullKey.split(/\s+/)[0];
  const matchesText = (entry?: string) => {
    if (!entry) return false;
    const n = normalizeComparisonKey(entry);
    return (
      (Boolean(fullKey) && n.includes(fullKey)) ||
      (Boolean(firstToken) && firstToken.length >= 3 && n.includes(firstToken))
    );
  };
  const rels = (storyMemory.relationships || [])
    .filter((r) => r.participants.some((p) => matchesText(p)) || matchesText(r.summary))
    .slice(0, 3)
    .map((r) => `${r.type}: ${r.summary}`);
  const agrees = (storyMemory.agreements || [])
    .filter((a) => a.participants.some((p) => matchesText(p)) || matchesText(a.summary))
    .slice(0, 2)
    .map((a) => `${a.status}: ${a.summary}`);
  return [...rels, ...agrees];
}

/**
 * Builds the chronological sequence of automatic playback steps starting from the player's
 * current position in `turn`.
 *
 * Strictly enforces:
 * 1. Narration always precedes dialogue within each beat and uses the Narrator voice
 *    (even when describing the player's actions).
 * 2. NPC dialogue (including NPC dialogue addressed to the player) uses the NPC's voice.
 * 3. Player dialogue is NEVER emitted as a TTS item — it becomes an explicit
 *    `player_boundary` step and stops speculative planning past that point.
 * 4. Choices at the end of a turn become an explicit `player_boundary` (`player_choices`).
 * 5. Turns without choices or a trailing player boundary emit `continue_generation`.
 */
export function buildAutoPlaybackPlanForTurn(
  params: BuildAutoPlaybackPlanParams
): AutoPlaybackStep[] {
  const {
    turn,
    turnAudioKey,
    currentSegmentIndex,
    isNarrativeDismissed,
    playerIdentity,
    characters,
    bookId,
    bookVoiceRouting,
    apiKey,
    fishSettings,
    messageToneOverrides = {},
    customToneInputs = {},
    recentHistory = [],
    storyMemory,
  } = params;

  const beats = getNormalizedTurnBeats(turn);
  const safeStart = Math.max(0, Math.min(currentSegmentIndex, Math.max(0, beats.length - 1)));
  const steps: AutoPlaybackStep[] = [];
  const narrativeEnabled = fishSettings?.narrativeTtsEnabled !== false;
  const inlineVocalCuesEnabled = fishSettings?.inlineVocalCuesEnabled !== false;

  for (let idx = safeStart; idx < beats.length; idx++) {
    const beat = beats[idx];
    const baseMessageId = `${turnAudioKey}_seg_${idx}`;
    const narrativeMessageId = `${baseMessageId}__narr`;

    const includeNarration =
      !(idx === safeStart && isNarrativeDismissed) &&
      Boolean(beat.narration) &&
      Boolean(stripMarkdownForNarrationTts(beat.narration).trim());

    if (includeNarration && narrativeEnabled) {
      steps.push({
        kind: 'audio',
        segmentIndex: idx,
        phase: 'narrative',
        beatKey: narrativeMessageId,
        label: 'Narration',
        speaker: 'Narrator',
        item: {
          mode: 'narrative',
          messageId: narrativeMessageId,
          narrationText: beat.narration,
          bookId,
          bookVoiceRouting,
          apiKey,
          toneOverride: 'auto',
        },
      });
    }

    const speakableDialogue = stripStageDirectionsForTts(beat.dialogue || '').trim();
    const hasVocalCueSpeech =
      !speakableDialogue &&
      inlineVocalCuesEnabled &&
      Boolean(beat.dialogue && /\[[^\]]+\]/.test(beat.dialogue)) &&
      buildTtsDeliveryPlan({
        dialogueText: beat.dialogue || '',
        inlineVocalCuesEnabled,
      }).steps.some((s) => s.kind === 'speech');
    const hasDialogue = Boolean(beat.dialogue && beat.dialogue.trim().length > 0);
    if (hasDialogue) {
      const isPlayerSpeech = isPlayerDialogueSpeaker(
        beat.speaker,
        beat.characterId,
        playerIdentity
      );

      if (isPlayerSpeech) {
        // Explicit player dialogue boundary: NEVER request TTS and stop preloading past here!
        steps.push({
          kind: 'player_boundary',
          segmentIndex: idx,
          reason: 'player_dialogue',
          label: beat.speaker || playerIdentity?.displayName || 'Your turn',
          speaker: beat.speaker || playerIdentity?.displayName || undefined,
        });
        return steps;
      }

      // Always emit a chronological dialogue step for non-player dialogue even when voice is
      // unregistered or disabled, so AutoStoryPlaybackController treats it as an explicit
      // manual progression boundary instead of silently skipping past the dialogue.
      if (speakableDialogue || hasVocalCueSpeech || hasDialogue) {
        const resolvedChar = beat.speaker
          ? resolveCharacterAsset(beat.characterId, beat.speaker, characters)
          : null;
        const toneSel = messageToneOverrides[baseMessageId] || 'auto';
        const effectiveToneOverride =
          toneSel === 'custom'
            ? customToneInputs[baseMessageId]?.trim() || 'auto'
            : toneSel;
        const priorBeatsHistory: RecentDialogueTurnContext[] = beats
          .slice(0, idx)
          .map((b) => ({
            speaker: b.speaker,
            dialogue: b.dialogue,
            narration: b.narration,
          }));

        steps.push({
          kind: 'audio',
          segmentIndex: idx,
          phase: 'dialogue',
          beatKey: baseMessageId,
          label: beat.speaker || 'Dialogue',
          speaker: beat.speaker || 'Speaker',
          item: {
            mode: 'dialogue',
            messageId: baseMessageId,
            speaker: beat.speaker || 'Speaker',
            characterId: beat.characterId || resolvedChar?.id || null,
            bookId,
            bookVoiceRouting,
            text: beat.dialogue,
            apiKey,
            narrationText: beat.narration || undefined,
            character: resolvedChar,
            allCharacters: characters,
            isProtagonist: false,
            aiEmotion: beat.emotion || null,
            aiExpression: beat.expression || null,
            aiVocalDelivery: beat.vocalDelivery || null,
            recentHistory: [...recentHistory, ...priorBeatsHistory].slice(-5),
            relationshipHints: buildRelationshipHintsForSpeaker(beat.speaker, storyMemory),
            inlineVocalCuesEnabled,
            toneOverride: effectiveToneOverride,
          },
        });
      }
    }
  }

  const lastSegmentIndex = Math.max(0, beats.length - 1);
  if (Array.isArray(turn.choices) && turn.choices.length > 0) {
    steps.push({
      kind: 'player_boundary',
      segmentIndex: lastSegmentIndex,
      reason: 'player_choices',
      label: 'Your turn',
    });
  } else {
    steps.push({
      kind: 'continue_generation',
      segmentIndex: lastSegmentIndex,
    });
  }

  return steps;
}

export interface StreamedBeatPreview {
  segmentIndex: number;
  narration?: string;
  speaker?: string;
  text?: string;
  characterId?: string;
  emotion?: string;
  expression?: string;
}

/**
 * Incrementally extracts completed story beat objects from partially streamed JSON text
 * produced by either Gemini or DeepSeek, so eligible narration and NPC dialogue audio can
 * begin preparing BEFORE the full AI response finishes.
 */
export function extractCompletedSegmentsFromPartialJson(
  rawText: string
): StreamedBeatPreview[] {
  if (!rawText || typeof rawText !== 'string') return [];

  const results: StreamedBeatPreview[] = [];

  // 1. Prefer `"segments": [ { ... }, { ... } ]` array objects as soon as each object closes
  const segArrayMatch = rawText.match(/"segments"\s*:\s*\[/);
  if (segArrayMatch && segArrayMatch.index !== undefined) {
    const startIdx = segArrayMatch.index + segArrayMatch[0].length;
    let inString = false;
    let escaped = false;
    let depth = 0;
    let objStart = -1;

    for (let i = startIdx; i < rawText.length; i++) {
      const ch = rawText[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        if (depth === 0) {
          objStart = i;
        }
        depth++;
      } else if (ch === '}') {
        if (depth > 0) {
          depth--;
          if (depth === 0 && objStart !== -1) {
            const snippet = rawText.slice(objStart, i + 1);
            objStart = -1;
            try {
              const parsed = JSON.parse(snippet);
              if (parsed && typeof parsed === 'object') {
                results.push({
                  segmentIndex: results.length,
                  narration:
                    typeof parsed.narration === 'string'
                      ? parsed.narration.trim()
                      : typeof parsed.narrative === 'string'
                      ? parsed.narrative.trim()
                      : undefined,
                  speaker:
                    typeof parsed.speaker === 'string' ? parsed.speaker.trim() : undefined,
                  text:
                    typeof parsed.text === 'string'
                      ? parsed.text.trim()
                      : typeof parsed.dialogue === 'string'
                      ? parsed.dialogue.trim()
                      : undefined,
                  characterId:
                    typeof parsed.characterId === 'string'
                      ? parsed.characterId.trim()
                      : undefined,
                  emotion:
                    typeof parsed.emotion === 'string' ? parsed.emotion.trim() : undefined,
                  expression:
                    typeof parsed.expression === 'string' ? parsed.expression.trim() : undefined,
                });
              }
            } catch {
              // Ignore malformed partial object
            }
          }
        }
      } else if (ch === ']' && depth === 0) {
        break;
      }
    }

    if (results.length > 0) {
      return results;
    }
  }

  // 2. Fallback: single-beat top-level JSON strings (extract completed `"narration"` / `"dialogue"` strings)
  const extractCompleteJsonStringField = (fieldName: string): string | undefined => {
    const pattern = new RegExp(`"${fieldName}"\\s*:\\s*"`);
    const match = rawText.match(pattern);
    if (!match || match.index === undefined) return undefined;
    const strStart = match.index + match[0].length - 1;
    let esc = false;
    for (let i = strStart + 1; i < rawText.length; i++) {
      const ch = rawText[i];
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === '"') {
        try {
          const val = JSON.parse(rawText.slice(strStart, i + 1));
          return typeof val === 'string' ? val.trim() : undefined;
        } catch {
          return undefined;
        }
      }
    }
    return undefined;
  };

  const topNarration =
    extractCompleteJsonStringField('narration') || extractCompleteJsonStringField('narrative');
  const topSpeaker = extractCompleteJsonStringField('speaker');
  const topDialogue =
    extractCompleteJsonStringField('dialogue') || extractCompleteJsonStringField('text');

  if (topNarration || topDialogue) {
    results.push({
      segmentIndex: 0,
      ...(topNarration ? { narration: topNarration } : {}),
      ...(topSpeaker ? { speaker: topSpeaker } : {}),
      ...(topDialogue ? { text: topDialogue } : {}),
    });
  }

  return results;
}

/**
 * Converts completed mid-stream beat previews into eligible audio items for early preloading,
 * preserving chronological order and stopping immediately at any player dialogue boundary.
 */
export function buildStreamedPreloadSteps(params: {
  previews: StreamedBeatPreview[];
  streamRequestId: string;
  playerIdentity: ResolvedPlayerIdentity | null | undefined;
  characters: CharacterAsset[];
  bookId?: string | null;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  apiKey?: string;
  fishSettings?: FishAudioStoredSettings | null;
  recentHistory?: RecentDialogueTurnContext[];
  storyMemory?: StoryMemoryState | null;
  maxItems?: number;
}): AutoPlaybackAudioStep[] {
  const {
    previews,
    streamRequestId,
    playerIdentity,
    characters,
    bookId,
    bookVoiceRouting,
    apiKey,
    fishSettings,
    recentHistory = [],
    storyMemory,
    maxItems = DEFAULT_PRELOAD_LOOKAHEAD,
  } = params;

  const narrativeEnabled = fishSettings?.narrativeTtsEnabled !== false;
  const dialogueEnabled = fishSettings?.dialogueTtsEnabled !== false;
  const inlineVocalCuesEnabled = fishSettings?.inlineVocalCuesEnabled !== false;
  const steps: AutoPlaybackAudioStep[] = [];

  for (const seg of previews) {
    if (steps.length >= maxItems) break;
    const baseId = `stream_${streamRequestId}_seg_${seg.segmentIndex}`;

    if (
      narrativeEnabled &&
      seg.narration &&
      stripMarkdownForNarrationTts(seg.narration).trim()
    ) {
      steps.push({
        kind: 'audio',
        segmentIndex: seg.segmentIndex,
        phase: 'narrative',
        beatKey: `${baseId}__narr`,
        label: 'Narration',
        speaker: 'Narrator',
        item: {
          mode: 'narrative',
          messageId: `${baseId}__narr`,
          narrationText: seg.narration,
          bookId,
          bookVoiceRouting,
          apiKey,
          toneOverride: 'auto',
        },
      });
    }

    if (steps.length >= maxItems) break;

    if (seg.text && seg.text.trim()) {
      const isPlayerSpeech = isPlayerDialogueSpeaker(
        seg.speaker,
        seg.characterId,
        playerIdentity
      );
      if (isPlayerSpeech) {
        // Stop speculative preloading immediately at player dialogue boundary
        break;
      }

      const hasSpoken = Boolean(stripStageDirectionsForTts(seg.text).trim());
      const hasVocalCueSpeech =
        !hasSpoken &&
        inlineVocalCuesEnabled &&
        /\[[^\]]+\]/.test(seg.text) &&
        buildTtsDeliveryPlan({
          dialogueText: seg.text,
          inlineVocalCuesEnabled,
        }).steps.some((s) => s.kind === 'speech');

      if (dialogueEnabled && (hasSpoken || hasVocalCueSpeech)) {
        const resolvedChar = seg.speaker
          ? resolveCharacterAsset(seg.characterId, seg.speaker, characters)
          : null;
        if (fishSettings) {
          const routing = resolveCharacterTtsRouting({
            characterId: seg.characterId || resolvedChar?.id || null,
            speakerName: seg.speaker,
            isProtagonist: false,
            bookId,
            bookVoiceRouting,
            settings: fishSettings,
          });
          const registration = lookupRegisteredCharacterVoice({
            speakerName: seg.speaker,
            character: resolvedChar,
            customVoiceMap: fishSettings.characterVoices,
          });
          if (routing.voiceDisabled || !registration.hasRegisteredVoice) {
            // Stop speculative preloading at unvoiced / disabled-voice manual boundary
            break;
          }
        }
        steps.push({
          kind: 'audio',
          segmentIndex: seg.segmentIndex,
          phase: 'dialogue',
          beatKey: baseId,
          label: seg.speaker || 'Dialogue',
          speaker: seg.speaker || 'Speaker',
          item: {
            mode: 'dialogue',
            messageId: baseId,
            speaker: seg.speaker || 'Speaker',
            characterId: seg.characterId || resolvedChar?.id || null,
            bookId,
            bookVoiceRouting,
            text: seg.text,
            apiKey,
            narrationText: seg.narration || undefined,
            character: resolvedChar,
            allCharacters: characters,
            isProtagonist: false,
            aiEmotion: seg.emotion || null,
            aiExpression: seg.expression || null,
            recentHistory: recentHistory.slice(-4),
            relationshipHints: buildRelationshipHintsForSpeaker(
              seg.speaker || '',
              storyMemory
            ),
            inlineVocalCuesEnabled,
            toneOverride: 'auto',
          },
        });
      }
    }
  }

  return steps;
}

interface QueueSlot {
  beatKey: string;
  fingerprint: string;
  step: AutoPlaybackAudioStep;
  status: PreloadQueueItemStatus;
  controller: AbortController | null;
  errorMessage?: string;
}

export interface PreloadQueueStatusSummary {
  nextStatus: PreloadQueueItemStatus;
  nextLabel: string | null;
  readyCount: number;
  preparingCount: number;
  errorMessage: string | null;
}

export interface AudioPreparationQueueOptions {
  lookaheadCount?: number;
  maxConcurrency?: number;
  requestTimeoutMs?: number;
  onStatusChange?: () => void;
}

/**
 * Controlled lookahead audio preparation queue.
 * - Keeps the next 2–3 eligible narration & NPC dialogue segments prepared ahead of playback.
 * - Respects provider rate limits via bounded concurrency (`maxConcurrency`).
 * - Associates every prepared item with its resolved fingerprint (beat/mode/text/voice/model).
 * - Automatically invalidates stale items when beat, text, speaker, or voice settings change.
 * - Strictly skips player dialogue items and cleans up all controllers on stop/cancel.
 */
export class AudioPreparationQueue {
  private readonly ttsService: FishAudioService;
  private readonly lookaheadCount: number;
  private readonly maxConcurrency: number;
  private readonly requestTimeoutMs: number;
  private readonly onStatusChange?: () => void;

  private slots = new Map<string, QueueSlot>();
  private orderedKeys: string[] = [];
  private activeCount = 0;
  private queueGeneration = 0;

  constructor(ttsService: FishAudioService, options?: AudioPreparationQueueOptions) {
    this.ttsService = ttsService;
    this.lookaheadCount = options?.lookaheadCount ?? DEFAULT_PRELOAD_LOOKAHEAD;
    this.maxConcurrency = options?.maxConcurrency ?? DEFAULT_PRELOAD_CONCURRENCY;
    this.requestTimeoutMs = options?.requestTimeoutMs ?? DEFAULT_TTS_REQUEST_TIMEOUT_MS;
    this.onStatusChange = options?.onStatusChange;
  }

  /**
   * Synchronizes the preparation queue to the given ordered list of upcoming eligible audio steps
   * (capped to `lookaheadCount`). Aborts and removes obsolete entries automatically.
   */
  syncUpcoming(upcomingSteps: AutoPlaybackAudioStep[]): void {
    const windowSteps = upcomingSteps.slice(0, this.lookaheadCount);
    const nextFingerprints = new Set<string>();
    const nextOrderedKeys: string[] = [];

    for (const step of windowSteps) {
      const desc = this.ttsService.resolveClipDescriptor(step.item);
      if (
        desc.isPlayerDialogue ||
        desc.voiceDisabled ||
        !desc.hasRegisteredVoice ||
        !desc.enabled ||
        !desc.hasPlayableAudio
      ) {
        continue;
      }
      if (nextFingerprints.has(desc.fingerprint)) {
        continue;
      }
      nextFingerprints.add(desc.fingerprint);
      nextOrderedKeys.push(desc.fingerprint);

      const alreadyCached = this.ttsService.isClipPrepared(step.item);
      const existing = this.slots.get(desc.fingerprint);
      if (existing) {
        existing.beatKey = step.beatKey;
        existing.step = step;
        if (alreadyCached && existing.status !== 'ready') {
          existing.status = 'ready';
          existing.errorMessage = undefined;
        }
      } else {
        this.slots.set(desc.fingerprint, {
          beatKey: step.beatKey,
          fingerprint: desc.fingerprint,
          step,
          status: alreadyCached ? 'ready' : 'queued',
          controller: null,
        });
      }
    }

    // Abort and prune any slots no longer in the upcoming lookahead window
    for (const [fp, slot] of Array.from(this.slots.entries())) {
      if (!nextFingerprints.has(fp)) {
        if (slot.controller) {
          try {
            slot.controller.abort();
          } catch {
            // ignore
          }
          slot.controller = null;
        }
        this.slots.delete(fp);
      }
    }

    this.orderedKeys = nextOrderedKeys;
    this.pump();
    this.onStatusChange?.();
  }

  /**
   * Adds newly available mid-stream beats (from Gemini/DeepSeek streaming) without discarding
   * already-ready items in the current lookahead window.
   */
  enqueueStreamed(streamedSteps: AutoPlaybackAudioStep[]): void {
    if (!streamedSteps.length) return;
    let added = false;
    for (const step of streamedSteps) {
      if (this.orderedKeys.length >= this.lookaheadCount) break;
      const desc = this.ttsService.resolveClipDescriptor(step.item);
      if (
        desc.isPlayerDialogue ||
        desc.voiceDisabled ||
        !desc.hasRegisteredVoice ||
        !desc.enabled ||
        !desc.hasPlayableAudio
      ) {
        continue;
      }
      if (this.slots.has(desc.fingerprint)) continue;

      const alreadyCached = this.ttsService.isClipPrepared(step.item);
      this.slots.set(desc.fingerprint, {
        beatKey: step.beatKey,
        fingerprint: desc.fingerprint,
        step,
        status: alreadyCached ? 'ready' : 'queued',
        controller: null,
      });
      this.orderedKeys.push(desc.fingerprint);
      added = true;
    }

    if (added) {
      this.pump();
      this.onStatusChange?.();
    }
  }

  /**
   * Cancels all pending preparation requests and clears all queue tracking state.
   */
  cancelAll(): void {
    this.queueGeneration++;
    for (const slot of this.slots.values()) {
      if (slot.controller) {
        try {
          slot.controller.abort();
        } catch {
          // ignore
        }
        slot.controller = null;
      }
    }
    this.slots.clear();
    this.orderedKeys = [];
    this.activeCount = 0;
    this.ttsService.cancelAllPreparations();
    this.onStatusChange?.();
  }

  getStatusSummary(nextStep?: AutoPlaybackAudioStep | null): PreloadQueueStatusSummary {
    let readyCount = 0;
    let preparingCount = 0;
    for (const fp of this.orderedKeys) {
      const slot = this.slots.get(fp);
      if (!slot) continue;
      if (slot.status === 'ready' || this.ttsService.isClipPrepared(slot.step.item)) {
        readyCount++;
      } else if (slot.status === 'preparing' || slot.status === 'queued') {
        preparingCount++;
      }
    }

    if (!nextStep) {
      return {
        nextStatus: readyCount > 0 ? 'ready' : preparingCount > 0 ? 'preparing' : 'unavailable',
        nextLabel: null,
        readyCount,
        preparingCount,
        errorMessage: null,
      };
    }

    const desc = this.ttsService.resolveClipDescriptor(nextStep.item);
    if (
      desc.isPlayerDialogue ||
      desc.voiceDisabled ||
      !desc.hasRegisteredVoice ||
      !desc.enabled ||
      !desc.hasPlayableAudio
    ) {
      return {
        nextStatus: 'unavailable',
        nextLabel: nextStep.label,
        readyCount,
        preparingCount,
        errorMessage: null,
      };
    }

    if (this.ttsService.isClipPrepared(nextStep.item)) {
      return {
        nextStatus: 'ready',
        nextLabel: nextStep.label,
        readyCount: Math.max(1, readyCount),
        preparingCount,
        errorMessage: null,
      };
    }

    const slot = this.slots.get(desc.fingerprint);
    if (!slot) {
      return {
        nextStatus: 'unavailable',
        nextLabel: nextStep.label,
        readyCount,
        preparingCount,
        errorMessage: null,
      };
    }

    return {
      nextStatus: slot.status === 'queued' ? 'preparing' : slot.status,
      nextLabel: nextStep.label,
      readyCount,
      preparingCount,
      errorMessage: slot.errorMessage || null,
    };
  }

  private pump(): void {
    const gen = this.queueGeneration;
    while (this.activeCount < this.maxConcurrency) {
      let nextSlot: QueueSlot | null = null;
      for (const fp of this.orderedKeys) {
        const slot = this.slots.get(fp);
        if (slot && slot.status === 'queued') {
          nextSlot = slot;
          break;
        }
      }
      if (!nextSlot) break;

      if (this.ttsService.isClipPrepared(nextSlot.step.item)) {
        nextSlot.status = 'ready';
        nextSlot.errorMessage = undefined;
        this.onStatusChange?.();
        continue;
      }

      const controller = new AbortController();
      nextSlot.status = 'preparing';
      nextSlot.controller = controller;
      this.activeCount++;
      this.onStatusChange?.();

      const targetSlot = nextSlot;
      void this.ttsService
        .prepareClip(targetSlot.step.item, {
          signal: controller.signal,
          timeoutMs: this.requestTimeoutMs,
          isBackgroundPreload: true,
        })
        .then((res) => {
          if (gen !== this.queueGeneration) return;
          if (this.slots.get(targetSlot.fingerprint) !== targetSlot) return;
          targetSlot.controller = null;
          if (res.status === 'ready') {
            targetSlot.status = 'ready';
            targetSlot.errorMessage = undefined;
          } else if (res.status === 'aborted') {
            targetSlot.status = 'unavailable';
          } else {
            targetSlot.status = 'unavailable';
          }
        })
        .catch((err: any) => {
          if (gen !== this.queueGeneration) return;
          if (this.slots.get(targetSlot.fingerprint) !== targetSlot) return;
          targetSlot.controller = null;
          targetSlot.status = 'error';
          targetSlot.errorMessage = err?.message || 'Audio preparation failed.';
        })
        .finally(() => {
          if (gen === this.queueGeneration) {
            this.activeCount = Math.max(0, this.activeCount - 1);
            this.onStatusChange?.();
            this.pump();
          }
        });
    }
  }
}

export interface AutoPlaybackTurnContext {
  turn: StoryTurn;
  turnAudioKey: string;
  currentSegmentIndex: number;
  isNarrativeDismissed: boolean;
  isGenerating: boolean;
  hasBlockingModal?: boolean;
  playerIdentity: ResolvedPlayerIdentity | null | undefined;
  characters: CharacterAsset[];
  bookId?: string | null;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  apiKey?: string;
  fishSettings?: FishAudioStoredSettings | null;
  messageToneOverrides?: Record<string, string>;
  customToneInputs?: Record<string, string>;
  recentHistory?: RecentDialogueTurnContext[];
  storyMemory?: StoryMemoryState | null;
}

export interface AutoStoryPlaybackCallbacks {
  onDismissNarrative: () => void;
  onAdvanceDialogueSegment: () => void;
  onRequestContinueGeneration: (signal: AbortSignal) => void | Promise<void>;
  onAbortGeneration?: () => void;
  onAudioError?: (error: FishAudioTtsError | Error) => void;
  onStateChange?: (snapshot: AutoPlaybackSnapshot) => void;
}

export interface AutoStoryPlaybackControllerOptions {
  lookaheadCount?: number;
  maxConcurrency?: number;
  requestTimeoutMs?: number;
  /**
   * Optional explicit opt-in to auto-advance past a failed TTS beat after `errorFallbackAdvanceMs`.
   * Defaults to `false` so TTS failures NEVER skip dialogue automatically unless explicitly configured.
   */
  autoAdvanceOnTtsError?: boolean;
  errorFallbackAdvanceMs?: number;
}

/**
 * Stateful Automatic Story Playback orchestrator.
 *
 * Coordinates:
 * - Playing narration (Narrator voice) and NPC dialogue (NPC voice) in chronological order.
 * - Preloading the next 2–3 eligible audio segments while the current clip plays.
 * - Pausing cleanly at player dialogue or choice boundaries ("Your turn") without ever
 *   requesting TTS for the player or auto-submitting player actions.
 * - Pausing cleanly for manual progression whenever a character has no registered voice,
 *   has voice generation disabled, or experiences a TTS failure (never skipping dialogue).
 * - Automatically resuming after the player advances or submits input and a voiced beat arrives.
 * - Coordinating streaming partial-beat audio preparation across Gemini & DeepSeek.
 * - Immediate Stop cancellation with stale-session & stale-request protection.
 */
export class AutoStoryPlaybackController {
  private readonly ttsService: FishAudioService;
  private readonly callbacks: AutoStoryPlaybackCallbacks;
  private readonly preloadQueue: AudioPreparationQueue;
  private readonly requestTimeoutMs: number;
  private readonly autoAdvanceOnTtsError: boolean;
  private readonly errorFallbackAdvanceMs: number;

  private snapshot: AutoPlaybackSnapshot = createInitialAutoPlaybackSnapshot();
  private sessionToken = 0;
  private stepToken = 0;
  private activePlayAbortController: AbortController | null = null;
  private activeGenAbortController: AbortController | null = null;
  private fallbackAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastContext: AutoPlaybackTurnContext | null = null;
  private lastPlannedNextAudio: AutoPlaybackAudioStep | null = null;
  private activeBeatKeyInFlight: string | null = null;
  private haltedErrorBeatKey: string | null = null;
  private completedFinalBeatKey: string | null = null;
  private lastGenerationTriggerKey: string | null = null;

  constructor(
    ttsService: FishAudioService,
    callbacks: AutoStoryPlaybackCallbacks,
    options?: AutoStoryPlaybackControllerOptions
  ) {
    this.ttsService = ttsService;
    this.callbacks = callbacks;
    this.requestTimeoutMs = options?.requestTimeoutMs ?? DEFAULT_TTS_REQUEST_TIMEOUT_MS;
    this.autoAdvanceOnTtsError = Boolean(options?.autoAdvanceOnTtsError);
    this.errorFallbackAdvanceMs =
      options?.errorFallbackAdvanceMs ?? DEFAULT_ERROR_FALLBACK_ADVANCE_MS;

    this.preloadQueue = new AudioPreparationQueue(ttsService, {
      lookaheadCount: options?.lookaheadCount ?? DEFAULT_PRELOAD_LOOKAHEAD,
      maxConcurrency: options?.maxConcurrency ?? DEFAULT_PRELOAD_CONCURRENCY,
      requestTimeoutMs: this.requestTimeoutMs,
      onStatusChange: () => {
        if (!this.snapshot.isActive) return;
        this.refreshPreloadSnapshot();
      },
    });

    this.ttsService.subscribe((ttsState) => {
      if (!this.snapshot.isActive) return;
      if (
        this.snapshot.status !== 'playing' &&
        this.snapshot.status !== 'paused' &&
        this.snapshot.status !== 'preparing'
      ) {
        return;
      }
      const segIdx = ttsState.activePerformanceSegmentIndex ?? null;
      const segCount = ttsState.activePerformanceSegmentCount ?? 0;
      if (
        segIdx !== this.snapshot.activePerformanceSegmentIndex ||
        segCount !== this.snapshot.activePerformanceSegmentCount
      ) {
        this.emitSnapshot({
          activePerformanceSegmentIndex: segIdx,
          activePerformanceSegmentCount: segCount,
        });
      }
    });
  }

  getSnapshot(): AutoPlaybackSnapshot {
    return { ...this.snapshot };
  }

  isActive(): boolean {
    return this.snapshot.isActive;
  }

  private emitSnapshot(partial: Partial<AutoPlaybackSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
      sessionToken: this.sessionToken,
    };
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  private refreshPreloadSnapshot(): void {
    const summary = this.preloadQueue.getStatusSummary(this.lastPlannedNextAudio);
    if (
      summary.nextStatus !== this.snapshot.nextAudioStatus ||
      summary.nextLabel !== this.snapshot.nextAudioLabel ||
      summary.readyCount !== this.snapshot.readyAheadCount ||
      summary.preparingCount !== this.snapshot.preparingAheadCount
    ) {
      this.emitSnapshot({
        nextAudioStatus: summary.nextStatus,
        nextAudioLabel: summary.nextLabel,
        readyAheadCount: summary.readyCount,
        preparingAheadCount: summary.preparingCount,
      });
    }
  }

  private clearFallbackTimer(): void {
    if (this.fallbackAdvanceTimer) {
      clearTimeout(this.fallbackAdvanceTimer);
      this.fallbackAdvanceTimer = null;
    }
  }

  private abortCurrentStep(): void {
    this.stepToken++;
    this.activeBeatKeyInFlight = null;
    this.clearFallbackTimer();
    if (this.activePlayAbortController) {
      try {
        this.activePlayAbortController.abort();
      } catch {
        // ignore
      }
      this.activePlayAbortController = null;
    }
  }

  /**
   * Starts automatic story playback from the current story position.
   */
  start(ctx: AutoPlaybackTurnContext): void {
    this.sessionToken++;
    this.abortCurrentStep();
    this.haltedErrorBeatKey = null;
    this.completedFinalBeatKey = null;
    this.lastGenerationTriggerKey = null;
    this.lastContext = ctx;

    this.emitSnapshot({
      isActive: true,
      status: ctx.isGenerating ? 'generating_next' : 'preparing',
      boundaryReason: null,
      activeBeatKey: null,
      activeMode: null,
      activeLabel: null,
      activeFromCache: false,
      errorMessage: null,
      isAuthOrCreditError: false,
    });

    this.evaluateContext(ctx);
  }

  /**
   * Immediately halts automatic story playback, active audio, pending TTS fetches,
   * audio preload queue, and any auto-triggered story generation.
   * Never modifies story progress or submits player input.
   */
  stop(): void {
    const wasActive = this.snapshot.isActive;
    this.sessionToken++;
    this.abortCurrentStep();
    this.lastPlannedNextAudio = null;
    this.haltedErrorBeatKey = null;
    this.completedFinalBeatKey = null;
    this.lastGenerationTriggerKey = null;

    if (this.activeGenAbortController) {
      try {
        this.activeGenAbortController.abort();
      } catch {
        // ignore
      }
      this.activeGenAbortController = null;
      this.callbacks.onAbortGeneration?.();
    }

    this.preloadQueue.cancelAll();
    this.ttsService.stop();

    if (wasActive || this.snapshot.status !== 'stopped') {
      this.snapshot = {
        ...createInitialAutoPlaybackSnapshot(),
        sessionToken: this.sessionToken,
      };
      this.callbacks.onStateChange?.(this.getSnapshot());
    }
  }

  /**
   * Pauses active Automatic Story Playback while preserving exact playback position
   * (including the current Drama 3 performance segment index and any active pause gap).
   */
  pause(): boolean {
    if (!this.snapshot.isActive) return false;
    if (this.snapshot.status !== 'playing') return false;
    const res = this.ttsService.pause();
    if (res.action !== 'paused') return false;
    const ttsState = this.ttsService.getState();
    this.emitSnapshot({
      status: 'paused',
      activePerformanceSegmentIndex:
        ttsState.activePerformanceSegmentIndex ?? this.snapshot.activePerformanceSegmentIndex,
      activePerformanceSegmentCount:
        ttsState.activePerformanceSegmentCount ?? this.snapshot.activePerformanceSegmentCount,
    });
    return true;
  }

  /**
   * Resumes paused Automatic Story Playback from the exact preserved segment and position.
   */
  async resume(): Promise<boolean> {
    if (!this.snapshot.isActive) return false;
    if (this.snapshot.status !== 'paused') return false;
    const res = await this.ttsService.resume();
    if (res.action !== 'resumed') return false;
    const ttsState = this.ttsService.getState();
    this.emitSnapshot({
      status: 'playing',
      activePerformanceSegmentIndex:
        ttsState.activePerformanceSegmentIndex ?? this.snapshot.activePerformanceSegmentIndex,
      activePerformanceSegmentCount:
        ttsState.activePerformanceSegmentCount ?? this.snapshot.activePerformanceSegmentCount,
    });
    return true;
  }

  /**
   * Re-synchronizes automatic playback with the latest rendered turn, segment, narration
   * dismissal state, generation state, or voice settings.
   */
  syncTurnState(ctx: AutoPlaybackTurnContext): void {
    this.lastContext = ctx;
    if (!this.snapshot.isActive) {
      return;
    }
    this.evaluateContext(ctx);
  }

  /**
   * Called when Fish Audio voice mappings, narrator voice, model, or tone settings change.
   * Invalidates obsolete cached clips, cancels outdated preloads, and re-prepares eligible
   * upcoming clips using the new voice configuration.
   */
  handleVoiceSettingsChanged(updatedCtx?: AutoPlaybackTurnContext): void {
    const ctx = updatedCtx || this.lastContext;
    if (updatedCtx) {
      this.lastContext = updatedCtx;
    }

    this.haltedErrorBeatKey = null;
    this.ttsService.invalidateCacheForCurrentSettings(ctx?.bookId, ctx?.bookVoiceRouting);
    this.preloadQueue.cancelAll();

    if (!this.snapshot.isActive || !ctx) {
      return;
    }

    // Re-plan and re-prepare upcoming clips immediately with the updated voices
    const plan = buildAutoPlaybackPlanForTurn({
      turn: ctx.turn,
      turnAudioKey: ctx.turnAudioKey,
      currentSegmentIndex: ctx.currentSegmentIndex,
      isNarrativeDismissed: ctx.isNarrativeDismissed,
      playerIdentity: ctx.playerIdentity,
      characters: ctx.characters,
      bookId: ctx.bookId,
      bookVoiceRouting: ctx.bookVoiceRouting,
      apiKey: ctx.apiKey,
      fishSettings: ctx.fishSettings,
      messageToneOverrides: ctx.messageToneOverrides,
      customToneInputs: ctx.customToneInputs,
      recentHistory: ctx.recentHistory,
      storyMemory: ctx.storyMemory,
    });

    const audioSteps = plan.filter(
      (s): s is AutoPlaybackAudioStep => s.kind === 'audio'
    );
    const lookahead =
      this.activeBeatKeyInFlight && audioSteps[0]?.beatKey === this.activeBeatKeyInFlight
        ? audioSteps.slice(1)
        : audioSteps;
    this.lastPlannedNextAudio = lookahead[0] || null;
    this.preloadQueue.syncUpcoming(lookahead);
    this.refreshPreloadSnapshot();
  }

  /**
   * Called when Gemini or DeepSeek emits incremental streamed JSON text while generating
   * the next story turn. Extracts completed beats early and enqueues eligible narration /
   * NPC dialogue into the preload queue (stopping at any player dialogue boundary).
   */
  handleStreamedGenerationText(
    accumulatedText: string,
    streamRequestId: string,
    ctxOverride?: Pick<
      AutoPlaybackTurnContext,
      | 'playerIdentity'
      | 'characters'
      | 'bookId'
      | 'bookVoiceRouting'
      | 'apiKey'
      | 'fishSettings'
      | 'recentHistory'
      | 'storyMemory'
    >
  ): number {
    if (!this.snapshot.isActive) return 0;
    const baseCtx = ctxOverride || this.lastContext;
    if (!baseCtx) return 0;

    const previews = extractCompletedSegmentsFromPartialJson(accumulatedText);
    if (previews.length === 0) return 0;

    const streamedSteps = buildStreamedPreloadSteps({
      previews,
      streamRequestId,
      playerIdentity: baseCtx.playerIdentity,
      characters: baseCtx.characters,
      bookId: baseCtx.bookId,
      bookVoiceRouting: baseCtx.bookVoiceRouting,
      apiKey: baseCtx.apiKey,
      fishSettings: baseCtx.fishSettings,
      recentHistory: baseCtx.recentHistory,
      storyMemory: baseCtx.storyMemory,
      maxItems: DEFAULT_PRELOAD_LOOKAHEAD,
    });

    if (streamedSteps.length > 0) {
      this.lastPlannedNextAudio = streamedSteps[0];
      this.preloadQueue.enqueueStreamed(streamedSteps);
      this.refreshPreloadSnapshot();
    }
    return streamedSteps.length;
  }

  private evaluateContext(ctx: AutoPlaybackTurnContext): void {
    const mySession = this.sessionToken;

    if (ctx.hasBlockingModal) {
      // Do not advance behind an open blocking modal (e.g. Canon Review)
      this.abortCurrentStep();
      this.ttsService.stop();
      return;
    }

    if (ctx.isGenerating) {
      // Story generation is in flight (either auto-triggered or after player input)
      this.abortCurrentStep();
      if (this.snapshot.status !== 'generating_next') {
        // Free lookahead slots from the completed previous turn so streamed beats can use all 3 slots
        this.lastPlannedNextAudio = null;
        this.preloadQueue.syncUpcoming([]);
      }
      this.emitSnapshot({
        status: 'generating_next',
        boundaryReason: null,
        activeBeatKey: null,
        activeMode: null,
        activeLabel: null,
        activeFromCache: false,
        errorMessage: null,
      });
      return;
    }

    // Clear auto-gen abort handle once generation has completed
    this.activeGenAbortController = null;

    const plan = buildAutoPlaybackPlanForTurn({
      turn: ctx.turn,
      turnAudioKey: ctx.turnAudioKey,
      currentSegmentIndex: ctx.currentSegmentIndex,
      isNarrativeDismissed: ctx.isNarrativeDismissed,
      playerIdentity: ctx.playerIdentity,
      characters: ctx.characters,
      bookId: ctx.bookId,
      bookVoiceRouting: ctx.bookVoiceRouting,
      apiKey: ctx.apiKey,
      fishSettings: ctx.fishSettings,
      messageToneOverrides: ctx.messageToneOverrides,
      customToneInputs: ctx.customToneInputs,
      recentHistory: ctx.recentHistory,
      storyMemory: ctx.storyMemory,
    });

    let activePlan = plan;
    if (
      this.completedFinalBeatKey &&
      activePlan[0]?.kind === 'audio' &&
      activePlan[0].beatKey === this.completedFinalBeatKey
    ) {
      activePlan = activePlan.slice(1);
    } else if (
      this.completedFinalBeatKey &&
      activePlan[0]?.kind === 'audio' &&
      activePlan[0].beatKey !== this.completedFinalBeatKey
    ) {
      // User moved to a different turn or segment; clear the completed marker
      this.completedFinalBeatKey = null;
    }

    const firstStep = activePlan[0];
    if (!firstStep) {
      this.abortCurrentStep();
      this.lastPlannedNextAudio = null;
      this.preloadQueue.syncUpcoming([]);
      this.emitSnapshot({
        status: 'waiting_for_player_input',
        boundaryReason: 'player_choices',
        activeBeatKey: null,
        activeMode: null,
        activeLabel: 'Your turn',
        activeFromCache: false,
      });
      return;
    }

    // Case 1: Explicit player input boundary (player dialogue OR player choices)
    if (firstStep.kind === 'player_boundary') {
      this.abortCurrentStep();
      this.ttsService.stop();
      this.lastPlannedNextAudio = null;
      // Stop preloading past the player input boundary
      this.preloadQueue.syncUpcoming([]);
      this.emitSnapshot({
        status: 'waiting_for_player_input',
        boundaryReason: firstStep.reason,
        activeBeatKey: null,
        activeMode: null,
        activeLabel: firstStep.label || 'Your turn',
        activeFromCache: false,
        nextAudioStatus: 'unavailable',
        nextAudioLabel: null,
        readyAheadCount: 0,
        preparingAheadCount: 0,
        errorMessage: null,
      });
      return;
    }

    // Case 2: Current generated sequence has no remaining playable beats and no player choices
    if (firstStep.kind === 'continue_generation') {
      this.abortCurrentStep();
      this.lastPlannedNextAudio = null;
      const triggerKey = `${ctx.turnAudioKey}__seg_${ctx.currentSegmentIndex}__continue`;
      if (this.lastGenerationTriggerKey === triggerKey) {
        return;
      }
      this.lastGenerationTriggerKey = triggerKey;

      const genController = new AbortController();
      this.activeGenAbortController = genController;
      this.emitSnapshot({
        status: 'generating_next',
        boundaryReason: null,
        activeBeatKey: null,
        activeMode: null,
        activeLabel: null,
        activeFromCache: false,
        errorMessage: null,
      });
      void this.callbacks.onRequestContinueGeneration(genController.signal);
      return;
    }

    // Case 3: Audio beat (narration or NPC dialogue)
    // Check if the first audio step belongs to a FUTURE segment (e.g. current beat was narrative-only
    // with narration TTS disabled) — align UI cleanly without ever skipping unvoiced dialogue.
    if (firstStep.segmentIndex > ctx.currentSegmentIndex) {
      this.abortCurrentStep();
      if (!ctx.isNarrativeDismissed && getNormalizedTurnBeats(ctx.turn)[ctx.currentSegmentIndex]?.narration) {
        this.callbacks.onDismissNarrative();
      } else {
        this.callbacks.onAdvanceDialogueSegment();
      }
      return;
    }

    // Explicitly verify voice availability BEFORE attempting synthesis or playback.
    // Missing voice and disabled voice are strict manual progression boundaries — NEVER zero-duration skips.
    const firstDesc = this.ttsService.resolveClipDescriptor(firstStep.item);
    if (firstDesc.isPlayerDialogue) {
      this.enterManualWaitState({
        status: 'waiting_for_player_input',
        boundaryReason: 'player_dialogue',
        beatKey: firstStep.beatKey,
        mode: firstStep.phase,
        label: firstStep.label || 'Your turn',
      });
      return;
    }

    if (
      firstDesc.voiceDisabled ||
      firstDesc.voiceUnavailableReason === 'dialogue_tts_disabled' ||
      firstDesc.voiceUnavailableReason === 'narrative_tts_disabled'
    ) {
      this.enterManualWaitState({
        status: 'waiting_for_manual_progression',
        boundaryReason: 'voice_disabled',
        beatKey: firstStep.beatKey,
        mode: firstStep.phase,
        label: firstStep.label,
      });
      return;
    }

    if (!firstDesc.hasRegisteredVoice || !firstDesc.enabled || !firstDesc.hasPlayableAudio) {
      this.enterManualWaitState({
        status: 'waiting_for_manual_progression',
        boundaryReason: 'missing_voice',
        beatKey: firstStep.beatKey,
        mode: firstStep.phase,
        label: firstStep.label,
      });
      return;
    }

    // If this exact beat already failed TTS and we are waiting for manual progression,
    // do not spin in an infinite retry loop when React re-renders.
    if (this.haltedErrorBeatKey === firstStep.beatKey) {
      return;
    }
    this.haltedErrorBeatKey = null;

    // Collect eligible upcoming audio steps for lookahead preloading, stopping at any manual boundary
    // (player boundary, missing voice, or disabled voice) so we never waste requests past a pause point.
    const upcomingAudioSteps: AutoPlaybackAudioStep[] = [];
    for (const candidate of activePlan.slice(1)) {
      if (candidate.kind !== 'audio') break;
      const candDesc = this.ttsService.resolveClipDescriptor(candidate.item);
      if (
        candDesc.isPlayerDialogue ||
        candDesc.voiceDisabled ||
        !candDesc.hasRegisteredVoice ||
        !candDesc.enabled ||
        !candDesc.hasPlayableAudio
      ) {
        break;
      }
      upcomingAudioSteps.push(candidate);
    }
    this.lastPlannedNextAudio = upcomingAudioSteps[0] || null;

    // If this exact beat is already playing/preparing/paused in this session, keep lookahead in sync
    // without restarting or losing segment position.
    if (this.activeBeatKeyInFlight === firstStep.beatKey) {
      if (this.snapshot.status !== 'paused') {
        this.preloadQueue.syncUpcoming(upcomingAudioSteps);
        this.refreshPreloadSnapshot();
      }
      return;
    }

    // New beat to play! Cancel any previous beat's playback/waiters cleanly (handles manual skip!)
    this.abortCurrentStep();
    const myStep = this.stepToken;
    this.activeBeatKeyInFlight = firstStep.beatKey;
    const playController = new AbortController();
    this.activePlayAbortController = playController;

    const alreadyReady = this.ttsService.isClipPrepared(firstStep.item);
    const preloadSummary = this.preloadQueue.getStatusSummary(this.lastPlannedNextAudio);

    this.emitSnapshot({
      status: alreadyReady ? 'playing' : 'preparing',
      boundaryReason: null,
      activeBeatKey: firstStep.beatKey,
      activeMode: firstStep.phase,
      activeLabel: firstStep.label,
      activeFromCache: alreadyReady,
      nextAudioStatus: preloadSummary.nextStatus,
      nextAudioLabel: preloadSummary.nextLabel,
      readyAheadCount: preloadSummary.readyCount,
      preparingAheadCount: preloadSummary.preparingCount,
      errorMessage: null,
      isAuthOrCreditError: false,
    });

    // Prioritize the currently active beat first, then queue upcoming 2-3 lookahead clips
    void this.runAudioStep(firstStep, ctx, mySession, myStep, playController);
    this.preloadQueue.syncUpcoming(upcomingAudioSteps);
    this.refreshPreloadSnapshot();
  }

  private enterManualWaitState(params: {
    status: 'waiting_for_player_input' | 'waiting_for_manual_progression';
    boundaryReason: PlayerBoundaryReason;
    beatKey: string | null;
    mode: FishAudioSegmentMode | null;
    label: string | null;
  }): void {
    this.abortCurrentStep();
    this.ttsService.stop();
    this.lastPlannedNextAudio = null;
    this.preloadQueue.syncUpcoming([]);
    this.emitSnapshot({
      status: params.status,
      boundaryReason: params.boundaryReason,
      activeBeatKey: params.status === 'waiting_for_player_input' ? null : params.beatKey,
      activeMode: params.status === 'waiting_for_player_input' ? null : params.mode,
      activeLabel: params.label,
      activeFromCache: false,
      nextAudioStatus: 'unavailable',
      nextAudioLabel: null,
      readyAheadCount: 0,
      preparingAheadCount: 0,
      errorMessage: null,
      isAuthOrCreditError: false,
    });
  }

  private async runAudioStep(
    step: AutoPlaybackAudioStep,
    ctx: AutoPlaybackTurnContext,
    mySession: number,
    myStep: number,
    playController: AbortController
  ): Promise<void> {
    const isStillCurrent = () =>
      this.snapshot.isActive &&
      this.sessionToken === mySession &&
      this.stepToken === myStep &&
      !playController.signal.aborted;

    try {
      const result = await this.ttsService.playPreparedOrSynthesizeClip(step.item, {
        signal: playController.signal,
        timeoutMs: this.requestTimeoutMs,
      });

      if (!isStillCurrent()) {
        return;
      }

      if (result.action === 'skipped_player_boundary') {
        this.enterManualWaitState({
          status: 'waiting_for_player_input',
          boundaryReason: 'player_dialogue',
          beatKey: step.beatKey,
          mode: step.phase,
          label: 'Your turn',
        });
        return;
      }

      if (result.action === 'stopped') {
        return;
      }

      if (result.action === 'missing_voice') {
        this.enterManualWaitState({
          status: 'waiting_for_manual_progression',
          boundaryReason: 'missing_voice',
          beatKey: step.beatKey,
          mode: step.phase,
          label: step.label,
        });
        return;
      }

      if (result.action === 'voice_disabled' || result.action === 'disabled') {
        this.enterManualWaitState({
          status: 'waiting_for_manual_progression',
          boundaryReason:
            result.unavailableReason === 'missing_voice' ? 'missing_voice' : 'voice_disabled',
          beatKey: step.beatKey,
          mode: step.phase,
          label: step.label,
        });
        return;
      }

      if (!result.completionPromise) {
        // Never treat a missing completion handle as successful playback or auto-skip dialogue.
        this.enterManualWaitState({
          status: 'waiting_for_manual_progression',
          boundaryReason: 'missing_voice',
          beatKey: step.beatKey,
          mode: step.phase,
          label: step.label,
        });
        return;
      }

      this.emitSnapshot({
        status: 'playing',
        boundaryReason: null,
        activeBeatKey: step.beatKey,
        activeMode: step.phase,
        activeLabel: step.label,
        activeFromCache: result.fromCache,
        errorMessage: null,
      });
      this.refreshPreloadSnapshot();

      const outcome = await result.completionPromise;
      if (!isStillCurrent()) {
        return;
      }

      if (outcome === 'ended') {
        this.advanceAfterAudioStep(step, ctx);
      } else if (outcome === 'error') {
        const msg = 'Audio playback failed.';
        this.handleAudioStepFailure(step, ctx, mySession, myStep, msg, false);
      }
      // If outcome === 'cancelled', another action (Stop or manual skip) already took over.
    } catch (err: any) {
      if (!isStillCurrent()) {
        return;
      }

      const isAuthOrCredit =
        err instanceof FishAudioTtsError ? err.isAuthOrCreditError : false;
      const msg =
        err?.message ||
        'Audio preparation failed. Check your Fish Audio settings or connection.';

      this.callbacks.onAudioError?.(err);
      this.handleAudioStepFailure(step, ctx, mySession, myStep, msg, isAuthOrCredit);
    }
  }

  private handleAudioStepFailure(
    step: AutoPlaybackAudioStep,
    ctx: AutoPlaybackTurnContext,
    mySession: number,
    myStep: number,
    msg: string,
    isAuthOrCredit: boolean
  ): void {
    this.activeBeatKeyInFlight = null;

    if (isAuthOrCredit || !this.autoAdvanceOnTtsError) {
      // Do NOT treat TTS failure as completed playback or skip dialogue.
      // Halt on this beat with an explicit error and wait for manual progression (or Stop).
      this.haltedErrorBeatKey = step.beatKey;
      this.lastPlannedNextAudio = null;
      if (isAuthOrCredit) {
        this.preloadQueue.cancelAll();
      } else {
        this.preloadQueue.syncUpcoming([]);
      }
      this.emitSnapshot({
        status: 'error',
        boundaryReason: 'tts_error',
        activeBeatKey: step.beatKey,
        activeMode: step.phase,
        activeLabel: step.label,
        activeFromCache: false,
        nextAudioStatus: 'unavailable',
        nextAudioLabel: null,
        readyAheadCount: 0,
        preparingAheadCount: 0,
        errorMessage: msg,
        isAuthOrCreditError: isAuthOrCredit,
      });
      return;
    }

    // Explicitly configured opt-in fallback on transient non-auth errors
    this.emitSnapshot({
      status: 'error',
      boundaryReason: 'tts_error',
      activeBeatKey: step.beatKey,
      activeMode: step.phase,
      activeLabel: step.label,
      errorMessage: `${msg} Continuing automatically...`,
      isAuthOrCreditError: false,
    });
    this.scheduleFallbackAdvance(step, ctx, mySession, myStep);
  }

  private scheduleFallbackAdvance(
    step: AutoPlaybackAudioStep,
    ctx: AutoPlaybackTurnContext,
    mySession: number,
    myStep: number
  ): void {
    this.clearFallbackTimer();
    this.fallbackAdvanceTimer = setTimeout(() => {
      this.fallbackAdvanceTimer = null;
      if (
        !this.snapshot.isActive ||
        this.sessionToken !== mySession ||
        this.stepToken !== myStep
      ) {
        return;
      }
      this.advanceAfterAudioStep(step, ctx);
    }, this.errorFallbackAdvanceMs);
  }

  private advanceAfterAudioStep(
    step: AutoPlaybackAudioStep,
    ctx: AutoPlaybackTurnContext
  ): void {
    this.activeBeatKeyInFlight = null;

    if (step.phase === 'narrative') {
      // Dismissing narrative reveals same-beat dialogue (if present), advances to next narrative
      // segment (if narrative-only with more segments), or reveals end-of-turn choices/continue.
      this.callbacks.onDismissNarrative();
      return;
    }

    // Finished NPC dialogue for current segment:
    const beats = getNormalizedTurnBeats(ctx.turn);
    const hasMoreSegments = step.segmentIndex < beats.length - 1;
    if (hasMoreSegments) {
      this.callbacks.onAdvanceDialogueSegment();
      return;
    }

    // Reached end of final segment in current turn:
    this.completedFinalBeatKey = step.beatKey;
    if (Array.isArray(ctx.turn.choices) && ctx.turn.choices.length > 0) {
      this.lastPlannedNextAudio = null;
      this.preloadQueue.syncUpcoming([]);
      this.emitSnapshot({
        status: 'waiting_for_player_input',
        boundaryReason: 'player_choices',
        activeBeatKey: null,
        activeMode: null,
        activeLabel: 'Your turn',
        activeFromCache: false,
        nextAudioStatus: 'unavailable',
        nextAudioLabel: null,
        readyAheadCount: 0,
        preparingAheadCount: 0,
      });
      return;
    }

    // No explicit player choices — continue story generation automatically!
    const triggerKey = `${ctx.turnAudioKey}__seg_${step.segmentIndex}__after_dlg`;
    if (this.lastGenerationTriggerKey === triggerKey) {
      return;
    }
    this.lastGenerationTriggerKey = triggerKey;

    const genController = new AbortController();
    this.activeGenAbortController = genController;
    this.emitSnapshot({
      status: 'generating_next',
      boundaryReason: null,
      activeBeatKey: null,
      activeMode: null,
      activeLabel: null,
      activeFromCache: false,
      errorMessage: null,
    });
    void this.callbacks.onRequestContinueGeneration(genController.signal);
  }
}
