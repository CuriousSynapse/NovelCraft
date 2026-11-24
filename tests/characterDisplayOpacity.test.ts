import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StageRenderer } from '../src/components/Stage/StageRenderer';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import {
  BookRecord,
  CharacterAsset,
  SceneCharacterPlacement,
  StoryTurn,
} from '../src/types/vn';

function makeChar(
  id: string,
  name: string,
  expressions: string[],
  defaultStaging?: CharacterAsset['defaultStaging']
): CharacterAsset {
  const exprMap: CharacterAsset['expressions'] = {};
  for (const slug of expressions) {
    exprMap[slug] = {
      expression: slug,
      label: slug.charAt(0).toUpperCase() + slug.slice(1),
      blobId: `blob_${id}_${slug}`,
      mimeType: 'image/png',
      updatedAt: 1000,
    };
  }
  return {
    id,
    name,
    defaultExpression: expressions[0] || 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    defaultStaging,
    expressions: exprMap,
    updatedAt: 1000,
  };
}

function extractSpriteStyleAttributes(html: string): Array<{ charId: string; style: string; className: string }> {
  const results: Array<{ charId: string; style: string; className: string }> = [];
  const tagRe = /<div[^>]*data-char-id="([^"]+)"[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0];
    const charId = match[1];
    const styleMatch = tag.match(/style="([^"]*)"/);
    const classMatch = tag.match(/class="([^"]*)"/);
    results.push({
      charId,
      style: styleMatch ? styleMatch[1] : '',
      className: classMatch ? classMatch[1] : '',
    });
  }
  return results;
}

function runTests() {
  console.log('Running Character Display 100% Opacity verification tests...');

  const charA = makeChar('char_a', 'Fiona', ['neutral', 'happy', 'surprised'], {
    x: 22,
    y: 0,
    scale: 1.05,
    flipped: false,
  });
  const charB = makeChar('char_b', 'Draco', ['neutral', 'uncertain'], {
    x: 78,
    y: 0,
    scale: 1.0,
    flipped: false,
  });
  const allCharacters = [charA, charB];

  // 1. Character A speaks while Character B listens -> both must have opacity:1 (100%)
  {
    const placements: SceneCharacterPlacement[] = [
      {
        characterId: 'char_a',
        characterName: 'Fiona',
        expression: 'happy',
        position: 'custom',
        x: 22,
        y: 0,
        scale: 1.05,
        isSpeaking: true,
      },
      {
        characterId: 'char_b',
        characterName: 'Draco',
        expression: 'uncertain',
        position: 'custom',
        x: 78,
        y: 0,
        scale: 1.0,
        isSpeaking: false,
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(StageRenderer, {
        backgroundId: 'courtyard',
        characters: placements,
        allCharacters,
        lighting: 'day',
      })
    );

    const sprites = extractSpriteStyleAttributes(html);
    assert.strictEqual(sprites.length, 2, 'Both characters A and B must render');
    for (const s of sprites) {
      assert.ok(
        /opacity:\s*1(?:;|$)/.test(s.style),
        `Character ${s.charId} must have opacity: 1 when A speaks and B listens (got style: "${s.style}")`
      );
      assert.ok(
        !s.style.includes('0.92'),
        `Character ${s.charId} must never have reduced 0.92 opacity`
      );
      assert.ok(
        !s.className.includes('transition-[transform,opacity,filter]'),
        `Character ${s.charId} must not animate opacity on speaker transitions`
      );
    }
  }

  // 2. Character B speaks while Character A listens -> both remain 100% opaque
  {
    const placements: SceneCharacterPlacement[] = [
      {
        characterId: 'char_a',
        characterName: 'Fiona',
        expression: 'neutral',
        position: 'custom',
        x: 22,
        y: 0,
        scale: 1.05,
        isSpeaking: false,
      },
      {
        characterId: 'char_b',
        characterName: 'Draco',
        expression: 'neutral',
        position: 'custom',
        x: 78,
        y: 0,
        scale: 1.0,
        isSpeaking: true,
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(StageRenderer, {
        backgroundId: 'courtyard',
        characters: placements,
        allCharacters,
        lighting: 'night',
      })
    );

    const sprites = extractSpriteStyleAttributes(html);
    assert.strictEqual(sprites.length, 2);
    for (const s of sprites) {
      assert.ok(
        /opacity:\s*1(?:;|$)/.test(s.style),
        `Character ${s.charId} must remain opacity: 1 when B speaks and A listens (got style: "${s.style}")`
      );
    }
  }

  // 3. Narration / neither speaking + scene transition via directStoryPlayStage -> both remain 100% opaque with preserved positions/scales
  {
    const tempBook: BookRecord = {
      id: 'temp_opacity_test_book',
      title: 'Isolated Opacity Test',
      description: 'Isolated test fixture',
      genre: 'Drama',
      universe: 'Original',
      status: 'in_progress',
      activeStoryId: 'temp_story',
      characterIds: ['char_a', 'char_b'],
      backgroundIds: ['library', 'courtyard'],
      createdAt: 1000,
      updatedAt: 2000,
      lastPlayedAt: 2000,
    };

    const sceneTurn: StoryTurn = {
      backgroundId: 'library',
      characters: [
        { characterId: 'char_a', expression: 'surprised', position: 'left', isSpeaking: false },
        { characterId: 'char_b', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      speaker: 'Draco',
      dialogue: 'Listen carefully.',
      narration: 'Candlelight flickers across the library shelves.',
      choices: [],
    };

    const stageDir = directStoryPlayStage({
      turn: sceneTurn,
      authoritativeScene: null,
      allCharacters,
      activeBook: tempBook,
      playerCharacterProfile: { name: 'Fiona', attributes: {}, confirmedAt: 1000 },
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco',
      effectiveDialogue: sceneTurn.dialogue,
      effectiveNarration: sceneTurn.narration || '',
    });

    const html = renderToStaticMarkup(
      React.createElement(StageRenderer, {
        backgroundId: 'library',
        characters: stageDir.renderedCharacters,
        allCharacters,
      })
    );

    const sprites = extractSpriteStyleAttributes(html);
    assert.strictEqual(sprites.length, 2);
    assert.ok(/opacity:\s*1(?:;|$)/.test(sprites[0].style));
    assert.ok(/opacity:\s*1(?:;|$)/.test(sprites[1].style));
    assert.ok(html.includes('data-char-scale="1.05"'), 'Saved custom scale must remain intact');
    assert.ok(html.includes('data-char-x="22"'), 'Left position must remain intact');
    assert.ok(html.includes('data-char-x="78"'), 'Right position must remain intact');
  }

  // 4. Source code regression guard
  {
    const rendererPath = path.resolve(process.cwd(), 'src/components/Stage/StageRenderer.tsx');
    const source = fs.readFileSync(rendererPath, 'utf-8');
    assert.ok(
      source.includes('opacity: 1,') && !source.includes('isSpeaking ? 1 :'),
      'StageRenderer must unconditionally set opacity: 1 without speaker-based fading'
    );
  }

  console.log('✅ All Character Display 100% Opacity verification tests passed.');
}

runTests();
