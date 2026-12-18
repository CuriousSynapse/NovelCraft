import {
  StoryChoice,
  StoryTurn,
  ImportedStoryRecord,
  ImportedMessage,
  MessageClassification,
  StoryBeatSegment,
  SceneTransitionUpdate,
  InteractionLifecycleAction,
  TurnInteractionProposal,
} from '../types/vn';
import { parseRawSceneUpdate } from './sceneTransitionService';
import { isPronounOrNarrativeFragment } from './assetMatcher';
import { isGenericPlayerRoleLabel } from './playerCharacterProfileService';

function parseRawInteractionUpdate(raw: any): TurnInteractionProposal | undefined {
  if (!raw || typeof raw !== 'object' || typeof raw.action !== 'string') {
    return undefined;
  }
  const normAction = String(raw.action).trim().toLowerCase();
  if (
    normAction !== 'start' &&
    normAction !== 'continue' &&
    normAction !== 'end' &&
    normAction !== 'none'
  ) {
    return undefined;
  }
  const participantIds = Array.isArray(raw.participantIds)
    ? raw.participantIds
        .filter((v: any): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v: string) => v.trim())
    : undefined;
  const startSegmentIndex =
    typeof raw.startSegmentIndex === 'number' &&
    Number.isInteger(raw.startSegmentIndex) &&
    raw.startSegmentIndex >= 0
      ? raw.startSegmentIndex
      : undefined;
  const endSegmentIndex =
    typeof raw.endSegmentIndex === 'number' &&
    Number.isInteger(raw.endSegmentIndex) &&
    raw.endSegmentIndex >= 0
      ? raw.endSegmentIndex
      : undefined;

  return {
    action: normAction as InteractionLifecycleAction,
    ...(typeof raw.interactionId === 'string' && raw.interactionId.trim()
      ? { interactionId: raw.interactionId.trim() }
      : {}),
    ...(participantIds && participantIds.length > 0 ? { participantIds } : {}),
    ...(startSegmentIndex !== undefined ? { startSegmentIndex } : {}),
    ...(endSegmentIndex !== undefined ? { endSegmentIndex } : {}),
    ...(typeof raw.reason === 'string' && raw.reason.trim()
      ? { reason: raw.reason.trim() }
      : {}),
  };
}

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
    if (
      rawSpeaker &&
      !invalidSpeakers.includes(rawSpeaker.toLowerCase().trim()) &&
      !this.isInvalidSpeakerLabel(rawSpeaker)
    ) {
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
      !this.EXPLICIT_TAG_NON_SPEAKERS.has(prefixMatch[1].trim().toLowerCase()) &&
      !this.isInvalidSpeakerLabel(prefixMatch[1])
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
    'null',
    'undefined',
    'none',
    'n/a',
    'na',
    'unknown',
    '???',
    'unspecified',
    'storyteller',
    'he',
    'she',
    'they',
    'it',
    'him',
    'her',
    'them',
    'his',
    'hers',
    'theirs',
    'its',
    'himself',
    'herself',
    'themselves',
    'myself',
    'ourselves',
    'i',
    'me',
    'my',
    'mine',
    'we',
    'us',
    'our',
    'ours',
    'someone',
    'somebody',
    'anyone',
    'anybody',
    'everyone',
    'everybody',
    'nobody',
    'no one',
    'noone',
    'something',
    'anything',
    'everything',
    'nothing',
    'narrator',
    'narrative',
    'narration',
    'meanwhile',
    'suddenly',
    'however',
    'later',
    'earlier',
    'instead',
    'inside',
    'outside',
    'crowd',
    'voices',
  ];

  private static readonly SPEECH_VERBS_PATTERN =
    'said|say|says|saying|asked|ask|asks|asking|replied|reply|replies|replying|answered|answer|answers|whispered|whisper|whispers|whispering|murmured|murmur|murmurs|murmuring|muttered|mutter|mutters|muttering|snapped|snap|snaps|snapping|blurted(?:\\s+out)?|blurt(?:\\s+out)?|called(?:\\s+out)?|call(?:\\s+out)?|shouted|shout|shouts|yelled|yell|yells|hissed|hiss|hisses|drawled|drawl|drawls|sneered|sneer|sneers|retorted|retort|retorts|exclaimed|exclaim|breathed|breathe|breathes|sighed|sigh|sighs|grunted|grunt|growled|growl|groaned|groan|snorted|snort|chuckled|chuckle|laughed|laugh|scoffed|scoff|remarked|remark|added|add|continued|continue|interrupted|interrupt|cut\\s+in|finished|finish|noted|note|observed|observe|pointed\\s+out|warned|warn|promised|promise|insisted|insist|demanded|demand|pleaded|plead|begged|beg|echoed|echo|spoke|speak|speaks|choked\\s+out|managed|responded|respond|shot\\s+back|offered|teased|corrected';

  private static readonly MENTAL_VERBS_PATTERN =
    'thought|think|thinks|thinking|wondered|wonder|wonders|wondering|mused|muse|muses|musing|reflected|reflect|pondered|ponder|pondering|considered|consider|decided|decide|realized|realize|realised|realise|reminded\\s+(?:himself|herself|themselves|yourself|myself)|told\\s+(?:himself|herself|themselves|yourself|myself)|asked\\s+(?:himself|herself|themselves|yourself|myself)|scolded\\s+(?:himself|herself|themselves|yourself|myself)|warned\\s+(?:himself|herself|themselves|yourself|myself)|promised\\s+(?:himself|herself|themselves|yourself|myself)|reasoned|recalled|remembered';

  private static readonly WRITTEN_TEXT_NOUNS_PATTERN =
    'sign|plaque|note|letter|parchment|scroll|envelope|book|tome|page|headline|banner|poster|notice|door|crest|label|inscription|tag|title|chapter|ledger|diary|journal|card|ticket|engraving|message|missive|scrap';

  private static readonly WRITTEN_TEXT_VERBS_PATTERN =
    'read|reads|reading|wrote|written|write|writes|printed|print|carved|carve|inscribed|inscribe|engraved|engrave|labeled|labelled|titled|entitled|headed|marked|stamped|scrawled|etched|bore';

  private static readonly EXPLICIT_TAG_NON_SPEAKERS = new Set([
    'note',
    'scene',
    'system',
    'context',
    'action',
    'options',
    'choices',
    'assistant',
    'narrator',
    'narrative',
    'narration',
    'chapter',
    'prologue',
    'epilogue',
  ]);

  private static isInvalidSpeakerLabel(raw: any): boolean {
    if (typeof raw !== 'string') return true;
    const cleaned = this.unescapeText(raw).replace(/^[\s*"“\[']+|[\s*"”\]']+$/g, '').trim();
    if (!cleaned) return true;
    const lower = cleaned.toLowerCase();
    if (this.INVALID_SPEAKERS.includes(lower)) return true;
    if (/^[?\-_.]+$/.test(cleaned)) return true;
    // Allow explicit player role markers so resolveCharacterSpeakerMatch can map them to the actual player character name
    if (!isGenericPlayerRoleLabel(cleaned)) {
      if (isPronounOrNarrativeFragment(cleaned)) return true;
    }
    return false;
  }

  private static sanitizeSpeakerName(raw: any): string {
    if (typeof raw !== 'string') return '';
    const cleaned = this.unescapeText(raw).replace(/^[\s*"“\[]+|[\s*"”\]]+$/g, '').trim();
    if (!cleaned) return '';
    if (this.isInvalidSpeakerLabel(cleaned)) return '';
    return cleaned;
  }

  private static collectKnownCharacterEntries(
    knownCharacters: any = [],
    sceneSpeakers: string[] = []
  ): Array<{ canonicalName: string; aliases: string[]; tokens: string[] }> {
    const list = Array.isArray(knownCharacters)
      ? knownCharacters
      : knownCharacters
      ? [knownCharacters]
      : [];

    const byKey = new Map<string, { canonicalName: string; aliases: string[]; tokens: string[] }>();

    const addCandidate = (rawName: string, rawAliases: string[] = []) => {
      const name = (rawName || '').trim();
      if (!name || this.isInvalidSpeakerLabel(name) || name.toLowerCase() === 'narrator') return;
      const key = name.toLowerCase();
      const aliasSet = new Set<string>([name, ...rawAliases.filter(Boolean).map((a) => a.trim())]);
      const tokenSet = new Set<string>();
      for (const entry of aliasSet) {
        entry
          .split(/\s+/)
          .map((t) => t.replace(/[^a-zA-Z0-9'-]/g, '').trim())
          .filter((t) => t.length >= 2)
          .forEach((t) => tokenSet.add(t.toLowerCase()));
      }
      const existing = byKey.get(key);
      if (existing) {
        aliasSet.forEach((a) => {
          if (!existing.aliases.includes(a)) existing.aliases.push(a);
        });
        tokenSet.forEach((t) => {
          if (!existing.tokens.includes(t)) existing.tokens.push(t);
        });
      } else {
        byKey.set(key, {
          canonicalName: name,
          aliases: Array.from(aliasSet),
          tokens: Array.from(tokenSet),
        });
      }
    };

    for (const item of list) {
      if (typeof item === 'string') {
        addCandidate(item);
      } else if (item && typeof item === 'object') {
        const name = item.name || item.characterName || item.id || '';
        const aliases = Array.isArray(item.aliases) ? item.aliases : [];
        addCandidate(name, aliases);
      }
    }

    for (const spk of sceneSpeakers) {
      if (!spk) continue;
      const cleanSpk = spk.trim();
      if (!cleanSpk || this.isInvalidSpeakerLabel(cleanSpk) || cleanSpk.toLowerCase() === 'narrator') {
        continue;
      }
      // Avoid overwriting a full canonical name (e.g., "Blaise Zabini") with a bare token ("Blaise")
      const lowerSpk = cleanSpk.toLowerCase();
      const alreadyMatched = Array.from(byKey.values()).some(
        (entry) =>
          entry.canonicalName.toLowerCase() === lowerSpk ||
          entry.aliases.some((a) => a.toLowerCase() === lowerSpk) ||
          entry.tokens.includes(lowerSpk)
      );
      if (!alreadyMatched) {
        addCandidate(cleanSpk);
      }
    }

    return Array.from(byKey.values());
  }

  private static resolveCharacterSpeakerMatch(
    candidate: string | undefined | null,
    charEntries: Array<{ canonicalName: string; aliases: string[]; tokens: string[] }>,
    playerCharacterName?: string | null
  ): string {
    const trimmed = (candidate || '').replace(/^[\s*"“\[]+|[\s*"”\].,:;!?]+$/g, '').trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();

    const cleanPlayerName =
      playerCharacterName && !isGenericPlayerRoleLabel(playerCharacterName)
        ? playerCharacterName.trim()
        : '';

    if (isGenericPlayerRoleLabel(trimmed)) {
      return cleanPlayerName || 'You';
    }
    if (this.isInvalidSpeakerLabel(trimmed) || lower === 'narrator') {
      return '';
    }

    // 1. Exact or alias match
    for (const entry of charEntries) {
      if (
        entry.canonicalName.toLowerCase() === lower ||
        entry.aliases.some((a) => a.toLowerCase() === lower)
      ) {
        return entry.canonicalName;
      }
    }

    // 2. Unambiguous single token match (e.g. "Blaise" -> "Blaise Zabini")
    if (!lower.includes(' ')) {
      const tokenMatches = charEntries.filter((entry) => entry.tokens.includes(lower));
      if (tokenMatches.length === 1) {
        return tokenMatches[0].canonicalName;
      }
    }

    // 3. Check playerCharacterName full or first-name match
    if (cleanPlayerName) {
      const pLower = cleanPlayerName.toLowerCase();
      if (pLower === lower || pLower.split(/\s+/)[0] === lower) {
        return cleanPlayerName;
      }
    }

    return trimmed;
  }

  private static scanQuotedSpans(
    para: string
  ): Array<{ start: number; end: number; innerText: string; rawQuote: string }> {
    const spans: Array<{ start: number; end: number; innerText: string; rawQuote: string }> = [];
    if (!para) return spans;

    let i = 0;
    while (i < para.length) {
      const ch = para[i];
      if (ch === '"' || ch === '“') {
        const expectedClose = ch === '“' ? '”' : '"';
        let j = i + 1;
        while (j < para.length) {
          const cj = para[j];
          if (cj === expectedClose || (ch === '“' && cj === '"') || (ch === '"' && cj === '”')) {
            break;
          }
          j++;
        }
        if (j < para.length) {
          const rawQuote = para.slice(i, j + 1);
          const innerText = para.slice(i + 1, j);
          spans.push({ start: i, end: j + 1, innerText, rawQuote });
          i = j + 1;
          continue;
        } else {
          // Malformed unclosed quote extending to end of paragraph -> recover only if starts cleanly after boundary
          const prevChar = i > 0 ? para[i - 1] : '';
          if (i === 0 || /[\s.!?:,—–\-(]/.test(prevChar)) {
            const innerText = para.slice(i + 1).trim();
            if (innerText.length > 0) {
              spans.push({ start: i, end: para.length, innerText, rawQuote: para.slice(i) });
              break;
            }
          }
        }
      }
      i++;
    }
    return spans;
  }

  private static getImmediateBeforeClause(textBefore: string): string {
    // Take only the immediate sentence/clause after the previous sentence-ending punctuation or newline
    const parts = textBefore.split(/(?<=[.!?])\s+|\n+/);
    return (parts[parts.length - 1] || '').trim();
  }

  private static getImmediateAfterClause(textAfter: string): string {
    // Take text immediately following closing quote up to the next sentence-ending boundary or newline
    const match = textAfter.match(/^([^\n.!?]*(?:[.!?]|$))/);
    return (match ? match[1] : textAfter.slice(0, 120)).trim();
  }

  private static classifyQuotedSpan(
    para: string,
    spans: Array<{ start: number; end: number; innerText: string; rawQuote: string }>,
    index: number
  ): { kind: 'dialogue' | 'narration'; reason: string } {
    const span = spans[index];
    const inner = span.innerText.trim();
    if (!inner) return { kind: 'narration', reason: 'empty_quote' };

    const prevEnd = index > 0 ? spans[index - 1].end : 0;
    const nextStart = index + 1 < spans.length ? spans[index + 1].start : para.length;
    const textBefore = para.slice(prevEnd, span.start);
    const textAfter = para.slice(span.end, nextStart);
    const immediateBefore = this.getImmediateBeforeClause(textBefore);
    const immediateAfter = this.getImmediateAfterClause(textAfter);

    const speechVerbRe = new RegExp(`\\b(?:${this.SPEECH_VERBS_PATTERN})\\b`, 'i');
    const mentalVerbRe = new RegExp(`\\b(?:${this.MENTAL_VERBS_PATTERN})\\b`, 'i');
    const mentalModifierRe =
      /\b(?:in\s+(?:his|her|your|my|their)\s+(?:head|mind|thoughts?)|silently|inwardly|mentally|unspoken|silent\s+thought)\b/i;

    const hasTrailingMentalTag =
      /^[,\s—–-]*(?:she|he|they|you|i|[A-Z][a-zA-Z.'-]+)?\s*/i.test(immediateAfter) &&
      (mentalVerbRe.test(immediateAfter) ||
        (/^(?:[,\s]*)(?:to\s+(?:himself|herself|yourself|myself|themselves))\b/i.test(immediateAfter) &&
          !speechVerbRe.test(immediateAfter)));

    const hasLeadingMentalIntro =
      mentalVerbRe.test(immediateBefore) ||
      (mentalModifierRe.test(immediateBefore) &&
        /\b(?:thought|thoughts|mind|head|voice|wondered|wondering|thinking|silently|inwardly|mentally)\b/i.test(
          immediateBefore
        ));

    if (hasTrailingMentalTag || (hasLeadingMentalIntro && !speechVerbRe.test(immediateAfter))) {
      return { kind: 'narration', reason: 'internal_thought' };
    }

    // Handle split/interrupted internal thoughts: e.g. `"Wait," he thought, "could that be true?"`
    if (index > 0) {
      const prevSpan = spans[index - 1];
      const gapBetween = para.slice(prevSpan.end, span.start).trim();
      const prevTrimmed = prevSpan.innerText.trim();
      if (
        /[,—–-]$/.test(prevTrimmed) &&
        gapBetween.length <= 80 &&
        mentalVerbRe.test(gapBetween)
      ) {
        return { kind: 'narration', reason: 'split_internal_thought' };
      }
    }

    // Written signs, plaques, letters, books, labels, notes
    const writtenBeforeRe = new RegExp(
      `\\b(?:${this.WRITTEN_TEXT_NOUNS_PATTERN})\\b[^\\n]{0,45}?\\b(?:${this.WRITTEN_TEXT_VERBS_PATTERN}|said|says|read|reads)\\b` +
        `|\\b(?:${this.WRITTEN_TEXT_VERBS_PATTERN})\\b[^\\n]{0,30}?\\b(?:on|in|across|beside|above|the|a)\\b[^\\n]{0,30}?(?:[:\\s,])$`,
      'i'
    );
    const writtenAfterRe = new RegExp(
      `^[\\s,]*(?:${this.WRITTEN_TEXT_VERBS_PATTERN}|the\\s+(?:${this.WRITTEN_TEXT_NOUNS_PATTERN})\\s+(?:read|said|bore))\\b`,
      'i'
    );
    if (
      (writtenBeforeRe.test(immediateBefore) || writtenAfterRe.test(immediateAfter)) &&
      !speechVerbRe.test(immediateAfter)
    ) {
      return { kind: 'narration', reason: 'written_text_or_sign' };
    }

    // Scare quotes, emphasis, or inline references (not complete spoken utterances)
    const hasInnerUtterancePunct = /[.!?,;…—–]/.test(inner);
    const wordCount = inner.split(/\s+/).filter(Boolean).length;
    const beforeTrimmed = textBefore.trimEnd();
    const precededByInlineModifier =
      /\b(?:the|a|an|this|that|these|those|my|your|his|her|their|our|so-called|called|named|dubbed|termed|labeled|labelled|known\s+as|as|of|like|into|for|with|some|mere|supposed)\s*$/i.test(
        beforeTrimmed
      );
    const continuesLowercaseMidSentence =
      /^\s+[a-z]/.test(textAfter) && !speechVerbRe.test(immediateAfter);

    if (
      !hasInnerUtterancePunct &&
      wordCount <= 5 &&
      (precededByInlineModifier || continuesLowercaseMidSentence) &&
      !speechVerbRe.test(immediateBefore) &&
      !speechVerbRe.test(immediateAfter)
    ) {
      return { kind: 'narration', reason: 'inline_emphasis_or_reference' };
    }

    // Explicit positive spoken signals
    const hasSpeechTag = speechVerbRe.test(immediateBefore) || speechVerbRe.test(immediateAfter);
    const looksLikeSpokenSentence =
      /^[A-Z0-9…"'—–-]/.test(inner) || /[.!?…,—–]$/.test(inner) || wordCount >= 2;

    if (hasSpeechTag || looksLikeSpokenSentence) {
      return { kind: 'dialogue', reason: hasSpeechTag ? 'speech_tag' : 'spoken_utterance' };
    }

    return { kind: 'narration', reason: 'ambiguous_fragment' };
  }

  private static findSubjectInSentence(
    sentence: string,
    charEntries: Array<{ canonicalName: string; aliases: string[]; tokens: string[] }>,
    playerCharacterName?: string | null,
    lastNamedCharacter?: string
  ): string {
    const trimmed = (sentence || '').trim();
    if (!trimmed) return '';

    // Check explicit second-person subject ("You ...", "Clearing your throat, you ...")
    if (/\byou\b/i.test(trimmed)) {
      const hasYouAction =
        /^(?:still|slowly|quickly|quietly|then|now|instead|finally|taking|clearing|stepping|turning|looking|holding|reaching|meeting|swallowing|inhaling|exhaling)?[,\s]*\byou\b/i.test(
          trimmed
        ) ||
        /\byou\s+(?:say|said|whisper|whispered|murmur|murmured|mutter|muttered|snap|snapped|blurt|blurted|ask|asked|reply|replied|answer|answered|call|called|breathe|breathed|choke|choked|manage|managed|step|stepped|turn|turned|look|looked|glance|glanced|meet|met|lift|lifted|raise|raised|hold|held|thrust|push|pushed|open|opened|clear|cleared|pause|paused|nod|nodded|shake|shook|cut|interrupt|add|added|finish|finished)\b/i.test(
          trimmed
        );
      if (hasYouAction) {
        return (playerCharacterName && playerCharacterName.trim()) || 'You';
      }
    }

    // Check matched known/scene characters appearing as subject or action performer
    const matches: Array<{ canonicalName: string; index: number }> = [];
    for (const entry of charEntries) {
      const candidates = [entry.canonicalName, ...entry.aliases, ...entry.tokens].filter(
        (c) => c.length >= 3
      );
      let bestIdx = Infinity;
      for (const cand of candidates) {
        const escaped = cand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const m = new RegExp(`\\b${escaped}\\b`, 'i').exec(trimmed);
        if (m && m.index < bestIdx) {
          bestIdx = m.index;
        }
      }
      if (bestIdx < Infinity) {
        matches.push({ canonicalName: entry.canonicalName, index: bestIdx });
      }
    }

    if (matches.length === 1) {
      return matches[0].canonicalName;
    }
    if (matches.length > 1) {
      // Pick the subject near the start of the sentence (or performing a verb in this sentence)
      matches.sort((a, b) => a.index - b.index);
      return matches[0].canonicalName;
    }

    // Check unregistered capitalized Proper Name acting before a verb
    const propMatch = trimmed.match(
      /(?:^|[,;—–]\s*|and\s+|then\s+)([A-Z][a-z]{2,18}(?:\s+[A-Z][a-z]{2,18})?)\s+(?:[a-z]+(?:s|ed|ing)\b)/
    );
    if (propMatch && propMatch[1]) {
      const candidate = propMatch[1].trim();
      const lower = candidate.toLowerCase();
      if (
        !this.isInvalidSpeakerLabel(candidate) &&
        ![
          'the',
          'this',
          'that',
          'these',
          'those',
          'behind',
          'outside',
          'inside',
          'above',
          'below',
          'across',
          'after',
          'before',
          'during',
          'meanwhile',
          'suddenly',
          'however',
          'later',
          'earlier',
          'instead',
          'perhaps',
          'maybe',
          'actually',
          'silence',
          'thunder',
          'rain',
          'wind',
          'light',
          'shadow',
          'shadows',
          'he',
          'she',
          'they',
          'it',
          'her',
          'him',
          'his',
          'hers',
          'their',
          'theirs',
          'herself',
          'himself',
          'themselves',
          'one',
          'someone',
          'somebody',
          'everyone',
          'everybody',
          'anyone',
          'anybody',
          'nobody',
          'nothing',
          'something',
          'everything',
        ].includes(lower)
      ) {
        return this.resolveCharacterSpeakerMatch(candidate, charEntries, playerCharacterName);
      }
    }

    // Pronoun fallback ("He pauses...", "She turns...")
    if (/^(?:he|she|they)\b/i.test(trimmed) && lastNamedCharacter) {
      return lastNamedCharacter;
    }

    return '';
  }

  private static extractAttributionAndTrailingTag(
    para: string,
    spokenSpans: Array<{ start: number; end: number; innerText: string; rawQuote: string }>,
    spanIdx: number,
    charEntries: Array<{ canonicalName: string; aliases: string[]; tokens: string[] }>,
    playerCharacterName: string | null | undefined,
    lastSpeaker: string,
    lastNamedCharacter: string,
    defaultSpeaker: string
  ): { speaker: string; consumeTrailingChars: number; trailingHadFullAction: boolean } {
    const span = spokenSpans[spanIdx];
    const prevEnd = spanIdx > 0 ? spokenSpans[spanIdx - 1].end : 0;
    const nextStart = spanIdx + 1 < spokenSpans.length ? spokenSpans[spanIdx + 1].start : para.length;
    const textBefore = para.slice(prevEnd, span.start);
    const textAfter = para.slice(span.end, nextStart);

    // 1. Check trailing speech tag right after quote: e.g. `, Blaise muttered.` or `, said McGonagall.` or `he whispered.`
    const sv = this.SPEECH_VERBS_PATTERN;
    const nameOrPronoun = '(?:you|I|he|she|they|[A-Z][a-zA-Z.\'-]{1,20}(?:\\s+[A-Z][a-zA-Z.\'-]{1,20})?)';
    const adverbTail =
      '(?:\\s+(?:softly|quietly|loudly|flatly|coldly|warmly|sharply|dryly|tightly|wearily|slowly|quickly|sadly|angrily|darkly|evenly|hoarsely|breathlessly|calmly|gentl?y|bitterly|hesitantly|uncertainly|grimly))?';

    // Pure bare speech tag (must end at sentence punctuation, end-of-string, or resumed quote — NEVER mid-clause)
    const bareTagAfterRe1 = new RegExp(
      `^[\\s,]+(${nameOrPronoun})\\s+(?:${sv})${adverbTail}\\s*(?:[.!?]+(?=\\s|$|["“])|(?=$|["“]))`
    );
    const bareTagAfterRe2 = new RegExp(
      `^[\\s,]+(?:${sv})\\s+(${nameOrPronoun})${adverbTail}\\s*(?:[.!?]+(?=\\s|$|["“])|(?=$|["“]))`
    );

    // Richer speech tag possibly followed by extra action description (do NOT consume extra action!)
    const anyTagAfterRe1 = new RegExp(`^[\\s,]*(${nameOrPronoun})\\s+(?:${sv})\\b`);
    const anyTagAfterRe2 = new RegExp(`^[\\s,]*(?:${sv})\\s+(${nameOrPronoun})\\b`);

    const isPlausibleTagSubject = (subj: string, quoteEndedWithComma: boolean): boolean => {
      const s = subj.trim();
      const lower = s.toLowerCase();
      if (/^(?:footsteps|wind|rain|thunder|silence|bells?|music|laughter|screams?|voices?|shadows?)$/i.test(lower)) {
        return false;
      }
      if (/^(?:you|i|he|she|they)$/i.test(lower)) return true;
      if (quoteEndedWithComma) return true;
      return Boolean(this.resolveCharacterSpeakerMatch(s, charEntries, playerCharacterName));
    };

    const quoteEndedWithComma = /,\s*$/.test(span.innerText);

    let trailingSubject = '';
    let consumeTrailingChars = 0;

    const bare1 = textAfter.match(bareTagAfterRe1);
    const bare2 = !bare1 ? textAfter.match(bareTagAfterRe2) : null;
    if (bare1 && bare1[1] && isPlausibleTagSubject(bare1[1], quoteEndedWithComma)) {
      trailingSubject = bare1[1].trim();
      consumeTrailingChars = bare1[0].length;
    } else if (bare2 && bare2[1] && isPlausibleTagSubject(bare2[1], quoteEndedWithComma)) {
      trailingSubject = bare2[1].trim();
      consumeTrailingChars = bare2[0].length;
    } else {
      const any1 = textAfter.match(anyTagAfterRe1);
      const any2 = !any1 ? textAfter.match(anyTagAfterRe2) : null;
      if (any1 && any1[1] && isPlausibleTagSubject(any1[1], quoteEndedWithComma)) {
        trailingSubject = any1[1].trim();
      } else if (any2 && any2[1] && isPlausibleTagSubject(any2[1], quoteEndedWithComma)) {
        trailingSubject = any2[1].trim();
      }
    }

    let resolvedFromAfter = '';
    if (trailingSubject) {
      const lowerSubj = trailingSubject.toLowerCase();
      if (lowerSubj === 'you' || lowerSubj === 'i') {
        resolvedFromAfter = (playerCharacterName && playerCharacterName.trim()) || 'You';
      } else if (lowerSubj === 'he' || lowerSubj === 'she' || lowerSubj === 'they') {
        // Resolve pronoun using the nearest preceding sentence
        const sentencesBefore = textBefore
          .split(/(?<=[.!?])\s+|\n+/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (let s = sentencesBefore.length - 1; s >= 0; s--) {
          const found = this.findSubjectInSentence(
            sentencesBefore[s],
            charEntries,
            playerCharacterName,
            lastNamedCharacter
          );
          if (found && found !== 'You' && found !== playerCharacterName) {
            resolvedFromAfter = found;
            break;
          }
        }
        if (!resolvedFromAfter) {
          resolvedFromAfter = lastNamedCharacter || lastSpeaker || '';
        }
      } else {
        resolvedFromAfter = this.resolveCharacterSpeakerMatch(
          trailingSubject,
          charEntries,
          playerCharacterName
        );
      }
    }

    // 2. Check nearest sentence/clause BEFORE the quote
    let resolvedFromBefore = '';
    if (!resolvedFromAfter) {
      const sentencesBefore = textBefore
        .split(/(?<=[.!?])\s+|\n+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (let s = sentencesBefore.length - 1; s >= 0; s--) {
        const found = this.findSubjectInSentence(
          sentencesBefore[s],
          charEntries,
          playerCharacterName,
          lastNamedCharacter
        );
        if (found) {
          resolvedFromBefore = found;
          break;
        }
      }
    }

    const speaker =
      resolvedFromAfter ||
      resolvedFromBefore ||
      lastNamedCharacter ||
      lastSpeaker ||
      defaultSpeaker ||
      '';

    return {
      speaker,
      consumeTrailingChars,
      trailingHadFullAction: textAfter.length > consumeTrailingChars,
    };
  }

  /**
   * Decomposes arbitrary prose (narration, mixed narration+dialogue paragraphs, or unlabelled text)
   * into strictly chronological typed beats while ensuring internal thoughts, signs, and emphasis quotes
   * stay in narration and spoken dialogue is never misplaced in the narrative overlay.
   */
  public static decomposeProseToAtomicBeats(
    prose: string,
    options?: {
      knownCharacters?: any[];
      sceneSpeakers?: string[];
      playerCharacterName?: string | null;
      defaultSpeaker?: string;
      initialActiveCharacter?: string;
    }
  ): Array<{ type: 'narration' | 'dialogue'; text: string; speaker?: string }> {
    const clean = this.cleanProse(prose || '').trim();
    if (!clean) return [];

    const playerName = options?.playerCharacterName || null;
    const charEntries = this.collectKnownCharacterEntries(
      options?.knownCharacters,
      options?.sceneSpeakers
    );
    const paragraphs = clean
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const atomicBeats: Array<{ type: 'narration' | 'dialogue'; text: string; speaker?: string }> = [];
    let lastSpeaker = '';
    let lastNamedCharacter = options?.initialActiveCharacter || '';
    const fallbackDefault =
      options?.defaultSpeaker &&
      !this.isInvalidSpeakerLabel(options.defaultSpeaker) &&
      options.defaultSpeaker.toLowerCase() !== 'narrator'
        ? options.defaultSpeaker
        : charEntries[0]?.canonicalName || '';

    for (const para of paragraphs) {
      // 1. Explicit speaker tag at start of paragraph: e.g. "**Blaise:** Well..." or "Draco: ..."
      const prefixMatch = para.match(
        /^(?:\*\*|\[)?([A-Z][a-zA-Z\s.'-]{1,24}?)(?::(?:\*\*|\])|(?:\*\*|\])?:)\s*([\s\S]+)$/
      );
      if (
        prefixMatch &&
        prefixMatch[1] &&
        !this.EXPLICIT_TAG_NON_SPEAKERS.has(prefixMatch[1].trim().toLowerCase()) &&
        !this.isInvalidSpeakerLabel(prefixMatch[1])
      ) {
        const rawPrefixSpk = prefixMatch[1].trim();
        const resolvedSpk =
          this.resolveCharacterSpeakerMatch(rawPrefixSpk, charEntries, playerName) || rawPrefixSpk;
        const body = prefixMatch[2].trim();
        lastSpeaker = resolvedSpk;
        if (resolvedSpk !== 'You' && resolvedSpk !== playerName) {
          lastNamedCharacter = resolvedSpk;
        }

        const spans = this.scanQuotedSpans(body);
        const spokenSpans = spans.filter(
          (_, idx) => this.classifyQuotedSpan(body, spans, idx).kind === 'dialogue'
        );

        if (spokenSpans.length > 0 && spokenSpans[0].start === 0) {
          // Starts with spoken quote — preserve trailing non-tag narration chronologically if any
          const first = spokenSpans[0];
          const textAfter = body.slice(first.end).trim();
          let spoken = first.innerText.trim();
          if (spoken.endsWith(',') && textAfter.length > 0) {
            spoken = `${spoken.slice(0, -1).trim()}.`;
          }
          atomicBeats.push({ type: 'dialogue', speaker: resolvedSpk, text: spoken });
          if (textAfter) {
            const subBeats = this.decomposeProseToAtomicBeats(textAfter, {
              ...options,
              defaultSpeaker: resolvedSpk,
              initialActiveCharacter: lastNamedCharacter,
            });
            atomicBeats.push(...subBeats);
          }
        } else {
          const cleanBody = this.cleanSpokenLineText(body);
          if (cleanBody) {
            atomicBeats.push({ type: 'dialogue', speaker: resolvedSpk, text: cleanBody });
          }
        }
        continue;
      }

      // 2. Scan for quotes and classify spoken dialogue vs. internal thoughts / references
      const allSpans = this.scanQuotedSpans(para);
      const spokenSpans: Array<{ start: number; end: number; innerText: string; rawQuote: string }> =
        [];

      allSpans.forEach((sp, idx) => {
        const cls = this.classifyQuotedSpan(para, allSpans, idx);
        if (cls.kind === 'dialogue') {
          spokenSpans.push(sp);
        }
      });

      if (spokenSpans.length === 0) {
        atomicBeats.push({ type: 'narration', text: para });
        const mentioned = this.findSubjectInSentence(
          para,
          charEntries,
          playerName,
          lastNamedCharacter
        );
        if (mentioned && mentioned !== 'You' && mentioned !== playerName) {
          lastNamedCharacter = mentioned;
        }
        continue;
      }

      // 3. Split mixed paragraph cleanly in exact left-to-right chronological order
      let cursor = 0;
      for (let i = 0; i < spokenSpans.length; i++) {
        const sp = spokenSpans[i];
        const rawLeadNar = para.slice(cursor, sp.start).trim();
        if (rawLeadNar) {
          // Clean dangling punctuation only if it was an orphaned comma/colon left over before quote? Wait: preserve full sentences intact
          const cleanedLeadNar = rawLeadNar.replace(/^[,;—–-]+\s*/, '').trim();
          if (cleanedLeadNar) {
            atomicBeats.push({ type: 'narration', text: cleanedLeadNar });
            const subj = this.findSubjectInSentence(
              cleanedLeadNar,
              charEntries,
              playerName,
              lastNamedCharacter
            );
            if (subj && subj !== 'You' && subj !== playerName) {
              lastNamedCharacter = subj;
            }
          }
        }

        const attr = this.extractAttributionAndTrailingTag(
          para,
          spokenSpans,
          i,
          charEntries,
          playerName,
          lastSpeaker,
          lastNamedCharacter,
          fallbackDefault
        );

        let spokenText = sp.innerText.trim();
        const textAfterSpan = para.slice(sp.end);
        if (spokenText.endsWith(',') && attr.consumeTrailingChars > 0) {
          spokenText = `${spokenText.slice(0, -1).trim()}.`;
        } else if (spokenText.endsWith(',') && /^[,\s]*[a-z]/i.test(textAfterSpan)) {
          // When comma inside quote was only before a speech tag that turns into trailing action
          const commaTagTest = textAfterSpan.match(
            new RegExp(`^[\\s,]*(?:you|he|she|they|[A-Z][a-zA-Z.'-]+)\\s+(?:${this.SPEECH_VERBS_PATTERN})\\b`)
          );
          if (commaTagTest) {
            spokenText = `${spokenText.slice(0, -1).trim()}.`;
          }
        }

        const finalSpeaker = attr.speaker || fallbackDefault || 'Speaker';
        lastSpeaker = finalSpeaker;
        if (finalSpeaker && finalSpeaker !== 'You' && finalSpeaker !== playerName) {
          lastNamedCharacter = finalSpeaker;
        }

        if (spokenText) {
          atomicBeats.push({
            type: 'dialogue',
            speaker: finalSpeaker,
            text: spokenText,
          });
        }

        cursor = sp.end + attr.consumeTrailingChars;
        // Skip leading sentence punctuation/whitespace left right after consumed bare tag
        while (cursor < para.length && (para[cursor] === ' ' || para[cursor] === '\t')) {
          cursor++;
        }
      }

      if (cursor < para.length) {
        const trailingNar = para
          .slice(cursor)
          .replace(/^[,;\s]+/, '')
          .trim();
        if (trailingNar) {
          // Capitalize lowercase fragment if it started right after an inline comma tag like ", leaning against the arch." -> "Leaning against the arch."
          const normalizedTrailing = /^[a-z]/.test(trailingNar)
            ? trailingNar.charAt(0).toUpperCase() + trailingNar.slice(1)
            : trailingNar;
          atomicBeats.push({ type: 'narration', text: normalizedTrailing });
          const subj = this.findSubjectInSentence(
            normalizedTrailing,
            charEntries,
            playerName,
            lastNamedCharacter
          );
          if (subj && subj !== 'You' && subj !== playerName) {
            lastNamedCharacter = subj;
          }
        }
      }
    }

    return atomicBeats;
  }

  /**
   * Decomposes multi-paragraph novel prose into playable visual novel scene beats.
   * Alternates between narration and character dialogue lines with accurate speaker attribution.
   */
  static parseNarrativeBeats(
    prose: string,
    knownCharacters: any = [],
    playerCharacterName?: string | null
  ): StoryBeatSegment[] {
    if (!prose || typeof prose !== 'string') return [];
    const clean = this.cleanProse(prose);
    const { cleanDialogue } = this.extractChoices(clean);

    const atomicBeats = this.decomposeProseToAtomicBeats(cleanDialogue, {
      knownCharacters,
      playerCharacterName,
    });

    if (atomicBeats.length === 0) {
      return cleanDialogue
        ? [{ id: 'seg_0', speaker: 'Narrator', text: cleanDialogue }]
        : [];
    }

    const segments: StoryBeatSegment[] = [];
    for (let i = 0; i < atomicBeats.length; i++) {
      const beat = atomicBeats[i];
      if (beat.type === 'narration') {
        const nextBeat = atomicBeats[i + 1];
        // Pair immediately preceding short lead narration with next dialogue beat ONLY if there isn't already another pure narration paragraph
        const isLastOrBeforeNar = !nextBeat || nextBeat.type === 'narration';
        if (isLastOrBeforeNar) {
          segments.push({
            id: `seg_${segments.length}_${Date.now()}`,
            speaker: 'Narrator',
            text: beat.text,
          });
        } else {
          // Check if we already have at least one Narrator beat OR if preserving as narration property on dialogue beat works best
          segments.push({
            id: `seg_${segments.length}_${Date.now()}`,
            speaker: nextBeat.speaker || 'Speaker',
            text: nextBeat.text,
            narration: beat.text,
          });
          i++; // consumed nextBeat
        }
      } else {
        segments.push({
          id: `seg_${segments.length}_${Date.now()}`,
          speaker: beat.speaker || 'Speaker',
          text: beat.text,
        });
      }
    }

    return segments.length > 0 ? segments : [{ id: 'seg_0', speaker: 'Narrator', text: cleanDialogue }];
  }

  private static cleanSpokenLineText(raw: string): string {
    let text = this.cleanProse(this.unescapeText(raw || '')).trim();
    if (!text) return '';

    // Strip accidental "Character:" or "**Character:**" prefix if the model still prefixed spoken line text
    const colonPrefix = text.match(
      /^(?:\*\*|\[)?([A-Z][a-zA-Z\s.'-]{1,24}?)(?::(?:\*\*|\])|(?:\*\*|\])?:)\s*([\s\S]+)$/
    );
    if (
      colonPrefix &&
      colonPrefix[1] &&
      !this.EXPLICIT_TAG_NON_SPEAKERS.has(colonPrefix[1].trim().toLowerCase())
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

  private static normalizeForDedupe(text: string): string {
    return (text || '')
      .toLowerCase()
      .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
      .replace(/[\*_`~]/g, '')
      .replace(/^["'\s]+|["'\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[.!?…]+$/g, '')
      .trim();
  }

  public static deduplicateNarrativeAndDialogue(
    narration: string | undefined,
    dialogue: string
  ): { narration?: string; dialogue: string } {
    let cleanNarration = narration ? this.cleanProse(narration).trim() : '';
    let cleanDialogue = dialogue ? dialogue.trim() : '';

    if (cleanNarration && cleanDialogue) {
      const normNar = this.normalizeForDedupe(cleanNarration);
      const normDlg = this.normalizeForDedupe(cleanDialogue);

      // 1. Exact or punctuation/quote-normalized match -> keep strictly in narration
      if (normNar && normDlg && normNar === normDlg) {
        return { narration: cleanNarration, dialogue: '' };
      }

      // 2. Dialogue accidentally begins or ends with the full narration repeated verbatim
      if (normNar.length >= 12 && cleanDialogue.length > cleanNarration.length) {
        const escapedNar = cleanNarration.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const leadingRe = new RegExp(`^${escapedNar}[\\s\\n\\r—–-]*`, 'i');
        const trailingRe = new RegExp(`[\\s\\n\\r—–-]*${escapedNar}$`, 'i');
        if (leadingRe.test(cleanDialogue)) {
          cleanDialogue = this.cleanSpokenLineText(cleanDialogue.replace(leadingRe, ''));
        } else if (trailingRe.test(cleanDialogue)) {
          cleanDialogue = this.cleanSpokenLineText(cleanDialogue.replace(trailingRe, ''));
        }
      }

      // 3. Narration accidentally echoes the exact spoken line in quotes -> strip echoed spoken line from narration
      if (cleanNarration && cleanDialogue && cleanDialogue.length >= 6) {
        const escapedDlg = cleanDialogue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const quotedDlgRe = new RegExp(`["\u201C\u201D']${escapedDlg}["\u201C\u201D']`, 'i');
        if (quotedDlgRe.test(cleanNarration)) {
          const strippedNar = cleanNarration
            .replace(quotedDlgRe, '')
            .replace(/\s{2,}/g, ' ')
            .replace(/\s+([,.;!?])/g, '$1')
            .replace(/[:,-]\s*$/, '')
            .trim();
          cleanNarration = strippedNar;
        }
      }

      // Re-check normalized equality after trimming
      if (
        cleanNarration &&
        cleanDialogue &&
        this.normalizeForDedupe(cleanNarration) === this.normalizeForDedupe(cleanDialogue)
      ) {
        return { narration: cleanNarration, dialogue: '' };
      }
    }

    return {
      narration: cleanNarration || undefined,
      dialogue: cleanDialogue,
    };
  }

  /**
   * Detects whether a structured dialogue line's text itself contains mixed framing narration
   * (e.g. `Blaise sighs. "Well. So much for subtlety."` or `"Wait," he snapped, slamming the door.`)
   * without breaking normal dialogue that merely mentions a quoted word inside speech.
   */
  private static hasFramingNarrationAroundSpeech(text: string): boolean {
    const trimmed = (text || '').trim();
    if (!trimmed) return false;
    const spans = this.scanQuotedSpans(trimmed);
    if (spans.length === 0) return false;

    const spokenSpans = spans.filter(
      (_, idx) => this.classifyQuotedSpan(trimmed, spans, idx).kind === 'dialogue'
    );
    if (spokenSpans.length === 0) return false;

    const first = spokenSpans[0];
    const lead = trimmed.slice(0, first.start).trim();
    const trail = trimmed.slice(first.end).trim();

    // If multiple spoken quotes have intervening narration text, treat as mixed framing
    if (spokenSpans.length >= 2 && (lead || trail || trimmed.slice(first.end, spokenSpans[1].start).trim())) {
      return true;
    }

    if (lead) {
      const endsWithSentenceStop = /[.!?…]\s*$/.test(lead);
      const endsWithAttributionPunct = /[,:—–-]\s*$/.test(lead);
      const hasFirstPersonSpeechVerb = /\b(?:i|we)\s+(?:said|told|asked|replied|whispered|murmured|thought)\b/i.test(
        lead
      );
      const startsFirstPersonDialogue = /^(?:i|we|my|our|yeah|yes|no|well|actually|look|listen|sorry|please|hey|wait|oh|ah)\b/i.test(
        lead
      );

      if (endsWithSentenceStop && !startsFirstPersonDialogue) {
        return true;
      }
      if (endsWithAttributionPunct && !hasFirstPersonSpeechVerb && !startsFirstPersonDialogue) {
        return true;
      }
    }

    if (trail && first.start === 0) {
      // Text starts with opening quote AND has narration/action/tag after closing quote
      if (/[a-zA-Z]/.test(trail)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Builds separated StoryBeatSegment[] from the structured AI schema:
   * - segments: [{ type: 'narration' | 'dialogue', text, speaker?, ... }] OR [{ speaker, text, narration? }]
   * - blocks: [{ type: 'narrative' | 'dialogue', text, speaker?, ... }]
   * - narrative + dialogue: [{ speaker, text, narrative?, characterId?, expression?, protagonistExpression? }]
   *
   * Also decomposes any mixed narration+dialogue prose embedded inside narrative/dialogue/Narrator fields
   * into chronologically ordered StoryBeatSegment[] entries.
   */
  static buildStructuredSegments(
    parsed: any,
    knownCharacters: any[] = [],
    playerCharacterName?: string | null
  ): {
    segments: StoryBeatSegment[];
    speaker: string;
    dialogue: string;
    narration?: string;
    speakerExpression?: string;
    speakerEmotion?: string;
    speakerVocalDelivery?: string;
    protagonistExpression?: string;
    protagonistEmotion?: string;
    choices: StoryChoice[];
    isStructured: boolean;
  } | null {
    if (!parsed || typeof parsed !== 'object') return null;

    const hasBlocksArray = Array.isArray(parsed.blocks);
    const hasDialogueArray = Array.isArray(parsed.dialogue);
    const hasPrebuiltSegments = Array.isArray(parsed.segments) && parsed.segments.length > 0;
    const hasExplicitNarrativeKey =
      typeof parsed.narrative === 'string' && parsed.dialogue !== undefined;
    const hasExplicitNarrationKey =
      typeof parsed.narration === 'string' && typeof parsed.dialogue === 'string';

    if (
      !hasBlocksArray &&
      !hasDialogueArray &&
      !hasPrebuiltSegments &&
      !hasExplicitNarrativeKey &&
      !hasExplicitNarrationKey
    ) {
      return null;
    }

    const topProtagonistExpr =
      typeof parsed.protagonistExpression === 'string' && parsed.protagonistExpression.trim()
        ? parsed.protagonistExpression.trim()
        : undefined;
    const topProtagonistEmotion =
      typeof parsed.protagonistEmotion === 'string' && parsed.protagonistEmotion.trim()
        ? parsed.protagonistEmotion.trim()
        : undefined;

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

    const sceneCharsRaw = Array.isArray(parsed.characters) ? parsed.characters : [];
    const speakingSceneSpeakers: string[] = [];
    const allSceneSpeakers: string[] = [];
    for (const ch of sceneCharsRaw) {
      if (!ch || typeof ch !== 'object') continue;
      const nm = (ch.characterName || ch.name || ch.characterId || '').toString().trim();
      if (!nm || this.isInvalidSpeakerLabel(nm)) continue;
      allSceneSpeakers.push(nm);
      if (ch.isSpeaking) speakingSceneSpeakers.push(nm);
    }

    const charEntries = this.collectKnownCharacterEntries(knownCharacters, allSceneSpeakers);
    const safeDefaultSceneSpeaker =
      speakingSceneSpeakers.length === 1
        ? this.resolveCharacterSpeakerMatch(speakingSceneSpeakers[0], charEntries, playerCharacterName) ||
          speakingSceneSpeakers[0]
        : allSceneSpeakers.length === 1
        ? this.resolveCharacterSpeakerMatch(allSceneSpeakers[0], charEntries, playerCharacterName) ||
          allSceneSpeakers[0]
        : '';

    const segments: StoryBeatSegment[] = [];
    let lastResolvedSpeaker = safeDefaultSceneSpeaker;

    const mergeNonDuplicateNarrative = (first: string, second: string): string => {
      const a = first.trim();
      const b = second.trim();
      if (!a) return b;
      if (!b) return a;
      const normA = this.normalizeForDedupe(a);
      const normB = this.normalizeForDedupe(b);
      if (normA === normB || normA.includes(normB)) return a;
      if (normB.includes(normA)) return b;
      return `${a}\n\n${b}`;
    };

    const pushSegmentSafely = (seg: StoryBeatSegment) => {
      const prev = segments[segments.length - 1];
      if (prev) {
        const sameNar =
          this.normalizeForDedupe(prev.narration || '') ===
          this.normalizeForDedupe(seg.narration || '');
        const sameText =
          this.normalizeForDedupe(prev.text || '') === this.normalizeForDedupe(seg.text || '');
        const sameSpeaker =
          (prev.speaker || '').toLowerCase().trim() === (seg.speaker || '').toLowerCase().trim();
        if (sameNar && sameText && sameSpeaker) {
          return;
        }
        if (
          seg.narration &&
          prev.narration &&
          this.normalizeForDedupe(seg.narration) === this.normalizeForDedupe(prev.narration)
        ) {
          seg = { ...seg, narration: undefined };
          if (!seg.text) return;
        }
      }
      if (seg.speaker && seg.text) {
        lastResolvedSpeaker = seg.speaker;
      }
      segments.push(seg);
    };

    const resolveFallbackSpeaker = (
      rawSpkCandidate: string,
      contextNarration: string,
      spokenLine: string
    ): string => {
      // 1. Inline prefix in spokenLine ("Blaise: ...")
      const inlineMatch = (spokenLine || '').match(
        /^(?:\*\*|\[)?([A-Z][a-zA-Z\s.'-]{1,24}?)(?::(?:\*\*|\])|(?:\*\*|\])?:)\s*[\s\S]+$/
      );
      if (
        inlineMatch &&
        inlineMatch[1] &&
        !this.EXPLICIT_TAG_NON_SPEAKERS.has(inlineMatch[1].trim().toLowerCase()) &&
        !this.isInvalidSpeakerLabel(inlineMatch[1])
      ) {
        return (
          this.resolveCharacterSpeakerMatch(inlineMatch[1], charEntries, playerCharacterName) ||
          inlineMatch[1].trim()
        );
      }

      if (
        rawSpkCandidate &&
        rawSpkCandidate.toLowerCase() !== 'narrator' &&
        !this.isInvalidSpeakerLabel(rawSpkCandidate)
      ) {
        return (
          this.resolveCharacterSpeakerMatch(rawSpkCandidate, charEntries, playerCharacterName) ||
          rawSpkCandidate
        );
      }

      // 2. Infer from preceding narration
      if (contextNarration) {
        const sentences = contextNarration
          .split(/(?<=[.!?])\s+|\n+/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (let s = sentences.length - 1; s >= 0; s--) {
          const found = this.findSubjectInSentence(
            sentences[s],
            charEntries,
            playerCharacterName,
            lastResolvedSpeaker
          );
          if (found) return found;
        }
      }

      // 3. Fallback to scene speaking character or last resolved speaker or safe 'Speaker'
      if (speakingSceneSpeakers.length === 1) {
        return (
          this.resolveCharacterSpeakerMatch(speakingSceneSpeakers[0], charEntries, playerCharacterName) ||
          speakingSceneSpeakers[0]
        );
      }
      if (lastResolvedSpeaker) return lastResolvedSpeaker;
      if (safeDefaultSceneSpeaker) return safeDefaultSceneSpeaker;
      return 'Speaker';
    };

    type SegmentSceneMeta = {
      sceneId?: string;
      backgroundId?: string;
      locationName?: string;
      locationDescription?: string;
      sceneUpdate?: SceneTransitionUpdate;
      interactionUpdate?: TurnInteractionProposal;
    };

    const extractSegmentSceneMeta = (item: any): SegmentSceneMeta | undefined => {
      if (!item || typeof item !== 'object') return undefined;
      const su = parseRawSceneUpdate(item.sceneUpdate);
      const iu = parseRawInteractionUpdate(item.interactionUpdate);
      const bgId =
        (typeof item.backgroundId === 'string' && item.backgroundId.trim()) ||
        (typeof item.locationId === 'string' && item.locationId.trim()) ||
        su?.locationId ||
        undefined;
      const locName =
        (typeof item.locationName === 'string' && item.locationName.trim()) ||
        (typeof item.location === 'string' && item.location.trim()) ||
        su?.location ||
        undefined;
      const locDesc =
        (typeof item.locationDescription === 'string' && item.locationDescription.trim()) ||
        (typeof item.sceneDescription === 'string' && item.sceneDescription.trim()) ||
        su?.sceneDescription ||
        undefined;
      const sceneId =
        typeof item.sceneId === 'string' && item.sceneId.trim() ? item.sceneId.trim() : undefined;

      if (!su && !iu && !bgId && !locName && !locDesc && !sceneId) return undefined;
      return {
        ...(sceneId ? { sceneId } : {}),
        ...(bgId ? { backgroundId: bgId } : {}),
        ...(locName ? { locationName: locName } : {}),
        ...(locDesc ? { locationDescription: locDesc } : {}),
        ...(su ? { sceneUpdate: su } : {}),
        ...(iu ? { interactionUpdate: iu } : {}),
      };
    };

    const mergeSceneMeta = (
      a?: SegmentSceneMeta,
      b?: SegmentSceneMeta
    ): SegmentSceneMeta | undefined => {
      if (!a && !b) return undefined;
      return {
        ...(a || {}),
        ...(b || {}),
        ...(b?.sceneUpdate || a?.sceneUpdate
          ? { sceneUpdate: b?.sceneUpdate || a?.sceneUpdate }
          : {}),
        ...(b?.interactionUpdate || a?.interactionUpdate
          ? { interactionUpdate: b?.interactionUpdate || a?.interactionUpdate }
          : {}),
      };
    };

    let pendingNarrative = '';
    let pendingSceneMeta: SegmentSceneMeta | undefined = undefined;
    let pendingFromStandaloneBeat = false;

    const emitNarrationProse = (
      rawNarProse: string,
      metadata?: {
        protagonistExpression?: string;
        preserveAsSeparateStandaloneIfNarOnly?: boolean;
        sceneMeta?: SegmentSceneMeta;
      }
    ) => {
      const cleaned = this.cleanProse(rawNarProse || '').trim();
      if (!cleaned) {
        if (metadata?.sceneMeta) {
          pendingSceneMeta = mergeSceneMeta(pendingSceneMeta, metadata.sceneMeta);
        }
        return;
      }
      const decomposed = this.decomposeProseToAtomicBeats(cleaned, {
        knownCharacters,
        sceneSpeakers: allSceneSpeakers,
        playerCharacterName,
        defaultSpeaker: lastResolvedSpeaker || safeDefaultSceneSpeaker,
        initialActiveCharacter: lastResolvedSpeaker,
      });

      const hasAnyDialogue = decomposed.some((b) => b.type === 'dialogue');
      if (!hasAnyDialogue) {
        if (metadata?.preserveAsSeparateStandaloneIfNarOnly) {
          if (pendingNarrative && this.normalizeForDedupe(pendingNarrative) !== this.normalizeForDedupe(cleaned)) {
            pushSegmentSafely({
              id: `seg_${segments.length}_${Date.now()}`,
              speaker: '',
              text: '',
              narration: pendingNarrative,
              protagonistExpression: segments.length === 0 ? topProtagonistExpr : undefined,
              ...(pendingSceneMeta || {}),
            });
            pendingNarrative = cleaned;
            pendingSceneMeta = metadata?.sceneMeta;
            pendingFromStandaloneBeat = true;
          } else {
            pendingNarrative = mergeNonDuplicateNarrative(pendingNarrative, cleaned);
            pendingSceneMeta = mergeSceneMeta(pendingSceneMeta, metadata?.sceneMeta);
            pendingFromStandaloneBeat = true;
          }
        } else {
          pendingNarrative = mergeNonDuplicateNarrative(pendingNarrative, cleaned);
          pendingSceneMeta = mergeSceneMeta(pendingSceneMeta, metadata?.sceneMeta);
        }
        return;
      }

      let usedSceneMeta = false;
      // Emit chronological beats extracted from mixed narration prose
      for (const beat of decomposed) {
        if (beat.type === 'narration') {
          pendingNarrative = mergeNonDuplicateNarrative(pendingNarrative, beat.text);
        } else {
          const spk = resolveFallbackSpeaker(beat.speaker || '', pendingNarrative, beat.text);
          const deduped = this.deduplicateNarrativeAndDialogue(
            pendingNarrative || undefined,
            beat.text
          );
          const appliedMeta = usedSceneMeta
            ? pendingSceneMeta
            : mergeSceneMeta(pendingSceneMeta, metadata?.sceneMeta);
          usedSceneMeta = true;
          pendingNarrative = '';
          pendingSceneMeta = undefined;
          pendingFromStandaloneBeat = false;
          if (!deduped.narration && !deduped.dialogue) continue;
          pushSegmentSafely({
            id: `seg_${segments.length}_${Date.now()}`,
            speaker: deduped.dialogue ? spk : '',
            text: deduped.dialogue,
            narration: deduped.narration,
            protagonistExpression:
              metadata?.protagonistExpression || (segments.length === 0 ? topProtagonistExpr : undefined),
            ...(appliedMeta || {}),
          });
        }
      }
      if (!usedSceneMeta && metadata?.sceneMeta) {
        pendingSceneMeta = mergeSceneMeta(pendingSceneMeta, metadata.sceneMeta);
      }
    };

    const emitSpokenEntry = (params: {
      rawSpeaker: any;
      rawText: any;
      itemNarrative?: string;
      characterId?: string;
      expression?: string;
      emotion?: string;
      vocalDelivery?: string;
      protagonistExpression?: string;
      protagonistEmotion?: string;
      treatNarratorExplicitlyAsBlock?: boolean;
      sceneMeta?: SegmentSceneMeta;
    }) => {
      const itemNarCleaned = params.itemNarrative ? this.cleanProse(params.itemNarrative).trim() : '';
      if (itemNarCleaned) {
        emitNarrationProse(itemNarCleaned, {
          protagonistExpression: params.protagonistExpression,
          preserveAsSeparateStandaloneIfNarOnly: pendingFromStandaloneBeat,
          sceneMeta: params.sceneMeta,
        });
      }
      pendingFromStandaloneBeat = false;

      const rawSpkClean = this.sanitizeSpeakerName(params.rawSpeaker);
      const rawSpeakerLower =
        typeof params.rawSpeaker === 'string' ? params.rawSpeaker.trim().toLowerCase() : '';
      const isNarratorEntry =
        rawSpkClean.toLowerCase() === 'narrator' || rawSpeakerLower === 'narrator';
      const rawTextStr = typeof params.rawText === 'string' ? params.rawText : '';

      if (isNarratorEntry) {
        const extraNar = this.cleanProse(rawTextStr).trim();
        if (extraNar) {
          const decomposed = this.decomposeProseToAtomicBeats(extraNar, {
            knownCharacters,
            sceneSpeakers: allSceneSpeakers,
            playerCharacterName,
            defaultSpeaker: lastResolvedSpeaker || safeDefaultSceneSpeaker,
            initialActiveCharacter: lastResolvedSpeaker,
          });
          const hasSpokenInNarratorText = decomposed.some((b) => b.type === 'dialogue');
          if (hasSpokenInNarratorText) {
            emitNarrationProse(extraNar, {
              protagonistExpression: params.protagonistExpression,
              sceneMeta: params.sceneMeta,
            });
          } else if (params.treatNarratorExplicitlyAsBlock) {
            if (
              pendingNarrative &&
              this.normalizeForDedupe(pendingNarrative) !== this.normalizeForDedupe(extraNar)
            ) {
              pushSegmentSafely({
                id: `seg_${segments.length}_${Date.now()}`,
                speaker: '',
                text: '',
                narration: pendingNarrative,
                protagonistExpression:
                  segments.length === 0 ? topProtagonistExpr : undefined,
                ...(pendingSceneMeta || {}),
              });
              pendingNarrative = '';
              pendingSceneMeta = undefined;
            } else if (
              pendingNarrative &&
              this.normalizeForDedupe(pendingNarrative) === this.normalizeForDedupe(extraNar)
            ) {
              pushSegmentSafely({
                id: `seg_${segments.length}_${Date.now()}`,
                speaker: '',
                text: '',
                narration: pendingNarrative,
                protagonistExpression:
                  params.protagonistExpression || (segments.length === 0 ? topProtagonistExpr : undefined),
                ...(mergeSceneMeta(pendingSceneMeta, params.sceneMeta) || {}),
              });
              pendingNarrative = '';
              pendingSceneMeta = undefined;
              return;
            }
            pushSegmentSafely({
              id: `seg_${segments.length}_${Date.now()}`,
              speaker: '',
              text: '',
              narration: extraNar,
              protagonistExpression: params.protagonistExpression,
              ...(mergeSceneMeta(pendingSceneMeta, params.sceneMeta) || {}),
            });
            pendingSceneMeta = undefined;
          } else {
            pendingNarrative = mergeNonDuplicateNarrative(pendingNarrative, extraNar);
            pendingSceneMeta = mergeSceneMeta(pendingSceneMeta, params.sceneMeta);
          }
        } else if (pendingNarrative && params.treatNarratorExplicitlyAsBlock) {
          pushSegmentSafely({
            id: `seg_${segments.length}_${Date.now()}`,
            speaker: '',
            text: '',
            narration: pendingNarrative,
            protagonistExpression:
              params.protagonistExpression || (segments.length === 0 ? topProtagonistExpr : undefined),
            ...(mergeSceneMeta(pendingSceneMeta, params.sceneMeta) || {}),
          });
          pendingNarrative = '';
          pendingSceneMeta = undefined;
        }
        return;
      }

      let cleanedSpoken = this.cleanSpokenLineText(rawTextStr);
      // First strip exact duplicated narration (before checking framing narration)
      const preDeduped = this.deduplicateNarrativeAndDialogue(
        pendingNarrative || undefined,
        cleanedSpoken
      );
      cleanedSpoken = preDeduped.dialogue;
      pendingNarrative = preDeduped.narration || '';

      if (!cleanedSpoken) {
        if (pendingNarrative && params.treatNarratorExplicitlyAsBlock) {
          pushSegmentSafely({
            id: `seg_${segments.length}_${Date.now()}`,
            speaker: '',
            text: '',
            narration: pendingNarrative,
            protagonistExpression:
              params.protagonistExpression || (segments.length === 0 ? topProtagonistExpr : undefined),
            ...(mergeSceneMeta(pendingSceneMeta, params.sceneMeta) || {}),
          });
          pendingNarrative = '';
          pendingSceneMeta = undefined;
        }
        return;
      }

      // Check if item.text itself smuggled framing narration + dialogue
      if (this.hasFramingNarrationAroundSpeech(cleanedSpoken)) {
        const subBeats = this.decomposeProseToAtomicBeats(cleanedSpoken, {
          knownCharacters,
          sceneSpeakers: allSceneSpeakers,
          playerCharacterName,
          defaultSpeaker: rawSpkClean || lastResolvedSpeaker || safeDefaultSceneSpeaker,
          initialActiveCharacter: rawSpkClean || lastResolvedSpeaker,
        });
        if (subBeats.some((b) => b.type === 'dialogue')) {
          subBeats.forEach((b, bIdx) => {
            if (b.type === 'narration') {
              pendingNarrative = mergeNonDuplicateNarrative(pendingNarrative, b.text);
            } else {
              const resolvedSubSpk =
                (bIdx === 0 && rawSpkClean
                  ? this.resolveCharacterSpeakerMatch(rawSpkClean, charEntries, playerCharacterName) ||
                    rawSpkClean
                  : '') || resolveFallbackSpeaker(b.speaker || rawSpkClean, pendingNarrative, b.text);
              const dedupedSub = this.deduplicateNarrativeAndDialogue(
                pendingNarrative || undefined,
                b.text
              );
              pendingNarrative = '';
              if (!dedupedSub.narration && !dedupedSub.dialogue) return;
              pushSegmentSafely({
                id: `seg_${segments.length}_${Date.now()}`,
                speaker: dedupedSub.dialogue ? resolvedSubSpk : '',
                text: dedupedSub.dialogue,
                narration: dedupedSub.narration,
                characterId:
                  bIdx === 0 ||
                  (resolvedSubSpk && rawSpkClean && resolvedSubSpk.toLowerCase() === rawSpkClean.toLowerCase())
                    ? params.characterId
                    : undefined,
                expression:
                  bIdx === 0 ||
                  (resolvedSubSpk && rawSpkClean && resolvedSubSpk.toLowerCase() === rawSpkClean.toLowerCase())
                    ? params.expression
                    : undefined,
                emotion:
                  bIdx === 0 ||
                  (resolvedSubSpk && rawSpkClean && resolvedSubSpk.toLowerCase() === rawSpkClean.toLowerCase())
                    ? params.emotion
                    : undefined,
                ...(params.vocalDelivery &&
                (bIdx === 0 ||
                  (resolvedSubSpk && rawSpkClean && resolvedSubSpk.toLowerCase() === rawSpkClean.toLowerCase()))
                  ? { vocalDelivery: params.vocalDelivery }
                  : {}),
                protagonistExpression:
                  params.protagonistExpression ||
                  (segments.length === 0 ? topProtagonistExpr : undefined),
                ...(params.protagonistEmotion || (segments.length === 0 && topProtagonistEmotion)
                  ? {
                      protagonistEmotion:
                        params.protagonistEmotion ||
                        (segments.length === 0 ? topProtagonistEmotion : undefined),
                    }
                  : {}),
              });
            }
          });
          return;
        }
      }

      const resolvedSpk = resolveFallbackSpeaker(rawSpkClean, pendingNarrative, cleanedSpoken);
      const deduped = this.deduplicateNarrativeAndDialogue(
        pendingNarrative || undefined,
        cleanedSpoken
      );
      const mergedMeta = mergeSceneMeta(pendingSceneMeta, params.sceneMeta);
      pendingNarrative = '';
      pendingSceneMeta = undefined;
      if (!deduped.narration && !deduped.dialogue) return;

      pushSegmentSafely({
        id: `seg_${segments.length}_${Date.now()}`,
        speaker: deduped.dialogue ? resolvedSpk : '',
        text: deduped.dialogue,
        narration: deduped.narration,
        characterId: params.characterId,
        expression: params.expression,
        ...(params.emotion ? { emotion: params.emotion } : {}),
        ...(params.vocalDelivery ? { vocalDelivery: params.vocalDelivery } : {}),
        protagonistExpression:
          params.protagonistExpression || (segments.length === 0 ? topProtagonistExpr : undefined),
        ...(params.protagonistEmotion || (segments.length === 0 && topProtagonistEmotion)
          ? {
              protagonistEmotion:
                params.protagonistEmotion ||
                (segments.length === 0 ? topProtagonistEmotion : undefined),
            }
          : {}),
        ...(mergedMeta || {}),
      });
    };

    const topNarrativeRaw =
      typeof parsed.narrative === 'string'
        ? parsed.narrative
        : typeof parsed.narration === 'string'
        ? parsed.narration
        : '';
    let initialTopNar = topNarrativeRaw ? this.cleanProse(topNarrativeRaw).trim() : '';

    // Extract accidental inline choices out of top-level narrative if present
    if (initialTopNar) {
      const { cleanDialogue: cleanNar, choices: narChoices } = this.extractChoices(initialTopNar);
      initialTopNar = cleanNar.trim();
      if (rawChoices.length === 0 && narChoices.length > 0) {
        rawChoices.push(...narChoices);
      }
    }

    if (initialTopNar) {
      emitNarrationProse(initialTopNar);
    }

    if (hasPrebuiltSegments) {
      parsed.segments.forEach((seg: any, idx: number) => {
        if (!seg || typeof seg !== 'object') return;
        const segType = String(seg.type || '').toLowerCase().trim();
        const segProtExpr =
          typeof seg.protagonistExpression === 'string' && seg.protagonistExpression.trim()
            ? seg.protagonistExpression.trim()
            : undefined;
        const segProtEmotion =
          typeof seg.protagonistEmotion === 'string' && seg.protagonistEmotion.trim()
            ? seg.protagonistEmotion.trim()
            : undefined;
        const segSceneMeta = extractSegmentSceneMeta(seg);

        if (segType === 'narrative' || segType === 'narration' || segType === 'action') {
          emitNarrationProse(seg.text || seg.content || seg.narration || seg.narrative || '', {
            protagonistExpression: segProtExpr,
            preserveAsSeparateStandaloneIfNarOnly: true,
            sceneMeta: segSceneMeta,
          });
          return;
        }

        const segNarRaw =
          typeof seg.narration === 'string'
            ? seg.narration
            : typeof seg.narrative === 'string'
            ? seg.narrative
            : '';

        emitSpokenEntry({
          rawSpeaker: seg.speaker || seg.characterName,
          rawText: seg.text ?? seg.dialogue ?? seg.content ?? '',
          itemNarrative: segNarRaw,
          characterId: seg.characterId,
          expression: typeof seg.expression === 'string' ? seg.expression.trim() || undefined : undefined,
          emotion: typeof seg.emotion === 'string' ? seg.emotion.trim() || undefined : undefined,
          vocalDelivery:
            typeof seg.vocalDelivery === 'string'
              ? seg.vocalDelivery.trim() || undefined
              : typeof seg.delivery === 'string'
              ? seg.delivery.trim() || undefined
              : undefined,
          protagonistExpression: segProtExpr || (idx === 0 ? topProtagonistExpr : undefined),
          protagonistEmotion: segProtEmotion || (idx === 0 ? topProtagonistEmotion : undefined),
          treatNarratorExplicitlyAsBlock: true,
          sceneMeta: segSceneMeta,
        });
      });
    } else if (hasBlocksArray) {
      parsed.blocks.forEach((blk: any) => {
        if (!blk || typeof blk !== 'object') return;
        const blkType = String(blk.type || '').toLowerCase().trim();
        const blkProtExpr =
          typeof blk.protagonistExpression === 'string' && blk.protagonistExpression.trim()
            ? blk.protagonistExpression.trim()
            : undefined;
        const blkProtEmotion =
          typeof blk.protagonistEmotion === 'string' && blk.protagonistEmotion.trim()
            ? blk.protagonistEmotion.trim()
            : undefined;
        const blkSceneMeta = extractSegmentSceneMeta(blk);

        if (blkType === 'narrative' || blkType === 'narration' || blkType === 'action') {
          emitNarrationProse(blk.text || blk.content || '', {
            protagonistExpression: blkProtExpr,
            preserveAsSeparateStandaloneIfNarOnly: true,
            sceneMeta: blkSceneMeta,
          });
          return;
        }
        if (blkType === 'dialogue' || blkType === 'speech') {
          emitSpokenEntry({
            rawSpeaker: blk.speaker || blk.characterName,
            rawText: blk.text ?? blk.content ?? blk.dialogue ?? '',
            itemNarrative:
              typeof blk.narrative === 'string'
                ? blk.narrative
                : typeof blk.narration === 'string'
                ? blk.narration
                : undefined,
            characterId: blk.characterId,
            expression: typeof blk.expression === 'string' ? blk.expression.trim() || undefined : undefined,
            emotion: typeof blk.emotion === 'string' ? blk.emotion.trim() || undefined : undefined,
            vocalDelivery:
              typeof blk.vocalDelivery === 'string'
                ? blk.vocalDelivery.trim() || undefined
                : typeof blk.delivery === 'string'
                ? blk.delivery.trim() || undefined
                : undefined,
            protagonistExpression: blkProtExpr,
            protagonistEmotion: blkProtEmotion,
            treatNarratorExplicitlyAsBlock: true,
            sceneMeta: blkSceneMeta,
          });
        }
      });
    } else if (hasDialogueArray) {
      parsed.dialogue.forEach((item: any) => {
        if (!item) return;
        if (typeof item === 'string') {
          emitSpokenEntry({
            rawSpeaker: parsed.speaker,
            rawText: item,
          });
          return;
        }

        const itemNarRaw =
          typeof item.narrative === 'string'
            ? item.narrative
            : typeof item.narration === 'string'
            ? item.narration
            : '';
        const itemProtExpr =
          typeof item.protagonistExpression === 'string' && item.protagonistExpression.trim()
            ? item.protagonistExpression.trim()
            : undefined;
        const itemProtEmotion =
          typeof item.protagonistEmotion === 'string' && item.protagonistEmotion.trim()
            ? item.protagonistEmotion.trim()
            : undefined;
        const itemSceneMeta = extractSegmentSceneMeta(item);

        emitSpokenEntry({
          rawSpeaker: item.speaker || item.characterName,
          rawText: item.text ?? item.dialogue ?? '',
          itemNarrative: itemNarRaw,
          characterId: item.characterId,
          expression: typeof item.expression === 'string' ? item.expression.trim() || undefined : undefined,
          emotion: typeof item.emotion === 'string' ? item.emotion.trim() || undefined : undefined,
          vocalDelivery:
            typeof item.vocalDelivery === 'string'
              ? item.vocalDelivery.trim() || undefined
              : typeof item.delivery === 'string'
              ? item.delivery.trim() || undefined
              : undefined,
          protagonistExpression: itemProtExpr,
          protagonistEmotion: itemProtEmotion,
          treatNarratorExplicitlyAsBlock: true,
          sceneMeta: itemSceneMeta,
        });
      });
    } else if (hasExplicitNarrativeKey || hasExplicitNarrationKey) {
      const rawDlgStr = typeof parsed.dialogue === 'string' ? parsed.dialogue : '';
      if (rawDlgStr.trim()) {
        emitSpokenEntry({
          rawSpeaker: parsed.speaker,
          rawText: rawDlgStr,
          expression: typeof parsed.expression === 'string' ? parsed.expression.trim() || undefined : undefined,
          emotion: typeof parsed.emotion === 'string' ? parsed.emotion.trim() || undefined : undefined,
          vocalDelivery:
            typeof parsed.vocalDelivery === 'string'
              ? parsed.vocalDelivery.trim() || undefined
              : typeof parsed.delivery === 'string'
              ? parsed.delivery.trim() || undefined
              : undefined,
          protagonistExpression: topProtagonistExpr,
          protagonistEmotion: topProtagonistEmotion,
        });
      }
    }

    // Flush any remaining trailing narration chronologically after the last dialogue segment
    if (pendingNarrative) {
      pushSegmentSafely({
        id: `seg_${segments.length}_${Date.now()}`,
        speaker: '',
        text: '',
        narration: pendingNarrative,
        protagonistExpression: segments.length === 0 ? topProtagonistExpr : undefined,
        ...(pendingSceneMeta || {}),
      });
      pendingNarrative = '';
      pendingSceneMeta = undefined;
    }

    if (segments.length === 0) {
      return {
        segments: [],
        speaker: '',
        dialogue: '',
        narration: undefined,
        protagonistExpression: topProtagonistExpr,
        protagonistEmotion: topProtagonistEmotion,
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
      speakerExpression: first.expression,
      speakerEmotion: first.emotion,
      speakerVocalDelivery: first.vocalDelivery,
      protagonistExpression: first.protagonistExpression || topProtagonistExpr,
      protagonistEmotion: first.protagonistEmotion || topProtagonistEmotion,
      choices: rawChoices,
      isStructured: true,
    };
  }

  /**
   * Sanitizes live DeepSeek / Gemini API response so that reasoning_content or raw objects
   * are never exposed in dialogue. Supports the structured { segments / blocks / narrative + dialogue }
   * contracts as well as legacy { speaker, dialogue: "...", narration: "..." } and prose inputs.
   */
  static sanitizeLiveResponse(
    rawResponse: any,
    knownCharacters: any[] = [],
    playerCharacterName?: string | null
  ): Partial<StoryTurn> {
    const targetObj = typeof rawResponse === 'string' ? { dialogue: rawResponse } : rawResponse;
    if (!targetObj || typeof targetObj !== 'object') {
      throw new Error('Invalid or empty response from DeepSeek API.');
    }

    let backgroundId = targetObj.backgroundId;
    let locationName = targetObj.locationName || targetObj.backgroundName;
    let locationDescription = targetObj.locationDescription;
    let rawSceneUpdate = parseRawSceneUpdate(targetObj.sceneUpdate);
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
          rawSceneUpdate = parseRawSceneUpdate(parsed.sceneUpdate) || rawSceneUpdate;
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

    if (rawSceneUpdate) {
      if (rawSceneUpdate.transition) {
        if (rawSceneUpdate.locationId && !backgroundId) {
          backgroundId = rawSceneUpdate.locationId;
        }
        if (rawSceneUpdate.location && !locationName) {
          locationName = rawSceneUpdate.location;
        }
      }
      if (rawSceneUpdate.sceneDescription && !locationDescription) {
        locationDescription = rawSceneUpdate.sceneDescription;
      }
    }

    // 1. Structured schema path ({ narrative, dialogue: [...], blocks: [...], segments: [...] })
    const rawMemoryUpdates =
      parsedPayload && typeof parsedPayload.memoryUpdates === 'object' && parsedPayload.memoryUpdates !== null
        ? parsedPayload.memoryUpdates
        : undefined;
    const rawTimeProposal =
      parsedPayload && typeof parsedPayload.timeProposal === 'object' && parsedPayload.timeProposal !== null
        ? parsedPayload.timeProposal
        : undefined;
    const rawScheduleProposals =
      parsedPayload && Array.isArray(parsedPayload.scheduleUpdates)
        ? parsedPayload.scheduleUpdates
        : parsedPayload && Array.isArray(parsedPayload.scheduleProposals)
        ? parsedPayload.scheduleProposals
        : undefined;
    const rawOutfitUpdates =
      parsedPayload && Array.isArray(parsedPayload.outfitUpdates)
        ? parsedPayload.outfitUpdates
            .filter(
              (u: any) =>
                u && typeof u === 'object' && (u.characterId || u.characterName) && u.outfitId
            )
            .map((u: any) => ({
              characterId: String(u.characterId || u.characterName).trim(),
              ...(u.characterName ? { characterName: String(u.characterName).trim() } : {}),
              outfitId: String(u.outfitId).trim(),
              ...(u.reason ? { reason: String(u.reason).trim() } : {}),
            }))
        : undefined;
    const rawInteractionUpdate: TurnInteractionProposal | undefined = parseRawInteractionUpdate(
      parsedPayload?.interactionUpdate
    );

    if (parsedPayload) {
      const structured = this.buildStructuredSegments(
        parsedPayload,
        knownCharacters,
        playerCharacterName
      );
      if (structured) {
        const isDecisionPoint = structured.choices.length > 0;
        // Propagate speaker expression/emotion onto matching character entry if characters[] omitted or defaulted to neutral
        const enrichedChars =
          Array.isArray(characters) && structured.speaker && (structured.speakerExpression || structured.speakerEmotion)
            ? characters.map((ch: any) => {
                if (!ch || typeof ch !== 'object') return ch;
                const spkLow = structured.speaker.toLowerCase().trim();
                const chNameLow = String(ch.characterName || ch.name || '').toLowerCase().trim();
                const chIdLow = String(ch.characterId || '').toLowerCase().trim();
                const matches = chNameLow === spkLow || chIdLow === spkLow || Boolean(ch.isSpeaking);
                if (!matches) return ch;
                return {
                  ...ch,
                  ...(structured.speakerExpression && (!ch.expression || ch.expression === 'neutral')
                    ? { expression: structured.speakerExpression }
                    : {}),
                  ...(structured.speakerEmotion && !ch.emotion
                    ? { emotion: structured.speakerEmotion }
                    : {}),
                };
              })
            : characters;
        return {
          backgroundId,
          locationName,
          locationDescription,
          ...(rawSceneUpdate ? { sceneUpdate: rawSceneUpdate } : {}),
          characters: enrichedChars,
          speaker: structured.speaker,
          dialogue: structured.dialogue,
          narration: structured.narration,
          ...(structured.speakerEmotion ? { emotion: structured.speakerEmotion } : {}),
          ...(structured.speakerVocalDelivery ? { vocalDelivery: structured.speakerVocalDelivery } : {}),
          protagonistExpression: structured.protagonistExpression,
          ...(structured.protagonistEmotion ? { protagonistEmotion: structured.protagonistEmotion } : {}),
          choices: isDecisionPoint ? structured.choices : undefined,
          segments: structured.segments.length > 1 ? structured.segments : undefined,
          isDecisionPoint,
          ...(rawMemoryUpdates ? { memoryUpdates: rawMemoryUpdates } : {}),
          ...(rawTimeProposal ? { timeProposal: rawTimeProposal } : {}),
          ...(rawScheduleProposals ? { scheduleProposals: rawScheduleProposals } : {}),
          ...(rawOutfitUpdates && rawOutfitUpdates.length > 0
            ? { outfitUpdates: rawOutfitUpdates }
            : {}),
          ...(rawInteractionUpdate ? { interactionUpdate: rawInteractionUpdate } : {}),
        };
      }
    }

    // 2. Plain-prose or raw string fallback path
    let extractedDialogue = '';
    let extractedSpeaker = '';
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
      extractedSpeaker =
        parsedPayload.speaker && !this.isInvalidSpeakerLabel(parsedPayload.speaker)
          ? parsedPayload.speaker.trim()
          : '';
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
      extractedSpeaker = '';
    }

    const charactersList: any[] = Array.isArray(knownCharacters) ? [...knownCharacters] : [];
    if (
      extractedSpeaker &&
      extractedSpeaker.toLowerCase() !== 'narrator' &&
      !charactersList.some((c) => (typeof c === 'string' ? c : c?.name) === extractedSpeaker)
    ) {
      charactersList.push(extractedSpeaker);
    }

    // Build chronologically ordered segments for legacy/unstructured prose turns
    const syntheticStructured = this.buildStructuredSegments(
      {
        characters: parsedPayload?.characters,
        narration: extractedNarration || '',
        dialogue: extractedDialogue || '',
        speaker: extractedSpeaker || 'Narrator',
        choices: extractedChoices,
      },
      charactersList,
      playerCharacterName
    );

    if (syntheticStructured) {
      return {
        backgroundId,
        locationName,
        locationDescription,
        ...(rawSceneUpdate ? { sceneUpdate: rawSceneUpdate } : {}),
        characters,
        speaker: syntheticStructured.speaker,
        dialogue: syntheticStructured.dialogue,
        narration: syntheticStructured.narration,
        choices: extractedChoices.length > 0 ? extractedChoices : undefined,
        segments: syntheticStructured.segments.length > 1 ? syntheticStructured.segments : undefined,
        isDecisionPoint: extractedChoices.length > 0,
        ...(rawMemoryUpdates ? { memoryUpdates: rawMemoryUpdates } : {}),
        ...(rawTimeProposal ? { timeProposal: rawTimeProposal } : {}),
        ...(rawScheduleProposals ? { scheduleProposals: rawScheduleProposals } : {}),
        ...(rawOutfitUpdates && rawOutfitUpdates.length > 0
          ? { outfitUpdates: rawOutfitUpdates }
          : {}),
        ...(rawInteractionUpdate ? { interactionUpdate: rawInteractionUpdate } : {}),
      };
    }

    return {
      backgroundId,
      locationName,
      locationDescription,
      ...(rawSceneUpdate ? { sceneUpdate: rawSceneUpdate } : {}),
      characters,
      speaker: '',
      dialogue: '',
      narration: extractedNarration || extractedDialogue || undefined,
      choices: extractedChoices.length > 0 ? extractedChoices : undefined,
      isDecisionPoint: extractedChoices.length > 0,
      ...(rawMemoryUpdates ? { memoryUpdates: rawMemoryUpdates } : {}),
      ...(rawTimeProposal ? { timeProposal: rawTimeProposal } : {}),
      ...(rawScheduleProposals ? { scheduleProposals: rawScheduleProposals } : {}),
      ...(rawOutfitUpdates && rawOutfitUpdates.length > 0
        ? { outfitUpdates: rawOutfitUpdates }
        : {}),
      ...(rawInteractionUpdate ? { interactionUpdate: rawInteractionUpdate } : {}),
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

    if (repaired.continuationPoint?.narration || repaired.continuationPoint?.lastDialogue) {
      const dedupedCp = this.deduplicateNarrativeAndDialogue(
        repaired.continuationPoint.narration,
        repaired.continuationPoint.lastDialogue || ''
      );
      if (
        dedupedCp.narration !== repaired.continuationPoint.narration ||
        dedupedCp.dialogue !== (repaired.continuationPoint.lastDialogue || '')
      ) {
        repaired.continuationPoint.narration = dedupedCp.narration;
        repaired.continuationPoint.lastDialogue = dedupedCp.dialogue;
        if (!dedupedCp.dialogue) {
          repaired.continuationPoint.lastSpeaker = '';
        }
        wasRepaired = true;
        repairCount++;
      }
    }

    if (Array.isArray(repaired.continuationPoint?.segments)) {
      repaired.continuationPoint.segments = repaired.continuationPoint.segments.map((seg) => {
        const cleanSegText = seg.text ? this.cleanProse(seg.text) : '';
        const cleanSegNar = seg.narration ? this.cleanProse(seg.narration) : undefined;
        const dedupedSeg = this.deduplicateNarrativeAndDialogue(cleanSegNar, cleanSegText);
        if (dedupedSeg.dialogue !== (seg.text || '') || dedupedSeg.narration !== seg.narration) {
          wasRepaired = true;
          repairCount++;
        }
        return {
          ...seg,
          speaker: dedupedSeg.dialogue ? seg.speaker : '',
          text: dedupedSeg.dialogue,
          narration: dedupedSeg.narration,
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
