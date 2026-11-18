import { StoryChoice, StoryTurn, ImportedStoryRecord, ImportedMessage, MessageClassification, StoryBeatSegment } from '../types/vn';

/**
 * Robust DeepSeek Conversation & API Parser
 * Excludes internal reasoning, unwraps typed content blocks (RESPONSE, TEXT, ANSWER),
 * strips metadata fields (elapsed_secs, references, stage_id, has_pending_fragment, auto_continue),
 * unescapes newlines, extracts interactive choices, and repairs polluted story history.
 */
export class DeepSeekParser {
  /**
   * Unescape escaped characters such as \\n, \\r, \\t, \\", \\'
   * Supports multi-pass unescaping for nested serialization.
   */
  static unescapeText(str: string): string {
    if (!str || typeof str !== 'string') return '';
    let result = str;
    // Multi-pass unescaping (up to 3 levels)
    for (let i = 0; i < 3; i++) {
      if (result.includes('\\n') || result.includes('\\"') || result.includes('\\r') || result.includes('\\t')) {
        result = result
          .replace(/\\r\\n/g, '\n')
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\n')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\'/g, "'");
      } else {
        break;
      }
    }
    return result;
  }

  /**
   * Strip <think>...</think>, <thought>...</thought>, <reasoning>...</reasoning> tags
   */
  static stripInternalReasoningTags(str: string): string {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(/<think[\s\S]*?>[\s\S]*?<\/think>/gi, '')
      .replace(/<thought[\s\S]*?>[\s\S]*?<\/thought>/gi, '')
      .replace(/<reasoning[\s\S]*?>[\s\S]*?<\/reasoning>/gi, '')
      .replace(/```(?:thinking|thought|reasoning)[\s\S]*?```/gi, '')
      .trim();
  }

  /**
   * Check if a string or object contains serialized DeepSeek JSON or metadata fields
   */
  static isSerializedDeepSeekJson(val: any): boolean {
    if (!val) return false;
    if (typeof val === 'object') {
      return (
        val.type === 'RESPONSE' ||
        val.type === 'THINK' ||
        val.elapsed_secs !== undefined ||
        val.stage_id !== undefined ||
        val.has_pending_fragment !== undefined ||
        val.auto_continue !== undefined ||
        val.ban_edit !== undefined ||
        val.thinking_enabled !== undefined
      );
    }
    if (typeof val !== 'string') return false;
    const s = val.trim();
    return (
      (s.startsWith('{') && (s.includes('"content"') || s.includes('"type"') || s.includes('"elapsed_secs"') || s.includes('"stage_id"'))) ||
      (s.startsWith('[') && (s.includes('"type"') || s.includes('"content"'))) ||
      s.includes('"type":"RESPONSE"') ||
      s.includes('"type":"THINK"') ||
      s.includes('"type": "RESPONSE"') ||
      s.includes('"type": "THINK"') ||
      s.includes('"elapsed_secs"') ||
      s.includes('"stage_id"') ||
      s.includes('"has_pending_fragment"') ||
      s.includes('"auto_continue"') ||
      s.includes('"ban_edit"') ||
      s.includes('"thinking_enabled"')
    );
  }

  /**
   * Check if an object, block, or string represents an internal thinking/reasoning block
   */
  static isThinkingBlock(val: any): boolean {
    if (!val) return false;
    if (typeof val === 'object') {
      const type = (val.type || val.kind || '').toString().toUpperCase().trim();
      if (
        val.thinking === true ||
        ['THINK', 'THINKING', 'REASONING', 'THOUGHT', 'INTERNAL', 'SEARCH', 'TOOL'].includes(type)
      ) {
        return true;
      }
      // If it only has reasoning_content and empty/missing user-facing content
      if (val.reasoning_content && (!val.content || (typeof val.content === 'string' && !val.content.trim()))) {
        return true;
      }
    }
    if (typeof val === 'string') {
      const s = val.trim();
      if (
        (s.startsWith('{') || s.startsWith('[')) &&
        (s.includes('"type":"THINK"') || s.includes('"type": "THINK"') || s.includes('"type":"REASONING"') || s.includes('"type": "REASONING"')) &&
        !s.includes('"type":"RESPONSE"') &&
        !s.includes('"type": "RESPONSE"') &&
        !s.includes('"type":"TEXT"') &&
        !s.includes('"type": "TEXT"') &&
        !s.includes('"type":"ANSWER"') &&
        !s.includes('"type": "ANSWER"')
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Dedicated regex extractor for extracting the user-facing "content" string
   * from a serialized or fragmented DeepSeek JSON string even if JSON.parse fails
   * (e.g. Due to unescaped control characters, unclosed brackets, or streaming fragments).
   */
  static extractContentFieldFromString(str: string): string | null {
    if (!str || typeof str !== 'string') return null;

    // 1. Find all candidate JSON object blocks with type RESPONSE, TEXT, ANSWER, OUTPUT
    const parts: string[] = [];
    const blockRegex = /\{[^{}]*?"type"\s*:\s*"(?:RESPONSE|TEXT|ANSWER|OUTPUT)"[^{}]*?\}/gi;
    let match: RegExpExecArray | null;
    while ((match = blockRegex.exec(str)) !== null) {
      const blockStr = match[0];
      const cMatch = blockStr.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
      if (cMatch && cMatch[1]) {
        parts.push(this.unescapeText(cMatch[1]));
      } else {
        const loose = blockStr.match(
          /"content"\s*:\s*"([\s\S]*?)(?:",\s*"(?:elapsed_secs|references|stage_id|has_pending_fragment|auto_continue|id|type|ban_edit|thinking_enabled|model)"|"\s*\}|\s*$)/i
        );
        if (loose && loose[1]) {
          parts.push(this.unescapeText(loose[1]));
        }
      }
    }

    if (parts.length > 0) {
      return parts.join('\n\n').trim();
    }

    // 2. Handle unclosed fragment with type RESPONSE, TEXT, ANSWER, OUTPUT
    const unclosedResponse = str.match(
      /"type"\s*:\s*"(?:RESPONSE|TEXT|ANSWER|OUTPUT)"[\s\S]*?"content"\s*:\s*"([\s\S]*?)(?:",\s*"(?:elapsed_secs|references|stage_id|has_pending_fragment|auto_continue|id|type|ban_edit|thinking_enabled|model)"|"\s*\}|\s*$)/i
    );
    if (unclosedResponse && unclosedResponse[1]) {
      return this.unescapeText(unclosedResponse[1]);
    }

    // 3. Handle unclosed fragment where content comes before type
    const unclosedBeforeType = str.match(
      /"content"\s*:\s*"([\s\S]*?)(?:",\s*"(?:elapsed_secs|references|stage_id|has_pending_fragment|auto_continue|id|type|ban_edit|thinking_enabled|model)"|"\s*\}|\s*$)/i
    );
    const hasThink = /"type"\s*:\s*"(?:THINK|THINKING|REASONING|THOUGHT|INTERNAL)"/i.test(str);
    const hasResponse = /"type"\s*:\s*"(?:RESPONSE|TEXT|ANSWER|OUTPUT)"/i.test(str);

    if (unclosedBeforeType && unclosedBeforeType[1] && (!hasThink || hasResponse)) {
      return this.unescapeText(unclosedBeforeType[1]);
    }

    // 4. Message wrapper object without explicit block type (e.g. { message_id: 3274, role: "ASSISTANT", content: "..." })
    if (
      str.includes('"message_id"') ||
      str.includes('"parent_id"') ||
      str.includes('"thinking_enabled"') ||
      str.includes('"ban_edit"') ||
      str.includes('"role"')
    ) {
      const directStrict = str.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
      if (directStrict && directStrict[1]) {
        return this.unescapeText(directStrict[1]);
      }
      const directLoose = str.match(
        /"content"\s*:\s*"([\s\S]*?)(?:",\s*"(?:elapsed_secs|references|stage_id|has_pending_fragment|auto_continue|id|type|ban_edit|thinking_enabled|model)"|"\s*\}|\s*$)/i
      );
      if (directLoose && directLoose[1]) {
        return this.unescapeText(directLoose[1]);
      }
    }

    return null;
  }

  /**
   * Universal unwrapper and sanitizer that guarantees ANY raw DeepSeek JSON,
   * fragmented response block, reasoning tags, metadata fields, or escaped newlines
   * are 100% transformed into user-facing narrative prose.
   */
  static cleanProse(input: any): string {
    if (input === null || input === undefined) return '';

    // If it's an object or array, extract content first
    if (typeof input !== 'string') {
      const extracted = this.extractUserFacingContent(input);
      return this.cleanProse(extracted);
    }

    let text = input.trim();
    if (!text) return '';

    // If it contains serialized JSON indicators or metadata fields, unwrap it
    if (
      this.isSerializedDeepSeekJson(text) ||
      text.includes('"content"') ||
      text.includes('"type"') ||
      text.includes('elapsed_secs') ||
      text.includes('stage_id') ||
      text.includes('has_pending_fragment') ||
      text.includes('auto_continue')
    ) {
      const extracted = this.extractUserFacingContent(text);
      if (extracted && extracted.trim()) {
        text = extracted;
      }
    }

    // Unescape newlines and character escapes
    text = this.unescapeText(text);

    // Strip thinking / internal reasoning tags
    text = this.stripInternalReasoningTags(text);

    // Final defensive fallback: If text still starts with JSON or has raw metadata, regex strip it
    if (
      (text.startsWith('{') && (text.includes('"content"') || text.includes('"type"') || text.includes('elapsed_secs'))) ||
      (text.startsWith('[') && (text.includes('"type"') || text.includes('"content"')))
    ) {
      const field = this.extractContentFieldFromString(text);
      if (field && field.trim()) {
        text = this.unescapeText(this.stripInternalReasoningTags(field));
      }
    }

    // Remove any trailing or remaining literal escaped newlines
    text = text.replace(/\\n/g, '\n').replace(/\\r/g, '');

    return text.trim();
  }

  /**
   * Extract only user-facing narrative text from any message format.
   * Excludes THINK / REASONING blocks and metadata fields.
   * NEVER returns raw JSON or stringified message objects.
   */
  static extractUserFacingContent(raw: any, depth = 0): string {
    if (depth > 8) return '';
    if (raw === null || raw === undefined) return '';

    // If it's a string, it might be plain text, unescaped text, or stringified JSON/array
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return '';

      // Check if the string contains serialized DeepSeek JSON or metadata
      if (this.isSerializedDeepSeekJson(trimmed)) {
        // First try standard JSON.parse
        try {
          const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
          const toParse = fenceMatch ? fenceMatch[1].trim() : trimmed;
          const parsed = JSON.parse(toParse);
          const extracted = this.extractUserFacingContent(parsed, depth + 1);
          if (extracted) {
            return this.unescapeText(extracted);
          }
        } catch {
          // JSON.parse failed (e.g. unescaped newlines or trailing fragment)
          // Try loose regex extraction of "content"
          const extractedField = this.extractContentFieldFromString(trimmed);
          if (extractedField) {
            return this.unescapeText(this.stripInternalReasoningTags(extractedField));
          }
        }
      }

      // Check if it's wrapped in markdown code fence
      const jsonFenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      if (jsonFenceMatch && jsonFenceMatch[1]) {
        try {
          const parsed = JSON.parse(jsonFenceMatch[1].trim());
          const extracted = this.extractUserFacingContent(parsed, depth + 1);
          if (extracted) return this.unescapeText(extracted);
        } catch {
          // Continue
        }
      }

      // Process as normal string: unescape newlines and strip reasoning tags
      const unescaped = this.unescapeText(trimmed);
      const stripped = this.stripInternalReasoningTags(unescaped);

      // Guard: if after stripping it still looks like raw message metadata JSON, do not return it
      if (
        (stripped.startsWith('{') && (stripped.includes('"message_id"') || stripped.includes('"type"') || stripped.includes('"elapsed_secs"'))) ||
        (stripped.startsWith('[') && (stripped.includes('"type":"THINK"') || stripped.includes('"type":"RESPONSE"')))
      ) {
        // Try one final regex extraction of content
        const fallbackContent = this.extractContentFieldFromString(stripped);
        if (fallbackContent) {
          return this.unescapeText(fallbackContent);
        }
        return '';
      }

      return stripped;
    }

    // If it's an array of content blocks (e.g. DeepSeek web export or chat format)
    if (Array.isArray(raw)) {
      const textParts: string[] = [];

      for (const block of raw) {
        if (!block) continue;

        if (typeof block === 'string') {
          const clean = this.extractUserFacingContent(block, depth + 1);
          if (clean) textParts.push(clean);
          continue;
        }

        if (typeof block === 'object') {
          // EXCLUDE internal reasoning blocks completely
          if (this.isThinkingBlock(block)) {
            continue;
          }

          // Extract content from supported block types (RESPONSE, TEXT, ANSWER, OUTPUT, etc.)
          const blockContent =
            block.content !== undefined
              ? block.content
              : block.text !== undefined
              ? block.text
              : block.response !== undefined
              ? block.response
              : block.answer !== undefined
              ? block.answer
              : block.dialogue !== undefined
              ? block.dialogue
              : block.value !== undefined
              ? block.value
              : block.parts !== undefined
              ? block.parts
              : block.fragments !== undefined
              ? block.fragments
              : block.string !== undefined
              ? block.string
              : '';

          const extracted = this.extractUserFacingContent(blockContent, depth + 1);
          if (extracted) {
            textParts.push(extracted);
          }
        }
      }

      return this.unescapeText(textParts.join('\n\n').trim());
    }

    // If it's an object
    if (typeof raw === 'object') {
      // Check if this object is a thinking block
      if (this.isThinkingBlock(raw)) {
        return '';
      }

      // Check content fields in priority order
      if (raw.content !== undefined) {
        const res = this.extractUserFacingContent(raw.content, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.text !== undefined) {
        const res = this.extractUserFacingContent(raw.text, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.response !== undefined) {
        const res = this.extractUserFacingContent(raw.response, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.answer !== undefined) {
        const res = this.extractUserFacingContent(raw.answer, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.dialogue !== undefined) {
        const res = this.extractUserFacingContent(raw.dialogue, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.fragments !== undefined) {
        const res = this.extractUserFacingContent(raw.fragments, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.fragment_list !== undefined) {
        const res = this.extractUserFacingContent(raw.fragment_list, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.blocks !== undefined) {
        const res = this.extractUserFacingContent(raw.blocks, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.prompt !== undefined && (raw.role === 'user' || raw.role === 'USER' || raw.isUser)) {
        const res = this.extractUserFacingContent(raw.prompt, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.message !== undefined) {
        const res = this.extractUserFacingContent(raw.message, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.parts !== undefined) {
        const res = this.extractUserFacingContent(raw.parts, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.output !== undefined) {
        const res = this.extractUserFacingContent(raw.output, depth + 1);
        if (res) return this.unescapeText(res);
      }
      if (raw.value !== undefined) {
        const res = this.extractUserFacingContent(raw.value, depth + 1);
        if (res) return this.unescapeText(res);
      }

      // CRITICAL: NEVER return JSON.stringify(raw) as dialogue!
      return '';
    }

    return '';
  }

  /**
   * Resolve active conversation branch from branching message histories
   */
  static resolveConversationBranch(rawList: any[], rootObj?: any): any[] {
    if (!Array.isArray(rawList) || rawList.length <= 1) {
      return rawList || [];
    }

    // Check if items have message_id / id and parent_id
    const hasBranchingIds = rawList.some(
      (m) =>
        m &&
        typeof m === 'object' &&
        (m.message_id !== undefined || m.id !== undefined || m.node_id !== undefined) &&
        (m.parent_id !== undefined || m.parentId !== undefined || m.parent !== undefined)
    );

    if (!hasBranchingIds) {
      return rawList;
    }

    const idMap = new Map<string, any>();
    const childrenMap = new Map<string, string[]>();

    rawList.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const rawId = item.message_id !== undefined ? item.message_id : (item.id !== undefined ? item.id : item.node_id);
      if (rawId !== undefined && rawId !== null) {
        idMap.set(String(rawId), item);
      }
    });

    rawList.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const rawId = item.message_id !== undefined ? item.message_id : (item.id !== undefined ? item.id : item.node_id);
      const rawParentId = item.parent_id !== undefined ? item.parent_id : (item.parentId !== undefined ? item.parentId : item.parent);
      if (rawId !== undefined && rawId !== null && rawParentId !== undefined && rawParentId !== null) {
        const parentId = String(rawParentId);
        const id = String(rawId);
        if (idMap.has(parentId)) {
          const existing = childrenMap.get(parentId) || [];
          existing.push(id);
          childrenMap.set(parentId, existing);
        }
      }
    });

    // Check if root specifies active leaf
    let activeLeafId: string | null = null;
    if (rootObj && typeof rootObj === 'object') {
      const candidate =
        rootObj.current_message_id ||
        rootObj.current_node ||
        rootObj.selected_id ||
        rootObj.active_id ||
        rootObj.current_message;
      if (candidate && idMap.has(String(candidate))) {
        activeLeafId = String(candidate);
      }
    }

    // If not specified, find leaves (nodes with no children) and pick the deepest
    if (activeLeafId === null) {
      const leaves: string[] = [];
      idMap.forEach((_, id) => {
        const children = childrenMap.get(id);
        if (!children || children.length === 0) {
          leaves.push(id);
        }
      });

      if (leaves.length === 0) {
        return rawList;
      }

      // Compute depth for each leaf
      let maxDepth = -1;
      let bestLeaf: string = leaves[leaves.length - 1];

      for (const leafId of leaves) {
        let depth = 0;
        let curr: any = idMap.get(leafId);
        const visited = new Set<string>();
        while (curr) {
          const rawParentId = curr.parent_id !== undefined ? curr.parent_id : (curr.parentId !== undefined ? curr.parentId : curr.parent);
          if (rawParentId === undefined || rawParentId === null) break;
          const parentId = String(rawParentId);
          if (visited.has(parentId)) break;
          visited.add(parentId);
          curr = idMap.get(parentId);
          depth++;
        }
        if (depth > maxDepth) {
          maxDepth = depth;
          bestLeaf = leafId;
        }
      }

      activeLeafId = bestLeaf;
    }

    // Trace backwards from activeLeafId to root
    const branch: any[] = [];
    let current = idMap.get(activeLeafId);
    const visited = new Set<string>();

    while (current) {
      branch.push(current);
      const rawCurrId = current.message_id !== undefined ? current.message_id : (current.id !== undefined ? current.id : current.node_id);
      const currId = String(rawCurrId);
      visited.add(currId);
      const rawParentId = current.parent_id !== undefined ? current.parent_id : (current.parentId !== undefined ? current.parentId : current.parent);
      if (rawParentId === undefined || rawParentId === null) {
        break;
      }
      const parentId = String(rawParentId);
      if (visited.has(parentId)) {
        break;
      }
      current = idMap.get(parentId);
    }

    // Reverse to return in chronological order
    branch.reverse();
    return branch.length > 0 ? branch : rawList;
  }

  /**
   * Extract interactive choices from the end of narrative text.
   * Returns clean narrative text (with choice blocks removed) and parsed StoryChoice items.
   */
  static extractChoices(text: string): { cleanDialogue: string; choices: StoryChoice[] } {
    if (!text || typeof text !== 'string') {
      return { cleanDialogue: '', choices: [] };
    }

    let clean = text.trim();
    const choices: StoryChoice[] = [];

    // 1. Check for trailing JSON code block or array of choices
    const jsonBlockRegex = /(?:```(?:json)?\s*)?(\[\s*\{\s*"text"\s*:[\s\S]*?\}\s*\])(?:\s*```)?\s*$/i;
    const jsonMatch = clean.match(jsonBlockRegex);
    if (jsonMatch && jsonMatch[1]) {
      try {
        const parsed = JSON.parse(jsonMatch[1]);
        if (Array.isArray(parsed) && parsed.length > 0) {
          parsed.forEach((item: any, i: number) => {
            const choiceText = typeof item === 'string' ? item : item.text || item.choice;
            if (choiceText) {
              choices.push({
                id: `choice_${i + 1}_${Date.now()}`,
                text: DeepSeekParser.unescapeText(choiceText.trim()),
                promptHint: item.promptHint ? DeepSeekParser.unescapeText(item.promptHint.trim()) : DeepSeekParser.unescapeText(choiceText.trim()),
              });
            }
          });
          if (choices.length > 0) {
            clean = clean.slice(0, jsonMatch.index).trim();
            return { cleanDialogue: clean, choices };
          }
        }
      } catch {
        // Ignore JSON parse failure and proceed
      }
    }

    // 2. Check for choice prompt header and numbered/lettered options at the end
    const headerRegex = /(?:\n\s*|\A)(?:(?:what (?:do you (?:want to )?do|would you like to do|will you do|is your choice)\??|options:?|choices:?|your (?:turn|move|choice):?|choose:?)\s*)([\s\S]+)$/i;
    const headerMatch = clean.match(headerRegex);

    if (headerMatch && headerMatch[1]) {
      const optionsBlock = headerMatch[1].trim();
      const optionLines = optionsBlock
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

      const parsedOptions: string[] = [];
      for (const line of optionLines) {
        const optMatch = line.match(/^(?:(?:\d+\.|\d+\)|\(\d+\)|\[\d+\]|[A-Za-z]\.|\([A-Za-z]\)|[A-Za-z]\)|\[Choice \d+\]:?|[-*•])\s*)(.+)$/i);
        if (optMatch && optMatch[1]) {
          parsedOptions.push(optMatch[1].trim());
        }
      }

      if (parsedOptions.length >= 2) {
        parsedOptions.forEach((optText, i) => {
          const unescapedOpt = DeepSeekParser.unescapeText(optText);
          choices.push({
            id: `choice_${i + 1}_${Date.now()}`,
            text: unescapedOpt,
            promptHint: unescapedOpt,
          });
        });
        clean = clean.slice(0, headerMatch.index).trim();
        return { cleanDialogue: clean, choices };
      }
    }

    // 3. Fallback: check if the end of text has 2 to 6 consecutive numbered/lettered lines
    const trailingLines = clean.split('\n');
    const candidateLines: string[] = [];
    let splitIndex = trailingLines.length;

    for (let i = trailingLines.length - 1; i >= 0; i--) {
      const line = trailingLines[i].trim();
      if (!line) continue;
      const optMatch = line.match(/^(?:(?:\d+\.|\d+\)|\(\d+\)|\[\d+\]|[A-D]\.|\([A-D]\)|[A-D]\)|\[Choice \d+\]:?)\s*)(.+)$/i);
      if (optMatch && optMatch[1]) {
        candidateLines.unshift(optMatch[1].trim());
        splitIndex = i;
      } else {
        break;
      }
    }

    if (candidateLines.length >= 2 && candidateLines.length <= 6) {
      candidateLines.forEach((optText, i) => {
        const unescapedOpt = DeepSeekParser.unescapeText(optText);
        choices.push({
          id: `choice_${i + 1}_${Date.now()}`,
          text: unescapedOpt,
          promptHint: unescapedOpt,
        });
      });
      clean = trailingLines.slice(0, splitIndex).join('\n').trim();
      return { cleanDialogue: clean, choices };
    }

    return { cleanDialogue: clean, choices: [] };
  }

  /**
   * Determine the user-facing speaker name without guessing or inventing names.
   * - Distinguishes actual role-play dialogue from chapter prose, story bibles, and system instructions.
   * - Does not alter, slice, or truncate the story text.
   * - Returns speaker, cleanContent, and classification.
   */
  static determineSpeaker(
    rawSpeaker: string | undefined,
    role: string | undefined,
    content: string,
    knownCharacters: string[] = []
  ): { speaker: string; cleanContent: string; classification?: MessageClassification } {
    const rawRole = (role || '').toLowerCase().trim();
    const text = content || '';
    const trimmed = text.trim();

    const invalidSpeakers = [
      'assistant',
      'user',
      'system',
      'model',
      'deepseek',
      'deepseek-chat',
      'deepseek-reasoner',
      'bot',
      'ai',
    ];

    // If speaker is explicitly provided in raw message metadata
    if (rawSpeaker && !invalidSpeakers.includes(rawSpeaker.toLowerCase().trim())) {
      return { speaker: rawSpeaker.trim(), cleanContent: text, classification: 'dialogue' };
    }

    // 1. Chapter headings, Acts, Prologues, and Scene titles
    const isChapterHeading =
      /^(?:#+\s*)?(?:chapter\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|[ivxlcdm]+)|prologue|epilogue|act\s+[ivx\d]+|part\s+[ivx\d]+)/i.test(
        trimmed
      ) || /^(?:#+\s+[A-Z0-9\s:—–-]+)/.test(trimmed);

    // 2. USER MESSAGES: Distinguish in-game actions/dialogue from Story Bible, System Instructions, or Context
    if (rawRole === 'user' || rawRole === 'human' || rawRole === 'player' || rawRole === 'client') {
      const isStoryBible =
        /\[\s*story\s*bible/i.test(trimmed) ||
        /^(?:#+\s*story\s*bible|story\s*bible\s*:|\[\s*worldbuilding|\[\s*character\s*profiles?)/i.test(trimmed) ||
        trimmed.toLowerCase().includes('story bible') ||
        trimmed.toLowerCase().includes('=== story bible');

      if (isStoryBible) {
        return {
          speaker: 'Unspecified',
          cleanContent: text,
          classification: 'story_bible',
        };
      }

      const isSystemInstruction =
        /\[\s*(?:system|prompt|instruction|rules?|setup|ooc)/i.test(trimmed) ||
        /^(?:system|prompt|instruction|rules?|setup)\s*:/i.test(trimmed) ||
        /^please\s+(?:act\s+as|roleplay\s+as|write\s+as|respond\s+as)/i.test(trimmed) ||
        /^you\s+are\s+(?:an?\s+ai|roleplaying)/i.test(trimmed);

      if (isSystemInstruction) {
        return {
          speaker: 'Unspecified',
          cleanContent: text,
          classification: 'system_instruction',
        };
      }

      const isContext = /^(?:\[\s*context\s*\]|context\s*:|premise\s*:|scenario\s*:)/i.test(trimmed);
      if (isContext) {
        return {
          speaker: 'Unspecified',
          cleanContent: text,
          classification: 'prompt_context',
        };
      }

      // Default user message to Player action or dialogue
      const isDialogue = trimmed.includes('"') || trimmed.includes('“');
      return {
        speaker: 'Player',
        cleanContent: text,
        classification: isDialogue ? 'dialogue' : 'action',
      };
    }

    // 3. ASSISTANT MESSAGES

    // If the message contains a chapter heading or act title, it is story narration
    if (isChapterHeading) {
      return {
        speaker: 'Narrator',
        cleanContent: text,
        classification: 'narration',
      };
    }

    // Explicit character tag at the start of dialogue: e.g. **Draco:** "..." or Draco: "..." or [Draco]: "..."
    const prefixMatch = trimmed.match(/^(?:\*\*|\[)?([A-Z][a-zA-Z\s]{1,18}?)(?:\*\*|\])?:\s*["“]?/);
    if (
      prefixMatch &&
      prefixMatch[1] &&
      !['Note', 'Scene', 'System', 'Context', 'Action', 'Options', 'Choices', 'Assistant', 'Narrator', 'Chapter'].includes(
        prefixMatch[1].trim()
      )
    ) {
      return {
        speaker: prefixMatch[1].trim(),
        cleanContent: text,
        classification: 'dialogue',
      };
    }

    // Check if there are quotation marks in the message
    const hasQuotes = trimmed.includes('"') || trimmed.includes('“') || trimmed.includes('”');
    if (!hasQuotes) {
      // Third-person narration without dialogue
      return {
        speaker: 'Narrator',
        cleanContent: text,
        classification: 'narration',
      };
    }

    // Check if the message is clearly focused on a single character speaking aloud
    if (knownCharacters.length > 0) {
      const mentionedChars = knownCharacters.filter((cn) => {
        const regex = new RegExp(`\\b${cn}\\b`, 'i');
        return regex.test(trimmed);
      });

      // ONLY if exactly one character is mentioned and that character is performing the speech action
      if (mentionedChars.length === 1) {
        const charName = mentionedChars[0];
        const speechActionRegex = new RegExp(
          `^(?:\\*\\*)?${charName}\\b[^"”]{0,140}?["“]`,
          'i'
        );
        const speechTagAfterRegex = new RegExp(
          `["”][^"”\\n]{0,80}?\\b(?:said|whispered|murmured|muttered|spoke|replied|snarled|drawled|sneered|sighed|asked)\\s+${charName}\\b`,
          'i'
        );
        const speechTagBeforeRegex = new RegExp(
          `["”][^"”\\n]{0,80}?\\b${charName}\\s+(?:said|whispered|murmured|muttered|spoke|replied|snarled|drawled|sneered|sighed|asked|looked|nodded)`,
          'i'
        );
        const tagRegex = new RegExp(`^(?:\\*\\*)?${charName}(?:\\*\\*)?:`, 'i');

        if (
          speechActionRegex.test(trimmed) ||
          speechTagAfterRegex.test(trimmed) ||
          speechTagBeforeRegex.test(trimmed) ||
          tagRegex.test(trimmed)
        ) {
          return {
            speaker: charName,
            cleanContent: text,
            classification: 'dialogue',
          };
        }
      }
    }

    // Fall back to Narrator for general third-person story narrative or multi-character prose
    return {
      speaker: 'Narrator',
      cleanContent: text,
      classification: 'narration',
    };
  }

  /**
   * Decomposes multi-paragraph novel prose into playable visual novel scene beats.
   * Alternates between narration and character dialogue lines with accurate speaker attribution.
   */
  static parseNarrativeBeats(
    prose: string,
    knownCharacters: any = []
  ): StoryBeatSegment[] {
    if (!prose || typeof prose !== 'string') return [];
    const clean = this.cleanProse(prose);
    const { cleanDialogue } = this.extractChoices(clean);

    const rawParagraphs = cleanDialogue
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (rawParagraphs.length === 0) {
      return [{ id: 'seg_0', speaker: 'Narrator', text: cleanDialogue }];
    }

    const charList = Array.isArray(knownCharacters) ? knownCharacters : knownCharacters ? [knownCharacters] : [];
    const charNames = charList.map((c) => (typeof c === 'string' ? c : c?.name || '')).filter(Boolean);
    const segments: StoryBeatSegment[] = [];
    let activeCharacter: string = charNames[0] || 'Narrator';

    rawParagraphs.forEach((para, idx) => {
      // 1. Explicit speaker tag: e.g. "Draco: ..." or "**Draco:** ..."
      const prefixMatch = para.match(/^(?:\*\*|\[)?([A-Z][a-zA-Z\s]{1,18}?)(?:\*\*|\])?:\s*["“]?([\s\S]*)$/);
      if (
        prefixMatch &&
        prefixMatch[1] &&
        !['Note', 'Scene', 'System', 'Context', 'Action', 'Options', 'Choices', 'Assistant', 'Narrator', 'Chapter'].includes(
          prefixMatch[1].trim()
        )
      ) {
        const spk = prefixMatch[1].trim();
        const txt = prefixMatch[2].trim() ? prefixMatch[2].replace(/^["“]|["”]$/g, '').trim() : para;
        activeCharacter = spk;
        segments.push({
          id: `seg_${idx}_${Date.now()}`,
          speaker: spk,
          text: txt || para,
        });
        return;
      }

      // Check if this paragraph mentions a character by name
      const mentioned = charNames.find((cn) => new RegExp(`\\b${cn}\\b`, 'i').test(para));
      if (mentioned) {
        activeCharacter = mentioned;
      }

      // 2. Determine speaker via determineSpeaker
      const det = this.determineSpeaker(undefined, 'assistant', para, charNames);
      const hasQuotes = para.includes('"') || para.includes('“') || para.includes('”');

      let effectiveSpk = det.speaker;
      if (effectiveSpk === 'Narrator' && hasQuotes && activeCharacter !== 'Narrator') {
        effectiveSpk = activeCharacter;
      }

      // Check if lead narration precedes speech or follows speech
      const quoteMatch = para.match(/^([^"“]+?)["“]([\s\S]+?)["”]([\s\S]*)$/);
      const quoteFirstMatch = para.match(/^["“]([\s\S]+?)["”]([\s\S]*)$/);

      if (effectiveSpk !== 'Narrator') {
        if (quoteFirstMatch) {
          const spoken = quoteFirstMatch[1].trim();
          const trailing = quoteFirstMatch[2].replace(/^[,.\s]+/, '').trim();
          segments.push({
            id: `seg_${idx}_${Date.now()}`,
            speaker: effectiveSpk,
            text: spoken,
            narration: trailing || undefined,
          });
        } else if (quoteMatch) {
          const leadIn = quoteMatch[1].trim();
          const spoken = quoteMatch[2].trim();
          const trailing = quoteMatch[3].trim();
          segments.push({
            id: `seg_${idx}_${Date.now()}`,
            speaker: effectiveSpk,
            text: spoken,
            narration: leadIn || trailing || undefined,
          });
        } else {
          segments.push({
            id: `seg_${idx}_${Date.now()}`,
            speaker: effectiveSpk,
            text: para,
          });
        }
      } else {
        segments.push({
          id: `seg_${idx}_${Date.now()}`,
          speaker: 'Narrator',
          text: para,
        });
      }
    });

    return segments.length > 0 ? segments : [{ id: 'seg_0', speaker: 'Narrator', text: cleanDialogue }];
  }

  private static readonly INVALID_SPEAKERS = [
    'assistant',
    'user',
    'system',
    'model',
    'deepseek',
    'deepseek-chat',
    'deepseek-reasoner',
    'bot',
    'ai',
  ];

  private static cleanSpokenLineText(raw: string): string {
    let text = this.cleanProse(this.unescapeText(raw || '')).trim();
    if (!text) return '';

    // Strip accidental "Character:" or "**Character:**" prefix if the model still prefixed spoken line text
    const colonPrefix = text.match(/^(?:\*\*|\[)?([A-Z][a-zA-Z\s]{1,24}?)(?::(?:\*\*|\])|(?:\*\*|\])?:)\s*([\s\S]+)$/);
    if (
      colonPrefix &&
      colonPrefix[1] &&
      !['Note', 'Scene', 'System', 'Context', 'Action', 'Options', 'Choices', 'Assistant', 'Narrator', 'Chapter'].includes(
        colonPrefix[1].trim()
      )
    ) {
      text = colonPrefix[2].trim();
    }

    // If the entire spoken line is wrapped in a single matching quote pair, unwrap cleanly
    if (
      (text.startsWith('"') && text.endsWith('"') && text.slice(1, -1).indexOf('"') === -1) ||
      (text.startsWith('“') && text.endsWith('”') && text.slice(1, -1).indexOf('”') === -1)
    ) {
      text = text.slice(1, -1).trim();
    }

    return text;
  }

  private static sanitizeSpeakerName(raw: any): string {
    if (typeof raw !== 'string') return '';
    const cleaned = this.unescapeText(raw).replace(/^[\s*"“\[]+|[\s*"”\]]+$/g, '').trim();
    if (!cleaned) return '';
    if (this.INVALID_SPEAKERS.includes(cleaned.toLowerCase())) return '';
    return cleaned;
  }

  private static deduplicateNarrativeAndDialogue(
    narration: string | undefined,
    dialogue: string
  ): { narration?: string; dialogue: string } {
    const cleanNarration = narration ? this.cleanProse(narration).trim() : '';
    const cleanDialogue = dialogue.trim();
    if (
      cleanNarration &&
      cleanDialogue &&
      cleanDialogue.toLowerCase() === cleanNarration.toLowerCase()
    ) {
      // Never repeat identical prose inside the dialogue box when it belongs to narrative
      return { narration: cleanNarration, dialogue: '' };
    }
    return {
      narration: cleanNarration || undefined,
      dialogue: cleanDialogue,
    };
  }

  /**
   * Builds separated StoryBeatSegment[] from the structured AI schema:
   * - narrative (top-level prose)
   * - dialogue: [{ speaker, text, narrative?, characterId?, expression? }]
   * - OR blocks: [{ type: 'narrative' | 'dialogue', text, speaker?, characterId?, expression? }]
   */
  static buildStructuredSegments(parsed: any): {
    segments: StoryBeatSegment[];
    speaker: string;
    dialogue: string;
    narration?: string;
    choices: StoryChoice[];
    isStructured: boolean;
  } | null {
    if (!parsed || typeof parsed !== 'object') return null;

    const hasBlocksArray = Array.isArray(parsed.blocks);
    const hasDialogueArray = Array.isArray(parsed.dialogue);
    const hasPrebuiltSegments = Array.isArray(parsed.segments) && parsed.segments.length > 0;
    const hasExplicitNarrativeKey =
      typeof parsed.narrative === 'string' && parsed.dialogue !== undefined;

    if (!hasBlocksArray && !hasDialogueArray && !hasPrebuiltSegments && !hasExplicitNarrativeKey) {
      return null;
    }

    const rawChoices: StoryChoice[] = Array.isArray(parsed.choices)
      ? parsed.choices
          .map((c: any, idx: number) => {
            const text =
              typeof c === 'string'
                ? this.unescapeText(c).trim()
                : this.unescapeText(c?.text || '').trim();
            if (!text) return null;
            return {
              id: c?.id || `choice_${idx}_${Date.now()}`,
              text,
              promptHint:
                typeof c === 'object' && c?.promptHint
                  ? this.unescapeText(c.promptHint).trim()
                  : undefined,
            };
          })
          .filter(Boolean) as StoryChoice[]
      : [];

    const segments: StoryBeatSegment[] = [];
    const topNarrativeRaw =
      typeof parsed.narrative === 'string'
        ? parsed.narrative
        : typeof parsed.narration === 'string'
        ? parsed.narration
        : '';
    let pendingNarrative = topNarrativeRaw ? this.cleanProse(topNarrativeRaw).trim() : '';

    // Extract accidental inline choices out of top-level narrative if present
    if (pendingNarrative) {
      const { cleanDialogue: cleanNar, choices: narChoices } = this.extractChoices(pendingNarrative);
      pendingNarrative = cleanNar.trim();
      if (rawChoices.length === 0 && narChoices.length > 0) {
        rawChoices.push(...narChoices);
      }
    }

    if (hasPrebuiltSegments) {
      parsed.segments.forEach((seg: any, idx: number) => {
        if (!seg || typeof seg !== 'object') return;
        const segNarRaw = typeof seg.narration === 'string' ? seg.narration : typeof seg.narrative === 'string' ? seg.narrative : '';
        let segNar = segNarRaw ? this.cleanProse(segNarRaw).trim() : '';
        if (idx === 0 && !segNar && pendingNarrative) {
          segNar = pendingNarrative;
          pendingNarrative = '';
        }
        const spk = this.sanitizeSpeakerName(seg.speaker);
        const isNarratorPlaceholder = spk.toLowerCase() === 'narrator';
        const spokenText = isNarratorPlaceholder ? '' : this.cleanSpokenLineText(seg.text || '');

        if (isNarratorPlaceholder && seg.text) {
          const fallbackNar = this.cleanProse(seg.text).trim();
          segNar = [segNar, fallbackNar].filter(Boolean).join('\n\n');
        }

        const deduped = this.deduplicateNarrativeAndDialogue(segNar || undefined, spokenText);
        if (!deduped.narration && !deduped.dialogue) return;

        segments.push({
          id: seg.id || `seg_${idx}_${Date.now()}`,
          speaker: deduped.dialogue ? (isNarratorPlaceholder ? '' : spk) : '',
          text: deduped.dialogue,
          narration: deduped.narration,
          characterId: seg.characterId,
          expression: seg.expression,
        });
      });
    } else if (hasBlocksArray) {
      parsed.blocks.forEach((blk: any, idx: number) => {
        if (!blk || typeof blk !== 'object') return;
        const blkType = String(blk.type || '').toLowerCase().trim();
        if (blkType === 'narrative' || blkType === 'narration' || blkType === 'action') {
          const narText = this.cleanProse(blk.text || blk.content || '').trim();
          if (narText) {
            pendingNarrative = pendingNarrative ? `${pendingNarrative}\n\n${narText}` : narText;
          }
          return;
        }
        if (blkType === 'dialogue' || blkType === 'speech') {
          const spk = this.sanitizeSpeakerName(blk.speaker);
          const spokenText = this.cleanSpokenLineText(blk.text || blk.content || '');
          const deduped = this.deduplicateNarrativeAndDialogue(
            pendingNarrative || undefined,
            spokenText
          );
          pendingNarrative = '';
          if (!deduped.narration && !deduped.dialogue) return;
          segments.push({
            id: `seg_${segments.length}_${Date.now()}`,
            speaker: deduped.dialogue ? spk : '',
            text: deduped.dialogue,
            narration: deduped.narration,
            characterId: blk.characterId,
            expression: blk.expression,
          });
        }
      });

      // Trailing narrative after final spoken line
      if (pendingNarrative) {
        segments.push({
          id: `seg_${segments.length}_${Date.now()}`,
          speaker: '',
          text: '',
          narration: pendingNarrative,
        });
        pendingNarrative = '';
      }
    } else if (hasDialogueArray) {
      parsed.dialogue.forEach((item: any, idx: number) => {
        if (!item) return;
        if (typeof item === 'string') {
          const spoken = this.cleanSpokenLineText(item);
          const fallbackSpk = this.sanitizeSpeakerName(parsed.speaker);
          if (!spoken) return;
          const narForBeat = idx === 0 ? pendingNarrative : '';
          if (idx === 0) pendingNarrative = '';
          const deduped = this.deduplicateNarrativeAndDialogue(narForBeat || undefined, spoken);
          segments.push({
            id: `seg_${segments.length}_${Date.now()}`,
            speaker: deduped.dialogue ? fallbackSpk : '',
            text: deduped.dialogue,
            narration: deduped.narration,
          });
          return;
        }

        const itemNarRaw =
          typeof item.narrative === 'string'
            ? item.narrative
            : typeof item.narration === 'string'
            ? item.narration
            : '';
        const itemNar = itemNarRaw ? this.cleanProse(itemNarRaw).trim() : '';
        const combinedNar =
          idx === 0 && pendingNarrative
            ? [pendingNarrative, itemNar].filter(Boolean).join('\n\n')
            : itemNar;
        if (idx === 0) pendingNarrative = '';

        const spk = this.sanitizeSpeakerName(item.speaker || item.characterName);
        const isNarratorEntry = spk.toLowerCase() === 'narrator';
        const spokenText = isNarratorEntry ? '' : this.cleanSpokenLineText(item.text || item.dialogue || '');

        let finalNar = combinedNar;
        if (isNarratorEntry && (item.text || item.dialogue)) {
          const extraNar = this.cleanProse(item.text || item.dialogue).trim();
          finalNar = [finalNar, extraNar].filter(Boolean).join('\n\n');
        }

        const deduped = this.deduplicateNarrativeAndDialogue(finalNar || undefined, spokenText);
        if (!deduped.narration && !deduped.dialogue) return;

        segments.push({
          id: `seg_${segments.length}_${Date.now()}`,
          speaker: deduped.dialogue ? (isNarratorEntry ? '' : spk) : '',
          text: deduped.dialogue,
          narration: deduped.narration,
          characterId: item.characterId,
          expression: item.expression,
        });
      });

      // If dialogue array was empty (`[]`) or yielded no spoken segments, preserve narrative-only beat cleanly
      if (segments.length === 0 && pendingNarrative) {
        segments.push({
          id: `seg_0_${Date.now()}`,
          speaker: '',
          text: '',
          narration: pendingNarrative,
        });
        pendingNarrative = '';
      } else if (pendingNarrative) {
        segments.push({
          id: `seg_${segments.length}_${Date.now()}`,
          speaker: '',
          text: '',
          narration: pendingNarrative,
        });
        pendingNarrative = '';
      }
    } else if (hasExplicitNarrativeKey) {
      const spk = this.sanitizeSpeakerName(parsed.speaker);
      const isNarrator = spk.toLowerCase() === 'narrator';
      const spokenText =
        typeof parsed.dialogue === 'string' && !isNarrator
          ? this.cleanSpokenLineText(parsed.dialogue)
          : '';
      const deduped = this.deduplicateNarrativeAndDialogue(
        pendingNarrative || undefined,
        spokenText
      );
      if (deduped.narration || deduped.dialogue) {
        segments.push({
          id: `seg_0_${Date.now()}`,
          speaker: deduped.dialogue ? spk : '',
          text: deduped.dialogue,
          narration: deduped.narration,
        });
      }
    }

    if (segments.length === 0) {
      // Structured schema with empty content
      return {
        segments: [],
        speaker: '',
        dialogue: '',
        narration: undefined,
        choices: rawChoices,
        isStructured: true,
      };
    }

    const first = segments[0];
    return {
      segments,
      speaker: first.speaker,
      dialogue: first.text,
      narration: first.narration,
      choices: rawChoices,
      isStructured: true,
    };
  }

  /**
   * Sanitizes live DeepSeek / Gemini API response so that reasoning_content or raw objects
   * are never exposed in dialogue. Supports the structured { narrative, dialogue: [...] }
   * contract as well as legacy { speaker, dialogue: "...", narration: "..." } and prose inputs.
   */
  static sanitizeLiveResponse(rawResponse: any, knownCharacters: any[] = []): Partial<StoryTurn> {
    const targetObj = typeof rawResponse === 'string' ? { dialogue: rawResponse } : rawResponse;
    if (!targetObj || typeof targetObj !== 'object') {
      throw new Error('Invalid or empty response from DeepSeek API.');
    }

    let backgroundId = targetObj.backgroundId;
    let locationName = targetObj.locationName || targetObj.backgroundName;
    let locationDescription = targetObj.locationDescription;
    let characters = targetObj.characters;

    let parsedPayload: any = null;
    let fallbackRawContent = '';

    // Standard OpenAI/DeepSeek chat completion format
    if (targetObj.choices && Array.isArray(targetObj.choices) && targetObj.choices[0]?.message) {
      const message = targetObj.choices[0]?.message;
      const content = message?.content;
      if (!content || typeof content !== 'string') {
        throw new Error('No narrative content returned in DeepSeek API message.');
      }

      const strippedContent = this.stripInternalReasoningTags(content);
      let jsonStr = strippedContent.trim();
      const fenceMatch = jsonStr.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      if (fenceMatch) {
        jsonStr = fenceMatch[1].trim();
      }
      const looksLikeJson =
        jsonStr.startsWith('{') ||
        jsonStr.startsWith('[') ||
        strippedContent.trim().startsWith('```json');
      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed && typeof parsed === 'object') {
          parsedPayload = parsed;
          backgroundId = parsed.backgroundId || backgroundId;
          locationName = parsed.locationName || parsed.backgroundName || locationName;
          locationDescription = parsed.locationDescription || locationDescription;
          characters = parsed.characters || characters;
        }
      } catch {
        if (looksLikeJson) {
          throw new Error('Malformed or incomplete JSON received from AI provider.');
        }
        fallbackRawContent = this.stripInternalReasoningTags(this.unescapeText(content));
      }
    } else {
      parsedPayload = targetObj;
    }

    // 1. Structured schema path ({ narrative, dialogue: [...], blocks: [...], segments: [...] })
    if (parsedPayload) {
      const structured = this.buildStructuredSegments(parsedPayload);
      if (structured) {
        const isDecisionPoint = structured.choices.length > 0;
        return {
          backgroundId,
          locationName,
          locationDescription,
          characters,
          speaker: structured.speaker,
          dialogue: structured.dialogue,
          narration: structured.narration,
          choices: isDecisionPoint ? structured.choices : undefined,
          segments: structured.segments.length > 1 ? structured.segments : undefined,
          isDecisionPoint,
        };
      }
    }

    // 2. Legacy / plain-prose path ({ speaker, dialogue: "string", narration: "string" } or raw prose)
    let extractedDialogue = '';
    let extractedSpeaker = 'Narrator';
    let extractedNarration: string | undefined = undefined;
    let extractedChoices: StoryChoice[] = [];

    if (parsedPayload && !fallbackRawContent) {
      const rawText =
        typeof parsedPayload.dialogue === 'string'
          ? parsedPayload.dialogue
          : typeof parsedPayload.rawContent === 'string'
          ? parsedPayload.rawContent
          : typeof parsedPayload.content === 'string'
          ? parsedPayload.content
          : '';
      const dialogue = this.extractUserFacingContent(rawText);
      const { cleanDialogue, choices } = this.extractChoices(dialogue || rawText);
      extractedDialogue = cleanDialogue || dialogue || rawText;
      extractedSpeaker = parsedPayload.speaker || 'Narrator';
      extractedNarration = parsedPayload.narration
        ? this.cleanProse(this.unescapeText(parsedPayload.narration))
        : undefined;
      extractedChoices =
        Array.isArray(parsedPayload.choices) && parsedPayload.choices.length > 0
          ? parsedPayload.choices
          : choices;
    } else {
      const { cleanDialogue, choices } = this.extractChoices(fallbackRawContent);
      extractedDialogue = cleanDialogue;
      extractedChoices = choices;
      extractedSpeaker = 'Narrator';
    }

    // Build multi-beat scene segments for legacy multi-paragraph responses
    const charactersList: any[] = Array.isArray(knownCharacters) ? [...knownCharacters] : [];
    if (
      extractedSpeaker &&
      extractedSpeaker !== 'Narrator' &&
      extractedSpeaker !== 'Unspecified' &&
      !charactersList.some((c) => (typeof c === 'string' ? c : c?.name) === extractedSpeaker)
    ) {
      charactersList.push(extractedSpeaker);
    }

    const segments = this.parseNarrativeBeats(extractedDialogue, charactersList);
    if (
      segments.length === 1 &&
      extractedSpeaker &&
      extractedSpeaker !== 'Narrator' &&
      extractedSpeaker !== 'Unspecified'
    ) {
      segments[0].speaker = extractedSpeaker;
    }

    const initialBeat = segments[0] || { speaker: extractedSpeaker, text: extractedDialogue };
    const effectiveSpeaker =
      extractedSpeaker && extractedSpeaker !== 'Narrator' && extractedSpeaker !== 'Unspecified'
        ? extractedSpeaker
        : initialBeat.speaker || extractedSpeaker;

    const dedupedInitial = this.deduplicateNarrativeAndDialogue(
      initialBeat.narration || extractedNarration,
      initialBeat.text || extractedDialogue
    );

    if (segments.length > 1 && segments[0]) {
      segments[0].narration = dedupedInitial.narration;
      segments[0].text = dedupedInitial.dialogue;
    }

    const isDecisionPoint = extractedChoices.length > 0;

    return {
      backgroundId,
      locationName,
      locationDescription,
      characters,
      speaker: effectiveSpeaker,
      dialogue: dedupedInitial.dialogue,
      narration: dedupedInitial.narration,
      choices: isDecisionPoint ? extractedChoices : undefined,
      segments: segments.length > 1 ? segments : undefined,
      isDecisionPoint,
    };
  }

  /**
   * Automatically repairs an already-imported story record in place.
   * Strips all serialized DeepSeek JSON, extracts clean prose, fixes escaped newlines,
   * extracts trailing choices, and resets invalid speakers (like ASSISTANT).
   */
  static sanitizeStoryRecord(
    story: ImportedStoryRecord
  ): { repairedStory: ImportedStoryRecord; wasRepaired: boolean; repairCount: number } {
    let wasRepaired = false;
    let repairCount = 0;

    const repaired = JSON.parse(JSON.stringify(story)) as ImportedStoryRecord;

    // 1. Repair continuation point dialogue & narration unconditionally using cleanProse
    const rawCpDialogue = repaired.continuationPoint?.lastDialogue || '';
    const cleanedCpDialogue = rawCpDialogue ? this.cleanProse(rawCpDialogue) : '';
    const { cleanDialogue, choices } = cleanedCpDialogue
      ? this.extractChoices(cleanedCpDialogue)
      : { cleanDialogue: '', choices: [] };
    const targetDialogue = cleanDialogue || cleanedCpDialogue;

    if (targetDialogue !== rawCpDialogue) {
      repaired.continuationPoint.lastDialogue = targetDialogue;
      wasRepaired = true;
      repairCount++;
    }

    if (repaired.continuationPoint?.narration) {
      const cleanedNar = this.cleanProse(repaired.continuationPoint.narration);
      if (cleanedNar !== repaired.continuationPoint.narration) {
        repaired.continuationPoint.narration = cleanedNar;
        wasRepaired = true;
        repairCount++;
      }
    }

    if (Array.isArray(repaired.continuationPoint?.segments)) {
      repaired.continuationPoint.segments = repaired.continuationPoint.segments.map((seg) => {
        const cleanSegText = seg.text ? this.cleanProse(seg.text) : '';
        const cleanSegNar = seg.narration ? this.cleanProse(seg.narration) : undefined;
        if (cleanSegText !== (seg.text || '') || cleanSegNar !== seg.narration) {
          wasRepaired = true;
          repairCount++;
        }
        return {
          ...seg,
          text: cleanSegText,
          narration: cleanSegNar,
        };
      });
    }

    if (
      choices.length > 0 &&
      (!repaired.continuationPoint.choices || repaired.continuationPoint.choices.length === 0)
    ) {
      repaired.continuationPoint.choices = choices;
      wasRepaired = true;
      repairCount++;
    }

    // Repair invalid continuation speaker (preserve intentional empty speaker on narration-only turns)
    const segmentsHaveSpeech = Array.isArray(repaired.continuationPoint.segments)
      ? repaired.continuationPoint.segments.some((s) => Boolean(s.text && s.text.trim()))
      : false;
    const isNarrationOnlyCp =
      !repaired.continuationPoint.lastDialogue &&
      !segmentsHaveSpeech &&
      Boolean(
        repaired.continuationPoint.narration ||
          (Array.isArray(repaired.continuationPoint.segments) &&
            repaired.continuationPoint.segments.some((s) => Boolean(s.narration && s.narration.trim())))
      );
    if (
      !isNarrationOnlyCp &&
      (!repaired.continuationPoint.lastSpeaker ||
        this.INVALID_SPEAKERS.includes(repaired.continuationPoint.lastSpeaker.toLowerCase().trim()))
    ) {
      const { speaker } = this.determineSpeaker(
        undefined,
        'assistant',
        repaired.continuationPoint.lastDialogue,
        repaired.detectedCharacters || []
      );
      repaired.continuationPoint.lastSpeaker = speaker;
      wasRepaired = true;
    }

    // 2. Repair parsed messages in history unconditionally using cleanProse
    if (repaired.parsedMessages && Array.isArray(repaired.parsedMessages)) {
      repaired.parsedMessages = repaired.parsedMessages.map((msg) => {
        const rawContent = msg.content || '';
        const cleanContent = rawContent ? this.cleanProse(rawContent) : '';
        const cleanNarrative = msg.narrative ? this.cleanProse(msg.narrative) : undefined;
        let speaker = msg.speaker;

        if (cleanContent !== rawContent || cleanNarrative !== msg.narrative) {
          wasRepaired = true;
          repairCount++;
        }

        if (!speaker || this.INVALID_SPEAKERS.includes(speaker.toLowerCase().trim())) {
          const determined = this.determineSpeaker(
            undefined,
            msg.role,
            cleanContent || cleanNarrative || '',
            repaired.detectedCharacters || []
          );
          speaker = determined.speaker;
          wasRepaired = true;
        }

        return {
          ...msg,
          speaker,
          content: cleanContent,
          ...(cleanNarrative !== undefined ? { narrative: cleanNarrative } : {}),
        };
      });
    }

    // 3. Repair editable summary if it contains JSON fragments
    if (repaired.editableSummary) {
      const cleanSummary = this.cleanProse(repaired.editableSummary);
      if (cleanSummary !== repaired.editableSummary) {
        repaired.editableSummary = cleanSummary;
        wasRepaired = true;
        repairCount++;
      }
    }

    if (wasRepaired) {
      repaired.updatedAt = Date.now();
    }

    return { repairedStory: repaired, wasRepaired, repairCount };
  }
}
