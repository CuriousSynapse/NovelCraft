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
  code?: string;
  stage: StoryPresentationStage;
  isFadingOut: boolean;
  hasOpenModal: boolean;
  defaultPrevented?: boolean;
  repeat?: boolean;
  hasModifier?: boolean;
  targetTagName?: string;
  targetIsContentEditable?: boolean;
  isDictating?: boolean;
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
  'OPTION',
  'BUTTON',
  'A',
  'SUMMARY',
]);

const INTERACTIVE_OR_EDITABLE_SELECTOR =
  'input, textarea, select, option, button, a, summary, [contenteditable="true"], [contenteditable=""], [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="combobox"], [role="listbox"], [role="checkbox"], [role="switch"], [role="slider"], [role="spinbutton"], [role="textbox"], [role="tab"], [role="dialog"], [aria-modal="true"]';

const OPEN_MODAL_OR_DROPDOWN_SELECTOR =
  '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [aria-expanded="true"][aria-haspopup]';

export function isSpaceKeyEvent(key?: string, code?: string): boolean {
  return key === ' ' || code === 'Space';
}

export function isInteractiveOrEditableElement(
  el: EventTarget | HTMLElement | null | undefined
): boolean {
  if (!el || typeof el !== 'object') {
    return false;
  }
  const node = el as Partial<HTMLElement>;
  if (node.isContentEditable) {
    return true;
  }
  if (
    typeof node.tagName === 'string' &&
    INTERACTIVE_OR_EDITABLE_TAGS.has(node.tagName.toUpperCase())
  ) {
    return true;
  }
  if (typeof node.closest === 'function') {
    return Boolean(node.closest(INTERACTIVE_OR_EDITABLE_SELECTOR));
  }
  return false;
}

export function isAnyModalOrDropdownOpenInDom(): boolean {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
    return false;
  }
  return Boolean(document.querySelector(OPEN_MODAL_OR_DROPDOWN_SELECTOR));
}

/**
 * Guards keyboard dismissal (Enter / Space) so it only fires in active NARRATIVE stage
 * when no modal is open and focus is not on an input or button.
 */
export function shouldDismissNarrativeOnKey(
  input: NarrativeKeyGuardInput
): boolean {
  if (input.stage !== 'NARRATIVE' || input.isFadingOut || input.hasOpenModal || input.isDictating) {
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
  return input.key === 'Enter' || isSpaceKeyEvent(input.key, input.code);
}

export interface DialogueKeyGuardInput {
  key?: string;
  code?: string;
  stage: StoryPresentationStage;
  isGenerating: boolean;
  canAdvanceDialogue: boolean;
  hasOpenModal: boolean;
  defaultPrevented?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  hasModifier?: boolean;
  targetTagName?: string;
  targetIsContentEditable?: boolean;
  targetIsInteractiveOrEditable?: boolean;
  activeElementIsInteractiveOrEditable?: boolean;
  isDictating?: boolean;
}

/**
 * Guards Spacebar dialogue progression in StoryPlay Stage 2 (DIALOGUE / CHOOSING)
 * across both normal StoryPlay and Focus Mode:
 * - Only Spacebar advances dialogue (matching clicking the dialogue box).
 * - Never triggers during AI generation, when no progression is available, or on key repeat.
 * - Never triggers while typing in inputs/textareas/diary/action fields or interacting with
 *   buttons, choices, dropdowns, or modals.
 */
export function shouldAdvanceDialogueOnKey(
  input: DialogueKeyGuardInput
): boolean {
  if (!isSpaceKeyEvent(input.key, input.code)) {
    return false;
  }
  if (input.stage !== 'DIALOGUE' && input.stage !== 'CHOOSING') {
    return false;
  }
  if (input.isGenerating || !input.canAdvanceDialogue || input.hasOpenModal || input.isDictating) {
    return false;
  }
  if (
    input.defaultPrevented ||
    input.repeat ||
    input.isComposing ||
    input.hasModifier
  ) {
    return false;
  }
  if (
    input.targetIsContentEditable ||
    input.targetIsInteractiveOrEditable ||
    input.activeElementIsInteractiveOrEditable
  ) {
    return false;
  }
  if (
    input.targetTagName &&
    INTERACTIVE_OR_EDITABLE_TAGS.has(input.targetTagName.toUpperCase())
  ) {
    return false;
  }
  return true;
}

export interface AudioControlKeyEventLike {
  key?: string;
  code?: string;
  preventDefault: () => void;
  stopPropagation?: () => void;
}

export interface AudioControlPointerEventLike {
  preventDefault: () => void;
  stopPropagation?: () => void;
}

export interface BlurtableElementLike {
  blur?: () => void;
}

/**
 * Prevents Spacebar from triggering native <button> click activation on audio
 * playback/replay controls (keydown and keyup), so audio replay only occurs on
 * explicit button click and never conflicts with Spacebar beat advancement.
 */
export function preventSpacebarAudioActivation(
  event: AudioControlKeyEventLike
): boolean {
  if (!isSpaceKeyEvent(event.key, event.code)) {
    return false;
  }
  event.preventDefault();
  event.stopPropagation?.();
  return true;
}

/**
 * Prevents pointer clicks on audio controls from trapping keyboard focus on
 * the button so subsequent Spacebar presses advance narration/dialogue cleanly
 * in both Normal Play and Focus Mode.
 */
export function handleAudioControlMouseDown(
  event: AudioControlPointerEventLike
): void {
  event.preventDefault();
  event.stopPropagation?.();
}

/**
 * Releases focus from an audio control button after explicit click activation.
 */
export function blurAudioControlElement(
  element: BlurtableElementLike | null | undefined
): void {
  if (element && typeof element.blur === 'function') {
    element.blur();
  }
}

