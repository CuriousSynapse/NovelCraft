import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveStoryPresentationStage,
  computeNarrativeDismissAction,
  shouldNarrativeClickDismiss,
  shouldDismissNarrativeOnKey,
  shouldAdvanceDialogueOnKey,
  isSpaceKeyEvent,
  isInteractiveOrEditableElement,
  preventSpacebarAudioActivation,
  handleAudioControlMouseDown,
  blurAudioControlElement,
} from '../src/services/storyPresentationState';

function runTests() {
  console.log('Running StoryPlay two-stage narrative presentation acceptance tests...');

  // 1. Explicit state machine resolution: GENERATING -> NARRATIVE -> DIALOGUE / CHOOSING
  {
    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: true,
        hasNarrative: true,
        isNarrativeDismissed: false,
        hasChoices: true,
      }),
      'GENERATING',
      'GENERATING takes priority over everything'
    );

    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: true,
        isNarrativeDismissed: false,
        hasChoices: true,
      }),
      'NARRATIVE',
      'Undismissed narrative puts stage into NARRATIVE and keeps dialogue/choices inactive'
    );

    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: true,
        isNarrativeDismissed: true,
        hasChoices: false,
      }),
      'DIALOGUE',
      'Dismissed narrative with no explicit choices enters DIALOGUE'
    );

    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: true,
        isNarrativeDismissed: true,
        hasChoices: true,
      }),
      'CHOOSING',
      'Dismissed narrative with choices enters CHOOSING'
    );

    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: false,
        isNarrativeDismissed: false,
        hasChoices: false,
      }),
      'DIALOGUE',
      'Dialogue-only beat skips NARRATIVE and goes directly to DIALOGUE'
    );

    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: false,
        isNarrativeDismissed: false,
        hasChoices: true,
      }),
      'CHOOSING',
      'Dialogue-only final beat with choices goes directly to CHOOSING'
    );
  }

  // 2. Beat with BOTH narrative + dialogue: dismiss reveals conversation for same beat
  {
    const stageBefore = resolveStoryPresentationStage({
      isGenerating: false,
      hasNarrative: true,
      isNarrativeDismissed: false,
      hasChoices: true,
    });
    assert.strictEqual(stageBefore, 'NARRATIVE');

    const outcome = computeNarrativeDismissAction({
      hasSpokenDialogue: true,
      hasMoreSegments: true,
      currentSegmentIndex: 0,
    });
    assert.deepStrictEqual(outcome, {
      type: 'reveal_conversation',
      nextIsNarrativeDismissed: true,
    });

    const stageAfter = resolveStoryPresentationStage({
      isGenerating: false,
      hasNarrative: true,
      isNarrativeDismissed: outcome.nextIsNarrativeDismissed,
      hasChoices: true,
    });
    assert.strictEqual(stageAfter, 'CHOOSING');
  }

  // 3. Consecutive narrative-only segments appear ONE AT A TIME via dismissal (never merged/skipped)
  {
    // Segment 0: narrative-only; Segment 1: narrative-only; Segment 2: dialogue-only
    const beat0Dismiss = computeNarrativeDismissAction({
      hasSpokenDialogue: false,
      hasMoreSegments: true,
      currentSegmentIndex: 0,
    });
    assert.deepStrictEqual(beat0Dismiss, {
      type: 'advance_segment',
      nextSegmentIndex: 1,
      nextIsNarrativeDismissed: false,
    });

    // At segment 1 (narrative-only), NARRATIVE stage remains active for beat 1's narration
    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: true,
        isNarrativeDismissed: beat0Dismiss.nextIsNarrativeDismissed,
        hasChoices: false,
      }),
      'NARRATIVE'
    );

    // Dismissing beat 1's narrative advances to segment 2 (dialogue-only)
    const beat1Dismiss = computeNarrativeDismissAction({
      hasSpokenDialogue: false,
      hasMoreSegments: true,
      currentSegmentIndex: 1,
    });
    assert.deepStrictEqual(beat1Dismiss, {
      type: 'advance_segment',
      nextSegmentIndex: 2,
      nextIsNarrativeDismissed: false,
    });

    // Segment 2 has no narrative, so it immediately enters DIALOGUE / CHOOSING
    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: false,
        isNarrativeDismissed: beat1Dismiss.nextIsNarrativeDismissed,
        hasChoices: true,
      }),
      'CHOOSING'
    );
  }

  // 4. Single-segment narrative-only turn at end of turn: dismissal reveals choices/input without triggering AI
  {
    const finalNarrativeDismiss = computeNarrativeDismissAction({
      hasSpokenDialogue: false,
      hasMoreSegments: false,
      currentSegmentIndex: 0,
    });
    assert.deepStrictEqual(finalNarrativeDismiss, {
      type: 'reveal_conversation',
      nextIsNarrativeDismissed: true,
    });
    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: true,
        isNarrativeDismissed: finalNarrativeDismiss.nextIsNarrativeDismissed,
        hasChoices: true,
      }),
      'CHOOSING'
    );
  }

  // 5. Scroll, drag, selection, scrollbar, and fade-out click guards
  {
    assert.strictEqual(
      shouldNarrativeClickDismiss({
        isFadingOut: false,
        msSinceLastScroll: 500,
        selectedTextLength: 0,
        pointerDeltaX: 1,
        pointerDeltaY: 1,
        clickedOnScrollbarTrack: false,
      }),
      true,
      'Clean click/tap dismisses narrative overlay'
    );

    assert.strictEqual(
      shouldNarrativeClickDismiss({
        isFadingOut: true,
        msSinceLastScroll: 500,
        selectedTextLength: 0,
      }),
      false,
      'Double-click during fade-out is ignored so nothing behind gets clicked'
    );

    assert.strictEqual(
      shouldNarrativeClickDismiss({
        isFadingOut: false,
        msSinceLastScroll: 60,
        selectedTextLength: 0,
      }),
      false,
      'Recent scroll event blocks accidental dismissal'
    );

    assert.strictEqual(
      shouldNarrativeClickDismiss({
        isFadingOut: false,
        msSinceLastScroll: 500,
        selectedTextLength: 14,
      }),
      false,
      'Active text selection blocks dismissal'
    );

    assert.strictEqual(
      shouldNarrativeClickDismiss({
        isFadingOut: false,
        msSinceLastScroll: 500,
        selectedTextLength: 0,
        pointerDeltaX: 0,
        pointerDeltaY: 18,
      }),
      false,
      'Touch/pointer scroll drag > 6px does not dismiss narrative'
    );

    assert.strictEqual(
      shouldNarrativeClickDismiss({
        isFadingOut: false,
        msSinceLastScroll: 500,
        selectedTextLength: 0,
        clickedOnScrollbarTrack: true,
      }),
      false,
      'Clicking scrollbar track inside long narrative does not dismiss'
    );
  }

  // 6. Keyboard dismissal guard (Enter / Space in NARRATIVE stage vs modals/inputs)
  {
    assert.strictEqual(
      shouldDismissNarrativeOnKey({
        key: 'Enter',
        stage: 'NARRATIVE',
        isFadingOut: false,
        hasOpenModal: false,
        targetTagName: 'BODY',
      }),
      true
    );

    assert.strictEqual(
      shouldDismissNarrativeOnKey({
        key: ' ',
        stage: 'NARRATIVE',
        isFadingOut: false,
        hasOpenModal: false,
        targetTagName: 'DIV',
      }),
      true
    );

    assert.strictEqual(
      shouldDismissNarrativeOnKey({
        key: 'Enter',
        stage: 'DIALOGUE',
        isFadingOut: false,
        hasOpenModal: false,
        targetTagName: 'BODY',
      }),
      false
    );

    assert.strictEqual(
      shouldDismissNarrativeOnKey({
        key: 'Enter',
        stage: 'NARRATIVE',
        isFadingOut: false,
        hasOpenModal: true,
        targetTagName: 'BODY',
      }),
      false,
      'Never dismiss behind open modal'
    );

    assert.strictEqual(
      shouldDismissNarrativeOnKey({
        key: 'Enter',
        stage: 'NARRATIVE',
        isFadingOut: false,
        hasOpenModal: false,
        targetTagName: 'INPUT',
      }),
      false,
      'Never intercept Enter inside an input element'
    );

    assert.strictEqual(
      shouldDismissNarrativeOnKey({
        key: ' ',
        stage: 'NARRATIVE',
        isFadingOut: true,
        hasOpenModal: false,
        targetTagName: 'BODY',
      }),
      false,
      'Ignore key during fade-out lock'
    );
  }

  // 7. StoryEngine.tsx, StageNarrationOverlay.tsx, StageDialogueBox.tsx & SceneEditor.tsx visual redesign audit
  {
    const enginePath = path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx');
    const source = fs.readFileSync(enginePath, 'utf-8');
    const narrationPath = path.resolve(process.cwd(), 'src/components/Stage/StageNarrationOverlay.tsx');
    const narrationSource = fs.readFileSync(narrationPath, 'utf-8');
    const dialoguePath = path.resolve(process.cwd(), 'src/components/Stage/StageDialogueBox.tsx');
    const dialogueSource = fs.readFileSync(dialoguePath, 'utf-8');
    const editorPath = path.resolve(process.cwd(), 'src/components/SceneEditor/SceneEditor.tsx');
    const editorSource = fs.readFileSync(editorPath, 'utf-8');

    // Old persistent top narrative panel must be gone
    assert.ok(
      !source.includes('Top Narrative Panel (z-30'),
      'Old persistent top narrative panel should be removed'
    );

    // Centered narrative overlay & dialogue dock must be strictly stage-gated and mutually exclusive
    assert.ok(
      source.includes('{isNarrativeStage && effectiveNarration && (') &&
        source.includes('<StageNarrationOverlay'),
      'Narrative overlay renders shared StageNarrationOverlay strictly during NARRATIVE stage'
    );
    assert.ok(
      source.includes('{isConversationStage && (') &&
        source.includes('<StageDialogueBox'),
      'Dialogue box renders shared StageDialogueBox strictly during DIALOGUE / CHOOSING stages'
    );
    assert.ok(
      source.includes("presentationStage === 'GENERATING'"),
      'GENERATING stage handles progress bar separately'
    );

    // Typewriter must only run when conversation stage is active
    assert.ok(
      source.includes('if (!fullText || !isConversationStage)'),
      'Dialogue typewriter must wait until narrative overlay is dismissed'
    );

    // Narrative overlay must stop propagation so dismissing never triggers scene/choice actions
    assert.ok(
      source.includes('testId="narrative-stage-overlay"') &&
        narrationSource.includes('data-testid={testId}') &&
        source.includes('e.stopPropagation();'),
      'Narrative overlay click/mousedown must isolate events cleanly'
    );

    // Player action input bar must be inactive while NARRATIVE stage is open
    assert.ok(
      source.includes('disabled={isGenerating || isNarrativeStage || isNarrativeFadingOut}'),
      'Player action input must be locked while NARRATIVE overlay is open'
    );

    // Focus Mode controls (z-[60]) stay accessible above narrative overlay (z-40)
    assert.ok(
      source.includes('z-[60]') && narrationSource.includes('z-40'),
      'Focus Mode HUD stays above centered narrative overlay cleanly'
    );

    // Redesigned Narration Overlay: borderless feathered translucent band, centered serif typography, upper-middle placement
    assert.ok(
      narrationSource.includes('radial-gradient(ellipse') &&
        narrationSource.includes('backdrop-blur-md') &&
        narrationSource.includes('text-center') &&
        narrationSource.includes('font-serif') &&
        narrationSource.includes('overflow-y-auto') &&
        !narrationSource.includes('border border-slate-700'),
      'Narration overlay uses borderless radially feathered blur mist with centered serif prose and internal scroll'
    );

    // Redesigned Dialogue Box: wider horizontally (w-full, no max-w-4xl cap) and shorter vertically (<= 164px / 29vh) with scrollable choices
    assert.ok(
      !dialogueSource.includes('max-w-4xl') &&
        dialogueSource.includes('w-full h-full') &&
        dialogueSource.includes('sm:h-[138px] md:h-[146px] lg:h-[156px] xl:h-[164px] sm:max-h-[29vh]') &&
        dialogueSource.includes('max-h-[44px] sm:max-h-[48px] overflow-y-auto'),
      'Dialogue box is horizontally wider and vertically shorter with independent choice scrolling'
    );

    // Scene Editor & StoryPlay parity for BOTH Dialogue Box and Narration Overlay
    assert.ok(
      editorSource.includes('<StageDialogueBox') &&
        editorSource.includes('<StageNarrationOverlay'),
      'Scene Editor uses the exact same StageDialogueBox and StageNarrationOverlay components as StoryPlay'
    );

    // Reduced motion support present in CSS & fade-out helper
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    assert.ok(
      css.includes('prefers-reduced-motion: reduce') &&
        narrationSource.includes('motion-reduce:transition-none'),
      'Transitions respect prefers-reduced-motion'
    );

    // 8. Spacebar dialogue progression guard & shared StoryEngine advancement verification
    assert.strictEqual(isSpaceKeyEvent(' ', undefined), true);
    assert.strictEqual(isSpaceKeyEvent(undefined, 'Space'), true);
    assert.strictEqual(isSpaceKeyEvent('Enter', 'Enter'), false);

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: false,
        repeat: false,
        targetTagName: 'BODY',
      }),
      true,
      'Spacebar advances dialogue when beat progression is available in DIALOGUE stage'
    );

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'CHOOSING',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: false,
        repeat: false,
        targetTagName: 'DIV',
      }),
      true,
      'Spacebar finishes typing or advances beat in CHOOSING stage before choices'
    );

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: false,
        repeat: true,
        targetTagName: 'BODY',
      }),
      false,
      'Held Spacebar repeat keydown events must be ignored'
    );

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: true,
        canAdvanceDialogue: true,
        hasOpenModal: false,
        targetTagName: 'BODY',
      }),
      false,
      'Spacebar must not advance while AI is generating'
    );

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: false,
        hasOpenModal: false,
        targetTagName: 'BODY',
      }),
      false,
      'Spacebar must not advance when no dialogue progression is available'
    );

    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A']) {
      assert.strictEqual(
        shouldAdvanceDialogueOnKey({
          key: ' ',
          code: 'Space',
          stage: 'DIALOGUE',
          isGenerating: false,
          canAdvanceDialogue: true,
          hasOpenModal: false,
          targetTagName: tag,
        }),
        false,
        `Spacebar must not trigger inside ${tag}`
      );
    }

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: false,
        targetIsContentEditable: true,
      }),
      false,
      'Spacebar must not trigger in contentEditable elements'
    );

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: false,
        targetIsInteractiveOrEditable: true,
      }),
      false,
      'Spacebar must not trigger when event target is inside an interactive/choice/dropdown element'
    );

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: false,
        activeElementIsInteractiveOrEditable: true,
      }),
      false,
      'Spacebar must not trigger when document.activeElement is a button, choice, input, or dropdown'
    );

    assert.strictEqual(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: true,
        targetTagName: 'BODY',
      }),
      false,
      'Spacebar must not trigger when any modal or dropdown is open'
    );

    assert.strictEqual(
      isInteractiveOrEditableElement({
        tagName: 'SPAN',
        isContentEditable: false,
        closest: (selector: string) => (selector.includes('button') ? ({} as any) : null),
      } as unknown as HTMLElement),
      true,
      'Nested child inside a button/choice/dropdown is detected as interactive'
    );

    // StoryEngine must reuse a single shared advanceDialogueBox callback across click & Spacebar
    assert.ok(
      source.includes('const advanceDialogueBox = React.useCallback') &&
        source.includes('advanceDialogueBox();') &&
        source.includes('shouldAdvanceDialogueOnKey({') &&
        source.includes('e.preventDefault();') &&
        source.includes('hasExternalModalOpen'),
      'StoryEngine reuses advanceDialogueBox across dialogue click and Spacebar in normal and Focus Mode'
    );

    // 9. Audio replay Spacebar conflict fix:
    // - Spacebar never triggers audio replay/playback controls (keydown & keyup blocked)
    // - Pointer interaction & click release focus so subsequent Spacebar advances beats cleanly
    // - Non-Space keys (e.g. Tab, Escape, Enter) are not blocked by preventSpacebarAudioActivation
    {
      let prevented = false;
      let stopped = false;
      const blockedByKey = preventSpacebarAudioActivation({
        key: ' ',
        code: 'Space',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      });
      assert.strictEqual(blockedByKey, true, 'Spacebar event on audio control must be blocked');
      assert.strictEqual(prevented, true, 'Spacebar preventDefault must be called on audio control');
      assert.strictEqual(stopped, true, 'Spacebar stopPropagation must be called on audio control');

      let preventedByCode = false;
      const blockedByCode = preventSpacebarAudioActivation({
        key: '',
        code: 'Space',
        preventDefault: () => {
          preventedByCode = true;
        },
      });
      assert.strictEqual(blockedByCode, true, 'Space code on audio control must be blocked');
      assert.strictEqual(preventedByCode, true);

      let nonSpacePrevented = false;
      for (const nonSpace of [
        { key: 'Tab', code: 'Tab' },
        { key: 'Escape', code: 'Escape' },
        { key: 'Enter', code: 'Enter' },
        { key: 'f', code: 'KeyF' },
      ]) {
        const res = preventSpacebarAudioActivation({
          ...nonSpace,
          preventDefault: () => {
            nonSpacePrevented = true;
          },
        });
        assert.strictEqual(res, false, `Non-Space key ${nonSpace.key} should not be blocked`);
      }
      assert.strictEqual(nonSpacePrevented, false);

      let pointerPrevented = false;
      let pointerStopped = false;
      handleAudioControlMouseDown({
        preventDefault: () => {
          pointerPrevented = true;
        },
        stopPropagation: () => {
          pointerStopped = true;
        },
      });
      assert.strictEqual(
        pointerPrevented && pointerStopped,
        true,
        'Pointer mousedown on audio control prevents focus trapping and bubbling'
      );

      let blurred = false;
      blurAudioControlElement({
        blur: () => {
          blurred = true;
        },
      });
      assert.strictEqual(blurred, true, 'Audio control button releases focus after explicit click');
      blurAudioControlElement(null);
      blurAudioControlElement(undefined);

      // Verify StoryEngine applies AUDIO_CONTROL_BUTTON_PROPS across Focus Mode, Stage 1 Narration,
      // Stage 2 Dialogue speakerControls, Stage 2 Replay Narration, and Backlog controls
      const propSpreads = (source.match(/\{\.\.\.AUDIO_CONTROL_BUTTON_PROPS\}/g) || []).length;
      assert.ok(
        propSpreads >= 16,
        `Expected all audio control buttons to spread AUDIO_CONTROL_BUTTON_PROPS (found ${propSpreads})`
      );
      const blurCalls = (source.match(/blurAudioControlElement\(e\.currentTarget\)/g) || []).length;
      assert.ok(
        blurCalls >= 16,
        `Expected all audio control button clicks to blur after activation (found ${blurCalls})`
      );
      assert.ok(
        source.includes('onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {\n    preventSpacebarAudioActivation(e);') &&
          source.includes('onKeyUp: (e: React.KeyboardEvent<HTMLButtonElement>) => {\n    preventSpacebarAudioActivation(e);'),
        'AUDIO_CONTROL_BUTTON_PROPS blocks Spacebar on both keydown and keyup'
      );

      // Verify shouldDismissNarrativeOnKey supports Space via code as well as key
      assert.strictEqual(
        shouldDismissNarrativeOnKey({
          key: '',
          code: 'Space',
          stage: 'NARRATIVE',
          isFadingOut: false,
          hasOpenModal: false,
          targetTagName: 'BODY',
        }),
        true,
        'Spacebar code dismisses narrative overlay when focus is not trapped on an audio button'
      );
    }
  }

  console.log('✅ All StoryPlay two-stage narrative presentation tests passed.');
}

runTests();
