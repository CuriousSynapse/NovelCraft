import {
  ImportedMessage,
  CharacterFact,
  ImportedStoryRecord,
  StoryContinuationPoint,
  BackgroundAsset,
  CharacterAsset,
  StoryChoice,
  GameBibleConfig,
} from '../types/vn';
import { DeepSeekParser } from './deepseekParser';
import { isNonSpriteSpeaker } from './assetMatcher';

export interface ParseTranscriptResult {
  messages: ImportedMessage[];
  detectedCharacters: string[];
  summary: string;
  continuationPoint: StoryContinuationPoint;
  userMessageCount: number;
  assistantMessageCount: number;
  skippedReasoningCount: number;
  unparsedMessageCount: number;
  warnings: string[];
}

export interface ParseStoryBibleResult {
  text: string;
  characters: CharacterFact[];
  continuityRules: string[];
}

export class StoryImporterService {
  /**
   * Extract raw message list from common DeepSeek export structures,
   * including nested sessions, tree mappings, and turn pairs.
   */
  static extractRawMessageList(parsed: any): any[] {
    if (!parsed) return [];

    // 1. Direct array
    if (Array.isArray(parsed)) {
      // Check if items are turn pairs e.g. { prompt, response } or { user, assistant }
      const isTurnPairs = parsed.some(
        (it) =>
          it &&
          typeof it === 'object' &&
          ((it.prompt && it.response) ||
            (it.user && it.assistant) ||
            (it.question && it.answer) ||
            (it.input && it.output))
      );
      if (isTurnPairs) {
        const flattened: any[] = [];
        parsed.forEach((pair, idx) => {
          if (!pair || typeof pair !== 'object') return;
          const userText = pair.prompt || pair.user || pair.question || pair.input;
          const assistantText = pair.response || pair.assistant || pair.answer || pair.output;
          if (userText) {
            flattened.push({
              id: `pair_${idx}_u`,
              role: 'user',
              content: userText,
            });
          }
          if (assistantText) {
            flattened.push({
              id: `pair_${idx}_a`,
              role: 'assistant',
              content: assistantText,
            });
          }
        });
        if (flattened.length > 0) return flattened;
      }
      return parsed;
    }

    // 2. Object with messages array or nested session
    if (typeof parsed === 'object') {
      const candidateKeys = [
        'messages',
        'chat_messages',
        'session_messages',
        'conversation',
        'chat',
        'history',
        'turns',
        'records',
        'dialogue',
      ];

      for (const key of candidateKeys) {
        if (Array.isArray(parsed[key]) && parsed[key].length > 0) {
          return this.extractRawMessageList(parsed[key]);
        }
      }

      // Check nested session containers: chat_session, session, data, biz_data
      if (parsed.chat_session && typeof parsed.chat_session === 'object') {
        const sub = this.extractRawMessageList(parsed.chat_session);
        if (sub.length > 0) return sub;
      }
      if (parsed.session && typeof parsed.session === 'object') {
        const sub = this.extractRawMessageList(parsed.session);
        if (sub.length > 0) return sub;
      }
      if (parsed.data && typeof parsed.data === 'object') {
        const sub = this.extractRawMessageList(parsed.data);
        if (sub.length > 0) return sub;
      }
      if (parsed.biz_data && typeof parsed.biz_data === 'object') {
        const sub = this.extractRawMessageList(parsed.biz_data);
        if (sub.length > 0) return sub;
      }

      // Check tree mapping format: { mapping: { "id1": { message: {...} }, ... } }
      if (parsed.mapping && typeof parsed.mapping === 'object') {
        const nodes = Object.values(parsed.mapping);
        const mappedList: any[] = [];
        nodes.forEach((node: any) => {
          if (!node || typeof node !== 'object') return;
          const msg = node.message || node;
          if (msg && typeof msg === 'object') {
            mappedList.push({
              ...msg,
              id: msg.id || node.id,
              parent_id: msg.parent_id || msg.parent || node.parent,
            });
          }
        });
        if (mappedList.length > 0) {
          return mappedList;
        }
      }

      // Deep scan for any property that is an array of objects
      for (const val of Object.values(parsed)) {
        if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object') {
          const hasMsgProps = val.some(
            (item) =>
              item &&
              (item.role ||
                item.content ||
                item.text ||
                item.type ||
                item.prompt ||
                item.response ||
                item.message_id ||
                item.speaker)
          );
          if (hasMsgProps) {
            return this.extractRawMessageList(val);
          }
        }
      }
    }

    return [];
  }

  /**
   * Alias for parseConversationTranscript
   */
  static parseTranscript(
    rawJsonStr: string,
    filename: string = 'transcript.json',
    availableBackgrounds: BackgroundAsset[] = [],
    availableCharacters: CharacterAsset[] = []
  ): ParseTranscriptResult {
    return this.parseConversationTranscript(rawJsonStr, filename, availableBackgrounds, availableCharacters);
  }

  /**
   * Parse DeepSeek conversation transcript JSON with support for multiple formats
   */
  static parseConversationTranscript(
    rawJsonStr: string,
    filename: string,
    availableBackgrounds: BackgroundAsset[] = [],
    availableCharacters: CharacterAsset[] = []
  ): ParseTranscriptResult {
    let sanitized = (rawJsonStr || '').replace(/^\uFEFF/, '').trim();
    if (sanitized.startsWith('```')) {
      sanitized = sanitized.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }

    let parsed: any;
    try {
      parsed = JSON.parse(sanitized);
    } catch (e: any) {
      // Try stripping trailing commas if standard parse failed
      try {
        const relaxed = sanitized.replace(/,(\s*[\]}])/g, '$1');
        parsed = JSON.parse(relaxed);
      } catch {
        throw new Error(`Invalid JSON in transcript file "${filename}": ${e.message}`);
      }
    }

    // Extract raw message list from common structures
    const rawList = this.extractRawMessageList(parsed);

    if (rawList.length === 0) {
      throw new Error(
        `No messages found in transcript "${filename}". Expected an array of message objects or a { messages: [...] } structure.`
      );
    }

    // Follow the selected conversation branch if parent/child IDs or tree mappings exist
    const orderedList = DeepSeekParser.resolveConversationBranch(rawList, parsed);

    const messages: ImportedMessage[] = [];
    const characterNameCounts: Record<string, number> = {};
    const warnings: string[] = [];

    let userMessageCount = 0;
    let assistantMessageCount = 0;
    let skippedReasoningCount = 0;
    let unparsedMessageCount = 0;

    const registerName = (name: string) => {
      const clean = name.trim();
      if (!clean || clean.length < 2) return;
      characterNameCounts[clean] = (characterNameCounts[clean] || 0) + 1;
    };

    const knownNames = [
      'Draco',
      'Hermione',
      'Ron',
      'Harry',
      'Snape',
      'Pansy',
      'Blaise',
      'Dumbledore',
      'McGonagall',
      'Lucius',
      'Narcissa',
      'Voldemort',
      'Theo',
      'Neville',
      'Luna',
      'Ginny',
    ];

    orderedList.forEach((item: any, idx: number) => {
      if (!item || typeof item !== 'object') {
        unparsedMessageCount++;
        warnings.push(`Turn #${idx + 1} was not a valid message object and was skipped.`);
        return;
      }

      // Check if this item is purely a standalone thinking/reasoning block
      if (DeepSeekParser.isThinkingBlock(item)) {
        skippedReasoningCount++;
        return;
      }

      // Identify role
      const rawRole = (item.role || item.sender || item.author || item.from || '').toString().toLowerCase().trim();
      const isUser =
        rawRole === 'user' ||
        rawRole === 'human' ||
        rawRole === 'player' ||
        rawRole === 'client' ||
        item.isUser === true ||
        (item.prompt && !item.response);
      const isSystem = rawRole === 'system' || rawRole === 'instruction';

      // System messages can be skipped without treating as unparseable
      if (isSystem) {
        return;
      }

      // Extract user-facing content only; NEVER stringify raw message or metadata
      const content = DeepSeekParser.cleanProse(item).trim();

      // If the message contained ONLY internal reasoning or metadata, skip it rather than rejecting
      if (!content) {
        if (
          DeepSeekParser.isThinkingBlock(item) ||
          item.thinking_enabled ||
          item.type === 'THINK' ||
          item.reasoning_content
        ) {
          skippedReasoningCount++;
        } else {
          unparsedMessageCount++;
          warnings.push(`Turn #${idx + 1} (${isUser ? 'User' : 'Assistant'}) contained no user-facing text and was skipped.`);
        }
        return;
      }

      // Track recovered message counts
      if (isUser) {
        userMessageCount++;
      } else {
        assistantMessageCount++;
      }

      // Determine speaker without metadata artifacts
      // Determine speaker and classification without metadata artifacts
      const role = isUser ? 'user' : 'assistant';
      const { speaker, cleanContent, classification } = DeepSeekParser.determineSpeaker(
        item.speaker || item.name,
        role,
        content,
        knownNames
      );

      // Clean dialogue for non-final turns (remove trailing choice prompts from answered history)
      const isLastTurn = idx === orderedList.length - 1;
      let finalContent = cleanContent;
      if (!isLastTurn) {
        const { cleanDialogue } = DeepSeekParser.extractChoices(cleanContent);
        if (cleanDialogue) {
          finalContent = cleanDialogue;
        }
      }

      if (
        speaker &&
        speaker !== 'Player' &&
        speaker !== 'Narrator' &&
        speaker !== 'Unspecified' &&
        speaker !== 'Assistant' &&
        !isNonSpriteSpeaker(speaker)
      ) {
        registerName(speaker);
      }

      for (const kn of knownNames) {
        const regex = new RegExp(`\\b${kn}\\b`, 'i');
        if (regex.test(finalContent)) {
          registerName(kn);
        }
      }

      messages.push({
        id: `msg_${idx}_${Date.now()}`,
        role,
        speaker,
        content: finalContent.trim(),
        timestamp: item.timestamp || item.created_at || Date.now(),
        classification,
      });
    });

    if (messages.length === 0) {
      throw new Error(
        `Unable to extract any user-facing story messages from "${filename}". All ${orderedList.length} items in the transcript were internal reasoning blocks or empty metadata.`
      );
    }

    const detectedCharacters = Object.keys(characterNameCounts).sort(
      (a, b) => characterNameCounts[b] - characterNameCounts[a]
    );

    // Synthesize continuation point from the last message(s)
    const continuationPoint = this.synthesizeContinuationPoint(
      messages,
      detectedCharacters,
      availableBackgrounds,
      availableCharacters
    );

    // Generate initial story summary
    const summary = this.generateInitialSummary(messages, detectedCharacters);

    return {
      messages,
      detectedCharacters,
      summary,
      continuationPoint,
      userMessageCount,
      assistantMessageCount,
      skippedReasoningCount,
      unparsedMessageCount,
      warnings,
    };
  }

  /**
   * Parse Story Bible file (.txt, .md, or .json)
   */
  static parseStoryBible(rawContent: string, filename: string = 'story_bible.txt'): ParseStoryBibleResult {
    let text = rawContent.trim();
    if (!text) {
      throw new Error(`The Story Bible file "${filename}" is empty.`);
    }

    // If it's a JSON file, check if it's stringified or structured
    if (filename.toLowerCase().endsWith('.json')) {
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed === 'string') {
          text = parsed;
        } else if (typeof parsed.story_bible === 'string') {
          text = parsed.story_bible;
        } else if (typeof parsed.bible === 'string') {
          text = parsed.bible;
        } else if (typeof parsed.content === 'string') {
          text = parsed.content;
        } else if (typeof parsed === 'object') {
          // Format JSON object into readable Markdown-style text
          text = Object.entries(parsed)
            .map(([k, v]) => {
              const header = k.toUpperCase().replace(/_/g, ' ');
              const body = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
              return `## ${header}\n${body}`;
            })
            .join('\n\n');
        }
      } catch {
        // If JSON parse fails, preserve as plain text
      }
    }

    // Extract character profiles
    const characters: CharacterFact[] = [];
    const continuityRules: string[] = [];

    // Parse sections by headings (# Heading, ## Subheading, or ALL CAPS HEADINGS)
    const lines = text.split('\n');
    let currentCharacter: CharacterFact | null = null;
    let isRuleSection = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      const isHeading =
        line.startsWith('#') ||
        line.startsWith('===') ||
        /^[A-Za-z\s]{3,35}:$/.test(line) ||
        (/^[A-Z\s]{4,30}:?$/.test(line) && !line.includes('.'));

      if (isHeading) {
        const cleanHeading = line.replace(/^[#=\s]+|[#=\s]+$/g, '').trim();

        if (
          cleanHeading.toLowerCase().includes('rule') ||
          cleanHeading.toLowerCase().includes('continuity') ||
          cleanHeading.toLowerCase().includes('canon') ||
          cleanHeading.toLowerCase().includes('world')
        ) {
          isRuleSection = true;
          currentCharacter = null;
        } else if (
          cleanHeading.toLowerCase().includes('character') ||
          cleanHeading.toLowerCase().includes('profile') ||
          cleanHeading.toLowerCase().includes('draco') ||
          cleanHeading.toLowerCase().includes('hermione') ||
          cleanHeading.toLowerCase().includes('harry')
        ) {
          isRuleSection = false;
          // Check if this heading names a character directly
          const charName = cleanHeading.replace(/profile|character|details/gi, '').trim();
          if (charName.length > 2) {
            currentCharacter = {
              name: charName,
              facts: [],
            };
            characters.push(currentCharacter);
          }
        }
        continue;
      }

      // Check bullet points or statements
      const isBullet = line.startsWith('-') || line.startsWith('*') || /^\d+\./.test(line);
      const cleanText = line.replace(/^[-*\d.]+\s*/, '').trim();

      if (isRuleSection) {
        if (cleanText.length > 5) {
          continuityRules.push(cleanText);
        }
      } else {
        // Check for inline character declaration: e.g. "Draco Malfoy: Reserved, observant..."
        const charLineMatch = cleanText.match(/^([A-Z][a-zA-Z\s]{1,30}):\s*(.+)$/);
        if (
          charLineMatch &&
          !['note', 'scene', 'canon', 'rules', 'rule', 'world', 'tone', 'universe', 'setting'].includes(
            charLineMatch[1].toLowerCase().trim()
          )
        ) {
          const charName = charLineMatch[1].trim();
          const charFact = charLineMatch[2].trim();
          let existing = characters.find((c) => c.name.toLowerCase() === charName.toLowerCase());
          if (!existing) {
            existing = { name: charName, facts: [] };
            characters.push(existing);
          }
          if (charFact.length > 3) {
            existing.facts.push(charFact);
          }
          currentCharacter = existing;
          continue;
        }

        if (currentCharacter) {
          if (cleanText.toLowerCase().startsWith('personality:')) {
            currentCharacter.personality = cleanText.substring(12).trim();
          } else if (cleanText.toLowerCase().startsWith('relationship:')) {
            if (!currentCharacter.relationships) currentCharacter.relationships = [];
            currentCharacter.relationships.push(cleanText.substring(13).trim());
          } else if (cleanText.length > 5) {
            currentCharacter.facts.push(cleanText);
          }
        } else {
          // General statement; if it sounds like a rule, capture it
          if (
            cleanText.toLowerCase().includes('must') ||
            cleanText.toLowerCase().includes('always') ||
            cleanText.toLowerCase().includes('never') ||
            cleanText.toLowerCase().includes('secret') ||
            cleanText.toLowerCase().includes('canon')
          ) {
            continuityRules.push(cleanText);
          }
        }
      }
    }

    return {
      text,
      characters,
      continuityRules,
    };
  }

  /**
   * Part 2 & 4: Parse Game Bible / Game Instructions.
   * Defines operational rules, character creation requirements, favorability mechanics,
   * and designated starting scene.
   */
  static parseGameBible(text: string, fileName?: string): GameBibleConfig {
    if (!text || typeof text !== 'string') {
      return {
        fileName,
        rawText: '',
        hasCharacterCreation: false,
      };
    }

    const lines = text.split('\n').map((l) => l.trim());

    // 1. Detect title from heading or filename
    let title: string | undefined = undefined;
    for (const l of lines) {
      if (l.startsWith('# ') || l.startsWith('## ') || l.startsWith('**')) {
        const cleanTitle = l.replace(/^[#*]+\s*|\s*[*]+$/g, '').trim();
        if (cleanTitle.length > 3) {
          title = cleanTitle;
          break;
        }
      }
    }
    if (!title && fileName) {
      title = fileName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
    }

    const lowerText = text.toLowerCase();

    // 2. Detect character creation requirements
    const hasCharCreationKeywords =
      lowerText.includes('character creation') ||
      lowerText.includes('character generation') ||
      lowerText.includes('create your character') ||
      lowerText.includes('create a character') ||
      lowerText.includes('character profile') ||
      lowerText.includes('eleven attributes') ||
      lowerText.includes('11 attributes') ||
      lowerText.includes('character attributes') ||
      lowerText.includes('random character') ||
      lowerText.includes('manual character') ||
      lowerText.includes('character setup');

    // 3. Methods supported (Random vs Manual)
    const creationMethods: ('random' | 'manual')[] = [];
    if (lowerText.includes('random character') || lowerText.includes('random generation') || lowerText.includes('random')) {
      creationMethods.push('random');
    }
    if (lowerText.includes('manual character') || lowerText.includes('manual creation') || lowerText.includes('manual')) {
      creationMethods.push('manual');
    }
    if (hasCharCreationKeywords && creationMethods.length === 0) {
      creationMethods.push('random', 'manual');
    }

    // 4. Attribute extraction:
    const requiredAttributes: string[] = [];
    let inAttributeSection = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lowerLine = line.toLowerCase();

      if (
        lowerLine.includes('attribute') ||
        lowerLine.includes('character sheet') ||
        lowerLine.includes('character traits') ||
        lowerLine.includes('eleven attributes') ||
        lowerLine.includes('11 attributes')
      ) {
        inAttributeSection = true;
        continue;
      }

      if (inAttributeSection) {
        if (
          line.startsWith('#') ||
          lowerLine.includes('review') ||
          lowerLine.includes('starting favorability') ||
          lowerLine.includes('starting scene') ||
          lowerLine.includes('gameplay') ||
          lowerLine.includes('operational rules')
        ) {
          if (requiredAttributes.length >= 3) {
            inAttributeSection = false;
            continue;
          }
        }

        // Check numbered list e.g. "1. Full Name", "2. Blood Status"
        const numberedMatch = line.match(/^(\d+)[\.\)]\s*(.+)$/);
        if (numberedMatch) {
          const attrRaw = numberedMatch[2].trim();
          const cleanAttr = attrRaw.split(/[:\-\(—]/)[0].trim();
          if (cleanAttr.length > 1 && cleanAttr.length < 50 && !requiredAttributes.includes(cleanAttr)) {
            requiredAttributes.push(cleanAttr);
          }
        } else if (line.startsWith('-') || line.startsWith('*')) {
          const bulletMatch = line.replace(/^[-*]\s*/, '').trim();
          const cleanAttr = bulletMatch.split(/[:\-\(—]/)[0].trim();
          if (cleanAttr.length > 1 && cleanAttr.length < 50 && !requiredAttributes.includes(cleanAttr)) {
            requiredAttributes.push(cleanAttr);
          }
        }
      }
    }

    // If character creation is indicated, but no numbered attributes were found, check for the classic 11 HP attributes or universal defaults
    if (hasCharCreationKeywords && requiredAttributes.length === 0) {
      if (lowerText.includes('harry potter') || lowerText.includes('hogwarts') || lowerText.includes('companion')) {
        requiredAttributes.push(
          'Full Name',
          'Blood Status',
          'House / Alignment',
          'Appearance',
          'Wand',
          'Patronus',
          'Personality Trait',
          'Magical Aptitude',
          'Ambition',
          'Family Background',
          'Boggart'
        );
      } else {
        requiredAttributes.push(
          'Character Name',
          'Background & Origin',
          'Appearance',
          'Primary Specialty / Skills',
          'Personality Trait',
          'Core Motivation / Goal'
        );
      }
    }

    // 5. Detect starting scene
    let startingSceneName: string | undefined = undefined;
    let startingScenePrompt: string | undefined = undefined;

    const owlPostMatch = text.match(/One Month Before Hogwarts Begins[—\s-]+The Owl Post/i);
    if (owlPostMatch) {
      startingSceneName = 'One Month Before Hogwarts Begins — The Owl Post';
      startingScenePrompt = 'The summer morning brings an unexpected tapping at the window. A tawny owl awaits with a parchment letter bearing the emerald Hogwarts seal.';
    } else {
      for (const line of lines) {
        const m = line.match(/(?:starting scene|start(?:ing)? (?:point|chapter|moment)|begins at|opening scene)[\s:—\-]+["']?([^"'\n]+)["']?/i);
        if (m && m[1].trim().length > 3) {
          startingSceneName = m[1].trim();
          startingScenePrompt = `Opening scene: ${startingSceneName}`;
          break;
        }
      }
    }

    // 6. Detect initial favorability
    const initialFavorability: Record<string, number> = {};
    let inFavorabilitySection = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const lower = line.toLowerCase();
      if (lower.includes('favorability') || lower.includes('starting relationship') || lower.includes('affinity')) {
        inFavorabilitySection = true;
        continue;
      }
      if (inFavorabilitySection && (line.startsWith('#') || lower.includes('starting scene') || lower.includes('operational rules'))) {
        inFavorabilitySection = false;
        continue;
      }

      if (inFavorabilitySection) {
        const itemMatch = line.match(/^[-*\d.]*\s*([^:—=\n]+?)[\s]*[:—=][\s]*(?:[A-Za-z\s]+)?\(?([+\-]?\d+)\)?/);
        if (itemMatch) {
          const char = itemMatch[1].trim();
          const score = parseInt(itemMatch[2], 10);
          if (!isNaN(score) && char.length > 1) {
            initialFavorability[char] = score;
          }
        }
      } else {
        const favMatch = line.match(/(?:favorability|relationship|affinity)[\s:—\-]+([^:—=\n]+?)[\s]*[:—=][\s]*(?:[A-Za-z\s]+)?\(?([+\-]?\d+)\)?/i);
        if (favMatch) {
          const char = favMatch[1].trim();
          const score = parseInt(favMatch[2], 10);
          if (!isNaN(score) && char.length > 1) {
            initialFavorability[char] = score;
          }
        }
      }
    }

    // 7. Operational rules
    const operationalRules: string[] = [];
    for (const line of lines) {
      if (
        line.startsWith('-') ||
        line.startsWith('*') ||
        /^\d+\./.test(line)
      ) {
        const clean = line.replace(/^[-*\d.]+\s*/, '').trim();
        const lower = clean.toLowerCase();
        if (
          lower.includes('rule') ||
          lower.includes('mechanic') ||
          lower.includes('favorability') ||
          lower.includes('command') ||
          lower.includes('instruction') ||
          lower.includes('dice') ||
          lower.includes('must')
        ) {
          operationalRules.push(clean);
        }
      }
    }

    return {
      fileName,
      rawText: text,
      title,
      hasCharacterCreation: hasCharCreationKeywords,
      creationMethods: creationMethods.length > 0 ? creationMethods : undefined,
      requiredAttributes: requiredAttributes.length > 0 ? requiredAttributes : undefined,
      initialFavorability: Object.keys(initialFavorability).length > 0 ? initialFavorability : undefined,
      startingSceneName,
      startingScenePrompt,
      operationalRules: operationalRules.length > 0 ? operationalRules.slice(0, 10) : undefined,
    };
  }

  /**
   * Synthesize continuation point from conversation history
   */
  private static synthesizeContinuationPoint(
    messages: ImportedMessage[],
    detectedCharacters: string[],
    availableBackgrounds: BackgroundAsset[],
    availableCharacters: CharacterAsset[]
  ): StoryContinuationPoint {
    if (!messages || messages.length === 0) {
      return {
        lastSpeaker: 'Narrator',
        lastDialogue: 'The story begins here...',
        narration: 'A new journey begins.',
        backgroundId: availableBackgrounds[0]?.id || 'default_bg',
        characters: [],
        choices: [
          {
            id: 'c1',
            text: 'Begin Chapter 1',
            promptHint: 'Set the opening scene and introduce the protagonist.',
          },
        ],
      };
    }

    const lastMsg = messages[messages.length - 1];
    const prevMsg = messages[messages.length - 2];

    const lastSpeaker = lastMsg?.speaker || 'Narrator';
    let rawLastDialogue = DeepSeekParser.cleanProse(lastMsg?.content || '...');
    let narration: string | undefined = undefined;

    // Extract interactive choices if the assistant concluded with options
    const { cleanDialogue, choices } = DeepSeekParser.extractChoices(rawLastDialogue);
    let lastDialogue = cleanDialogue || rawLastDialogue;

    // Separate narration if mixed with dialogue (e.g. *He sighs heavily* "Let's go.")
    const asterisksMatch = lastDialogue.match(/\*([^*]+)\*/);
    if (asterisksMatch) {
      narration = asterisksMatch[1].trim();
      lastDialogue = lastDialogue.replace(/\*[^*]+\*/g, '').trim().replace(/^["']|["']$/g, '');
    }

    // Determine background from context
    const fullContent = (messages.slice(-5).map((m) => m.content).join(' ')).toLowerCase();
    let backgroundId = availableBackgrounds[0]?.id || 'default_bg';

    if (fullContent.includes('great hall') || fullContent.includes('feast') || fullContent.includes('dinner')) {
      const found = availableBackgrounds.find((b) => b.id.includes('great_hall') || b.id.includes('hall'));
      if (found) backgroundId = found.id;
    } else if (fullContent.includes('dungeon') || fullContent.includes('potion') || fullContent.includes('cauldron')) {
      const found = availableBackgrounds.find((b) => b.id.includes('potion') || b.id.includes('dungeon'));
      if (found) backgroundId = found.id;
    } else if (fullContent.includes('forest') || fullContent.includes('moon') || fullContent.includes('wood')) {
      const found = availableBackgrounds.find((b) => b.id.includes('forest'));
      if (found) backgroundId = found.id;
    } else if (fullContent.includes('bedroom') || fullContent.includes('dorm') || fullContent.includes('night') || fullContent.includes('bed')) {
      const found = availableBackgrounds.find((b) => b.id.includes('bedroom') || b.id.includes('night'));
      if (found) backgroundId = found.id;
    }

    // Determine characters to stage
    const stagedCharacters: StoryContinuationPoint['characters'] = [];

    // Map detected characters to library
    const primaryCharName = lastSpeaker !== 'Player' && lastSpeaker !== 'Narrator' ? lastSpeaker : detectedCharacters[0];
    const primaryCharDef = primaryCharName
      ? availableCharacters.find(
          (c) => c.name.toLowerCase().includes(primaryCharName.toLowerCase()) || c.id.toLowerCase().includes(primaryCharName.toLowerCase())
        )
      : undefined;

    if (primaryCharDef) {
      const exprs = Object.keys(primaryCharDef.expressions);
      const chosenExpr = exprs.includes('uncertain') ? 'uncertain' : primaryCharDef.defaultExpression || exprs[0] || 'neutral';
      stagedCharacters.push({
        characterId: primaryCharDef.id,
        expression: chosenExpr,
        position: 'right',
        isSpeaking: true,
      });
    }

    // Second character if present
    const secondaryCharName = detectedCharacters.find(
      (c) => !c.toLowerCase().includes(primaryCharName.toLowerCase()) && c !== 'Player' && c !== 'Narrator'
    );
    if (secondaryCharName) {
      const secondaryCharDef = availableCharacters.find(
        (c) => c.name.toLowerCase().includes(secondaryCharName.toLowerCase()) || c.id.toLowerCase().includes(secondaryCharName.toLowerCase())
      );
      if (secondaryCharDef && secondaryCharDef.id !== stagedCharacters[0]?.characterId) {
        const exprs = Object.keys(secondaryCharDef.expressions);
        stagedCharacters.push({
          characterId: secondaryCharDef.id,
          expression: secondaryCharDef.defaultExpression || exprs[0] || 'neutral',
          position: 'left',
          isSpeaking: false,
        });
      }
    }

    return {
      lastSpeaker,
      lastDialogue,
      narration,
      backgroundId,
      characters: stagedCharacters,
      choices: choices.length > 0 ? choices : undefined,
    };
  }

  /**
   * Generate initial summary of previous conversation events
   */
  private static generateInitialSummary(
    messages: ImportedMessage[],
    detectedCharacters: string[]
  ): string {
    const totalCount = messages.length;
    const charList = detectedCharacters.slice(0, 4).join(', ') || 'Draco Malfoy';
    const firstMsg = messages[0]?.content.slice(0, 140) || '';
    const lastMsg = messages[messages.length - 1]?.content.slice(0, 140) || '';

    return `Transcript contains ${totalCount} messages involving ${charList}. The story opened with: "${firstMsg}..." and progressed through intense role-play exchanges up to the recent event where: "${lastMsg}...".`;
  }

  /**
   * Detect potential conflicts between Story Bible and Transcript
   */
  static detectConflicts(
    messages: ImportedMessage[],
    storyBibleText: string,
    continuityRules: string[]
  ): string[] {
    if (!storyBibleText.trim()) return [];

    const conflicts: string[] = [];
    const bibleLower = storyBibleText.toLowerCase();
    const transcriptText = messages.map((m) => m.content).join(' ').toLowerCase();

    // Check allegiance rules
    if (bibleLower.includes('secretly working for the order') || bibleLower.includes('order of the phoenix')) {
      if (transcriptText.includes('death eater') && !transcriptText.includes('spy')) {
        conflicts.push(
          'Continuity Note: Story Bible establishes secret allegiance to the Order of the Phoenix. Transcript references Death Eater actions without acknowledging undercover status.'
        );
      }
    }

    // Check relationship status
    if (bibleLower.includes('betrothal') || bibleLower.includes('engaged') || bibleLower.includes('relationship')) {
      if (transcriptText.includes('stranger') || transcriptText.includes('barely know you')) {
        conflicts.push(
          'Relationship Fact: Story Bible outlines an established betrothal/relationship, whereas early transcript lines treat the characters as strangers.'
        );
      }
    }

    // Check wand / artifact facts
    if (bibleLower.includes('wand') && transcriptText.includes('wand')) {
      if (bibleLower.includes('hawthorn') && transcriptText.includes('vine wood')) {
        conflicts.push('Wand Lore Discrepancy: Story Bible specifies Hawthorn wand, but transcript refers to Vine wood.');
      }
    }

    // Check specific continuity rules
    for (const rule of continuityRules) {
      const ruleWords = rule.toLowerCase().split(' ').filter((w) => w.length > 4);
      if (ruleWords.length >= 2) {
        const hasSome = ruleWords.some((rw) => transcriptText.includes(rw));
        if (hasSome && (rule.toLowerCase().includes('cannot') || rule.toLowerCase().includes('never'))) {
          // Verify rule adherence
        }
      }
    }

    return conflicts;
  }
}
