import type { NarrativeMode } from '../types/vn.ts';

/**
 * Shared baseline dialogue craft and style guidance used identically by both
 * Gemini (/api/story/generate in server.ts) and DeepSeek (src/services/aiOrchestrator.ts).
 *
 * Goal: Produce grounded, direct, human conversation that preserves each character's
 * distinct voice, intelligence, humor, formality, and guardedness without defaulting to
 * overwritten literary speeches, cryptic subtext, or repetitive AI phrasing habits.
 */
export const NATURAL_DIALOGUE_CRAFT_RULES = `NATURAL CONVERSATIONAL DIALOGUE RULES (MANDATORY BASELINE):
1. SOUND LIKE REAL PEOPLE TALKING, NOT SCRIPTED SPEECHES:
   - Have characters say what they actually mean in direct, straightforward language instead of forcing the reader to decode cryptic hints or carefully crafted monologues.
   - Reply directly to what the other person just said or did. Use natural contractions ("I'm", "don't", "won't", "you're", "that's") and everyday phrasing appropriate to the setting and character.
   - Vary sentence length and rhythm naturally. Allow short replies, imperfect phrasing, hesitation, awkwardness, pauses, silence, or incomplete thoughts when the moment calls for them.
   - Express emotion through ordinary words, tone, physical reactions, and actions rather than having characters narrate or dissect their own emotional psychology aloud.

2. AVOID OVERWRITTEN AI DIALOGUE HABITS:
   - Do NOT default to antithesis or contrast formulas such as "It's not that X. It's that Y.", "I'm not asking for X, I'm asking for Y.", "I'm not going to sit here and tell you...", "That's the whole ask.", or "You know what it means when...".
   - Do NOT turn casual, tense, or intimate exchanges into polished speeches, philosophical aphorisms, excessive metaphors, strings of rhetorical questions, or dramatic "mic-drop" closing lines at the end of every beat.
   - Do NOT restate the same point in two or three different formulations within one line of dialogue. Say it once, cleanly, the way a person actually would.
   - Examples of the shift to aim for:
     * Avoid: "I'm not going to be the one who gets a version of you that's been edited for my benefit. That's the whole ask."
       Prefer: "I don't want you changing yourself just to make me happy."
     * Avoid: "You know what it means when someone stops asking questions."
       Prefer: "You're avoiding the question. Why?"
     * Avoid: "I'm not asking you to make this easier. I'm asking you not to disappear when it isn't."
       Prefer: "I don't need you to fix it. Just don't walk away when things get hard."

3. MATCH THE ACTUAL CONVERSATIONAL SITUATION:
   - Casual conversation should feel relaxed, ordinary, and light—not heavy or portentous.
   - Arguments should have direct pushback, frustration, sharp reactions, interruptions, or unfinished thoughts rather than calm, polished debate speeches.
   - Personal or intimate conversations should feel human, close, and unpolished—not like rehearsed declarations.
   - Humor and teasing should land naturally without over-explaining the joke.

4. PRESERVE DISTINCT CHARACTER VOICES (DO NOT OVERCORRECT):
   - Keep each character's canon vocabulary, intelligence, education, background, humor, sarcasm, formality, and emotional boundaries intact. Do NOT flatten everyone into blunt, simplistic, or identical speakers.
   - Complex thoughts are welcome when expressed cleanly and naturally.
   - A sarcastic or teasing character stays dry and quick without reciting theatrical speeches.
   - An emotionally reserved or guarded character expresses care through restraint, deflection, brief practical remarks, or small actions—NOT cryptic riddles or philosophical lectures.

5. DO NOT IMITATE OVERWRITTEN PHRASING FROM EARLIER HISTORY TURNS:
   - Treat earlier conversation turns strictly as factual plot and relationship history. If older turns used overly literary, cryptic, or monologue-heavy phrasing, do NOT mimic that style—write all new dialogue following these natural conversational rules and any Active Player Direction.`;

/**
 * Shared expressive vocal delivery & inline vocal cues guidance used identically by both
 * Gemini (/api/story/generate in server.ts) and DeepSeek (src/services/aiOrchestrator.ts).
 */
export const EXPRESSIVE_VOICE_AND_VOCAL_CUES_RULES = `EXPRESSIVE VOICE DIRECTION — SEPARATE EMOTION, VOCAL DELIVERY, AND VOCAL EVENTS (STRICT):
Treat these three dimensions as strictly INDEPENDENT (never collapse them into one label, and never let emotion automatically force delivery):
1. EMOTION ("emotion" — what the SPEAKER personally feels right now):
   - Evaluate the ACTUAL SPEAKER's internal state from their full line, conversational intention, recent context, and character demeanor.
   - Use accurate, grounded labels: "serious", "concerned", "sympathetic", "relieved", "sincere", "vulnerable", "tender", "affectionate", "happy", "excited", "amused", "playful", "sarcastic", "disappointed", "sad", "exhausted", "angry", "frustrated", "irritated", "afraid", "nervous", "anxious", "shy", "embarrassed", "surprised", "curious", "skeptical", "confident", or "neutral".
   - CRITICAL SPEAKER ATTRIBUTION: Distinguish DESCRIBING ANOTHER PERSON'S EMOTION or DISCUSSING A SENSITIVE TOPIC from EXPRESSING THAT EMOTION YOURSELF. If a character calmly says "If you tell him, he'll be angry — at himself" or discusses a fight/conflict/blame, the speaker is "serious" or "concerned" (or "neutral"), NOT "angry"!
   - Do NOT classify serious, direct, confidential, or firm speech as "angry". Do NOT overcorrect by flattening genuinely restrained anger, sarcasm, or frustration into "neutral".
2. VOCAL DELIVERY ("vocalDelivery" — optional, HOW the speaker speaks, strictly independent of emotion):
   - Examples: "calm", "controlled", "measured", "conversational", "soft", "quiet", "whispering", "firm", "hesitant", "assertive", "excited", "shouting", "polite", "cheerful", "composed", "dry", "natural".
   - Emotion and vocal delivery can combine freely (e.g. emotion="angry" + vocalDelivery="calm" for restrained anger; emotion="sad" + vocalDelivery="cheerful" when masking sadness; emotion="afraid" + vocalDelivery="composed" when hiding fear; emotion="happy" + vocalDelivery="quiet"; emotion="serious" + vocalDelivery="conversational" or "calm, controlled"; emotion="frustrated" + vocalDelivery="polite"; emotion="excited" + vocalDelivery="shouting").
   - Never automatically force anger -> shouting, sadness -> crying, happiness -> excitement, seriousness -> stern, or shouting -> anger. When uncertain, prefer natural/calm speech.
3. VOCAL EVENTS (optional inline cues placed sparingly inside NPC "dialogue"/"text"):
   - Allowed cues ONLY when a specific vocal beat genuinely fits: [pause], [long pause], [sigh], [soft sigh], [laughs], [chuckles], [nervous laugh], [gasps], [breath], [panting], [whispers], [shouting], [hesitates], [voice trembling], [clears throat], [sobs].
   - Keep vocal events subtle and rare; NEVER place bracketed cues inside "narration", NEVER invent physical stage directions inside square brackets (like [walks to the window]), and NEVER insert vocal cues into player/protagonist dialogue.`;

/**
 * Shared narrative mode instructions used identically across Gemini and DeepSeek.
 * Keeps rich multi-beat novel pacing for narration and scene development while explicitly
 * preventing spoken dialogue from being bloated into speeches to fill length.
 */
export function buildSharedNarrativeStyleInstruction(narrativeMode?: NarrativeMode): string {
  if (narrativeMode === 'interactive_dialogue') {
    return `MODE: Interactive Dialogue
- Generate concise, reactive dialogue exchanges with natural back-and-forth pacing.
- Present prompt opportunities frequently to keep the player closely involved in the conversation.`;
  }

  if (narrativeMode === 'free_flow') {
    return `MODE: Free-flowing Roleplay
- Provide continuous, uninterrupted novel storytelling across natural scene beats.
- Do NOT generate forced choices; allow the scene to flow continuously until the player chooses to intervene. Return an empty choices list: [].`;
  }

  return `MODE: Novel-style Roleplay (DEFAULT)
- You are the narrative engine of an immersive, long-running interactive novel.
- Develop the scene's atmosphere, actions, and character interactions naturally across multiple beats where appropriate rather than rushing past important moments.
- Do NOT treat every single line of dialogue as the end of a turn; develop consequences, physical reactions, and character-to-character exchanges naturally.
- Allow characters to interact with one another independently of the player when appropriate.
- Preserve established character personalities, motivations, relationships, memories, and previous events.
- IMPORTANT PACE VS. DIALOGUE BALANCE: Let narration, body language, and back-and-forth exchanges carry the scene's depth—NEVER inflate a character's spoken dialogue into a long, formal, or theatrical speech just to add word count. Short, plainspoken lines belong in rich scenes whenever they fit the moment.

DECISION POINTS & CHOICES:
- Do NOT automatically generate choices after every single response.
- Only present choices when the scene reaches a meaningful decision point (e.g. a pivotal dilemma, a direct question asked of the player that requires a decision, or a major fork in the narrative).
- When a decision point is reached, generate 3 to 5 contextually relevant choices.
- If the scene is developing naturally or in ongoing dialogue without requiring a forced decision, return an empty choices list: [].`;
}

/**
 * Extracts active direction lines from a formatted AI Direction prompt section so both
 * Gemini (systemInstruction) and DeepSeek (systemPrompt) enforce Player Direction at the
 * highest system-prompt level instead of only burying it late in the user message.
 */
export function extractActiveAiDirectionLines(aiDirectionText?: string | null): {
  ongoing: string[];
  thisTurn: string[];
  unscoped: string[];
} {
  const ongoing: string[] = [];
  const thisTurn: string[] = [];
  const unscoped: string[] = [];

  if (!aiDirectionText || typeof aiDirectionText !== 'string') {
    return { ongoing, thisTurn, unscoped };
  }

  const trimmed = aiDirectionText.trim();
  if (!trimmed) {
    return { ongoing, thisTurn, unscoped };
  }

  const markerIdx = trimmed.indexOf('Active Player Direction:');
  const body =
    markerIdx >= 0 ? trimmed.slice(markerIdx + 'Active Player Direction:'.length).trim() : trimmed;

  let currentBucket: 'ongoing' | 'thisTurn' | 'unscoped' = 'unscoped';
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^Ongoing Direction\b/i.test(line)) {
      currentBucket = 'ongoing';
      continue;
    }
    if (/^This Turn Only Direction\b/i.test(line)) {
      currentBucket = 'thisTurn';
      continue;
    }
    if (/^===/i.test(line) || /^IMPORTANT HIERARCHY/i.test(line)) {
      continue;
    }
    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    const cleanItem = (bulletMatch ? bulletMatch[1] : line).trim();
    if (!cleanItem) continue;

    if (currentBucket === 'ongoing') {
      ongoing.push(cleanItem);
    } else if (currentBucket === 'thisTurn') {
      thisTurn.push(cleanItem);
    } else {
      unscoped.push(cleanItem);
    }
  }

  return { ongoing, thisTurn, unscoped };
}

/**
 * Formats a concise, high-authority system-prompt enforcement block for active Player AI Direction.
 * Returns an empty string when no direction is active.
 */
export function buildActiveAiDirectionSystemBlock(aiDirectionText?: string | null): string {
  const { ongoing, thisTurn, unscoped } = extractActiveAiDirectionLines(aiDirectionText);
  if (ongoing.length === 0 && thisTurn.length === 0 && unscoped.length === 0) {
    return '';
  }

  const lines: string[] = [
    'ACTIVE PLAYER AI DIRECTION (HIGH-PRIORITY FOR STYLE, DIALOGUE, TONE & PACING):',
    'The player has explicitly set the following out-of-character direction. Actively apply EVERY non-conflicting instruction below to THIS response (including Continue Scene beats) and let it override default stylistic habits or the tone/phrasing of older conversation turns. Never treat these lines as in-game speech or actions by the protagonist; only defer if a specific point directly contradicts Game Bible rules, Story Bible canon, or established character identity.',
  ];

  if (ongoing.length > 0) {
    lines.push('Ongoing Direction (Until Disabled):');
    for (const item of ongoing) {
      lines.push(`- ${item}`);
    }
  }
  if (thisTurn.length > 0) {
    lines.push('This Turn Only Direction:');
    for (const item of thisTurn) {
      lines.push(`- ${item}`);
    }
  }
  if (unscoped.length > 0) {
    lines.push('Player Direction:');
    for (const item of unscoped) {
      lines.push(`- ${item}`);
    }
  }

  return lines.join('\n').slice(0, 64_000);
}
