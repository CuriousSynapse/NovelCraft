/**
 * Pure Two-Stage Visual-Novel Presentation State Machine for StoryPlay.
 *
 * Separates narrative prose (Stage 1: centered translucent overlay) from
 * character conversation & choices (Stage 2: dialogue box, typewriter,
 * choices, and player action dock) so they never appear simultaneously.
 */

export type StoryPresentationStage =
  | 'GENERATING'
  | 'NARRATIVE'
  | 'DIALOGUE'
  | 'CHOOSING';

export interface PresentationStageInput {
  isGenerating: boolean;
  hasNarrative: boolean;
  isNarrativeDismissed: boolean;
  hasChoices: boolean;
}

export interface NarrativeDismissInput {
  hasSpokenDialogue: boolean;
  hasMoreSegments: boolean;
  currentSegmentIndex: number;
}

export type NarrativeDismissOutcome =
  | {
      type: 'advance_segment';
      nextSegmentIndex: number;
      nextIsNarrativeDismissed: false;
    }
  | {
      type: 'reveal_conversation';
      nextIsNarrativeDismissed: true;
    };

export interface NarrativeClickGuardInput {
  isFadingOut: boolean;
  msSinceLastScroll: number;
  scrollCooldownMs?: number;
  selectedTextLength: number;
  pointerDeltaX?: number;
  pointerDeltaY?: number;
  dragThresholdPx?: number;
  clickedOnScrollbarTrack?: boolean;
}

export interface NarrativeKeyGuardInput {
  key: string;
  stage: StoryPresentationStage;
  isFadingOut: boolean;
  hasOpenModal: boolean;
  defaultPrevented?: boolean;
  repeat?: boolean;
  hasModifier?: boolean;
  targetTagName?: string;
  targetIsContentEditable?: boolean;
}

/**
 * Resolves the explicit StoryPlay presentation stage from current state.
 * Priority order:
 * 1. GENERATING — AI turn generation/parsing/saving in progress
 * 2. NARRATIVE  — Current beat has narrative text that has not yet been dismissed
 * 3. CHOOSING   — Narrative is absent/dismissed and interactive choices are ready
 * 4. DIALOGUE   — Narrative is absent/dismissed; dialogue/input/continue active
 */
export function resolveStoryPresentationStage(
  input: PresentationStageInput
): StoryPresentationStage {
  if (input.isGenerating) {
    return 'GENERATING';
  }
  if (input.hasNarrative && !input.isNarrativeDismissed) {
    return 'NARRATIVE';
  }
  if (input.hasChoices) {
    return 'CHOOSING';
  }
  return 'DIALOGUE';
}

/**
 * Determines the exact next state when the player dismisses the current narrative overlay.
 * - If the current beat ALSO has spoken dialogue, keep the same segment index and reveal its dialogue.
 * - If the current beat is narrative-only AND more segments exist in this turn, advance to the
 *   next segment so consecutive narrative segments appear cleanly one at a time.
 * - If the current beat is narrative-only AND is the final/only segment, mark narrative dismissed
 *   to reveal choices / Continue Scene / free-text input without triggering AI generation.
 */
export function computeNarrativeDismissAction(
  input: NarrativeDismissInput
): NarrativeDismissOutcome {
  if (!input.hasSpokenDialogue && input.hasMoreSegments) {
    return {
      type: 'advance_segment',
      nextSegmentIndex: input.currentSegmentIndex + 1,
      nextIsNarrativeDismissed: false,
    };
  }
  return {
    type: 'reveal_conversation',
    nextIsNarrativeDismissed: true,
  };
}

/**
 * Guards narrative overlay click/tap dismissal against accidental scrolls,
 * text selection drags, scrollbar clicks, and duplicate clicks during fade-out.
 */
export function shouldNarrativeClickDismiss(
  input: NarrativeClickGuardInput
): boolean {
  if (input.isFadingOut) {
    return false;
  }

  const cooldown = input.scrollCooldownMs ?? 180;
  if (input.msSinceLastScroll >= 0 && input.msSinceLastScroll < cooldown) {
    return false;
  }

  if (input.selectedTextLength > 0) {
    return false;
  }

  const threshold = input.dragThresholdPx ?? 6;
  if (
    Math.abs(input.pointerDeltaX ?? 0) > threshold ||
    Math.abs(input.pointerDeltaY ?? 0) > threshold
  ) {
    return false;
  }

  if (input.clickedOnScrollbarTrack) {
    return false;
  }

  return true;
}

const INTERACTIVE_OR_EDITABLE_TAGS = new Set([
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'BUTTON',
  'A',
]);

/**
 * Guards keyboard dismissal (Enter / Space) so it only fires in active NARRATIVE stage
 * when no modal is open and focus is not on an input or button.
 */
export function shouldDismissNarrativeOnKey(
  input: NarrativeKeyGuardInput
): boolean {
  if (input.stage !== 'NARRATIVE' || input.isFadingOut || input.hasOpenModal) {
    return false;
  }
  if (input.defaultPrevented || input.repeat || input.hasModifier) {
    return false;
  }
  if (input.targetIsContentEditable) {
    return false;
  }
  if (
    input.targetTagName &&
    INTERACTIVE_OR_EDITABLE_TAGS.has(input.targetTagName.toUpperCase())
  ) {
    return false;
  }
  return input.key === 'Enter' || input.key === ' ';
}
