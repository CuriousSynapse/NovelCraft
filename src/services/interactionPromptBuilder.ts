import type { ActiveInteractionState, InteractionAsset } from '../types/vn.ts';

export interface SerializedPromptInteraction {
  id: string;
  name: string;
  type: InteractionAsset['type'];
  description: string;
  location?: string;
  participants: Array<{ id: string; name: string; isProtagonist: boolean }>;
  triggerTags: string[];
  isCurrentlyActive?: boolean;
}

export function buildInteractionPromptSection(params: {
  registeredInteractions: SerializedPromptInteraction[];
  activeInteraction?: ActiveInteractionState | null;
}): { rulesSection: string; contextSection: string; schemaField: string } {
  const { registeredInteractions, activeInteraction } = params;
  if (!registeredInteractions || registeredInteractions.length === 0) {
    return { rulesSection: '', contextSection: '', schemaField: '' };
  }

  const formattedList = registeredInteractions
    .map((inter) => {
      const typeLabel =
        inter.type === 'full_scene'
          ? 'Type B (full_scene: replaces ENTIRE scene composition & background)'
          : 'Type A (character_sprite: keeps background, replaces ONLY participating character sprites)';
      const participantStr = inter.participants
        .map((p) => `${p.name} [id=${p.id}${p.isProtagonist ? ', protagonist' : ''}]`)
        .join(' + ');
      const locationPart = inter.location ? ` | Location: "${inter.location}"` : '';
      const tagsPart =
        (inter.triggerTags?.length ?? 0) > 0 ? ` | Triggers: [${(inter.triggerTags || []).join(', ')}]` : '';
      const activePart = inter.isCurrentlyActive ? ' | CURRENTLY_ACTIVE' : '';
      return `- ID: "${inter.id}" | Name: "${inter.name}" | ${typeLabel} | Exact Participants (${inter.participants.length}): ${participantStr} | Depiction: ${inter.description || inter.name}${locationPart}${tagsPart}${activePart}`;
    })
    .join('\n');

  const activeBanner = activeInteraction
    ? `\nACTIVE INTERACTION RIGHT NOW: "${activeInteraction.interactionName}" (id="${activeInteraction.interactionId}", type="${activeInteraction.interactionType}"). Keep "action": "continue" ONLY while the exact same participants remain engaged in this interaction; set "action": "end" as soon as they stop, separate, stand up, leave, or a new participant joins and changes the interaction group.`
    : '\nACTIVE INTERACTION RIGHT NOW: none.';

  const contextSection = `REGISTERED INTERACTION ASSETS:\n${formattedList}${activeBanner}`;

  const rulesSection = `INTERACTION SCENE UNDERSTANDING & LIFECYCLE RULES:
- Understand the current scene HOLISTICALLY by weighing together: current narrative & dialogue, recent beats, active AI Direction (including persistent instructions), current location/setting, who is ACTUALLY participating in this scene right now, and the Registered Interaction Assets above.
- Do NOT wait for exact trigger-keyword phrasing: if the scene genuinely depicts the characters together in the setting or activity of a Registered Interaction Asset (e.g., AI Direction asks for "Me and Draco at the Black Lake" and the prose shows you and Draco walking, standing, or talking beside the water/shore), select that asset with "action": "start".
- DISTINGUISH PARTICIPANT ROLES CAREFULLY (CRITICAL):
  * "activeParticipantIds": ONLY characters physically present AND actively participating in THIS interaction right now (use exact stable character IDs from the directory/assets).
  * "mentionedOnlyCharacterIds": characters who are ONLY spoken about, recalled, or referenced in dialogue/narration (e.g., discussing an earlier conversation with Blaise while only you and Draco are actually present). NEVER select an interaction asset for a mentioned-only or absent character!
  * "observerCharacterIds": characters physically in the background who are NOT participating in this interaction (e.g., reading quietly across the room). Passive observers do NOT block a matching interaction.
- EXACT PARTICIPANT MATCH RULE: The set of active participants must equal the chosen asset's Exact Participants set. Never activate a 2-person asset if a 3rd/4th character actively participates; partial matches are insufficient.
- TIMING RULE (NO EARLY ACTIVATION): Use "action": "start" ONLY in the exact beat/segment where the interaction is ACTUALLY happening NOW — never when characters only plan, anticipate, invite, recall, or head toward it for later. If it begins on a later segment in "segments", set "startSegmentIndex" to that 0-based segment index.
- TYPE B (full_scene) STRICT SCENE-WIDE MATCHING RULE (CRITICAL):
  * A Type B ("full_scene") asset replaces the ENTIRE visual scene (background, furniture, lighting, postures, and all characters).
  * ONLY select or continue a Type B asset when ALL THREE genuinely match the CURRENT beat right now: (1) the authoritative physical location/setting (NOT a room they just left or only mentioned), (2) the exact active participating characters, AND (3) the visual situation/posture depicted by the asset (for example, NEVER select or keep a "sitting on a sofa in the common room" Type B asset when characters are walking through a passage/corridor, following each other out of a room, or standing/leaning against a stone wall).
  * Leaving a location or changing to an incompatible physical situation MUST immediately end any active Type B asset ("action": "end") so normal scene composition (background + individual character sprites) renders. Never keep a previous Type B asset as a fallback when no Type B asset fits.
- CONTINUE ("action": "continue"): When an interaction is ALREADY active and the exact same participants remain engaged in the SAME compatible physical location and visual situation across consecutive beats.
- END ("action": "end"): As soon as participants separate, stop interacting, stand up, leave the location, move to a different physical setting (e.g. room -> passage/corridor), or another character actively joins/changes the participant set.
- CONFIDENCE: Set "confidence" to "high" or "medium" when clearly established, or "low" (with "action": "none") if genuinely uncertain. Never invent interaction IDs.`;

  const schemaField = `  "interactionUpdate": {
    "action": "start" | "continue" | "end" | "none",
    "interactionId": "Optional exact registered interaction ID",
    "participantIds": ["Optional exact character IDs actively participating in this interaction"],
    "activeParticipantIds": ["Exact stable character IDs actively participating in the scene right now"],
    "mentionedOnlyCharacterIds": ["Exact stable character IDs ONLY mentioned/recalled/discussed but not participating"],
    "observerCharacterIds": ["Exact stable character IDs passively present in background without participating"],
    "sceneInterpretation": "One concise sentence describing what is physically happening in the current scene",
    "locationAssessment": "Current physical location/setting understood from narrative and context",
    "confidence": "high" | "medium" | "low",
    "startSegmentIndex": 0,
    "reason": "Brief factual justification for choosing or rejecting an interaction asset"
  },`;

  return { rulesSection, contextSection, schemaField };
}

export interface BuildInteractionRedetectPromptParams {
  registeredInteractions: SerializedPromptInteraction[];
  characters: Array<{ id: string; name: string; isProtagonist?: boolean; aliases?: string[] }>;
  currentLocationName?: string;
  currentBackgroundId?: string;
  currentNarration?: string;
  currentDialogue?: string;
  currentSpeaker?: string;
  playerAction?: string;
  stagedCharacterNames?: string[];
  recentBeats?: Array<{ speaker?: string; narration?: string; dialogue?: string; locationName?: string }>;
  aiDirectionText?: string;
  activeInteraction?: ActiveInteractionState | null;
}

/**
 * Builds a dedicated, side-effect-free scene-understanding prompt for "Detect again".
 * Used by both Gemini and DeepSeek on POST /api/story/detect-interaction without advancing the story.
 */
export function buildInteractionRedetectPrompt(params: BuildInteractionRedetectPromptParams): {
  systemInstruction: string;
  userPrompt: string;
} {
  const {
    registeredInteractions,
    characters,
    currentLocationName,
    currentBackgroundId,
    currentNarration,
    currentDialogue,
    currentSpeaker,
    playerAction,
    stagedCharacterNames = [],
    recentBeats = [],
    aiDirectionText = '',
    activeInteraction,
  } = params;

  const { contextSection } = buildInteractionPromptSection({
    registeredInteractions,
    activeInteraction,
  });

  const charDir = characters
    .map((c) => {
      const aliasPart = c.aliases && c.aliases.length > 0 ? ` (aliases: ${c.aliases.join(', ')})` : '';
      return `- ${c.name} [id=${c.id}${c.isProtagonist ? ', protagonist' : ''}]${aliasPart}`;
    })
    .join('\n');

  const recentText =
    recentBeats.length > 0
      ? recentBeats
          .map((b, idx) => {
            const parts = [
              b.locationName ? `[${b.locationName}]` : '',
              b.narration ? b.narration : '',
              b.dialogue ? `${b.speaker ? `${b.speaker}: ` : ''}"${b.dialogue}"` : '',
            ].filter(Boolean);
            return `${idx + 1}. ${parts.join(' ')}`;
          })
          .join('\n')
      : '(none)';

  const systemInstruction = `You are NovelCraft's Scene Understanding & Interaction Asset Evaluator.
Your ONLY task is to analyze the CURRENT story scene and decide whether one of the Registered Interaction Assets accurately matches what is physically happening RIGHT NOW.
Do NOT write story prose or advance the plot. Return ONLY valid JSON matching the exact schema below.

CRITICAL RULES:
1. Evaluate the scene holistically using: current beat prose/dialogue, recent beats, active AI Direction (including persistent instructions), current location, physically staged characters, and the Registered Interaction Asset catalog.
2. Recognize natural wording and paraphrases (for example, "Me and Draco at the Black Lake" in AI Direction + narrative showing them walking/standing/talking beside the water or shore matches a Draco + Protagonist Black Lake asset even without repeating the exact words "Black Lake").
3. Distinguish ACTIVE PARTICIPANTS vs MENTIONED-ONLY CHARACTERS vs PASSIVE OBSERVERS:
   - A character who is ONLY talked about, remembered, or referenced (e.g., discussing an earlier conversation with Blaise while only Protagonist and Draco are actually present) MUST be placed in "mentionedOnlyCharacterIds" and MUST NEVER cause their interaction asset to be selected.
   - Passive background witnesses MUST be placed in "observerCharacterIds" and do NOT block an interaction among the active participants.
4. Only select an asset with "action": "start" (or "continue" if already active) when the interaction is genuinely occurring NOW (not planned for later, hypothetical, or purely recalled) and the active participants match the asset's exact participant set.
5. TYPE B ("full_scene") STRICTNESS: A Type B asset replaces the ENTIRE scene (background + furniture + character postures). NEVER select or continue a Type B asset if the current authoritative physical location does not match the asset's setting (e.g. characters are in a passage/corridor after leaving a room), or if the visual situation/posture contradicts what is physically happening now (e.g. asset shows sitting on a sofa in a common room while the beat shows walking through a passage or leaning against a stone wall). Do NOT use a previously active Type B asset as a fallback.
6. If no registered asset accurately fits or you are genuinely unsure, return "action": "none" with "confidence": "low" or "medium" and explain why.

REQUIRED JSON OUTPUT SCHEMA:
{
  "action": "start" | "continue" | "end" | "none",
  "interactionId": "exact registered interaction ID or empty string",
  "participantIds": ["exact stable character IDs actively participating right now"],
  "activeParticipantIds": ["exact stable character IDs actively participating right now"],
  "mentionedOnlyCharacterIds": ["exact stable character IDs only mentioned/recalled/discussed"],
  "observerCharacterIds": ["exact stable character IDs passively observing in background"],
  "sceneInterpretation": "Concise 1-sentence summary of who is physically here and what is happening now",
  "locationAssessment": "Current physical location/setting",
  "confidence": "high" | "medium" | "low",
  "reason": "Clear factual explanation for the selection or why no asset matches"
}`;

  const userPrompt = `CURRENT SCENE CONTEXT:
- Location: ${currentLocationName || '(unspecified)'}${currentBackgroundId ? ` [backgroundId=${currentBackgroundId}]` : ''}
- Physically staged characters on screen: ${stagedCharacterNames.length > 0 ? stagedCharacterNames.join(', ') : '(unspecified)'}
- Active AI Direction (persistent + turn): ${aiDirectionText.trim() || '(none)'}
- Recent preceding beats:
${recentText}
- Current player action: ${playerAction?.trim() || '(none)'}
- Current narration: ${currentNarration?.trim() || '(none)'}
- Current dialogue: ${currentDialogue?.trim() ? `${currentSpeaker ? `${currentSpeaker}: ` : ''}"${currentDialogue.trim()}"` : '(none)'}

CHARACTER DIRECTORY:
${charDir || '(none)'}

${contextSection}

Evaluate the current scene and return ONLY the JSON object.`;

  return { systemInstruction, userPrompt };
}
