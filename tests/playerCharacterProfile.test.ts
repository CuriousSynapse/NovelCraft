import {
  SAMPLE_CHARACTER_TEMPLATE_TXT,
  StorageLike,
  clearPlayerCharacterFromLocalStorage,
  extractCharacterNameFromText,
  extractStructuredAttributesFromText,
  formatPlayerProfilePromptSection,
  loadPlayerCharacterFromLocalStorage,
  savePlayerCharacterToLocalStorage,
  validateCharacterProfileFile,
} from '../src/services/playerCharacterProfileService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { BackgroundAsset, CharacterAsset, PlayerCharacterProfile } from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => (store.has(key) ? store.get(key)! : null),
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

async function runTests() {
  console.log('--- Running Player Character (.txt) Profile Integration Tests ---\n');

  // 1. Sample template contains all recommended Harry Potter sections
  const requiredHeadings = [
    'Name:',
    'Role / Affiliation:',
    'Background:',
    'Signature Gear / Skills:',
    'Personality Traits:',
    'Appearance:',
    'Relationships / Backstory:',
  ];
  for (const heading of requiredHeadings) {
    assert(
      SAMPLE_CHARACTER_TEMPLATE_TXT.includes(heading),
      `Sample template must include "${heading}"`
    );
  }
  console.log('✓ Sample .txt template sections verified');

  // 2. File validation (.txt / .md acceptance vs empty / unsupported rejection)
  assert(
    validateCharacterProfileFile({ name: 'lyra.txt', type: 'text/plain' }, 'Name: Lyra').valid === true,
    '.txt file with text must pass validation'
  );
  assert(
    validateCharacterProfileFile({ name: 'lyra.md', type: 'text/markdown' }, 'Name: Lyra').valid === true,
    '.md file with text must pass validation'
  );
  assert(
    validateCharacterProfileFile({ name: 'portrait.png', type: 'image/png' }).valid === false,
    '.png file must be rejected'
  );
  assert(
    validateCharacterProfileFile({ name: 'character.json', type: 'application/json' }, '{}').valid === false,
    '.json file must be rejected'
  );
  assert(
    validateCharacterProfileFile({ name: 'empty.txt', type: 'text/plain' }, '   \n\t  ').valid === false,
    'Empty .txt file must be rejected'
  );
  assert(
    validateCharacterProfileFile({ name: 'binary.txt', type: 'text/plain' }, 'abc\u0000def').valid === false,
    'Binary content inside .txt file must be rejected'
  );
  console.log('✓ File type and empty/binary validation verified');

  // 3. Name extraction & structured attributes extraction
  assert(
    extractCharacterNameFromText('Name: Lyra Blackwood\nHogwarts House: Slytherin') === 'Lyra Blackwood',
    'Standard Name: line should extract Lyra Blackwood'
  );
  assert(
    extractCharacterNameFromText('- **Full Name:** "Cassian Rosier"\nHouse: Ravenclaw') === 'Cassian Rosier',
    'Markdown-formatted Full Name: line should extract clean name'
  );
  assert(
    extractCharacterNameFromText('Name: [Your Name]\nHogwarts House: Gryffindor') === '',
    'Bracketed template placeholder should not extract as a final name'
  );
  assert(
    extractCharacterNameFromText('She arrived at Hogwarts in the pouring rain.') === '',
    'Freeform prose without Name: label should return empty string cleanly'
  );

  const parsedAttrs = extractStructuredAttributesFromText(SAMPLE_CHARACTER_TEMPLATE_TXT);
  assert(
    parsedAttrs['Name'] === 'Lyra Vance' &&
      parsedAttrs['Role / Affiliation'] === 'Junior Archivist (Guild of Cartographers)',
    'Structured attributes extraction should capture labeled fields'
  );
  console.log('✓ Character name and attribute extraction verified');

  // 4. localStorage persistence scoped by bookId
  const mockStorage = createMemoryStorage();
  const rawTxt = `Name: Aurelia Vance
Hogwarts House: Ravenclaw
Blood Status / Background: Half-blood from Hogsmeade
Wand: 10 3/4 inches, Rowan wood, Phoenix Feather core
Patronus: Barn Owl
Personality Traits: Analytical, dryly humorous, deeply loyal
Appearance: Raven hair, silver-rimmed spectacles, bronze-trimmed Ravenclaw robes
Relationships / Backstory: Childhood friend of Luna Lovegood; often debates Potions theory with Draco Malfoy.`;

  const savedProfile: PlayerCharacterProfile = {
    name: extractCharacterNameFromText(rawTxt),
    creationMethod: 'text_file',
    rawProfileText: rawTxt,
    sourceFileName: 'aurelia_vance.txt',
    attributes: extractStructuredAttributesFromText(rawTxt),
    confirmedAt: 1700000000000,
  };

  savePlayerCharacterToLocalStorage('book_hp_1', savedProfile, mockStorage);
  const loadedProfile = loadPlayerCharacterFromLocalStorage('book_hp_1', mockStorage);
  assert(loadedProfile !== null, 'Saved character profile must reload from localStorage');
  assert(loadedProfile!.name === 'Aurelia Vance', 'Reloaded name must match Aurelia Vance');
  assert(loadedProfile!.rawProfileText === rawTxt, 'Reloaded rawProfileText must match verbatim');
  assert(loadedProfile!.sourceFileName === 'aurelia_vance.txt', 'Reloaded filename must match');

  clearPlayerCharacterFromLocalStorage('book_hp_1', mockStorage);
  assert(
    loadPlayerCharacterFromLocalStorage('book_hp_1', mockStorage) === null,
    'Cleared profile should be removed from localStorage'
  );
  console.log('✓ localStorage persistence and reload restoration verified');

  // 5. Prompt injection into DeepSeek systemPrompt & userPrompt
  const promptSection = formatPlayerProfilePromptSection(savedProfile);
  assert(
    promptSection.includes('Aurelia Vance') &&
      promptSection.includes('Ravenclaw') &&
      promptSection.includes('10 3/4 inches, Rowan wood, Phoenix Feather core') &&
      promptSection.includes('Childhood friend of Luna Lovegood'),
    'Formatted prompt section must include full uploaded .txt profile verbatim'
  );

  const originalFetch = globalThis.fetch;
  let capturedRequestBody: any = null;

  globalThis.fetch = (async (_url: any, init: any) => {
    capturedRequestBody = JSON.parse(String(init?.body || '{}'));
    return new Response(
      JSON.stringify({
        backgroundId: 'great_hall',
        characters: [
          {
            characterId: 'draco',
            characterName: 'Draco Malfoy',
            expression: 'neutral',
            position: 'center',
            isSpeaking: true,
          },
        ],
        narrative: 'Draco glances at your bronze-trimmed Ravenclaw robes.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            text: 'Back in the library already, Vance?',
          },
        ],
        choices: [],
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }) as typeof fetch;

  try {
    const testBg: BackgroundAsset[] = [
      {
        id: 'great_hall',
        name: 'Great Hall',
        blobId: 'b1',
        scaleMode: 'cover',
        focalPoint: { x: 50, y: 50 },
        zoom: 1,
        mimeType: 'image/png',
        fileSize: 100,
        tags: [],
        updatedAt: Date.now(),
      },
    ];
    const testChars: CharacterAsset[] = [
      {
        id: 'draco',
        name: 'Draco Malfoy',
        expressions: {
          neutral: {
            expression: 'neutral',
            label: 'Neutral',
            blobId: 'c1',
            mimeType: 'image/png',
            updatedAt: Date.now(),
          },
        },
        defaultExpression: 'neutral',
        defaultPosition: 'center',
        defaultScale: 1,
        updatedAt: Date.now(),
      },
    ];

    await AiOrchestrator.advanceStory({
      backgrounds: testBg,
      characters: testChars,
      history: [],
      playerAction: 'Greet Draco across the table.',
      aiConfig: {
        provider: 'deepseek',
        deepseekApiKey: 'test_key',
        deepseekModel: 'deepseek-chat',
      },
      playerCharacterProfile: savedProfile,
    });

    assert(capturedRequestBody !== null, 'DeepSeek proxy fetch should be called');
    const systemMsg = capturedRequestBody.messages?.find((m: any) => m.role === 'system')?.content || '';
    const userMsg = capturedRequestBody.messages?.find((m: any) => m.role === 'user')?.content || '';

    assert(
      systemMsg.includes('Aurelia Vance') &&
        systemMsg.includes('Rowan wood, Phoenix Feather core') &&
        systemMsg.includes('Childhood friend of Luna Lovegood'),
      'DeepSeek system prompt must include full .txt character profile text'
    );
    assert(
      userMsg.includes('Aurelia Vance') &&
        userMsg.includes('Barn Owl') &&
        userMsg.includes('silver-rimmed spectacles'),
      'DeepSeek user context prompt must include full .txt character profile text'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('✓ Full .txt character profile injection into DeepSeek system & context prompts verified\n');
  console.log('✅ All Player Character (.txt) Profile tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test runner failed:', err);
  process.exit(1);
});
