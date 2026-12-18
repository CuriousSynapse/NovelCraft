import {
  ActiveInteractionState,
  BookRecord,
  CharacterAsset,
  InteractionAsset,
  InteractionCandidateDiagnostic,
  InteractionPreviousSceneSnapshot,
  LightingMood,
  PlayerCharacterProfile,
  SceneCharacterPlacement,
  SceneConfig,
  StoryBeatSegment,
  StoryTurn,
  TurnInteractionDecisionRecord,
  TurnInteractionProposal,
} from '../types/vn';
import { normalizeAssetSlug, normalizeComparisonKey, resolveCharacterAsset } from './assetMatcher';
import {
  filterInteractionsForBook,
  isProtagonistParticipantRef,
  PROTAGONIST_PARTICIPANT_ID,
} from './interactionAssetService';
import { identifyProtagonistCharacter } from './storyStageDirector';
import {
  buildInteractionPromptSection,
  buildInteractionRedetectPrompt,
  type BuildInteractionRedetectPromptParams,
  type SerializedPromptInteraction,
} from './interactionPromptBuilder';

export {
  buildInteractionPromptSection,
  buildInteractionRedetectPrompt,
  type BuildInteractionRedetectPromptParams,
  type SerializedPromptInteraction,
};

export interface ParticipantRegistryValidationResult {
  ok: boolean;
  reason?: string;
  canonicalKeys: string[];
  includesProtagonist: boolean;
}

export type InteractionActionConceptId =
  | 'conversation'
  | 'hug_embrace'
  | 'hand_holding'
  | 'sitting_together'
  | 'cuddle_lean'
  | 'dance'
  | 'kiss'
  | 'study_read'
  | 'stargaze_relax'
  | 'spar_playfight';

export interface InteractionTimingValidationResult {
  ok: boolean;
  reason?: string;
  activeSentences: string[];
  score: number;
  matchedTriggers: string[];
  hasEnactmentCue: boolean;
  detectedConcepts: InteractionActionConceptId[];
  matchedConcepts: InteractionActionConceptId[];
  evidence: string[];
  locationMatchOk?: boolean;
}

export interface BeatParticipantExtractionResult {
  activeParticipantKeys: Set<string>;
  passiveBackgroundKeys: Set<string>;
  mentionedOnlyKeys: Set<string>;
  absentKeys: Set<string>;
  unregisteredSpeakers: string[];
  hasAmbiguousGroupOrParticipant: boolean;
  ambiguityReason?: string;
}

export interface ParticipantMatchValidationResult {
  ok: boolean;
  reason?: string;
  matchedKeys: string[];
  missingKeys: string[];
  extraKeys: string[];
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'with',
  'for',
  'are',
  'was',
  'were',
  'been',
  'being',
  'have',
  'has',
  'had',
  'into',
  'onto',
  'from',
  'that',
  'this',
  'these',
  'those',
  'their',
  'them',
  'they',
  'you',
  'your',
  'yours',
  'character',
  'characters',
  'protagonist',
  'player',
  'scene',
  'interaction',
  'sprite',
  'while',
  'each',
  'other',
  'some',
  'time',
  'spend',
  'starts',
  'start',
  'begin',
  'begins',
]);

const RECALL_OR_HYPOTHETICAL_CLAUSE_RE =
  /\b(remember(?:s|ed|ing)?|recalled?|reminisc(?:e|ed|ing)|memory\s+of|flashback|yesterday|last\s+(?:night|week|time|year)|earlier\s+that|used\s+to|talked\s+about|spoke\s+of|mentioned|imagines?|imagined|dreamed?\s+of|if\s+(?:he|she|they|we|you|i)\s+(?:ever|were\s+to)|almost\s+(?:hugged|held|touched|sat|kissed|talked|spoke)|nearly\s+(?:hugged|held|touched|sat|kissed|talked)|never\s+(?:hugged|held|touched|sat|talked|spoke)|didn['’]?t\s+(?:hug|hold|touch|sit|dance|kiss|talk|speak)|haven['’]?t\s+(?:talked|spoken|hugged|met)|refused\s+to|avoided\s+(?:touching|holding|hugging|talking)|resist(?:s|ed|ing)?\s+the\s+urge)\b/i;

const MENTIONED_TOPIC_PREFIX_RE =
  /\b(?:about|regarding|concerning|over|mention(?:s|ed|ing)?|bring(?:s|ing)?\s+up|brought\s+up|ask(?:s|ed|ing)?\s+(?:you|me|him|her)?\s*about|tell(?:s|ing)?\s+(?:you|me|him|her|[A-Z][a-z]+)?\s*about|told\s+(?:you|me|him|her|[A-Z][a-z]+)?\s*about|explain(?:s|ed|ing)?\s+(?:what\s+happened\s+)?(?:about|with)|speak(?:s|ing)?\s+of|spoke\s+of|reminds?\s+(?:you|me|him|her)?\s*of|think(?:s|ing)?\s+about|thought\s+about|wonder(?:s|ed|ing)?\s+about|recalling|recalled|remembering|remembered|after\s+(?:talking|speaking|chatting|meeting|arguing)\s+with|before\s+(?:talking|speaking|chatting|meeting)\s+with|when\s+(?:you|i|we)\s+(?:talked|spoke|chatted|met|argued)\s+with|from\s+(?:your|my|our|the|that)\s+(?:earlier|previous|last|recent)?\s*(?:conversation|chat|talk|discussion|meeting|argument|encounter)\s+with)\b/i;

const SCENE_TOGETHERNESS_CUE_RE =
  /\b(?:walk(?:s|ed|ing)?\s+(?:together|beside|along|by|near|with)|stroll(?:s|ed|ing)?\s*(?:together|beside|along|by|near|with)?|stand(?:s|ing)?\s+(?:together|beside|near|by|close|side\s+by\s+side)|stood\s+(?:together|beside|near|by|close|side\s+by\s+side)|linger(?:s|ed|ing)?\s*(?:together|beside|by|near)?|sit(?:s|ting)?\s+(?:together|beside|near|by|close|side\s+by\s+side|along)|sat\s+(?:together|beside|near|by|close|side\s+by\s+side|along)|pause(?:s|d)?\s+(?:beside|by|near|together)|step(?:s|ped)?\s+(?:beside|alongside|closer\s+to)|fall(?:s|ing)?\s+into\s+step|fell\s+into\s+step|watch(?:es|ed|ing)?\s+the\s+(?:water|lake|ripples|surface|shore|sunset|sky|view)|skip(?:s|ped|ping)?\s+stones|gaze(?:s|d|ing)?\s+(?:out\s+)?(?:over|across)\s+the\s+(?:water|lake)|side\s+by\s+side|together\s+(?:at|by|near|beside|along|in))\b/i;

const LOCATION_SYNONYM_GROUPS: string[][] = [
  ['black lake', 'lake', 'lakeside', 'shore', 'shoreline', 'water', 'waters edge', 'waterfront', 'bank', 'banks', 'edge of the lake', 'edge of the water'],
  ['slytherin common room', 'gryffindor common room', 'ravenclaw common room', 'hufflepuff common room', 'common room', 'emerald hearth', 'hearth', 'fireplace', 'dungeon lounge', 'common lounge'],
  ['great hall', 'dining hall', 'house table', 'long tables'],
  ['library', 'bookshelves', 'study table', 'reading table', 'stacks'],
  ['courtyard', 'stone courtyard', 'quad', 'grounds', 'hogwarts grounds'],
  ['corridor', 'hallway', 'passage', 'passageway', 'stone passage', 'stone corridor', 'dungeon corridor', 'dungeon passage', 'staircase', 'stairwell', 'landing'],
  ['carriage', 'compartment', 'train', 'hogwarts express'],
  ['astronomy tower', 'tower', 'balcony', 'battlements', 'rooftop'],
  ['greenhouse', 'herbology', 'conservatory'],
  ['dormitory', 'dorm', 'bedroom', 'bedchamber'],
  ['classroom', 'potions classroom', 'potions dungeon', 'office'],
];

const FUTURE_OR_PLANNED_CLAUSE_RE =
  /\b(?:will|shall|['’]ll|going\s+to|gonna|about\s+to|plan(?:s|ned|ning)?\s+to|intend(?:s|ed|ing)?\s+to|mean(?:s|t)?\s+to|hop(?:e|es|ed|ing)\s+to|wish(?:es|ed)?\s+(?:they|he|she|we|you|i)|want(?:s|ed|ing)?\s+to|need(?:s|ed|ing)?\s+to|promi(?:s|se|sed|sing)\s+to|agree(?:s|d)?\s+to|offered?\s+to|suggest(?:s|ed|ing)?|propos(?:e|es|ed|ing)|invit(?:e|es|ed|ing)\s+\w+(?:\s+\w+){0,2}\s+to|ask(?:s|ed|ing)?\s+\w+(?:\s+\w+){0,2}\s+to|arrang(?:e|es|ed|ing)\s+to|decid(?:e|es|ed|ing)\s+to|wait(?:s|ed|ing)?\s+(?:to|for|until)|look(?:s|ed|ing)?\s+forward\s+to|anticipat(?:e|es|ed|ing)|expect(?:s|ed|ing)\s+to|prepar(?:e|es|ed|ing)\s+to|ready\s+to|should\s+(?:probably\s+)?(?:hug|hold|sit|dance|lie|talk|chat|speak|meet|discuss|study)|could\s+(?:hug|hold|sit|dance|lie|talk|chat|speak)|would\s+(?:hug|hold|sit|dance|lie|talk|chat|speak)|might\s+(?:hug|hold|sit|dance|lie|talk|chat|speak)|on\s+(?:his|her|their|your|my)\s+way\s+to|head(?:s|ed|ing)?\s+(?:to|toward|towards|for)|later\s+(?:on|today|tonight|that|when)|soon\b)\b/i;

const TIME_TRANSITION_LATER_PREFIX_RE =
  /(?:\b(?:seconds?|moments?|minutes?|hours?|days?|weeks?|while|little\s+while|short\s+time)\s+|^later(?:\s+that\s+(?:morning|afternoon|evening|night|day))?\s*,)/i;

const DEFERRED_TIME_ADVERB_RE =
  /\b(?:later|tonight|tomorrow|next\s+(?:time|week|day|morning|afternoon|evening)|after\s+(?:class|classes|dinner|lunch|breakfast|transfiguration|potions|charms|herbology|curfew|practice|the\s+match)|before\s+long)\b/i;

const TOPIC_INTRO_RE =
  /\b(?:about|regarding|concerning|over|discussing|mentioning)\s+[^.;,]{0,40}$/i;

const PHYSICAL_INTERACTION_VERB_RE =
  /\b(hug(?:s|ged|ging)?|embrac(?:e|es|ed|ing)|arms?\s+around|hold(?:s|ing)?\s+(?:hands|his\s+hand|her\s+hand|your\s+hand|my\s+hand|each\s+other['’]?s\s+hands)|held\s+(?:hands|his\s+hand|her\s+hand|your\s+hand|my\s+hand)|interlac(?:e|es|ed|ing)\s+(?:fingers|hands)|fingers?\s+intertwined|clasped\s+hands|danc(?:e|es|ed|ing)|waltz(?:es|ed|ing)?|sway(?:s|ed|ing)?\s+(?:together|in\s+(?:his|her|your|my)\s+arms)|sparring|play(?:ful(?:ly)?)?\s+fight(?:s|ing)?|tussl(?:e|es|ed|ing)|snowball\s+fight|cuddling|snuggl(?:e|es|ed|ing)|nestl(?:e|es|ed|ing)|lean(?:s|ed|ing)?\s+(?:against\s+(?:him|her|you|me|them|each\s+other|(?:his|her|your|my|their)\s+(?:shoulder|chest|arm|side|back))|into\s+(?:him|her|you|me|them|each\s+other|(?:his|her|your|my|their)\s+(?:embrace|arms|chest|shoulder|side|touch|warmth))|head\s+on)|head\s+on\s+(?:his|her|your|my)\s+shoulder|sitting\s+(?:together|side\s+by\s+side|close|beside|next\s+to)|sat\s+(?:together|down\s+beside|beside|next\s+to|side\s+by\s+side)|sit(?:s|ting)?\s+(?:together|side\s+by\s+side|beside|next\s+to)|lying\s+(?:together|on\s+the\s+grass|side\s+by\s+side)|lay\s+(?:down|back|together)|stargazing|watch(?:es|ed|ing)?\s+the\s+stars|reading\s+together|shared\s+(?:book|sofa|couch|carriage|bench|blanket)|kiss(?:es|ed|ing)?|pulled\s+(?:you|me|him|her)\s+close)\b/i;

const CONVERSATIONAL_INTERACTION_VERB_RE =
  /\b(talk(?:s|ed|ing)?|chat(?:s|ted|ting)?|convers(?:e|es|ed|ing)|deep\s+in\s+(?:conversation|talk)|speak(?:s|ing)?\s+(?:with|to|quietly|softly|together|in\s+low)|spoke\s+(?:with|to|quietly|softly|together|in\s+low)|discuss(?:es|ed|ing)?|whisper(?:s|ed|ing)?\s+(?:with|to|together)|gossip(?:s|ed|ing)?|banter(?:s|ed|ing)?|confer(?:s|red|ring)?|huddle(?:s|d|ing)?\s+(?:together|close|around)|debating|catch(?:es|ing)?\s+up|caught\s+up|(?:struck|strike|strikes|started|starts|starting|began|begins|beginning|had|have|having|shared|shares|sharing)\s+(?:up\s+)?(?:a\s+)?(?:conversation|talk|chat)|exchang(?:e|es|ed|ing)\s+(?:quiet\s+)?words|studying\s+together|replied|answered|asked\s+(?:you|me|him|her))\b/i;

const CONVERSATIONAL_ASSET_KEYWORD_RE =
  /\b(talk(?:s|ed|ing)?|chat(?:s|ted|ting)?|convers(?:e|es|ed|ing|ation)|discuss(?:es|ed|ing|ion)?|speak(?:s|ing)?|spoke|whisper(?:s|ed|ing)?|gossip(?:s|ed|ing)?|banter(?:s|ed|ing)?|huddle(?:s|d|ing)?|study(?:ing)?|meeting|tea)\b/i;

const END_INTERACTION_GENERAL_RE =
  /\b(pull(?:s|ed|ing)?\s+away|pulled\s+back|step(?:s|ped|ping)?\s+(?:back|away|apart)|let(?:s|ting)?\s+go(?:\s+of)?|let\s+(?:his|her|your|my)\s+hand\s+go|releas(?:e|es|ed|ing)\s+(?:you|me|him|her|each\s+other|(?:his|her|your|my)\s+(?:hand|hands|arm|waist|shoulder))|break(?:s|ing)?\s+(?:the\s+)?(?:hug|embrace|kiss|contact)|broke\s+apart|part(?:s|ed|ing)?\s+(?:apart|ways)|move(?:s|d|ing)?\s+apart|draw(?:s|ing)?\s+back|drew\s+back|unclasp(?:s|ed|ing)?|untangl(?:e|es|ed|ing)\s+(?:their|your|our)\s+hands|stops?\s+(?:hugging|holding\s+hands|dancing|fighting|cuddling|talking|chatting)|stopped\s+(?:hugging|holding\s+hands|dancing|fighting|cuddling|talking|chatting)|finish(?:es|ed|ing)?\s+(?:hugging|holding\s+hands|dancing|fighting|cuddling|talking|chatting|speaking)|said\s+goodbye|says\s+goodbye|walk(?:s|ed|ing)?\s+away|turned?\s+away\s+and\s+(?:left|walked)|leav(?:e|es|ing)\s+the\s+(?:common\s+)?room|left\s+the\s+(?:common\s+)?room|conversation\s+(?:ends|ended|fades|trailed\s+off)|falls?\s+silent|fell\s+silent)\b/i;

const END_FULL_SCENE_EXTRA_RE =
  /\b(stand(?:s|ing)?\s+up|stood\s+up|get(?:s|ting)?\s+up|got\s+up|rise(?:s|ing)?\s+to\s+(?:your|my|his|her|their)\s+feet|rose\s+(?:to|from)|climb(?:s|ed|ing)?\s+(?:out|off)|step(?:s|ped|ping)?\s+out\s+(?:of|into)|leav(?:e|es|ing)\s+the\s+(?:lake|shore|water|grass|meadow|carriage|compartment|sofa|couch|bench|room|common\s+room|hall|library|dormitory|dorm|office|classroom|chamber|courtyard)|left\s+the\s+(?:lake|shore|grass|carriage|sofa|couch|bench|room|common\s+room|hall|library|dormitory|dorm|office|classroom|chamber|courtyard)|exit(?:s|ed|ing)?\s+the\s+(?:room|common\s+room|hall|library|dormitory|dorm|office|classroom|chamber)|walk(?:s|ed|ing)?\s+(?:out\s+of|through\s+(?:a|the)\s+(?:[\w]+\s+){0,2}(?:passage|passageway|corridor|hallway)|down\s+(?:a|the)\s+(?:[\w]+\s+){0,2}(?:passage|passageway|corridor|hallway))|follow(?:s|ed|ing)?\s+(?:her|him|you|me|them)\s+(?:out|into\s+(?:a|the)\s+(?:passage|corridor|hallway)|down\s+(?:a|the)\s+(?:passage|corridor|hallway))|head(?:s|ed|ing)?\s+back\s+(?:inside|to|toward)|walk(?:s|ed|ing)?\s+back\s+(?:to|toward|inside)|returns?\s+to\s+(?:the\s+)?(?:castle|hall|corridor|passage|dorm|room))\b/i;

const EXPLICIT_CONTINUING_POSE_RE =
  /\b(still\s+(?:hugging|holding\s+hands|sitting\s+together|lying\s+together|talking|chatting|in\s+(?:his|her|your|my)\s+arms|on\s+the\s+sofa|by\s+the\s+lake|in\s+the\s+carriage)|remains?\s+(?:in\s+(?:his|her|your|my)\s+arms|seated\s+beside|holding\s+hands)|without\s+letting\s+go|tightens?\s+(?:the|his|her)\s+(?:hug|hold|grip)|stays?\s+(?:close|nestled|beside))\b/i;

const PASSIVE_OBSERVER_VERB_RE =
  /\b(?:watch(?:es|ed|ing)?|observ(?:e|es|ed|ing)|read(?:s|ing)?|stud(?:y|ies|ied|ying)\s+(?:alone|quietly|silently|notes|textbook|book)|buried\s+in|sleep(?:s|ing)?|doz(?:e|es|ed|ing)|ignor(?:e|es|ed|ing)|stay(?:s|ed|ing)?\s+(?:quiet|silent|back|away|out\s+of|across)|sit(?:s|ting)?\s+(?:alone|quietly|silently|across|far)|sat\s+(?:alone|quietly|silently|across|far)|stand(?:s|ing)?\s+(?:alone|quietly|silently|across|far|nearby|by\s+the\s+(?:far\s+)?window|in\s+the\s+(?:far\s+)?(?:corner|background))|stood\s+(?:alone|quietly|silently|across|far|nearby|by\s+the\s+(?:far\s+)?window|in\s+the\s+(?:far\s+)?(?:corner|background))|wait(?:s|ed|ing)?\s+(?:alone|quietly|silently|nearby|across)|kept?\s+to\s+(?:himself|herself|themselves)|paid?\s+no\s+(?:mind|attention)|paying\s+no\s+(?:mind|attention)|minding\s+(?:his|her|their)\s+own\s+business)\b/i;

const PASSIVE_LOCATION_ANCHOR_RE =
  /\b(?:across\s+the\s+(?:room|hall|common\s+room|library|yard|table)|in\s+the\s+(?:far\s+)?(?:corner|background|distance)|by\s+the\s+(?:far\s+)?window|at\s+(?:another|a\s+far|the\s+far|the\s+other)\s+table|nearby|from\s+afar|silently\s+(?:watches|watching|reads|reading))\b/i;

const ACTIVE_JOINING_OR_INTERACTING_RE =
  /\b(?:joins?|joined|joining|lean(?:s|ed|ing)?\s+(?:in|over|closer|forward)|chim(?:e|es|ed|ing)\s+in|interject(?:s|ed|ing)?|interrupt(?:s|ed|ing)?|steps?\s+(?:forward|over)|walk(?:s|ed|ing)?\s+over|pulls?\s+up\s+a\s+chair|turns?\s+to\s+(?:you|me|him|her|them)|talks?|talking|talked|chats?|chatting|chatted|convers(?:e|es|ed|ing)|speaks?|speaking|spoke|discusses?|discussing|discussed|whispers?|whispering|hugs?|hugging|hugged|embrac(?:e|es|ed|ing)|danc(?:e|es|ed|ing)|waltz(?:es|ed|ing)?|cuddling|snuggling|kiss(?:es|ed|ing)?|replied|answered|asks?|asked)\b/i;

const EXPLICIT_PROTAGONIST_ABSENT_RE =
  /\b((?:you|i)\s+(?:aren['’]?t|am\s+not|are\s+not|wasn['’]?t|weren['’]?t)\s+there|(?:you|i)\s+stayed\s+behind|(?:you|i)\s+left\s+earlier|watching\s+from\s+(?:afar|across\s+the\s+room)|without\s+(?:you|me))\b/i;

const STABLE_PROTAGONIST_TOKENS = new Set([
  'protagonist',
  'player',
  'mc',
  'player_character',
]);

const INTERACTION_ACTION_CONCEPTS: Array<{
  id: InteractionActionConceptId;
  label: string;
  re: RegExp;
}> = [
  {
    id: 'conversation',
    label: 'talking / conversation',
    re: /\b(?:talk(?:s|ed|ing)?|chat(?:s|ted|ting)?|convers(?:e|es|ed|ing|ation)|speak(?:s|ing)?|spoke|discuss(?:es|ed|ing|ion)?|whisper(?:s|ed|ing)?|gossip(?:s|ed|ing)?|banter(?:s|ed|ing)?|confer(?:s|red|ring)?|catch(?:es|ing)?\s+up|caught\s+up|huddle(?:s|d|ing)?|debating|(?:struck|strike|strikes|started|starts|starting|began|begins|beginning|had|have|having|shared|shares|sharing)\s+(?:up\s+)?(?:a\s+)?(?:conversation|talk|chat)|deep\s+in\s+(?:conversation|talk)|exchang(?:e|es|ed|ing)\s+(?:quiet\s+)?words)\b/i,
  },
  {
    id: 'hug_embrace',
    label: 'hugging / embrace',
    re: /\b(?:hug(?:s|ged|ging)?|embrac(?:e|es|ed|ing)|arms?\s+around|pull(?:s|ed|ing)?\s+(?:you|me|him|her|each\s+other)\s+(?:close|into\s+(?:his|her|your|my)\s+arms)|wrap(?:s|ped|ping)?\s+(?:his|her|your|my)\s+arms)\b/i,
  },
  {
    id: 'hand_holding',
    label: 'holding hands',
    re: /\b(?:hold(?:s|ing)?\s+(?:hands|his\s+hand|her\s+hand|your\s+hand|my\s+hand|each\s+other['’]?s\s+hands)|held\s+(?:hands|his\s+hand|her\s+hand|your\s+hand|my\s+hand)|interlac(?:e|es|ed|ing)\s+(?:fingers|hands)|fingers?\s+intertwined|clasped\s+hands|took\s+(?:his|her|your|my)\s+hand)\b/i,
  },
  {
    id: 'sitting_together',
    label: 'sitting together',
    re: /\b(?:sit(?:s|ting)?\s+(?:together|side\s+by\s+side|close|beside|next\s+to|across|on\s+the\s+(?:sofa|couch|bench)|by\s+the\s+(?:fire|hearth|lake))|sat\s+(?:together|down\s+beside|beside|next\s+to|side\s+by\s+side|on\s+the\s+(?:sofa|couch|bench))|side\s+by\s+side)\b/i,
  },
  {
    id: 'cuddle_lean',
    label: 'cuddling / leaning close',
    re: /\b(?:cuddl(?:e|es|ed|ing)|snuggl(?:e|es|ed|ing)|nestl(?:e|es|ed|ing)|lean(?:s|ed|ing)?\s+(?:against\s+(?:him|her|you|me|them|each\s+other|(?:his|her|your|my|their)\s+(?:shoulder|chest|arm|side|back))|into\s+(?:him|her|you|me|them|each\s+other|(?:his|her|your|my|their)\s+(?:embrace|arms|chest|shoulder|side|touch|warmth))|head\s+on)|head\s+on\s+(?:his|her|your|my)\s+shoulder)\b/i,
  },
  {
    id: 'dance',
    label: 'dancing',
    re: /\b(?:danc(?:e|es|ed|ing)|waltz(?:es|ed|ing)?|sway(?:s|ed|ing)?\s+(?:together|in\s+(?:his|her|your|my)\s+arms))\b/i,
  },
  {
    id: 'kiss',
    label: 'kissing',
    re: /\b(?:kiss(?:es|ed|ing)?)\b/i,
  },
  {
    id: 'study_read',
    label: 'studying / reading together',
    re: /\b(?:study(?:ing)?\s+together|studied\s+together|reading\s+together|shared\s+(?:book|notes)|por(?:e|es|ed|ing)\s+over)\b/i,
  },
  {
    id: 'stargaze_relax',
    label: 'stargazing / relaxing together',
    re: /\b(?:stargaz(?:e|es|ed|ing)|watch(?:es|ed|ing)?\s+the\s+stars|lying\s+(?:together|on\s+the\s+grass|side\s+by\s+side)|lay\s+(?:down|back|together))\b/i,
  },
  {
    id: 'spar_playfight',
    label: 'sparring / play-fighting',
    re: /\b(?:spar(?:s|red|ring)?|duel(?:s|led|ling)?|play(?:ful(?:ly)?)?\s+fight(?:s|ing)?|tussl(?:e|es|ed|ing)|snowball\s+fight)\b/i,
  },
];

const IRREGULAR_STEMS: Record<string, string> = {
  sat: 'sit',
  sitting: 'sit',
  sits: 'sit',
  spoke: 'speak',
  spoken: 'speak',
  speaking: 'speak',
  speaks: 'speak',
  held: 'hold',
  holding: 'hold',
  holds: 'hold',
  conversation: 'converse',
  conversations: 'converse',
  conversing: 'converse',
  conversed: 'converse',
  converses: 'converse',
  discussion: 'discuss',
  discussions: 'discuss',
  discussing: 'discuss',
  discussed: 'discuss',
  discusses: 'discuss',
  chatting: 'chat',
  chatted: 'chat',
  chats: 'chat',
  talking: 'talk',
  talked: 'talk',
  talks: 'talk',
  hugging: 'hug',
  hugged: 'hug',
  hugs: 'hug',
  cuddling: 'cuddle',
  cuddled: 'cuddle',
  dancing: 'dance',
  danced: 'dance',
  studying: 'study',
  studied: 'study',
  studies: 'study',
};

function stemToken(raw: string): string {
  const lower = (raw || '').toLowerCase().trim();
  if (!lower) return '';
  if (IRREGULAR_STEMS[lower]) return IRREGULAR_STEMS[lower];
  if (lower.length > 5 && lower.endsWith('ing')) {
    let base = lower.slice(0, -3);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      base = base.slice(0, -1);
    }
    return base;
  }
  if (lower.length > 4 && lower.endsWith('ed')) {
    let base = lower.slice(0, -2);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      base = base.slice(0, -1);
    }
    return base;
  }
  if (lower.length > 4 && lower.endsWith('es')) {
    return lower.slice(0, -2);
  }
  if (lower.length > 3 && lower.endsWith('s') && !lower.endsWith('ss')) {
    return lower.slice(0, -1);
  }
  return lower;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeBeatProseForAnalysis(text: string): string {
  return (text || '')
    .replace(/[()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentences(text: string): string[] {
  return normalizeBeatProseForAnalysis(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitClauses(sentence: string): string[] {
  return (sentence || '')
    .split(/\s*;\s*|\s*,\s+(?=(?:while|whereas|though|although|but|yet|and\s+then|until|unless|as\s+(?:soon|they|he|she|you|i))\b)|\s+(?=while\b)/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

function stripQuotedDialogue(text: string): string {
  return (text || '').replace(/["“][^"”\n]{1,600}["”]/g, ' ');
}

function extractDescriptiveTokens(text: string): string[] {
  return normalizeComparisonKey(text)
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !STOP_WORDS.has(tok));
}

function extractStemmedTokenSet(text: string): Set<string> {
  const out = new Set<string>();
  for (const tok of extractDescriptiveTokens(text)) {
    out.add(tok);
    const stem = stemToken(tok);
    if (stem.length >= 3) out.add(stem);
  }
  return out;
}

function detectActionConceptsInText(text: string): InteractionActionConceptId[] {
  const normalized = normalizeBeatProseForAnalysis(text);
  if (!normalized) return [];
  const found: InteractionActionConceptId[] = [];
  for (const concept of INTERACTION_ACTION_CONCEPTS) {
    if (concept.re.test(normalized)) {
      found.push(concept.id);
    }
  }
  return found;
}

function formatDetectedActionLabels(concepts: InteractionActionConceptId[]): string {
  if (concepts.length === 0) return 'none';
  return concepts
    .map((c) => INTERACTION_ACTION_CONCEPTS.find((item) => item.id === c)?.label || c)
    .join(', ');
}

function isConversationalAsset(interaction: InteractionAsset): boolean {
  const combined = `${interaction.name} ${interaction.description} ${(interaction.triggerTags || []).join(' ')}`;
  return CONVERSATIONAL_ASSET_KEYWORD_RE.test(combined);
}

function isClauseDeferredOrFuture(clause: string): boolean {
  if (RECALL_OR_HYPOTHETICAL_CLAUSE_RE.test(clause)) return true;
  if (FUTURE_OR_PLANNED_CLAUSE_RE.test(clause)) return true;
  const deferRegex = new RegExp(DEFERRED_TIME_ADVERB_RE.source, 'ig');
  for (const deferMatch of clause.matchAll(deferRegex)) {
    if (deferMatch.index === undefined) continue;
    const matchedWord = deferMatch[0].toLowerCase();
    const before = clause.slice(0, deferMatch.index);
    const upToEnd = clause.slice(0, deferMatch.index + deferMatch[0].length + 4);
    // Allow present narrative time-advance phrases ("Minutes later, ...", "Later that evening, ...")
    if (matchedWord === 'later' && TIME_TRANSITION_LATER_PREFIX_RE.test(upToEnd)) {
      continue;
    }
    // Allow present conversation whose TOPIC is future ("talking about tomorrow's exam")
    if (!TOPIC_INTRO_RE.test(before)) {
      return true;
    }
  }
  return false;
}

function isPassiveBackgroundClause(clause: string): boolean {
  const trimmed = clause.trim();
  if (!trimmed) return false;
  const hasMutualOrTogetherCue =
    /\b(?:together|side\s+by\s+side|each\s+other|with\s+(?:you|me|him|her)|beside\s+(?:you|me|him|her)|next\s+to\s+(?:you|me|him|her))\b/i.test(
      trimmed
    );
  const startsWithBackgroundFraming =
    /^(?:while|as|meanwhile|across\s+the|in\s+the\s+(?:corner|background|distance)|at\s+(?:another|a\s+far|the\s+far)\s+table|nearby|by\s+the\s+(?:far\s+)?window)\b/i.test(
      trimmed
    );
  const hasPassiveVerb = PASSIVE_OBSERVER_VERB_RE.test(trimmed);
  const hasLocationAnchor = PASSIVE_LOCATION_ANCHOR_RE.test(trimmed);
  const hasActiveJoining = ACTIVE_JOINING_OR_INTERACTING_RE.test(trimmed);

  if (hasMutualOrTogetherCue && !/\b(?:alone|paying\s+no\s+(?:mind|attention)|kept\s+to)\b/i.test(trimmed)) {
    return false;
  }
  if (hasPassiveVerb && !hasActiveJoining) {
    return true;
  }
  if (startsWithBackgroundFraming && (hasPassiveVerb || hasLocationAnchor) && !hasActiveJoining) {
    return true;
  }
  return false;
}

function isProtagonistCanonicalToken(
  pid: string,
  protagonistChar: CharacterAsset | null
): boolean {
  const trimmed = (pid || '').trim();
  if (!trimmed) return false;
  const normSlug = normalizeAssetSlug(trimmed);
  if (STABLE_PROTAGONIST_TOKENS.has(normSlug)) return true;
  if (protagonistChar && protagonistChar.id === trimmed) return true;
  return false;
}

function resolveStableNpcId(
  pid: string,
  allCharacters: CharacterAsset[]
): CharacterAsset | undefined {
  const trimmed = (pid || '').trim();
  if (!trimmed) return undefined;
  // Require stable character ID — reject display names with whitespace or fuzzy aliases
  const exact = allCharacters.find((c) => c.id === trimmed);
  if (exact) return exact;
  if (/\s/.test(trimmed)) return undefined;
  const normSlug = normalizeAssetSlug(trimmed);
  if (!normSlug) return undefined;
  return allCharacters.find((c) => normalizeAssetSlug(c.id) === normSlug);
}

/**
 * Resolves a character reference emitted by an AI model (Gemini or DeepSeek) into a stable character key.
 * Accepts stable IDs, protagonist tokens/real name, and unambiguous registered display names/aliases
 * so valid AI scene proposals never fail solely because the model returned "Draco Malfoy" or "Fiona Lorenz".
 */
function resolveCharacterRefFromAi(
  rawRef: string,
  allCharacters: CharacterAsset[],
  protagonistChar: CharacterAsset | null,
  playerProfile?: PlayerCharacterProfile | null
): { key: string; isProtagonist: boolean } | null {
  const trimmed = (rawRef || '').trim();
  if (!trimmed) return null;
  const protCanonicalKey = protagonistChar?.id || PROTAGONIST_PARTICIPANT_ID;
  if (
    isProtagonistCanonicalToken(trimmed, protagonistChar) ||
    isProtagonistParticipantRef(trimmed, protagonistChar, playerProfile)
  ) {
    return { key: protCanonicalKey, isProtagonist: true };
  }
  const byId = resolveStableNpcId(trimmed, allCharacters);
  if (byId) {
    return {
      key: byId.id,
      isProtagonist: Boolean(protagonistChar && byId.id === protagonistChar.id),
    };
  }
  const byName = resolveCharacterAsset(trimmed, trimmed, allCharacters);
  if (byName) {
    return {
      key: byName.id,
      isProtagonist: Boolean(protagonistChar && byName.id === protagonistChar.id),
    };
  }
  return null;
}

function getLocationSynonymTerms(locationText: string): string[] {
  const norm = normalizeComparisonKey(locationText || '');
  if (!norm) return [];
  const expanded = new Set<string>([norm]);
  for (const group of LOCATION_SYNONYM_GROUPS) {
    if (group.some((term) => norm.includes(term) || term.includes(norm))) {
      for (const term of group) {
        expanded.add(term);
      }
    }
  }
  return Array.from(expanded);
}

function stripMentionedOnlyCharacterPhrases(
  text: string,
  names: string[]
): { cleanedText: string; hadMentionOnlyRef: boolean } {
  if (!text.trim() || names.length === 0) {
    return { cleanedText: text, hadMentionOnlyRef: false };
  }
  let cleaned = text;
  let hadMentionOnlyRef = false;

  for (const nm of names) {
    const esc = escapeRegex(nm);
    const patterns = [
      // "(about/regarding/your/the) earlier/previous/last conversation/chat/talk/meeting with/between ... Blaise"
      new RegExp(
        `\\b(?:(?:about|regarding|concerning|over|from|of|recall(?:s|ed|ing)?|remember(?:s|ed|ing)?|recollect(?:s|ed|ing)?|recount(?:s|ed|ing)?|think(?:s|ing)?\\s+back\\s+to|thought\\s+back\\s+to)\\s+)?(?:your|my|our|the|that|an?|his|her)?\\s*(?:earlier|previous|last|recent|past|old|brief|quiet|private)?\\s*(?:conversation|chat|talk|discussion|meeting|argument|encounter|moment|exchange|words)\\s+(?:with|between\\s+(?:you|me|us|him|her|[A-Z][a-z]+)\\s+and)\\s+${esc}\\b`,
        'gi'
      ),
      // "mention/bring up/ask about/tell X about/explain about/speak of/recall/remember/thinking about ... Blaise"
      new RegExp(
        `\\b(?:mention(?:s|ed|ing)?|bring(?:s|ing)?\\s+up|brought\\s+up|recall(?:s|ed|ing)?|remember(?:s|ed|ing)?|recollect(?:s|ed|ing)?|recount(?:s|ed|ing)?|think(?:s|ing)?\\s+back\\s+to|thought\\s+back\\s+to|ask(?:s|ed|ing)?\\s+(?:you|me|him|her)?\\s*about|tell(?:s|ing)?\\s+(?:you|me|him|her|[A-Z][a-z]+)?\\s*about|told\\s+(?:you|me|him|her|[A-Z][a-z]+)?\\s*about|explain(?:s|ed|ing)?\\s+(?:what\\s+happened\\s+)?(?:about|with)|speak(?:s|ing)?\\s+of|spoke\\s+of|reminds?\\s+(?:you|me|him|her)?\\s*of|think(?:s|ing)?\\s+about|thought\\s+about|wonder(?:s|ed|ing)?\\s+about|after\\s+(?:talking|speaking|chatting|meeting|arguing)\\s+with|before\\s+(?:talking|speaking|chatting|meeting)\\s+with|when\\s+(?:you|i|we)\\s+(?:talked|spoke|chatted|met|argued)\\s+with)\\s+(?:[^.;,]{0,42}\\b)?${esc}\\b`,
        'gi'
      ),
      // "what Blaise said/told/asked/meant" or "Blaise had told/said/asked"
      new RegExp(
        `\\b(?:what|something|anything|everything)\\s+${esc}\\s+(?:had\\s+)?(?:said|told|asked|mentioned|meant|wanted)\\b`,
        'gi'
      ),
      new RegExp(
        `\\b${esc}\\s+(?:had\\s+(?:said|told|asked|mentioned|warned|written|promised)|used\\s+to)\\b`,
        'gi'
      ),
      // Direct "about Blaise" / "regarding Blaise" / "concerning Blaise"
      new RegExp(`\\b(?:about|regarding|concerning)\\s+${esc}\\b`, 'gi'),
    ];

    for (const re of patterns) {
      if (re.test(cleaned)) {
        hadMentionOnlyRef = true;
        cleaned = cleaned.replace(re, ' ');
      }
    }
  }

  return { cleanedText: cleaned.replace(/\s+/g, ' ').trim(), hadMentionOnlyRef };
}

/**
 * Validates that an InteractionAsset has an unambiguous, complete set of 2+ stable participant IDs.
 * Rejects display-name-only entries, unresolvable/missing IDs, pronouns, or duplicate canonical entries.
 */
export function validateAssetParticipantRegistry(params: {
  interaction: InteractionAsset;
  allCharacters: CharacterAsset[];
  protagonistChar: CharacterAsset | null;
}): ParticipantRegistryValidationResult {
  const { interaction, allCharacters, protagonistChar } = params;
  const rawList = Array.isArray(interaction.participantIds) ? interaction.participantIds : [];
  if (rawList.length < 2) {
    return {
      ok: false,
      reason: `Interaction "${interaction.name}" has an incomplete participant list (requires at least 2 stable character IDs).`,
      canonicalKeys: [],
      includesProtagonist: false,
    };
  }

  const canonicalKeys: string[] = [];
  const seenKeys = new Set<string>();
  let includesProtagonist = false;
  const protCanonicalKey = protagonistChar?.id || PROTAGONIST_PARTICIPANT_ID;

  for (const rawPid of rawList) {
    if (typeof rawPid !== 'string' || !rawPid.trim()) {
      return {
        ok: false,
        reason: `Interaction "${interaction.name}" contains an empty or invalid participant ID.`,
        canonicalKeys: [],
        includesProtagonist: false,
      };
    }

    const trimmed = rawPid.trim();
    if (isProtagonistCanonicalToken(trimmed, protagonistChar)) {
      if (seenKeys.has(protCanonicalKey)) {
        return {
          ok: false,
          reason: `Interaction "${interaction.name}" lists duplicate protagonist participant entries.`,
          canonicalKeys: [],
          includesProtagonist: false,
        };
      }
      seenKeys.add(protCanonicalKey);
      canonicalKeys.push(protCanonicalKey);
      includesProtagonist = true;
      continue;
    }

    const matchedChar = resolveStableNpcId(trimmed, allCharacters);
    if (!matchedChar) {
      return {
        ok: false,
        reason: `Participant reference "${trimmed}" on interaction "${interaction.name}" is ambiguous or not a valid character ID.`,
        canonicalKeys: [],
        includesProtagonist: false,
      };
    }

    if (seenKeys.has(matchedChar.id)) {
      return {
        ok: false,
        reason: `Interaction "${interaction.name}" contains duplicate participant ID "${matchedChar.id}".`,
        canonicalKeys: [],
        includesProtagonist: false,
      };
    }

    seenKeys.add(matchedChar.id);
    canonicalKeys.push(matchedChar.id);
  }

  if (canonicalKeys.length < 2) {
    return {
      ok: false,
      reason: `Interaction "${interaction.name}" has fewer than 2 distinct valid participants.`,
      canonicalKeys: [],
      includesProtagonist: false,
    };
  }

  return {
    ok: true,
    canonicalKeys,
    includesProtagonist,
  };
}

function resolveCanonicalKeyForSpeaker(
  speaker: string | undefined,
  characterId: string | undefined,
  allCharacters: CharacterAsset[],
  protagonistChar: CharacterAsset | null,
  playerProfile?: PlayerCharacterProfile | null
): { key: string | null; isUnregistered: boolean; rawLabel?: string } {
  const spkClean = (speaker || '').trim();
  const idClean = (characterId || '').trim();
  if (!spkClean && !idClean) return { key: null, isUnregistered: false };
  if (spkClean.toLowerCase() === 'narrator' || idClean.toLowerCase() === 'narrator') {
    return { key: null, isUnregistered: false };
  }

  const protCanonicalKey = protagonistChar?.id || PROTAGONIST_PARTICIPANT_ID;
  if (
    (idClean && isProtagonistParticipantRef(idClean, protagonistChar, playerProfile)) ||
    (spkClean && isProtagonistParticipantRef(spkClean, protagonistChar, playerProfile))
  ) {
    return { key: protCanonicalKey, isUnregistered: false };
  }

  const matched =
    (idClean ? resolveStableNpcId(idClean, allCharacters) : undefined) ||
    resolveCharacterAsset(idClean || spkClean, spkClean || idClean, allCharacters);
  if (matched) {
    return { key: matched.id, isUnregistered: false };
  }

  const slug = normalizeAssetSlug(idClean || spkClean);
  if (!slug) return { key: null, isUnregistered: false };
  return {
    key: `unregistered:${slug}`,
    isUnregistered: true,
    rawLabel: spkClean || idClean,
  };
}

function getCharacterSearchNames(char: CharacterAsset): string[] {
  const names = new Set<string>();
  if (char.name && char.name.trim().length >= 2) {
    names.add(char.name.trim());
    const first = char.name.trim().split(/\s+/)[0];
    if (first && first.length >= 3) names.add(first);
  }
  for (const alias of char.aliases || []) {
    if (alias && alias.trim().length >= 2) names.add(alias.trim());
  }
  return Array.from(names);
}

function textMentionsCharacterActively(text: string, names: string[]): boolean {
  if (!text.trim() || names.length === 0) return false;
  // Remove possessive-only occurrences like "Pansy's scarf" so inanimate objects don't trigger participation
  const withoutPossessives = text.replace(/\b([A-Z][a-zA-Z-]+)['’]s\b/g, ' ');
  return names.some((nm) => new RegExp(`\\b${escapeRegex(nm)}\\b`, 'i').test(withoutPossessives));
}

function textShowsCharacterAbsent(text: string, names: string[]): boolean {
  if (!text.trim() || names.length === 0) return false;
  return names.some((nm) =>
    new RegExp(
      `\\b${escapeRegex(nm)}\\b[^.]{0,45}\\b(?:left\\s+the|walked\\s+out|departed|already\\s+gone|wasn['’]?t\\s+(?:there|here)|is\\s+not\\s+here|isn['’]?t\\s+here|not\\s+here|not\\s+present|absent|nowhere\\s+(?:to\\s+be\\s+seen|in\\s+sight))\\b`,
      'i'
    ).test(text)
  );
}

/**
 * Extracts who is actively participating in THIS specific interaction beat vs. passive background witnesses
 * vs. characters who are merely mentioned in conversation, recall, or narrative topics.
 * Does NOT blindly treat scene-wide `resolvedTurnCharacters` as automatic interaction participants,
 * but DOES use physical scene presence to guard against mentioned-only false positives and resolve pronouns.
 */
export function extractInteractionParticipantsForBeat(params: {
  allCharacters: CharacterAsset[];
  protagonistChar: CharacterAsset | null;
  playerProfile?: PlayerCharacterProfile | null;
  playerAction?: string;
  narration?: string;
  dialogue?: string;
  speaker?: string;
  speakerCharacterId?: string;
  aiProposedParticipantIds?: string[];
  aiMentionedOnlyCharacterIds?: string[];
  aiObserverCharacterIds?: string[];
  resolvedTurnCharacters?: SceneCharacterPlacement[];
  aiDirectionText?: string;
  recentContextText?: string;
  isContinuingBeat?: boolean;
}): BeatParticipantExtractionResult {
  const {
    allCharacters,
    protagonistChar,
    playerProfile,
    playerAction = '',
    narration = '',
    dialogue = '',
    speaker,
    speakerCharacterId,
    aiProposedParticipantIds,
    aiMentionedOnlyCharacterIds,
    aiObserverCharacterIds,
    resolvedTurnCharacters,
    aiDirectionText = '',
    recentContextText = '',
    isContinuingBeat = false,
  } = params;

  const activeParticipantKeys = new Set<string>();
  const passiveBackgroundKeys = new Set<string>();
  const mentionedOnlyKeys = new Set<string>();
  const absentKeys = new Set<string>();
  const unregisteredSpeakers: string[] = [];
  let hasAmbiguousGroupOrParticipant = false;
  let ambiguityReason: string | undefined;

  const protCanonicalKey = protagonistChar?.id || PROTAGONIST_PARTICIPANT_ID;
  const combinedText = [playerAction, narration, dialogue].filter(Boolean).join(' ');

  // Track physically staged NPC keys from resolvedTurnCharacters when provided
  const stagedNpcKeys = new Set<string>();
  let hasExplicitStagedRoster = false;
  if (Array.isArray(resolvedTurnCharacters) && resolvedTurnCharacters.length > 0) {
    hasExplicitStagedRoster = true;
    for (const pl of resolvedTurnCharacters) {
      if (
        isProtagonistParticipantRef(pl.characterId, protagonistChar, playerProfile) ||
        isProtagonistParticipantRef(pl.characterName || '', protagonistChar, playerProfile)
      ) {
        continue;
      }
      const matched = resolveCharacterAsset(pl.characterId, pl.characterName || pl.characterId, allCharacters);
      if (matched && (!protagonistChar || matched.id !== protagonistChar.id)) {
        stagedNpcKeys.add(matched.id);
      }
    }
  }

  // 1. Classify non-quoted prose sentences & clauses into active interaction clauses vs passive background clauses
  const nonQuotedNarration = stripQuotedDialogue(narration);
  const nonQuotedAction = stripQuotedDialogue(playerAction);

  const activeClauses: string[] = [];
  const passiveClauses: string[] = [];

  for (const sent of splitSentences(nonQuotedNarration)) {
    for (const clause of splitClauses(sent)) {
      if (isClauseDeferredOrFuture(clause)) continue;
      if (isPassiveBackgroundClause(clause)) {
        passiveClauses.push(clause);
      } else {
        activeClauses.push(clause);
      }
    }
  }

  for (const sent of splitSentences(nonQuotedAction)) {
    for (const clause of splitClauses(sent)) {
      if (isClauseDeferredOrFuture(clause)) continue;
      if (isPassiveBackgroundClause(clause)) {
        passiveClauses.push(clause);
      } else {
        activeClauses.push(clause);
      }
    }
  }

  const activeProseText = activeClauses.join(' ');
  const passiveProseText = passiveClauses.join(' ');

  // 2. Process AI-identified observers and mentioned-only characters first
  const aiExplicitMentionedKeys = new Set<string>();
  const aiExplicitObserverKeys = new Set<string>();

  if (Array.isArray(aiMentionedOnlyCharacterIds)) {
    for (const rawId of aiMentionedOnlyCharacterIds) {
      const resolved = resolveCharacterRefFromAi(rawId, allCharacters, protagonistChar, playerProfile);
      if (resolved && !resolved.isProtagonist) {
        aiExplicitMentionedKeys.add(resolved.key);
        mentionedOnlyKeys.add(resolved.key);
      }
    }
  }

  if (Array.isArray(aiObserverCharacterIds)) {
    for (const rawId of aiObserverCharacterIds) {
      const resolved = resolveCharacterRefFromAi(rawId, allCharacters, protagonistChar, playerProfile);
      if (resolved && !resolved.isProtagonist) {
        aiExplicitObserverKeys.add(resolved.key);
        passiveBackgroundKeys.add(resolved.key);
      }
    }
  }

  // 3. Identify absent / passive background / mentioned-only characters from prose & dialogue
  if (EXPLICIT_PROTAGONIST_ABSENT_RE.test(combinedText)) {
    absentKeys.add(protCanonicalKey);
  }
  const perCharCleanedActiveText = new Map<string, { cleanedText: string; hadMentionOnlyRef: boolean }>();

  for (const ch of allCharacters) {
    if (protagonistChar && ch.id === protagonistChar.id) continue;
    const names = getCharacterSearchNames(ch);
    if (textShowsCharacterAbsent(combinedText, names)) {
      absentKeys.add(ch.id);
    }

    const stripped = stripMentionedOnlyCharacterPhrases(activeProseText, names);
    perCharCleanedActiveText.set(ch.id, stripped);
    const activeOutsideMention = textMentionsCharacterActively(stripped.cleanedText, names);
    const mentionedInDialogue = textMentionsCharacterActively(dialogue, names);
    const mentionedInPassive = textMentionsCharacterActively(passiveProseText, names);

    if (
      (stripped.hadMentionOnlyRef || mentionedInDialogue || aiExplicitMentionedKeys.has(ch.id)) &&
      !activeOutsideMention
    ) {
      mentionedOnlyKeys.add(ch.id);
    }

    if (mentionedInPassive && !activeOutsideMention) {
      passiveBackgroundKeys.add(ch.id);
    }
  }

  // 4. Spoken dialogue speaker in this beat is an active participant
  let activeSpeakerKey: string | null = null;
  const hasDialogueLine = Boolean(dialogue && dialogue.trim().length > 0);
  if (hasDialogueLine && (speaker || speakerCharacterId)) {
    const resolvedSpk = resolveCanonicalKeyForSpeaker(
      speaker,
      speakerCharacterId,
      allCharacters,
      protagonistChar,
      playerProfile
    );
    if (resolvedSpk.key) {
      activeSpeakerKey = resolvedSpk.key;
      if (resolvedSpk.isUnregistered) {
        unregisteredSpeakers.push(resolvedSpk.rawLabel || resolvedSpk.key);
        activeParticipantKeys.add(resolvedSpk.key);
      } else if (!absentKeys.has(resolvedSpk.key)) {
        activeParticipantKeys.add(resolvedSpk.key);
        passiveBackgroundKeys.delete(resolvedSpk.key);
        mentionedOnlyKeys.delete(resolvedSpk.key);
      }
    }
  }

  // 5. Protagonist active participation check (supports 1st-person i/me/my/we AND 2nd-person you/your)
  if (!absentKeys.has(protCanonicalKey)) {
    const protNames = protagonistChar
      ? getCharacterSearchNames(protagonistChar)
      : playerProfile?.name
      ? [playerProfile.name, playerProfile.name.split(/\s+/)[0]].filter((v) => v.length >= 2)
      : [];
    const pronounInActiveProse =
      /\b(?:i|me|my|myself|mine|you|your|yours|yourself|we|us|our|ours|ourselves)\b/i.test(
        activeProseText
      );
    const protNamedActive = textMentionsCharacterActively(activeProseText, protNames);
    const playerActionInvolvesSelf = Boolean(
      playerAction.trim() &&
        !/\b(?:watch(?:es|ed|ing)?\s+from\s+afar|stay(?:s|ed)?\s+back)\b/i.test(playerAction) &&
        /\b(?:i|me|my|myself|we|us|hug|embrace|sit|hold|talk|talking|chat|chatting|speak|speaking|discuss|dance|join|step|lean|cuddle|study|walk|stroll|stand|go\s+to|meet)\b/i.test(
          normalizeBeatProseForAnalysis(playerAction)
        )
    );
    const continuesWithPronoun =
      isContinuingBeat &&
      /\b(?:each\s+other|together|holding\s+(?:you|me)|still\s+(?:hugging|holding|sitting|talking|chatting|walking|standing))\b/i.test(
        activeProseText
      );
    const spokenDirectToPlayer =
      hasDialogueLine &&
      activeSpeakerKey !== protCanonicalKey &&
      /\b(?:you|your|yours|we|us|our)\b/i.test(dialogue);
    const aiDirectionInvolvesPlayer = Boolean(
      aiDirectionText.trim() &&
        (/\b(?:i|me|my|we|us|protagonist|player)\b/i.test(aiDirectionText) ||
          textMentionsCharacterActively(aiDirectionText, protNames))
    );

    if (
      activeParticipantKeys.has(protCanonicalKey) ||
      pronounInActiveProse ||
      protNamedActive ||
      playerActionInvolvesSelf ||
      continuesWithPronoun ||
      spokenDirectToPlayer ||
      (aiDirectionInvolvesPlayer && (activeProseText.length > 0 || hasDialogueLine))
    ) {
      activeParticipantKeys.add(protCanonicalKey);
    }
  }

  // 6. NPC active participation in active clauses (excludes passive background clauses AND mentioned-only phrases!)
  for (const ch of allCharacters) {
    if (protagonistChar && ch.id === protagonistChar.id) continue;
    if (absentKeys.has(ch.id)) continue;
    if (aiExplicitMentionedKeys.has(ch.id) && activeSpeakerKey !== ch.id) continue;
    if (aiExplicitObserverKeys.has(ch.id) && activeSpeakerKey !== ch.id) continue;

    const names = getCharacterSearchNames(ch);
    const stripped = perCharCleanedActiveText.get(ch.id) || {
      cleanedText: activeProseText,
      hadMentionOnlyRef: false,
    };

    const appearsActivelyInCleanProse = textMentionsCharacterActively(stripped.cleanedText, names);
    if (!appearsActivelyInCleanProse) continue;

    // Guard against false positives for characters NOT physically staged in the scene:
    // If an explicit staged cast exists and this NPC is NOT staged and NOT speaking,
    // and they appeared in a mention/topic phrase or alongside MENTIONED_TOPIC_PREFIX_RE,
    // treat them as mentioned-only instead of physically active.
    const isStagedOrSpeaking =
      !hasExplicitStagedRoster || stagedNpcKeys.has(ch.id) || activeSpeakerKey === ch.id;
    if (
      !isStagedOrSpeaking &&
      (stripped.hadMentionOnlyRef || MENTIONED_TOPIC_PREFIX_RE.test(activeProseText))
    ) {
      mentionedOnlyKeys.add(ch.id);
      continue;
    }

    activeParticipantKeys.add(ch.id);
    passiveBackgroundKeys.delete(ch.id);
    mentionedOnlyKeys.delete(ch.id);
  }

  // 7. Single-partner pronoun & contextual continuity resolution:
  // If protagonist is active, NO NPC was explicitly named in non-mention prose yet,
  // and exactly ONE NPC is physically staged in `resolvedTurnCharacters` (e.g. only Draco is present
  // while prose says "He asks about your earlier conversation with Blaise"), resolve that staged NPC!
  const activeNpcCountBeforeAi = Array.from(activeParticipantKeys).filter(
    (k) => k !== protCanonicalKey
  ).length;
  if (
    activeNpcCountBeforeAi === 0 &&
    activeParticipantKeys.has(protCanonicalKey) &&
    stagedNpcKeys.size === 1
  ) {
    const soleStagedNpcId = Array.from(stagedNpcKeys)[0];
    const hasPartnerPronounOrTogetherCue =
      /\b(?:he|him|his|she|her|hers|together|beside|side\s+by\s+side|each\s+other|we|us|our)\b/i.test(
        activeProseText
      ) ||
      Boolean(
        aiDirectionText &&
          (() => {
            const stagedChar = allCharacters.find((c) => c.id === soleStagedNpcId);
            return stagedChar ? textMentionsCharacterActively(aiDirectionText, getCharacterSearchNames(stagedChar)) : false;
          })()
      ) ||
      Boolean(
        recentContextText &&
          (() => {
            const stagedChar = allCharacters.find((c) => c.id === soleStagedNpcId);
            return stagedChar ? textMentionsCharacterActively(recentContextText, getCharacterSearchNames(stagedChar)) : false;
          })()
      );
    if (
      hasPartnerPronounOrTogetherCue &&
      !absentKeys.has(soleStagedNpcId) &&
      !passiveBackgroundKeys.has(soleStagedNpcId) &&
      !aiExplicitMentionedKeys.has(soleStagedNpcId)
    ) {
      activeParticipantKeys.add(soleStagedNpcId);
      mentionedOnlyKeys.delete(soleStagedNpcId);
    }
  }

  // 8. Validate AI-proposed participantIds (accepts stable IDs AND unambiguous registered character names/aliases)
  if (Array.isArray(aiProposedParticipantIds) && aiProposedParticipantIds.length > 0) {
    for (const rawPid of aiProposedParticipantIds) {
      if (typeof rawPid !== 'string' || !rawPid.trim()) {
        hasAmbiguousGroupOrParticipant = true;
        ambiguityReason = 'AI reported an empty/invalid participant ID.';
        continue;
      }
      const trimmed = rawPid.trim();
      const resolved = resolveCharacterRefFromAi(
        trimmed,
        allCharacters,
        protagonistChar,
        playerProfile
      );
      if (!resolved) {
        hasAmbiguousGroupOrParticipant = true;
        ambiguityReason = `AI reported unknown or unregistered participant "${trimmed}".`;
        continue;
      }
      if (absentKeys.has(resolved.key)) continue;
      // Never let an AI hallucination promote a character who is ONLY mentioned in a topic/recall phrase
      // AND absent from the staged scene roster into an active participant!
      const isStagedOrSpeaking =
        resolved.isProtagonist ||
        !hasExplicitStagedRoster ||
        stagedNpcKeys.has(resolved.key) ||
        activeSpeakerKey === resolved.key;
      if (!resolved.isProtagonist && mentionedOnlyKeys.has(resolved.key) && !isStagedOrSpeaking) {
        continue;
      }
      if (!resolved.isProtagonist && aiExplicitObserverKeys.has(resolved.key)) {
        continue;
      }
      activeParticipantKeys.add(resolved.key);
      passiveBackgroundKeys.delete(resolved.key);
      mentionedOnlyKeys.delete(resolved.key);
    }
  }

  // 9. Check for group size ambiguity cues ("all three", "three of them", "all four", "everyone")
  const activeCountWithoutUnregistered = activeParticipantKeys.size;
  if (
    /\b(?:all\s+four|four\s+of\s+(?:them|us|you)|quartet)\b/i.test(activeProseText) &&
    activeCountWithoutUnregistered < 4
  ) {
    hasAmbiguousGroupOrParticipant = true;
    ambiguityReason = 'Prose describes a 4-person interaction that exceeds resolved named participants.';
  } else if (
    /\b(?:all\s+three|three\s+of\s+(?:them|us|you)|trio)\b/i.test(activeProseText) &&
    activeCountWithoutUnregistered < 3
  ) {
    hasAmbiguousGroupOrParticipant = true;
    ambiguityReason = 'Prose describes a 3-person interaction that exceeds resolved named participants.';
  }

  return {
    activeParticipantKeys,
    passiveBackgroundKeys,
    mentionedOnlyKeys,
    absentKeys,
    unregisteredSpeakers,
    hasAmbiguousGroupOrParticipant,
    ambiguityReason,
  };
}

/**
 * Validates exact participant set equality between the interaction asset and the beat's active participants.
 * Partial matches are rejected, extra 3rd/4th active participants are rejected, and passive observers are excluded.
 */
export function validateInteractionParticipants(params: {
  interaction: InteractionAsset;
  allCharacters: CharacterAsset[];
  protagonistChar: CharacterAsset | null;
  playerProfile?: PlayerCharacterProfile | null;
  extractedParticipants: BeatParticipantExtractionResult;
  isContinuingBeat?: boolean;
}): ParticipantMatchValidationResult {
  const {
    interaction,
    allCharacters,
    protagonistChar,
    extractedParticipants,
    isContinuingBeat = false,
  } = params;

  const registryCheck = validateAssetParticipantRegistry({
    interaction,
    allCharacters,
    protagonistChar,
  });
  if (!registryCheck.ok) {
    return {
      ok: false,
      reason: registryCheck.reason,
      matchedKeys: [],
      missingKeys: [],
      extraKeys: [],
    };
  }

  if (extractedParticipants.hasAmbiguousGroupOrParticipant) {
    return {
      ok: false,
      reason:
        extractedParticipants.ambiguityReason ||
        'Participants in this interaction beat are ambiguous.',
      matchedKeys: [],
      missingKeys: [],
      extraKeys: [],
    };
  }

  const assetSet = new Set(registryCheck.canonicalKeys);
  const actualSet = extractedParticipants.activeParticipantKeys;

  // Anyone explicitly absent or left cannot participate
  for (const reqKey of registryCheck.canonicalKeys) {
    if (extractedParticipants.absentKeys.has(reqKey)) {
      return {
        ok: false,
        reason: `Required participant "${reqKey}" left or is absent from the beat.`,
        matchedKeys: [],
        missingKeys: [reqKey],
        extraKeys: [],
      };
    }
  }

  // Extra active participant check (applies both on START and CONTINUE!)
  // If a 3rd or 4th person actively participates in this interaction, a 2-person asset MUST NOT match.
  const extraKeys: string[] = [];
  for (const actualKey of actualSet) {
    if (!assetSet.has(actualKey)) {
      extraKeys.push(actualKey);
    }
  }
  if (extraKeys.length > 0) {
    const extraNames = extraKeys.map((k) => {
      if (k.startsWith('unregistered:')) return k.slice('unregistered:'.length);
      return allCharacters.find((c) => c.id === k)?.name || k;
    });
    return {
      ok: false,
      reason: `Participant set mismatch for "${interaction.name}": ${extraNames.join(', ')} also actively participated in this interaction (expected exact ${assetSet.size}-participant set).`,
      matchedKeys: registryCheck.canonicalKeys.filter((k) => actualSet.has(k)),
      missingKeys: registryCheck.canonicalKeys.filter((k) => !actualSet.has(k)),
      extraKeys,
    };
  }

  // For START: require EVERY listed asset participant to be actively participating (exact set equality!)
  if (!isContinuingBeat) {
    const missingKeys = registryCheck.canonicalKeys.filter((k) => !actualSet.has(k));
    if (missingKeys.length > 0) {
      const missingNames = missingKeys.map((k) => {
        if (k === PROTAGONIST_PARTICIPANT_ID || k === protagonistChar?.id) {
          return protagonistChar?.name || 'Protagonist';
        }
        return allCharacters.find((c) => c.id === k)?.name || k;
      });
      return {
        ok: false,
        reason: `Partial match rejected for "${interaction.name}": ${missingNames.join(', ')} is not actively participating in this beat.`,
        matchedKeys: registryCheck.canonicalKeys.filter((k) => actualSet.has(k)),
        missingKeys,
        extraKeys: [],
      };
    }
  }

  return {
    ok: true,
    matchedKeys: registryCheck.canonicalKeys,
    missingKeys: [],
    extraKeys: [],
  };
}

const GENERIC_SCENE_LOCATION_KEYS = new Set([
  '',
  'default',
  'none',
  'unknown',
  'runtime scene',
  'current story scene',
]);

const BROAD_OUTDOOR_LOCATION_RE =
  /\b(?:grounds|hogwarts grounds|outdoors|outside|exterior|castle grounds|estate|path)\b/i;

const DEPARTED_LOCATION_PHRASE_RE =
  /\b(?:after\s+(?:she|he|you|i|they|[A-Z][a-z]+)\s+(?:leav(?:e|es|ing)|left|exit(?:s|ed|ing)?|walk(?:s|ed|ing)?\s+out\s+of|step(?:s|ped|ping)?\s+out\s+of|depart(?:s|ed|ing)?)|(?:leav(?:e|es|ing)|left|exit(?:s|ed|ing)?|walk(?:s|ed|ing)?\s+(?:out\s+of|away\s+from)|step(?:s|ped|ping)?\s+out\s+of|depart(?:s|ed|ing)?(?:\s+from)?))\s+(?:the\s+|that\s+|this\s+)?[a-z0-9'’\-]+(?:\s+[a-z0-9'’\-]+){0,3}/gi;

const TYPE_B_SEATED_FURNITURE_ASSET_RE =
  /\b(?:sit(?:s|ting)?|seated|sat|sofa|couch|settee|armchair|loveseat|bed|mattress|reclin(?:e|es|ed|ing)|lying\s+on|loung(?:e|es|ed|ing)|curled\s+up\s+on|at\s+(?:a|the)\s+(?:desk|table|booth|bench)|hearth|fireplace)\b/i;

const TYPE_B_ACTIVE_TRANSIT_OR_WALL_BEAT_RE =
  /\b(?:walk(?:s|ed|ing)?\s+(?:through|down|away|out\b)|strid(?:e|es|ing)\s+(?:through|down|away)|strode\s+(?:through|down|away)|follow(?:s|ed|ing)?\s+(?:her|him|you|me|them)|hurr(?:y|ies|ied|ying)\s+(?:down|through|away)|lean(?:s|ed|ing)?\s+against\s+(?:the\s+|a\s+)?(?:[\w]+\s+){0,2}(?:wall|stone|doorway|doorframe|pillar|column|archway|railing|corridor|passage|hallway)|stand(?:s|ing)?\s+(?:opposite|in\s+(?:a|the)\s+(?:[\w]+\s+){0,2}(?:passage|passageway|corridor|hallway|doorway))|stood\s+(?:opposite|in\s+(?:a|the)\s+(?:[\w]+\s+){0,2}(?:passage|passageway|corridor|hallway|doorway))|stop(?:s|ped)?\s+in\s+(?:a|the)\s+(?:[\w]+\s+){0,2}(?:passage|passageway|corridor|hallway))\b/i;

const TYPE_B_BEAT_CONFIRMS_SEATED_FURNITURE_RE =
  /\b(?:sit(?:s|ting)?|sat|seated|sink(?:s|ing)?\s+into|sank\s+into|sofa|couch|settee|armchair|loveseat|bench|bed|hearth|fireplace)\b/i;

const TYPE_B_TRANSIT_CORRIDOR_PROSE_RE =
  /\b(?:(?:through|down|along|in)\s+(?:a|the)\s+(?:[\w]+\s+){0,2}(?:passage|passageway|corridor|hallway|stairwell|staircase)|against\s+(?:the\s+|a\s+)?(?:[\w]+\s+){0,2}(?:stone\s+wall|corridor\s+wall|passage\s+wall|hallway\s+wall))\b/i;

const TYPE_B_ROOM_INTERIOR_ASSET_RE =
  /\b(?:common\s+room|sofa|couch|settee|armchair|fireplace|hearth|bedroom|dormitory|dorm|library|great\s+hall|classroom|dining\s+hall|office|parlor|parlour|study\s+room)\b/i;

const TYPE_B_LYING_OR_SLEEP_ASSET_RE =
  /\b(?:lying\s+(?:down|together|on\s+(?:a|the)\s+(?:bed|grass|sofa|couch))|asleep|sleeping|in\s+bed|stargaz(?:e|es|ed|ing))\b/i;

const TYPE_B_BEAT_LYING_OR_SLEEP_RE =
  /\b(?:ly(?:e|es|ing)|lay\s+(?:down|back|together)|laid|asleep|sleep(?:s|ing)?|bed|grass|stargaz(?:e|es|ed|ing)|stars)\b/i;

const TYPE_B_DANCE_ASSET_RE = /\b(?:danc(?:e|es|ed|ing)|waltz(?:es|ed|ing)?)\b/i;

const TYPE_B_OUTDOOR_WATER_ASSET_RE =
  /\b(?:black\s+lake|lakeside|shore|shoreline|waterfront|beach|by\s+the\s+lake|beside\s+the\s+lake)\b/i;

const TYPE_B_INDOOR_ARCHITECTURAL_BEAT_RE =
  /\b(?:stone\s+wall|stone\s+passage|passageway|corridor|hallway|common\s+room|classroom|dormitory|library|great\s+hall|indoor|inside\s+the\s+(?:room|hall|castle|dungeon))\b/i;

/**
 * Removes departed-location clauses (e.g., "after she leaves the common room", "walks out of the library")
 * so mentioning a room that was just exited never counts as currently being inside that room.
 */
export function stripDepartedLocationPhrases(text: string): string {
  if (!text) return '';
  return text.replace(DEPARTED_LOCATION_PHRASE_RE, ' ').replace(/\s+/g, ' ').trim();
}

function getLocationGroupIndicesInText(text: string): number[] {
  const norm = normalizeComparisonKey(text || '');
  if (!norm) return [];
  const found: number[] = [];
  for (let idx = 0; idx < LOCATION_SYNONYM_GROUPS.length; idx++) {
    const group = LOCATION_SYNONYM_GROUPS[idx];
    const matched = group.some((term) => {
      if (term.length < 4) return false;
      return new RegExp(`\\b${escapeRegex(term)}\\b`, 'i').test(norm);
    });
    if (matched) found.push(idx);
  }
  return found;
}

function buildAuthoritativeLocationCandidates(params: {
  currentLocationName?: string;
  currentBackgroundId?: string;
  currentSceneName?: string;
  currentLocationDescription?: string;
}): string[] {
  const primary = [
    params.currentLocationName,
    params.currentBackgroundId,
    params.currentLocationDescription,
  ]
    .map((s) => normalizeComparisonKey(s || ''))
    .filter((s) => s.length >= 2 && !GENERIC_SCENE_LOCATION_KEYS.has(s));

  // Only fall back to currentSceneName when explicit resolved location & background are absent/generic,
  // preventing a stale pre-transition SceneConfig name (e.g. "Slytherin Common Room") from polluting a new location ("Passage").
  if (primary.length > 0) {
    return Array.from(new Set(primary));
  }

  const fallbackSceneName = normalizeComparisonKey(params.currentSceneName || '');
  if (fallbackSceneName.length >= 2 && !GENERIC_SCENE_LOCATION_KEYS.has(fallbackSceneName)) {
    return [fallbackSceneName];
  }
  return [];
}

/**
 * Returns true if two authoritative location snapshots refer to genuinely distinct physical locations.
 */
export function hasAuthoritativeLocationChangedBetween(params: {
  previousBackgroundId?: string | null;
  previousLocationName?: string | null;
  currentBackgroundId?: string | null;
  currentLocationName?: string | null;
}): boolean {
  const prevBg = normalizeComparisonKey(params.previousBackgroundId || '');
  const prevLoc = normalizeComparisonKey(params.previousLocationName || '');
  const currBg = normalizeComparisonKey(params.currentBackgroundId || '');
  const currLoc = normalizeComparisonKey(params.currentLocationName || '');

  const hasPrevBg = prevBg.length >= 2 && !GENERIC_SCENE_LOCATION_KEYS.has(prevBg);
  const hasPrevLoc = prevLoc.length >= 2 && !GENERIC_SCENE_LOCATION_KEYS.has(prevLoc);
  const hasCurrBg = currBg.length >= 2 && !GENERIC_SCENE_LOCATION_KEYS.has(currBg);
  const hasCurrLoc = currLoc.length >= 2 && !GENERIC_SCENE_LOCATION_KEYS.has(currLoc);

  const bgChanged = Boolean(
    hasPrevBg && hasCurrBg && prevBg !== currBg && !prevBg.includes(currBg) && !currBg.includes(prevBg)
  );
  const locChanged = Boolean(
    hasPrevLoc &&
      hasCurrLoc &&
      prevLoc !== currLoc &&
      !prevLoc.includes(currLoc) &&
      !currLoc.includes(prevLoc)
  );

  // Check if they map to the exact same location synonym group (e.g. "Black Lake" vs "Black Lake Shore")
  const prevGroups = getLocationGroupIndicesInText([prevLoc, prevBg].filter(Boolean).join(' '));
  const currGroups = getLocationGroupIndicesInText([currLoc, currBg].filter(Boolean).join(' '));
  const sameLocationGroup =
    prevGroups.length > 0 && currGroups.length > 0 && prevGroups.some((g) => currGroups.includes(g));

  if (prevGroups.length > 0 && currGroups.length > 0 && !sameLocationGroup) {
    return true;
  }
  if (bgChanged && locChanged && !sameLocationGroup) {
    return true;
  }
  if (bgChanged && (!hasPrevLoc || !hasCurrLoc) && !sameLocationGroup) {
    return true;
  }
  if (locChanged && (!hasPrevBg || !hasCurrBg) && !sameLocationGroup) {
    return true;
  }
  return false;
}

export interface AssetLocationCompatibilityResult {
  compatible: boolean;
  locationMatchOk?: boolean;
  viaSynonym?: boolean;
  viaContext?: boolean;
  matchedLabel?: string;
  reason?: string;
}

/**
 * Evaluates physical location compatibility between an interaction asset (especially Type B `full_scene`)
 * and the authoritative current location state.
 *
 * Guarantees:
 * - Authoritative location state governs current physical location; stale `recentContextText`,
 *   departed-room prose ("after she leaves the common room"), or stale `currentScene.name`
 *   cannot override a distinct authoritative physical location (e.g. Passage vs Slytherin Common Room).
 * - Checks BOTH explicit `interaction.location` AND implicit physical settings stated in a Type B asset's
 *   `name` / `description` / `triggerTags`.
 */
export function evaluateAssetLocationCompatibility(params: {
  interaction: InteractionAsset;
  currentLocationName?: string;
  currentBackgroundId?: string;
  currentSceneName?: string;
  currentLocationDescription?: string;
  activeText?: string;
  dialogue?: string;
  aiDirectionText?: string;
  recentContextText?: string;
}): AssetLocationCompatibilityResult {
  const {
    interaction,
    currentLocationName = '',
    currentBackgroundId = '',
    currentSceneName = '',
    currentLocationDescription = '',
    activeText = '',
    dialogue = '',
    aiDirectionText = '',
  } = params;

  const isFullScene = interaction.type === 'full_scene';
  const explicitAssetLocation = (interaction.location || '').trim();
  const authoritativeCandidates = buildAuthoritativeLocationCandidates({
    currentLocationName,
    currentBackgroundId,
    currentSceneName,
    currentLocationDescription,
  });
  const authJoined = authoritativeCandidates.join(' ');
  const isBroadOrUnspecifiedScene =
    authoritativeCandidates.length === 0 || BROAD_OUTDOOR_LOCATION_RE.test(authJoined);

  const nonDepartedActiveText = stripDepartedLocationPhrases(activeText);
  const normalizedNonDepartedActive = normalizeComparisonKey(nonDepartedActiveText);
  const normalizedDialogue = normalizeComparisonKey(dialogue);
  const normAiDirection = normalizeComparisonKey(aiDirectionText);

  const authGroups = getLocationGroupIndicesInText(authJoined);
  const proseGroups = getLocationGroupIndicesInText(normalizedNonDepartedActive);
  const currentLocLabel =
    currentLocationName || currentBackgroundId || currentSceneName || '(unspecified)';

  const matchPhraseAgainstTarget = (
    rawLocPhrase: string,
    target: string
  ): { exact: boolean; synonym: boolean } => {
    if (!target) return { exact: false, synonym: false };
    const normAssetLoc = normalizeComparisonKey(rawLocPhrase);
    const assetLocTokens = extractDescriptiveTokens(rawLocPhrase);
    const synonymTerms = getLocationSynonymTerms(rawLocPhrase);

    const exact =
      (normAssetLoc.length >= 3 && target.includes(normAssetLoc)) ||
      (assetLocTokens.length > 0 &&
        assetLocTokens.every((t) => {
          const st = stemToken(t);
          return target.includes(t) || (st.length >= 3 && target.includes(st));
        }));
    if (exact) return { exact: true, synonym: false };

    const synonym = synonymTerms.some(
      (term) =>
        term.length >= 4 &&
        new RegExp(`\\b${escapeRegex(term)}\\b`, 'i').test(target)
    );
    return { exact: false, synonym };
  };

  // 1. Explicit `interaction.location` set on the asset
  if (explicitAssetLocation) {
    const assetExplicitGroups = getLocationGroupIndicesInText(explicitAssetLocation);

    // 1a. Check strictly against authoritative location candidates first
    for (const candidate of authoritativeCandidates) {
      const m = matchPhraseAgainstTarget(explicitAssetLocation, candidate);
      if (m.exact || m.synonym) {
        return {
          compatible: true,
          locationMatchOk: true,
          viaSynonym: m.synonym,
          viaContext: false,
          matchedLabel: explicitAssetLocation,
        };
      }
    }

    // If authoritative location is a specific physical place (NOT unspecified / broad outdoor grounds)
    // and does NOT match the asset's explicit location, REJECT immediately.
    // Neither departed-room prose, dialogue mentions, nor stale recent context may override it!
    if (!isBroadOrUnspecifiedScene) {
      return {
        compatible: false,
        locationMatchOk: false,
        reason: `Location mismatch: asset "${interaction.name}" requires "${explicitAssetLocation}", which does not match authoritative location "${currentLocLabel}".`,
      };
    }

    // 1b. Authoritative location is unspecified or a broad outdoor parent (e.g. "Hogwarts Grounds"):
    // Check non-departed current prose first, rejecting if prose explicitly places them in a different setting group.
    if (
      assetExplicitGroups.length > 0 &&
      proseGroups.length > 0 &&
      !proseGroups.some((g) => assetExplicitGroups.includes(g))
    ) {
      return {
        compatible: false,
        locationMatchOk: false,
        reason: `Location mismatch: current narrative setting conflicts with asset location "${explicitAssetLocation}".`,
      };
    }

    const proseMatch = matchPhraseAgainstTarget(explicitAssetLocation, normalizedNonDepartedActive);
    if (proseMatch.exact || proseMatch.synonym) {
      return {
        compatible: true,
        locationMatchOk: true,
        viaSynonym: proseMatch.synonym,
        viaContext: false,
        matchedLabel: explicitAssetLocation,
      };
    }

    // Broad outdoor scene + AI Direction explicitly names this sub-location AND non-departed prose supports it
    if (normAiDirection) {
      const dirMatch = matchPhraseAgainstTarget(explicitAssetLocation, normAiDirection);
      const proseSupports =
        SCENE_TOGETHERNESS_CUE_RE.test(nonDepartedActiveText) ||
        matchPhraseAgainstTarget(explicitAssetLocation, normalizedDialogue).synonym;
      if ((dirMatch.exact || dirMatch.synonym) && proseSupports) {
        return {
          compatible: true,
          locationMatchOk: true,
          viaSynonym: true,
          viaContext: true,
          matchedLabel: explicitAssetLocation,
        };
      }
    }

    if (authoritativeCandidates.length > 0) {
      return {
        compatible: false,
        locationMatchOk: false,
        reason: `Location mismatch: asset "${interaction.name}" requires "${explicitAssetLocation}" (current scene: "${currentLocLabel}").`,
      };
    }

    return { compatible: true, locationMatchOk: undefined };
  }

  // 2. No explicit `interaction.location`: check implicit physical setting in asset name / description / triggerTags
  const assetCombinedText = [
    interaction.name,
    interaction.description,
    ...(interaction.triggerTags || []),
  ]
    .filter(Boolean)
    .join(' ');
  const inferredAssetGroups = getLocationGroupIndicesInText(assetCombinedText);

  if (inferredAssetGroups.length > 0) {
    const authMatchesAssetGroup = inferredAssetGroups.some((g) => authGroups.includes(g));
    const proseMatchesAssetGroup = inferredAssetGroups.some((g) => proseGroups.includes(g));
    const proseHasConflictingGroup =
      proseGroups.length > 0 && !proseMatchesAssetGroup;
    const authHasConflictingGroup =
      authGroups.length > 0 && !authMatchesAssetGroup;

    if (authMatchesAssetGroup && !proseHasConflictingGroup) {
      return {
        compatible: true,
        locationMatchOk: true,
        viaSynonym: true,
        matchedLabel: LOCATION_SYNONYM_GROUPS[inferredAssetGroups[0]][0],
      };
    }

    // Non-departed current prose explicitly places characters inside the asset's setting without conflicting prose setting
    if (proseMatchesAssetGroup && !proseHasConflictingGroup) {
      // If authoritative location explicitly names a DIFFERENT setting group AND it is a Type B asset,
      // allow only when non-departed narration explicitly enacts the asset's exact setting (not departed-room mention).
      // Wait: if authoritative location is explicitly "Passage" and prose is ONLY about the passage, proseMatchesAssetGroup is false.
      return {
        compatible: true,
        locationMatchOk: true,
        viaSynonym: true,
        matchedLabel: LOCATION_SYNONYM_GROUPS[inferredAssetGroups[0]][0],
      };
    }

    // Asset depicts a specific setting (e.g. "Slytherin Common Room"), and NEITHER authoritative location NOR
    // non-departed current prose matches it -> reject when authoritative location or prose depicts a different place!
    if (
      authHasConflictingGroup ||
      proseHasConflictingGroup ||
      (isFullScene && !isBroadOrUnspecifiedScene && authoritativeCandidates.length > 0)
    ) {
      const assetSettingLabel = LOCATION_SYNONYM_GROUPS[inferredAssetGroups[0]][0];
      return {
        compatible: false,
        locationMatchOk: false,
        reason: `Location mismatch: ${isFullScene ? 'Type B full-scene ' : ''}asset "${interaction.name}" depicts "${assetSettingLabel}", which conflicts with current physical location "${currentLocLabel}".`,
      };
    }
  }

  return { compatible: true, locationMatchOk: undefined };
}

export interface TypeBVisualSituationCompatibilityResult {
  compatible: boolean;
  reason?: string;
}

/**
 * Validates that a Type B (`full_scene`) asset's depicted visual situation, furnishing, and physical posture
 * do not contradict what is physically happening in the current beat.
 *
 * Because Type B replaces the ENTIRE composed scene (background + furniture + character postures),
 * a seated indoor sofa/hearth scene must never activate or persist during a beat depicting walking through
 * a passage, following someone out of a room, or leaning against a stone wall.
 */
export function evaluateTypeBVisualSituationCompatibility(params: {
  interaction: InteractionAsset;
  narration?: string;
  playerAction?: string;
  currentLocationName?: string;
  currentBackgroundId?: string;
}): TypeBVisualSituationCompatibilityResult {
  const {
    interaction,
    narration = '',
    playerAction = '',
    currentLocationName = '',
    currentBackgroundId = '',
  } = params;

  if (interaction.type !== 'full_scene') {
    return { compatible: true };
  }

  const assetText = [
    interaction.name,
    interaction.description,
    interaction.location || '',
    ...(interaction.triggerTags || []),
  ]
    .filter(Boolean)
    .join(' ');

  const rawBeatProse = stripQuotedDialogue([playerAction, narration].filter(Boolean).join(' ').trim());
  const nonDepartedBeatProse = stripDepartedLocationPhrases(rawBeatProse);
  const locationContext = [currentLocationName, currentBackgroundId].filter(Boolean).join(' ');

  if (!nonDepartedBeatProse && !locationContext) {
    return { compatible: true };
  }

  // 1. Seated / sofa / couch / hearth / table Type B asset vs walking / following / standing-against-wall beat
  if (
    TYPE_B_SEATED_FURNITURE_ASSET_RE.test(assetText) &&
    TYPE_B_ACTIVE_TRANSIT_OR_WALL_BEAT_RE.test(nonDepartedBeatProse) &&
    !TYPE_B_BEAT_CONFIRMS_SEATED_FURNITURE_RE.test(nonDepartedBeatProse)
  ) {
    return {
      compatible: false,
      reason: `Visual situation mismatch: Type B full-scene asset "${interaction.name}" depicts a seated/furnished setting, whereas the current beat depicts moving, following, or standing/leaning against a wall.`,
    };
  }

  // 2. Room-interior Type B asset vs explicit passage / corridor / stone-wall transit narration
  const assetGroups = getLocationGroupIndicesInText(assetText);
  const assetIsPassageOrCorridor = assetGroups.includes(5);
  if (
    !assetIsPassageOrCorridor &&
    TYPE_B_ROOM_INTERIOR_ASSET_RE.test(assetText) &&
    TYPE_B_TRANSIT_CORRIDOR_PROSE_RE.test(nonDepartedBeatProse)
  ) {
    return {
      compatible: false,
      reason: `Visual setting mismatch: Type B full-scene asset "${interaction.name}" depicts an interior room setting, whereas the current beat takes place in a passage/corridor.`,
    };
  }

  // 3. Lying/sleeping/bed/stargazing Type B asset vs active transit/standing-against-wall beat
  if (
    TYPE_B_LYING_OR_SLEEP_ASSET_RE.test(assetText) &&
    TYPE_B_ACTIVE_TRANSIT_OR_WALL_BEAT_RE.test(nonDepartedBeatProse) &&
    !TYPE_B_BEAT_LYING_OR_SLEEP_RE.test(nonDepartedBeatProse)
  ) {
    return {
      compatible: false,
      reason: `Visual posture mismatch: Type B full-scene asset "${interaction.name}" depicts lying/resting, whereas the current beat depicts walking or standing.`,
    };
  }

  // 4. Dancing/waltzing Type B asset vs transit/wall-leaning beat without dancing
  if (
    TYPE_B_DANCE_ASSET_RE.test(assetText) &&
    TYPE_B_ACTIVE_TRANSIT_OR_WALL_BEAT_RE.test(nonDepartedBeatProse) &&
    !TYPE_B_DANCE_ASSET_RE.test(nonDepartedBeatProse)
  ) {
    return {
      compatible: false,
      reason: `Visual activity mismatch: Type B full-scene asset "${interaction.name}" depicts dancing, which does not match the current beat.`,
    };
  }

  // 5. Outdoor water/lake Type B asset vs explicit indoor architectural setting
  if (
    TYPE_B_OUTDOOR_WATER_ASSET_RE.test(assetText) &&
    !TYPE_B_OUTDOOR_WATER_ASSET_RE.test(nonDepartedBeatProse) &&
    (TYPE_B_INDOOR_ARCHITECTURAL_BEAT_RE.test(nonDepartedBeatProse) ||
      TYPE_B_INDOOR_ARCHITECTURAL_BEAT_RE.test(locationContext))
  ) {
    return {
      compatible: false,
      reason: `Visual environment mismatch: Type B full-scene asset "${interaction.name}" depicts an outdoor lakeside setting, whereas the current scene is indoors.`,
    };
  }

  return { compatible: true };
}

/**
 * Runtime safety check used by StoryEngine / override resolution to verify that an automatic
 * Type B (`full_scene`) interaction remains compatible with the authoritative current physical location.
 */
export function isInteractionCompatibleWithAuthoritativeLocation(params: {
  interaction: InteractionAsset;
  currentLocationName?: string | null;
  currentBackgroundId?: string | null;
  currentSceneName?: string | null;
  currentLocationDescription?: string | null;
  narration?: string;
}): { compatible: boolean; reason?: string } {
  const locCheck = evaluateAssetLocationCompatibility({
    interaction: params.interaction,
    currentLocationName: params.currentLocationName || '',
    currentBackgroundId: params.currentBackgroundId || '',
    currentSceneName: params.currentSceneName || '',
    currentLocationDescription: params.currentLocationDescription || '',
    activeText: params.narration || '',
  });
  if (!locCheck.compatible) {
    return { compatible: false, reason: locCheck.reason };
  }
  if (params.interaction.type === 'full_scene' && params.narration) {
    const visualCheck = evaluateTypeBVisualSituationCompatibility({
      interaction: params.interaction,
      narration: params.narration,
      currentLocationName: params.currentLocationName || '',
      currentBackgroundId: params.currentBackgroundId || '',
    });
    if (!visualCheck.compatible) {
      return { compatible: false, reason: visualCheck.reason };
    }
  }
  return { compatible: true };
}

/**
 * Validates timing, semantic action concept match, optional location alignment, and cue match for a single beat:
 * ensures the interaction is actually occurring NOW (not future/planned/mentioned/recalled/hypothetical)
 * and rejects noun-only / location-only overlap without an enactment cue.
 */
export function validateInteractionTimingForBeat(params: {
  interaction: InteractionAsset;
  playerAction?: string;
  narration?: string;
  dialogue?: string;
  aiReason?: string;
  aiDirectionText?: string;
  recentContextText?: string;
  isAiProposal?: boolean;
  aiConfidence?: 'high' | 'medium' | 'low';
  aiSceneInterpretation?: string;
  currentLocationName?: string;
  currentBackgroundId?: string;
  currentSceneName?: string;
  currentLocationDescription?: string;
  allCharacters?: CharacterAsset[];
  protagonistChar?: CharacterAsset | null;
}): InteractionTimingValidationResult {
  const {
    interaction,
    playerAction = '',
    narration = '',
    dialogue = '',
    aiReason = '',
    aiDirectionText = '',
    recentContextText = '',
    isAiProposal = false,
    aiConfidence,
    aiSceneInterpretation = '',
    currentLocationName = '',
    currentBackgroundId = '',
    currentSceneName = '',
    currentLocationDescription = '',
    allCharacters = [],
    protagonistChar = null,
  } = params;

  const rawCombinedNarration = [playerAction, narration].filter(Boolean).join(' ').trim();
  const nonQuotedActionText = stripQuotedDialogue(rawCombinedNarration);
  const allSentences = splitSentences(nonQuotedActionText);

  const activeSentences: string[] = [];
  const rejectedFutureOrRecallClauses: string[] = [];

  for (const sent of allSentences) {
    for (const clause of splitClauses(sent)) {
      if (isClauseDeferredOrFuture(clause)) {
        rejectedFutureOrRecallClauses.push(clause);
      } else {
        activeSentences.push(clause);
      }
    }
  }

  const activeText = activeSentences.join(' ');
  const activeLower = activeText.toLowerCase();
  const detectedConcepts = detectActionConceptsInText(activeText);

  if (allSentences.length > 0 && activeSentences.length === 0) {
    return {
      ok: false,
      reason:
        'Rejected early activation: interaction is only remembered, planned, anticipated, negated, or scheduled for later.',
      activeSentences: [],
      score: 0,
      matchedTriggers: [],
      hasEnactmentCue: false,
      detectedConcepts: [],
      matchedConcepts: [],
      evidence: [],
    };
  }

  if (!activeText && dialogue && isClauseDeferredOrFuture(dialogue)) {
    return {
      ok: false,
      reason:
        'Rejected early activation: dialogue only mentions a planned, hypothetical, or past interaction.',
      activeSentences: [],
      score: 0,
      matchedTriggers: [],
      hasEnactmentCue: false,
      detectedConcepts: [],
      matchedConcepts: [],
      evidence: [],
    };
  }

  let score = 0;
  const matchedTriggers: string[] = [];
  const evidence: string[] = [];

  for (const tag of interaction.triggerTags || []) {
    const cleanTag = tag.trim().toLowerCase();
    if (cleanTag.length >= 3 && activeLower.includes(cleanTag)) {
      score += 4;
      matchedTriggers.push(tag.trim());
      evidence.push(`Trigger tag: "${tag.trim()}"`);
    }
  }

  const nameClean = interaction.name.trim().toLowerCase();
  if (nameClean.length >= 3 && activeLower.includes(nameClean)) {
    score += 3;
    matchedTriggers.push(interaction.name.trim());
    evidence.push(`Name match: "${interaction.name.trim()}"`);
  }

  // Stem-aware token matching across name, description, triggerTags, and optional location
  // Exclude character names/aliases so character presence alone never inflates action/setting token overlap
  const characterNameTokens = new Set<string>();
  const addCharacterNameTokens = (ch?: CharacterAsset | null) => {
    if (!ch) return;
    for (const nm of getCharacterSearchNames(ch)) {
      for (const tok of normalizeComparisonKey(nm).split(/\s+/)) {
        if (tok.length >= 2) {
          characterNameTokens.add(tok);
          const st = stemToken(tok);
          if (st.length >= 2) characterNameTokens.add(st);
        }
      }
    }
  };
  addCharacterNameTokens(protagonistChar);
  for (const ch of allCharacters) {
    addCharacterNameTokens(ch);
  }

  const assetCombinedText = [
    interaction.name,
    interaction.description,
    interaction.location || '',
    ...(interaction.triggerTags || []),
  ]
    .filter(Boolean)
    .join(' ');
  const assetTokens = Array.from(new Set(extractDescriptiveTokens(assetCombinedText))).filter(
    (tok) => !characterNameTokens.has(tok) && !characterNameTokens.has(stemToken(tok))
  );
  const activeStemSet = extractStemmedTokenSet(activeText);

  let tokenHits = 0;
  const matchedTokenLabels: string[] = [];
  for (const tok of assetTokens) {
    const stem = stemToken(tok);
    const directMatch = new RegExp(`\\b${escapeRegex(tok)}\\w*\\b`, 'i').test(activeText);
    const stemMatch =
      stem.length >= 3 && (activeStemSet.has(tok) || activeStemSet.has(stem));
    if (directMatch || stemMatch) {
      tokenHits += 1;
      matchedTokenLabels.push(tok);
    }
  }
  if (tokenHits > 0) {
    score += Math.min(tokenHits * 2, 6);
    evidence.push(`Tokens (${tokenHits}): ${matchedTokenLabels.slice(0, 6).join(', ')}`);
  }

  // Contextual alignment boost from AI Direction & recent scene context (holistic signal, never standalone)
  const normAiDirection = normalizeComparisonKey(aiDirectionText);
  const normRecentContext = normalizeComparisonKey(recentContextText);
  const contextualStemSet = extractStemmedTokenSet(
    [aiDirectionText, recentContextText].filter(Boolean).join(' ')
  );
  let contextHits = 0;
  for (const tok of assetTokens) {
    const stem = stemToken(tok);
    if (contextualStemSet.has(tok) || (stem.length >= 3 && contextualStemSet.has(stem))) {
      contextHits += 1;
    }
  }
  if (contextHits > 0 && activeSentences.length > 0) {
    score += Math.min(contextHits * 2, 4);
    evidence.push(`AI Direction / recent context alignment (${contextHits} cue${contextHits > 1 ? 's' : ''})`);
  }

  // Semantic action concept matching (e.g. "talking" <-> "chatting" / "starts talking" / "conversing")
  const assetConcepts = detectActionConceptsInText(assetCombinedText);
  const matchedConcepts = assetConcepts.filter((c) => detectedConcepts.includes(c));
  if (matchedConcepts.length > 0) {
    score += Math.min(matchedConcepts.length * 4, 8);
    evidence.push(`Action concepts: ${formatDetectedActionLabels(matchedConcepts)}`);
  }

  // Authoritative physical location & setting compatibility check
  const locationCompat = evaluateAssetLocationCompatibility({
    interaction,
    currentLocationName,
    currentBackgroundId,
    currentSceneName,
    currentLocationDescription,
    activeText,
    dialogue,
    aiDirectionText,
    recentContextText,
  });

  let locationMatchOk: boolean | undefined = locationCompat.locationMatchOk;
  const explicitAssetLocation = (interaction.location || '').trim();

  if (!locationCompat.compatible) {
    return {
      ok: false,
      reason:
        locationCompat.reason ||
        `Location mismatch: asset "${interaction.name}" is incompatible with current scene location.`,
      activeSentences,
      score,
      matchedTriggers,
      hasEnactmentCue: false,
      detectedConcepts,
      matchedConcepts,
      evidence,
      locationMatchOk: false,
    };
  }

  if (locationCompat.locationMatchOk) {
    score += 3;
    const label = locationCompat.matchedLabel || explicitAssetLocation || 'setting';
    evidence.push(
      locationCompat.viaContext
        ? `Location aligned via context & scene: "${label}"`
        : locationCompat.viaSynonym
        ? `Location aligned via setting cues: "${label}"`
        : `Location match: "${label}"`
    );
  } else if (!explicitAssetLocation) {
    // Non-blocking context token overlap bonus when asset has no explicit location
    const authoritativeCandidates = buildAuthoritativeLocationCandidates({
      currentLocationName,
      currentBackgroundId,
      currentSceneName,
      currentLocationDescription,
    });
    const sceneAndContextJoined = [
      ...authoritativeCandidates,
      normalizeComparisonKey(stripDepartedLocationPhrases(activeText)),
      normAiDirection,
    ]
      .filter(Boolean)
      .join(' ');
    if (sceneAndContextJoined) {
      const settingOverlap = assetTokens.filter(
        (t) => sceneAndContextJoined.includes(t) && !INTERACTION_ACTION_CONCEPTS.some((c) => c.re.test(t))
      );
      if (settingOverlap.length > 0) {
        score += 2;
        evidence.push(`Scene context overlap: ${settingOverlap.slice(0, 3).join(', ')}`);
      }
    }
  }

  // Type B (full_scene) visual situation, furnishing & posture compatibility guard:
  // rejects full-scene assets whose visual depiction contradicts what is physically happening now.
  if (interaction.type === 'full_scene') {
    const visualCompat = evaluateTypeBVisualSituationCompatibility({
      interaction,
      narration: activeText,
      playerAction: '',
      currentLocationName,
      currentBackgroundId,
    });
    if (!visualCompat.compatible) {
      return {
        ok: false,
        reason:
          visualCompat.reason ||
          `Visual situation mismatch: Type B full-scene asset "${interaction.name}" does not match what is physically happening in this beat.`,
        activeSentences,
        score,
        matchedTriggers,
        hasEnactmentCue: false,
        detectedConcepts,
        matchedConcepts,
        evidence,
        locationMatchOk,
      };
    }
  }

  const hasPhysicalCue = PHYSICAL_INTERACTION_VERB_RE.test(activeText);
  const hasSceneTogethernessCue = SCENE_TOGETHERNESS_CUE_RE.test(activeText);
  const conversationalAsset = isConversationalAsset(interaction);
  const hasConversationalVerbCue =
    conversationalAsset && CONVERSATIONAL_INTERACTION_VERB_RE.test(activeText);
  const dialogueClausesDeferredOrFuture = Boolean(
    dialogue &&
      splitSentences(dialogue).some((s) =>
        splitClauses(s).some((c) => isClauseDeferredOrFuture(c))
      )
  );
  const hasConversationalEngagementCue =
    conversationalAsset &&
    /\b(?:turn(?:s|ed|ing)?\s+to|lean(?:s|ed|ing)?\s+(?:in|closer|forward)|sit(?:s|ting)?\s+(?:down\s+)?(?:beside|next\s+to|with|across)|sat\s+(?:down\s+)?(?:beside|next\s+to|with|across)|pulled\s+up\s+a\s+chair|settl(?:e|es|ed|ing)\s+(?:in|by|beside)|gathers?\s+(?:around|together)|gathered\s+(?:around|together))\b/i.test(
      activeText
    );
  const hasPresentSpokenExchange =
    conversationalAsset &&
    Boolean(dialogue && dialogue.trim().length > 0) &&
    !dialogueClausesDeferredOrFuture &&
    activeSentences.length > 0 &&
    rejectedFutureOrRecallClauses.length === 0 &&
    (hasConversationalVerbCue || hasConversationalEngagementCue);

  const isCustomConceptlessAsset = assetConcepts.length === 0;
  const hasSpecificPhysicalCue =
    hasPhysicalCue &&
    (matchedConcepts.some((c) => c !== 'conversation') ||
      matchedTriggers.length > 0 ||
      (isCustomConceptlessAsset && tokenHits >= 1));

  // Holistic setting + togetherness match for scenes like "Me and Draco at the Black Lake"
  // where natural prose depicts walking/standing/sitting/talking near the water/shore.
  const hasNonConversationalStrictPhysicalConcept = assetConcepts.some(
    (c) => c === 'hug_embrace' || c === 'hand_holding' || c === 'dance' || c === 'kiss' || c === 'spar_playfight' || c === 'cuddle_lean'
  );
  const hasSettingAndTogethernessCue =
    !hasNonConversationalStrictPhysicalConcept &&
    Boolean(locationMatchOk) &&
    (!conversationalAsset ||
      hasConversationalVerbCue ||
      hasConversationalEngagementCue ||
      Boolean(dialogue && dialogue.trim().length > 0 && !dialogueClausesDeferredOrFuture)) &&
    (hasSceneTogethernessCue ||
      hasConversationalVerbCue ||
      hasPhysicalCue ||
      Boolean(dialogue && dialogue.trim().length > 0 && !dialogueClausesDeferredOrFuture));

  if (hasSpecificPhysicalCue) score += 2;
  if (hasConversationalVerbCue) score += 2;
  if (hasSettingAndTogethernessCue) {
    score += 3;
    evidence.push('Active togetherness in matching setting');
  }

  const hasDeterministicEnactmentCue =
    matchedConcepts.length > 0 ||
    hasSpecificPhysicalCue ||
    hasSettingAndTogethernessCue ||
    (hasConversationalVerbCue && (matchedTriggers.length > 0 || tokenHits >= 1 || Boolean(dialogue?.trim()))) ||
    hasPresentSpokenExchange ||
    (matchedTriggers.length > 0 &&
      activeSentences.length > 0 &&
      activeSentences.some((s) => {
        const sl = s.toLowerCase();
        return (
          matchedTriggers.some((t) => sl.includes(t.toLowerCase())) &&
          (PHYSICAL_INTERACTION_VERB_RE.test(s) ||
            SCENE_TOGETHERNESS_CUE_RE.test(s) ||
            (conversationalAsset && CONVERSATIONAL_INTERACTION_VERB_RE.test(s)))
        );
      }));

  // AI-first semantic acceptance: when the AI explicitly selected this asset with non-low confidence,
  // trust its holistic scene understanding as long as the beat is NOT purely future/recall,
  // NOT a bare arrival without any shared interaction for an action-specific asset, and NOT location/visual-contradicted.
  // For Type B (`full_scene`), require genuine scene/setting/activity alignment rather than bare dialogue alone.
  const isBareArrivalWithoutAction =
    !hasDeterministicEnactmentCue &&
    !dialogue?.trim() &&
    assetConcepts.length > 0 &&
    /\b(?:step(?:s|ped)?\s+into|walk(?:s|ed)?\s+into|enter(?:s|ed)?|spot(?:s|ted)?|see(?:s|ing)?|saw)\b/i.test(
      activeText
    );

  const hasPositiveSceneEvidenceForAi =
    interaction.type === 'full_scene'
      ? locationMatchOk === true ||
        hasSceneTogethernessCue ||
        matchedConcepts.length > 0 ||
        tokenHits >= 1
      : hasSceneTogethernessCue ||
        locationMatchOk === true ||
        contextHits > 0 ||
        tokenHits > 0 ||
        Boolean(aiSceneInterpretation.trim()) ||
        Boolean(dialogue && dialogue.trim().length > 0);

  const hasAiSemanticSupport = Boolean(
    isAiProposal &&
      aiConfidence !== 'low' &&
      !isBareArrivalWithoutAction &&
      rejectedFutureOrRecallClauses.length === 0 &&
      !(aiReason && isClauseDeferredOrFuture(aiReason)) &&
      (activeSentences.length > 0 || Boolean(dialogue && dialogue.trim() && !dialogueClausesDeferredOrFuture)) &&
      hasPositiveSceneEvidenceForAi
  );

  if (hasAiSemanticSupport && !hasDeterministicEnactmentCue) {
    score = Math.max(score, 4);
    evidence.push('AI holistic scene interpretation validated');
  }

  const hasEnactmentCue = hasDeterministicEnactmentCue || hasAiSemanticSupport;

  // If AI gave a reason that explicitly sounds future/planned without any active enactment in prose, reject too
  if (!hasDeterministicEnactmentCue && aiReason && isClauseDeferredOrFuture(aiReason)) {
    return {
      ok: false,
      reason:
        'Rejected early activation: interaction has not started yet in the current narrative beat.',
      activeSentences,
      score,
      matchedTriggers,
      hasEnactmentCue: false,
      detectedConcepts,
      matchedConcepts,
      evidence,
      locationMatchOk,
    };
  }

  if (!hasEnactmentCue) {
    return {
      ok: false,
      reason:
        'Narrative beat does not depict the interaction actively beginning/occurring right now (noun overlap, location entry, or future mention is insufficient).',
      activeSentences,
      score,
      matchedTriggers,
      hasEnactmentCue: false,
      detectedConcepts,
      matchedConcepts,
      evidence,
      locationMatchOk,
    };
  }

  return {
    ok: true,
    activeSentences,
    score,
    matchedTriggers,
    hasEnactmentCue: true,
    detectedConcepts,
    matchedConcepts,
    evidence,
    locationMatchOk,
  };
}

export function serializeInteractionsForPrompt(params: {
  interactions: InteractionAsset[];
  characters: CharacterAsset[];
  activeBook?: BookRecord | null;
  activeInteraction?: ActiveInteractionState | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
}): SerializedPromptInteraction[] {
  const { interactions, characters, activeBook, activeInteraction, playerCharacterProfile } = params;
  const enabledBookInteractions = filterInteractionsForBook(interactions, activeBook, {
    enabledOnly: true,
  });
  if (enabledBookInteractions.length === 0) return [];

  const protagonistChar = identifyProtagonistCharacter(characters, playerCharacterProfile, activeBook);

  return enabledBookInteractions
    .filter((inter) =>
      validateAssetParticipantRegistry({
        interaction: inter,
        allCharacters: characters,
        protagonistChar,
      }).ok
    )
    .map((inter) => {
      const participants = (inter.participantIds || []).map((pid) => {
        if (isProtagonistParticipantRef(pid, protagonistChar, playerCharacterProfile)) {
          return {
            id: protagonistChar?.id || PROTAGONIST_PARTICIPANT_ID,
            name: protagonistChar?.name || playerCharacterProfile?.name || 'Protagonist',
            isProtagonist: true,
          };
        }
        const matchedChar = resolveStableNpcId(pid, characters);
        return {
          id: matchedChar?.id || pid,
          name: matchedChar?.name || pid,
          isProtagonist: false,
        };
      });

      return {
        id: inter.id,
        name: inter.name,
        type: inter.type,
        description: inter.description || '',
        ...(inter.location ? { location: inter.location } : {}),
        participants,
        triggerTags: inter.triggerTags || [],
        isCurrentlyActive: activeInteraction?.interactionId === inter.id,
      };
    });
}

export function formatInteractionsForPrompt(params: {
  interactions: InteractionAsset[];
  characters: CharacterAsset[];
  activeBook?: BookRecord | null;
  activeInteraction?: ActiveInteractionState | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
}): {
  serialized: SerializedPromptInteraction[];
  rulesSection: string;
  contextSection: string;
  schemaField: string;
} {
  const serialized = serializeInteractionsForPrompt(params);
  const built = buildInteractionPromptSection({
    registeredInteractions: serialized,
    activeInteraction: params.activeInteraction,
  });
  return { serialized, ...built };
}

function buildPreviousSceneSnapshot(params: {
  previousTurn?: StoryTurn | null;
  currentScene?: SceneConfig | null;
  sceneTransition?: boolean;
  sceneTransitionReason?: string;
  resolvedSceneId?: string;
  resolvedTurnCharacters?: SceneCharacterPlacement[];
  fallbackBackgroundId: string;
  fallbackLocationName?: string;
  fallbackLocationDescription?: string;
  fallbackLighting?: LightingMood;
}): InteractionPreviousSceneSnapshot {
  const {
    previousTurn,
    currentScene,
    sceneTransition = false,
    sceneTransitionReason,
    resolvedSceneId,
    resolvedTurnCharacters,
    fallbackBackgroundId,
    fallbackLocationName,
    fallbackLocationDescription,
    fallbackLighting,
  } = params;

  const arrivedInCurrentTurn = Boolean(
    sceneTransition && sceneTransitionReason === 'physical_arrival' && fallbackBackgroundId
  );

  if (arrivedInCurrentTurn) {
    const arrivedChars =
      resolvedTurnCharacters && resolvedTurnCharacters.length > 0
        ? resolvedTurnCharacters.map((c) => ({ ...c, isSpeaking: false }))
        : (currentScene?.characters || []).map((c) => ({ ...c }));
    return {
      ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}),
      backgroundId: fallbackBackgroundId,
      ...(fallbackLocationName ? { locationName: fallbackLocationName } : {}),
      ...(fallbackLocationDescription ? { locationDescription: fallbackLocationDescription } : {}),
      ...(fallbackLighting ? { lighting: fallbackLighting } : {}),
      characters: arrivedChars,
    };
  }

  const chars =
    previousTurn?.characters && previousTurn.characters.length > 0
      ? previousTurn.characters.map((c) => ({ ...c }))
      : (currentScene?.characters || []).map((c) => ({ ...c }));

  return {
    ...(previousTurn?.sceneId || currentScene?.id
      ? { sceneId: previousTurn?.sceneId || currentScene?.id }
      : {}),
    backgroundId: previousTurn?.backgroundId || currentScene?.backgroundId || fallbackBackgroundId || '',
    ...(previousTurn?.locationName || currentScene?.name || fallbackLocationName
      ? {
          locationName:
            previousTurn?.locationName ||
            (currentScene?.name &&
            currentScene.name !== 'Runtime Scene' &&
            currentScene.name !== 'Current Story Scene'
              ? currentScene.name
              : fallbackLocationName),
        }
      : {}),
    ...(previousTurn?.locationDescription || fallbackLocationDescription
      ? { locationDescription: previousTurn?.locationDescription || fallbackLocationDescription }
      : {}),
    ...(previousTurn?.lighting || currentScene?.lighting || fallbackLighting
      ? { lighting: previousTurn?.lighting || currentScene?.lighting || fallbackLighting }
      : {}),
    characters: chars,
  };
}

function findMatchingInteractionByIdStrict(
  interactions: InteractionAsset[],
  ref?: string | null
): InteractionAsset | undefined {
  if (!ref || !ref.trim()) return undefined;
  const trimmed = ref.trim();
  const lower = trimmed.toLowerCase();
  return (
    interactions.find((i) => i.id === trimmed) ||
    interactions.find((i) => i.id.toLowerCase() === lower)
  );
}

export interface EvaluateInteractionLifecycleParams {
  rawInteractionUpdate?: any;
  availableInteractions: InteractionAsset[];
  activeBook?: BookRecord | null;
  allCharacters: CharacterAsset[];
  resolvedTurnCharacters: SceneCharacterPlacement[];
  playerCharacterProfile?: PlayerCharacterProfile | null;
  currentScene?: SceneConfig | null;
  previousTurn?: StoryTurn | null;
  narration?: string;
  dialogue?: string;
  speaker?: string;
  speakerCharacterId?: string;
  segments?: Array<{
    narration?: string;
    text?: string;
    speaker?: string;
    characterId?: string;
    interactionUpdate?: any;
    backgroundId?: string;
    locationName?: string;
    locationDescription?: string;
    beatSceneState?: {
      locationId?: string;
      locationName?: string;
      locationDescription?: string;
    };
    sceneUpdate?: {
      transition?: boolean;
      reason?: string;
    };
  }>;
  playerAction?: string;
  aiDirectionText?: string;
  recentContextText?: string;
  decisionSourceOverride?: 'ai_redetect';
  sceneTransition?: boolean;
  sceneTransitionReason?: string;
  resolvedSceneId?: string;
  resolvedBackgroundId: string;
  resolvedLocationName?: string;
  resolvedLocationDescription?: string;
  resolvedLighting?: LightingMood;
  turnId?: string;
}

export interface EvaluateInteractionLifecycleResult {
  activeInteraction: ActiveInteractionState | null;
  decision: TurnInteractionDecisionRecord;
  acceptedProposal?: TurnInteractionProposal;
  restoredSceneSnapshot?: InteractionPreviousSceneSnapshot | null;
}

export interface EvaluateTurnInteractionLifecycleResult
  extends EvaluateInteractionLifecycleResult {
  segmentActiveInteractions: Array<ActiveInteractionState | null>;
  segmentDecisions: TurnInteractionDecisionRecord[];
}

function evaluateSingleBeatInteraction(params: {
  rawInteractionUpdate?: any;
  enabledInteractions: InteractionAsset[];
  allCharacters: CharacterAsset[];
  playerCharacterProfile?: PlayerCharacterProfile | null;
  currentScene?: SceneConfig | null;
  prevActive: ActiveInteractionState | null;
  previousTurn?: StoryTurn | null;
  narration: string;
  dialogue: string;
  speaker?: string;
  speakerCharacterId?: string;
  playerAction: string;
  aiDirectionText?: string;
  recentContextText?: string;
  decisionSourceOverride?: 'ai_redetect';
  startedWithinCurrentTurn?: boolean;
  sceneTransition: boolean;
  sceneTransitionReason?: string;
  resolvedBackgroundId: string;
  resolvedLocationName?: string;
  resolvedLocationDescription?: string;
  resolvedLighting?: LightingMood;
  resolvedSceneId?: string;
  resolvedTurnCharacters?: SceneCharacterPlacement[];
  turnId?: string;
  protagonistChar: CharacterAsset | null;
}): EvaluateInteractionLifecycleResult {
  const {
    rawInteractionUpdate,
    enabledInteractions,
    allCharacters,
    playerCharacterProfile,
    currentScene,
    prevActive,
    previousTurn,
    narration,
    dialogue,
    speaker,
    speakerCharacterId,
    playerAction,
    aiDirectionText = '',
    recentContextText = '',
    decisionSourceOverride,
    startedWithinCurrentTurn = false,
    sceneTransition,
    sceneTransitionReason,
    resolvedBackgroundId,
    resolvedLocationName,
    resolvedLocationDescription,
    resolvedLighting,
    resolvedSceneId,
    resolvedTurnCharacters,
    turnId,
    protagonistChar,
  } = params;

  const rawAction =
    typeof rawInteractionUpdate?.action === 'string'
      ? rawInteractionUpdate.action.trim().toLowerCase()
      : undefined;
  const rawInteractionId =
    typeof rawInteractionUpdate?.interactionId === 'string'
      ? rawInteractionUpdate.interactionId.trim()
      : undefined;
  const rawReason =
    typeof rawInteractionUpdate?.reason === 'string'
      ? rawInteractionUpdate.reason.trim()
      : undefined;
  const rawActiveIds = Array.isArray(rawInteractionUpdate?.activeParticipantIds)
    ? rawInteractionUpdate.activeParticipantIds.filter((v: any): v is string => typeof v === 'string')
    : undefined;
  const rawFallbackIds = Array.isArray(rawInteractionUpdate?.participantIds)
    ? rawInteractionUpdate.participantIds.filter((v: any): v is string => typeof v === 'string')
    : undefined;
  const aiParticipantIds =
    rawActiveIds && rawActiveIds.length > 0 ? rawActiveIds : rawFallbackIds;
  const aiMentionedOnlyIds = Array.isArray(rawInteractionUpdate?.mentionedOnlyCharacterIds)
    ? rawInteractionUpdate.mentionedOnlyCharacterIds.filter((v: any): v is string => typeof v === 'string')
    : undefined;
  const aiObserverIds = Array.isArray(rawInteractionUpdate?.observerCharacterIds)
    ? rawInteractionUpdate.observerCharacterIds.filter((v: any): v is string => typeof v === 'string')
    : undefined;
  const aiSceneInterpretation =
    typeof rawInteractionUpdate?.sceneInterpretation === 'string'
      ? rawInteractionUpdate.sceneInterpretation.trim()
      : undefined;
  const rawConf =
    typeof rawInteractionUpdate?.confidence === 'string'
      ? rawInteractionUpdate.confidence.trim().toLowerCase()
      : undefined;
  const aiConfidence: 'high' | 'medium' | 'low' | undefined =
    rawConf === 'high' || rawConf === 'medium' || rawConf === 'low' ? rawConf : undefined;

  const hasValidAiAction =
    rawAction === 'start' || rawAction === 'continue' || rawAction === 'end' || rawAction === 'none';

  const currentSceneLocationLabel =
    resolvedLocationName ||
    (currentScene?.name &&
    currentScene.name !== 'Runtime Scene' &&
    currentScene.name !== 'Current Story Scene'
      ? currentScene.name
      : '') ||
    resolvedBackgroundId ||
    undefined;
  const trimmedAiDirection = aiDirectionText.trim() || undefined;

  const baseDiagnostics = {
    ...(currentSceneLocationLabel ? { currentSceneLocation: currentSceneLocationLabel } : {}),
    ...(trimmedAiDirection ? { aiDirectionConsidered: trimmedAiDirection } : {}),
    ...(aiSceneInterpretation ? { aiSceneInterpretation } : {}),
    ...(aiConfidence ? { aiConfidence } : {}),
  };

  const currentBeatText = [
    narration.trim(),
    dialogue.trim() ? `${speaker ? `${speaker}: ` : ''}"${dialogue.trim()}"` : '',
    !narration.trim() && !dialogue.trim() ? playerAction.trim() : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 500);

  // Fast exit: no active interaction and no enabled interactions available
  if (!prevActive && enabledInteractions.length === 0) {
    return {
      activeInteraction: null,
      decision: {
        action: 'none',
        source: decisionSourceOverride || 'none',
        reason: 'No enabled interaction assets for this book.',
        currentBeatText,
        detectedAction: 'none',
        detectedParticipantIds: [],
        passiveParticipantIds: [],
        mentionedCharacterIds: [],
        candidateEvaluations: [],
        activationSucceeded: false,
        ...baseDiagnostics,
        ...(hasValidAiAction && rawAction !== 'none'
          ? {
              aiProposedAction: rawAction,
              aiProposedInteractionId: rawInteractionId,
              aiProposalAccepted: false,
              aiProposalRejectionReason: 'No enabled interaction assets exist for this book.',
            }
          : {}),
      },
    };
  }

  const prevActiveAsset = prevActive
    ? enabledInteractions.find((i) => i.id === prevActive.interactionId)
    : undefined;

  if (prevActive && !prevActiveAsset) {
    return {
      activeInteraction: null,
      restoredSceneSnapshot: prevActive.previousSceneState || null,
      decision: {
        action: 'end',
        interactionId: prevActive.interactionId,
        interactionName: prevActive.interactionName,
        interactionType: prevActive.interactionType,
        participantIds: prevActive.participantIds,
        source: 'lifecycle_end',
        reason: 'Active interaction was disabled or removed; restored previous scene state.',
        currentBeatText,
        detectedAction: 'none',
        detectedParticipantIds: [],
        passiveParticipantIds: [],
        mentionedCharacterIds: [],
        activationSucceeded: false,
        ...baseDiagnostics,
      },
      acceptedProposal: {
        action: 'end',
        interactionId: prevActive.interactionId,
        reason: 'Interaction disabled or removed',
      },
    };
  }

  const extractedParticipants = extractInteractionParticipantsForBeat({
    allCharacters,
    protagonistChar,
    playerProfile: playerCharacterProfile,
    playerAction,
    narration,
    dialogue,
    speaker,
    speakerCharacterId,
    aiProposedParticipantIds: aiParticipantIds,
    aiMentionedOnlyCharacterIds: aiMentionedOnlyIds,
    aiObserverCharacterIds: aiObserverIds,
    resolvedTurnCharacters,
    aiDirectionText,
    recentContextText,
    isContinuingBeat: Boolean(prevActiveAsset),
  });

  const actionAndNarrationText = stripQuotedDialogue(
    [playerAction, narration].filter(Boolean).join(' ').trim()
  );
  const nonRecallActionSentences = splitSentences(actionAndNarrationText).filter(
    (sent) => !splitClauses(sent).every((c) => isClauseDeferredOrFuture(c))
  );
  const nonRecallText = nonRecallActionSentences.join(' ');
  const beatDetectedConcepts = detectActionConceptsInText(nonRecallText);
  const detectedActionLabel =
    beatDetectedConcepts.length > 0
      ? formatDetectedActionLabels(beatDetectedConcepts)
      : SCENE_TOGETHERNESS_CUE_RE.test(nonRecallText)
      ? 'shared scene togetherness'
      : 'none';
  const detectedParticipantIdsList = Array.from(extractedParticipants.activeParticipantKeys);
  const passiveParticipantIdsList = Array.from(extractedParticipants.passiveBackgroundKeys);
  const mentionedCharacterIdsList = Array.from(extractedParticipants.mentionedOnlyKeys);

  // 1. Evaluate END / CONTINUE conditions for an ongoing active interaction
  let prevActiveLocationOrVisualIncompatibleReason: string | undefined;
  if (prevActive && prevActiveAsset) {
    const isFullScene = prevActiveAsset.type === 'full_scene';
    const hasEndCue =
      END_INTERACTION_GENERAL_RE.test(nonRecallText) ||
      (isFullScene && END_FULL_SCENE_EXTRA_RE.test(nonRecallText));
    const hasContinuingPoseCue = EXPLICIT_CONTINUING_POSE_RE.test(nonRecallText);

    const continueParticipantCheck = validateInteractionParticipants({
      interaction: prevActiveAsset,
      allCharacters,
      protagonistChar,
      playerProfile: playerCharacterProfile,
      extractedParticipants,
      isContinuingBeat: true,
    });

    // Authoritative physical location transition check:
    // Leaving the location where a Type B (or location-bound) asset began MUST immediately end it,
    // even if the same characters are still together and regardless of sceneTransitionReason!
    const authoritativeLocationChanged =
      !startedWithinCurrentTurn &&
      hasAuthoritativeLocationChangedBetween({
        previousBackgroundId: prevActive.previousSceneState?.backgroundId || previousTurn?.backgroundId,
        previousLocationName: prevActive.previousSceneState?.locationName || previousTurn?.locationName,
        currentBackgroundId: resolvedBackgroundId,
        currentLocationName: resolvedLocationName,
      });

    const prevLocationCompat = evaluateAssetLocationCompatibility({
      interaction: prevActiveAsset,
      currentLocationName: resolvedLocationName,
      currentBackgroundId: resolvedBackgroundId,
      currentSceneName: currentScene?.name,
      currentLocationDescription: resolvedLocationDescription,
      activeText: nonRecallText,
      dialogue,
      aiDirectionText,
      recentContextText,
    });

    const prevVisualCompat = isFullScene
      ? evaluateTypeBVisualSituationCompatibility({
          interaction: prevActiveAsset,
          narration: nonRecallText,
          playerAction: '',
          currentLocationName: resolvedLocationName,
          currentBackgroundId: resolvedBackgroundId,
        })
      : { compatible: true };

    const locationInvalidated =
      !prevLocationCompat.compatible || (isFullScene && authoritativeLocationChanged);
    const visualSituationInvalidated = !prevVisualCompat.compatible;

    if (locationInvalidated) {
      prevActiveLocationOrVisualIncompatibleReason =
        prevLocationCompat.reason ||
        `Scene moved to a different physical location ("${resolvedLocationName || resolvedBackgroundId || 'new location'}"), ending Type B scene "${prevActive.interactionName}".`;
    } else if (visualSituationInvalidated) {
      prevActiveLocationOrVisualIncompatibleReason =
        prevVisualCompat.reason ||
        `Current beat no longer matches Type B visual scene "${prevActive.interactionName}".`;
    }

    // A turn-level `physical_arrival` transition must ONLY end an interaction carried over from
    // a PREVIOUS turn — never one that began earlier in this exact same arrival turn!
    const physicalDeparture =
      !startedWithinCurrentTurn &&
      Boolean(sceneTransition && sceneTransitionReason === 'physical_arrival') &&
      !hasContinuingPoseCue;

    const aiRequestedEnd =
      rawAction === 'end' &&
      (!rawInteractionId || rawInteractionId === prevActive.interactionId);
    const aiRequestedOtherStart =
      rawAction === 'start' &&
      Boolean(rawInteractionId && rawInteractionId !== prevActive.interactionId);

    const hasExplicitNewOtherCandidate =
      !continueParticipantCheck.ok && continueParticipantCheck.extraKeys.length > 0;

    if (
      locationInvalidated ||
      visualSituationInvalidated ||
      (hasEndCue && !hasContinuingPoseCue) ||
      (!continueParticipantCheck.ok && !hasExplicitNewOtherCandidate) ||
      physicalDeparture ||
      (aiRequestedEnd && !hasContinuingPoseCue)
    ) {
      const endReason = locationInvalidated
        ? prevActiveLocationOrVisualIncompatibleReason!
        : visualSituationInvalidated
        ? prevActiveLocationOrVisualIncompatibleReason!
        : !continueParticipantCheck.ok
        ? continueParticipantCheck.reason || 'Participant set no longer matches active interaction.'
        : physicalDeparture
        ? 'Scene transitioned to a new physical location.'
        : hasEndCue
        ? 'Characters physically separated or ended the interaction.'
        : rawReason || 'AI ended active interaction.';

      return {
        activeInteraction: null,
        restoredSceneSnapshot: prevActive.previousSceneState || null,
        decision: {
          action: 'end',
          interactionId: prevActive.interactionId,
          interactionName: prevActive.interactionName,
          interactionType: prevActive.interactionType,
          participantIds: prevActive.participantIds,
          matchedAssetDescription: prevActiveAsset.description,
          source: decisionSourceOverride || (aiRequestedEnd ? 'ai_validated' : 'lifecycle_end'),
          reason: endReason,
          currentBeatText,
          detectedAction: detectedActionLabel,
          detectedParticipantIds: detectedParticipantIdsList,
          passiveParticipantIds: passiveParticipantIdsList,
          mentionedCharacterIds: mentionedCharacterIdsList,
          activationSucceeded: false,
          ...baseDiagnostics,
          ...(aiRequestedEnd
            ? {
                aiProposedAction: 'end',
                aiProposedInteractionId: rawInteractionId || prevActive.interactionId,
                aiProposalAccepted: true,
              }
            : {}),
        },
        acceptedProposal: {
          action: 'end',
          interactionId: prevActive.interactionId,
          reason: endReason,
        },
      };
    }

    // If ongoing interaction still matches its exact participant set, keep it active without flickering
    if (continueParticipantCheck.ok && !aiRequestedOtherStart) {
      const continuedState: ActiveInteractionState = {
        ...prevActive,
        lastContinuedTurnId: turnId,
      };
      return {
        activeInteraction: continuedState,
        decision: {
          action: 'continue',
          interactionId: prevActive.interactionId,
          interactionName: prevActive.interactionName,
          interactionType: prevActive.interactionType,
          participantIds: prevActive.participantIds,
          matchedAssetDescription: prevActiveAsset.description,
          source:
            decisionSourceOverride ||
            (rawAction === 'continue' ? 'ai_validated' : 'lifecycle_continue'),
          reason:
            rawReason ||
            'Continuing active interaction with exact participant set across consecutive beat.',
          currentBeatText,
          detectedAction: detectedActionLabel,
          detectedParticipantIds: detectedParticipantIdsList,
          passiveParticipantIds: passiveParticipantIdsList,
          mentionedCharacterIds: mentionedCharacterIdsList,
          matchingEvidence: [
            `Ongoing asset: "${prevActive.interactionName}"`,
            `Participants maintained: ${prevActive.participantIds.join(', ')}`,
          ],
          activationSucceeded: true,
          ...baseDiagnostics,
          ...(rawAction === 'continue'
            ? {
                aiProposedAction: 'continue',
                aiProposedInteractionId: rawInteractionId || prevActive.interactionId,
                aiProposalAccepted: true,
              }
            : {}),
        },
        acceptedProposal: {
          action: 'continue',
          interactionId: prevActive.interactionId,
          reason: rawReason || 'Interaction continues',
        },
      };
    }
  }

  // 2. Evaluate START conditions (no active interaction, or switching / extra participant joined)
  let aiRejectionReason: string | undefined;
  const extractedForStart = prevActive
    ? extractInteractionParticipantsForBeat({
        allCharacters,
        protagonistChar,
        playerProfile: playerCharacterProfile,
        playerAction,
        narration,
        dialogue,
        speaker,
        speakerCharacterId,
        aiProposedParticipantIds: aiParticipantIds,
        aiMentionedOnlyCharacterIds: aiMentionedOnlyIds,
        aiObserverCharacterIds: aiObserverIds,
        resolvedTurnCharacters,
        aiDirectionText,
        recentContextText,
        isContinuingBeat: false,
      })
    : extractedParticipants;

  const startParticipantIdsList = Array.from(extractedForStart.activeParticipantKeys);
  const startPassiveIdsList = Array.from(extractedForStart.passiveBackgroundKeys);
  const startMentionedIdsList = Array.from(extractedForStart.mentionedOnlyKeys);

  // Evaluate all enabled assets once so diagnostics capture scores & rejection reasons cleanly
  const candidateEvaluations: InteractionCandidateDiagnostic[] = [];
  let bestCandidate: {
    asset: InteractionAsset;
    score: number;
    matchedTriggers: string[];
    matchedKeys: string[];
    evidence: string[];
    locationMatched: boolean;
  } | null = null;

  for (const candidate of enabledInteractions) {
    if (prevActive && candidate.id === prevActive.interactionId) continue;

    const participantsCheck = validateInteractionParticipants({
      interaction: candidate,
      allCharacters,
      protagonistChar,
      playerProfile: playerCharacterProfile,
      extractedParticipants: extractedForStart,
      isContinuingBeat: false,
    });

    const timingCheck = validateInteractionTimingForBeat({
      interaction: candidate,
      playerAction,
      narration,
      dialogue,
      aiDirectionText,
      recentContextText,
      currentLocationName: resolvedLocationName,
      currentBackgroundId: resolvedBackgroundId,
      currentSceneName: currentScene?.name,
      currentLocationDescription: resolvedLocationDescription,
      allCharacters,
      protagonistChar,
    });

    const evidence: string[] = [];
    if (participantsCheck.ok) {
      evidence.push(`Exact participants (${participantsCheck.matchedKeys.length}): ${participantsCheck.matchedKeys.join(', ')}`);
    }
    evidence.push(...timingCheck.evidence);

    const minContextualScore = (candidate.triggerTags?.length ?? 0) > 0 ? 4 : 3;
    const isScoreAcceptable = timingCheck.hasEnactmentCue && timingCheck.score >= minContextualScore;
    const candidateAccepted = Boolean(participantsCheck.ok && timingCheck.ok && isScoreAcceptable);
    const candidateRejectionReason = !participantsCheck.ok
      ? participantsCheck.reason
      : !timingCheck.ok
      ? timingCheck.reason
      : !isScoreAcceptable
      ? `Match score ${timingCheck.score} below threshold ${minContextualScore}.`
      : undefined;

    candidateEvaluations.push({
      interactionId: candidate.id,
      interactionName: candidate.name,
      interactionType: candidate.type,
      description: candidate.description || '',
      ...(candidate.location ? { location: candidate.location } : {}),
      assetParticipantIds: [...(candidate.participantIds || [])],
      score: timingCheck.score,
      accepted: candidateAccepted,
      ...(candidateRejectionReason ? { rejectionReason: candidateRejectionReason } : {}),
      evidence,
      participantMatchOk: participantsCheck.ok,
      timingMatchOk: timingCheck.ok,
      ...(timingCheck.locationMatchOk !== undefined
        ? { locationMatchOk: timingCheck.locationMatchOk }
        : {}),
    });

    if (candidateAccepted) {
      const candidateLocMatched = Boolean(timingCheck.locationMatchOk);
      if (
        !bestCandidate ||
        timingCheck.score > bestCandidate.score ||
        (timingCheck.score === bestCandidate.score &&
          candidateLocMatched &&
          !bestCandidate.locationMatched)
      ) {
        bestCandidate = {
          asset: candidate,
          score: timingCheck.score,
          matchedTriggers: timingCheck.matchedTriggers,
          matchedKeys: participantsCheck.matchedKeys,
          evidence,
          locationMatched: candidateLocMatched,
        };
      }
    }
  }

  if (rawAction === 'start' && rawInteractionId) {
    const proposedAsset = findMatchingInteractionByIdStrict(enabledInteractions, rawInteractionId);
    if (!proposedAsset) {
      aiRejectionReason = `Proposed interaction "${rawInteractionId}" does not exist by stable ID or is disabled.`;
    } else if (aiConfidence === 'low') {
      aiRejectionReason = `AI indicated low confidence for "${proposedAsset.name}" — skipped automatic activation to avoid a false positive.`;
    } else {
      const participantsCheck = validateInteractionParticipants({
        interaction: proposedAsset,
        allCharacters,
        protagonistChar,
        playerProfile: playerCharacterProfile,
        extractedParticipants: extractedForStart,
        isContinuingBeat: false,
      });

      const timingCheck = validateInteractionTimingForBeat({
        interaction: proposedAsset,
        playerAction,
        narration,
        dialogue,
        aiReason: rawReason,
        aiDirectionText,
        recentContextText,
        isAiProposal: true,
        aiConfidence,
        aiSceneInterpretation,
        currentLocationName: resolvedLocationName,
        currentBackgroundId: resolvedBackgroundId,
        currentSceneName: currentScene?.name,
        currentLocationDescription: resolvedLocationDescription,
        allCharacters,
        protagonistChar,
      });

      if (!participantsCheck.ok) {
        aiRejectionReason = participantsCheck.reason || 'Participant set mismatch.';
      } else if (!timingCheck.ok) {
        aiRejectionReason = timingCheck.reason || 'Interaction has not genuinely begun in this beat.';
      } else {
        const snapshot =
          prevActive?.previousSceneState ||
          buildPreviousSceneSnapshot({
            previousTurn,
            currentScene,
            sceneTransition,
            sceneTransitionReason,
            resolvedSceneId,
            resolvedTurnCharacters,
            fallbackBackgroundId: resolvedBackgroundId,
            fallbackLocationName: resolvedLocationName,
            fallbackLocationDescription: resolvedLocationDescription,
            fallbackLighting: resolvedLighting,
          });

        const evidence = [
          decisionSourceOverride === 'ai_redetect'
            ? `AI Detect-Again proposal validated (${proposedAsset.id})`
            : `AI proposal validated (${proposedAsset.id})`,
          `Exact participants (${participantsCheck.matchedKeys.length}): ${participantsCheck.matchedKeys.join(', ')}`,
          ...timingCheck.evidence,
        ];

        const nextActive: ActiveInteractionState = {
          interactionId: proposedAsset.id,
          interactionName: proposedAsset.name,
          interactionType: proposedAsset.type,
          participantIds: proposedAsset.participantIds,
          lifecycleState: 'active',
          startedAtTurnId: turnId,
          startedAt: Date.now(),
          reason: rawReason || aiSceneInterpretation || `Activated "${proposedAsset.name}"`,
          source: decisionSourceOverride || 'automatic',
          previousSceneState: snapshot,
        };

        return {
          activeInteraction: nextActive,
          decision: {
            action: 'start',
            interactionId: proposedAsset.id,
            interactionName: proposedAsset.name,
            interactionType: proposedAsset.type,
            participantIds: proposedAsset.participantIds,
            matchedAssetDescription: proposedAsset.description,
            source: decisionSourceOverride || 'ai_validated',
            reason: rawReason || aiSceneInterpretation || `Activated "${proposedAsset.name}"`,
            aiProposedAction: 'start',
            aiProposedInteractionId: rawInteractionId,
            aiProposalAccepted: true,
            currentBeatText,
            detectedAction: detectedActionLabel,
            detectedParticipantIds: startParticipantIdsList,
            passiveParticipantIds: startPassiveIdsList,
            mentionedCharacterIds: startMentionedIdsList,
            matchScore: timingCheck.score,
            matchingEvidence: evidence,
            candidateEvaluations,
            activationSucceeded: true,
            ...baseDiagnostics,
          },
          acceptedProposal: {
            action: 'start',
            interactionId: proposedAsset.id,
            participantIds: participantsCheck.matchedKeys,
            activeParticipantIds: startParticipantIdsList,
            mentionedOnlyCharacterIds: startMentionedIdsList,
            observerCharacterIds: startPassiveIdsList,
            ...(aiSceneInterpretation ? { sceneInterpretation: aiSceneInterpretation } : {}),
            ...(aiConfidence ? { confidence: aiConfidence } : {}),
            reason: rawReason || `Activated "${proposedAsset.name}"`,
          },
        };
      }
    }
  }

  // 3. Deterministic application-level contextual matching:
  // runs whenever AI omitted interactionUpdate, emitted 'none' (except explicit low-confidence uncertainty on Detect-Again),
  // active interaction changed participants, OR AI proposed a nonexistent/wrong asset while another valid asset genuinely matches!
  const allowContextualFallback =
    !(decisionSourceOverride === 'ai_redetect' && rawAction === 'none' && aiConfidence === 'low');

  if (allowContextualFallback && bestCandidate) {
    const snapshot =
      prevActive?.previousSceneState ||
      buildPreviousSceneSnapshot({
        previousTurn,
        currentScene,
        sceneTransition,
        sceneTransitionReason,
        resolvedSceneId,
        resolvedTurnCharacters,
        fallbackBackgroundId: resolvedBackgroundId,
        fallbackLocationName: resolvedLocationName,
        fallbackLocationDescription: resolvedLocationDescription,
        fallbackLighting: resolvedLighting,
      });

    const reasonText =
      bestCandidate.matchedTriggers.length > 0
        ? `Matched active interaction cues: ${bestCandidate.matchedTriggers.join(', ')}`
        : bestCandidate.evidence.length > 0
        ? `Application-level match (${bestCandidate.evidence.join(' · ')})`
        : `Matched active interaction "${bestCandidate.asset.name}" in current beat`;

    const nextActive: ActiveInteractionState = {
      interactionId: bestCandidate.asset.id,
      interactionName: bestCandidate.asset.name,
      interactionType: bestCandidate.asset.type,
      participantIds: bestCandidate.asset.participantIds,
      lifecycleState: 'active',
      startedAtTurnId: turnId,
      startedAt: Date.now(),
      reason: reasonText,
      source: decisionSourceOverride || 'automatic',
      previousSceneState: snapshot,
    };

    return {
      activeInteraction: nextActive,
      decision: {
        action: 'start',
        interactionId: bestCandidate.asset.id,
        interactionName: bestCandidate.asset.name,
        interactionType: bestCandidate.asset.type,
        participantIds: bestCandidate.asset.participantIds,
        matchedAssetDescription: bestCandidate.asset.description,
        source: decisionSourceOverride || 'contextual',
        reason: reasonText,
        currentBeatText,
        detectedAction: detectedActionLabel,
        detectedParticipantIds: startParticipantIdsList,
        passiveParticipantIds: startPassiveIdsList,
        mentionedCharacterIds: startMentionedIdsList,
        matchScore: bestCandidate.score,
        matchingEvidence: bestCandidate.evidence,
        candidateEvaluations,
        activationSucceeded: true,
        ...baseDiagnostics,
        ...(aiRejectionReason
          ? {
              aiProposedAction: rawAction,
              aiProposedInteractionId: rawInteractionId,
              aiProposalAccepted: false,
              aiProposalRejectionReason: aiRejectionReason,
            }
          : {}),
      },
      acceptedProposal: {
        action: 'start',
        interactionId: bestCandidate.asset.id,
        participantIds: bestCandidate.matchedKeys,
        reason: reasonText,
      },
    };
  }

  // If prevActive had an extra active participant join OR became location/visually incompatible and NO replacement asset matched, end prevActive!
  if (prevActive && prevActiveAsset) {
    const prevCheck = validateInteractionParticipants({
      interaction: prevActiveAsset,
      allCharacters,
      protagonistChar,
      playerProfile: playerCharacterProfile,
      extractedParticipants,
      isContinuingBeat: true,
    });
    if (!prevCheck.ok || prevActiveLocationOrVisualIncompatibleReason) {
      return {
        activeInteraction: null,
        restoredSceneSnapshot: prevActive.previousSceneState || null,
        decision: {
          action: 'end',
          interactionId: prevActive.interactionId,
          interactionName: prevActive.interactionName,
          interactionType: prevActive.interactionType,
          participantIds: prevActive.participantIds,
          matchedAssetDescription: prevActiveAsset.description,
          source: decisionSourceOverride || 'lifecycle_end',
          reason:
            prevActiveLocationOrVisualIncompatibleReason ||
            prevCheck.reason ||
            'Participant set changed; ended previous interaction.',
          currentBeatText,
          detectedAction: detectedActionLabel,
          detectedParticipantIds: startParticipantIdsList,
          passiveParticipantIds: startPassiveIdsList,
          mentionedCharacterIds: startMentionedIdsList,
          candidateEvaluations,
          activationSucceeded: false,
          ...baseDiagnostics,
          ...(aiRejectionReason
            ? {
                aiProposedAction: rawAction,
                aiProposedInteractionId: rawInteractionId,
                aiProposalAccepted: false,
                aiProposalRejectionReason: aiRejectionReason,
              }
            : {}),
        },
        acceptedProposal: {
          action: 'end',
          interactionId: prevActive.interactionId,
          reason:
            prevActiveLocationOrVisualIncompatibleReason ||
            prevCheck.reason ||
            'Participant set changed',
        },
      };
    }

    const continuedState: ActiveInteractionState = {
      ...prevActive,
      lastContinuedTurnId: turnId,
    };
    return {
      activeInteraction: continuedState,
      decision: {
        action: 'continue',
        interactionId: prevActive.interactionId,
        interactionName: prevActive.interactionName,
        interactionType: prevActive.interactionType,
        participantIds: prevActive.participantIds,
        matchedAssetDescription: prevActiveAsset.description,
        source: decisionSourceOverride || 'lifecycle_continue',
        reason: 'Retained ongoing interaction because replacement proposal was rejected.',
        currentBeatText,
        detectedAction: detectedActionLabel,
        detectedParticipantIds: detectedParticipantIdsList,
        passiveParticipantIds: passiveParticipantIdsList,
        mentionedCharacterIds: mentionedCharacterIdsList,
        candidateEvaluations,
        activationSucceeded: true,
        ...baseDiagnostics,
        ...(aiRejectionReason
          ? {
              aiProposedAction: rawAction,
              aiProposedInteractionId: rawInteractionId,
              aiProposalAccepted: false,
              aiProposalRejectionReason: aiRejectionReason,
            }
          : {}),
      },
    };
  }

  const firstRejectedReason =
    aiRejectionReason ||
    rawReason ||
    candidateEvaluations.find((c) => c.rejectionReason)?.rejectionReason ||
    'No active interaction matched in this beat.';

  return {
    activeInteraction: null,
    decision: {
      action: 'none',
      source: decisionSourceOverride || 'none',
      reason: firstRejectedReason,
      currentBeatText,
      detectedAction: detectedActionLabel,
      detectedParticipantIds: startParticipantIdsList,
      passiveParticipantIds: startPassiveIdsList,
      mentionedCharacterIds: startMentionedIdsList,
      candidateEvaluations,
      activationSucceeded: false,
      ...baseDiagnostics,
      ...(aiRejectionReason
        ? {
            aiProposedAction: rawAction,
            aiProposedInteractionId: rawInteractionId,
            aiProposalAccepted: false,
            aiProposalRejectionReason: aiRejectionReason,
          }
        : {}),
    },
  };
}

/**
 * Evaluates a single beat (backwards-compatible turn-level entry point).
 * For multi-segment turns, concatenates beat text only when no per-segment timeline is used,
 * or delegates to `evaluateTurnInteractionLifecycle` when `segments.length > 1`.
 */
export function evaluateInteractionLifecycle(
  params: EvaluateInteractionLifecycleParams
): EvaluateInteractionLifecycleResult {
  const { segments = [] } = params;
  if (segments.length > 1) {
    const turnResult = evaluateTurnInteractionLifecycle(params);
    return {
      activeInteraction: turnResult.activeInteraction,
      decision: turnResult.decision,
      acceptedProposal: turnResult.acceptedProposal,
      restoredSceneSnapshot: turnResult.restoredSceneSnapshot,
    };
  }

  const accessibleInteractions = filterInteractionsForBook(
    params.availableInteractions,
    params.activeBook,
    { enabledOnly: false }
  );
  const enabledInteractions = accessibleInteractions.filter((i) => i.enabled !== false);
  const protagonistChar = identifyProtagonistCharacter(
    params.allCharacters,
    params.playerCharacterProfile,
    params.activeBook
  );

  const singleSeg = segments[0];
  const narration = [params.narration, singleSeg?.narration].filter(Boolean).join(' ').trim();
  const dialogue = (singleSeg?.text || params.dialogue || '').trim();

  return evaluateSingleBeatInteraction({
    rawInteractionUpdate: singleSeg?.interactionUpdate || params.rawInteractionUpdate,
    enabledInteractions,
    allCharacters: params.allCharacters,
    playerCharacterProfile: params.playerCharacterProfile,
    currentScene: params.currentScene,
    prevActive: params.previousTurn?.activeInteraction || null,
    previousTurn: params.previousTurn,
    narration,
    dialogue,
    speaker: singleSeg?.speaker || params.speaker,
    speakerCharacterId: singleSeg?.characterId || params.speakerCharacterId,
    playerAction: params.playerAction || '',
    aiDirectionText: params.aiDirectionText,
    recentContextText: params.recentContextText,
    decisionSourceOverride: params.decisionSourceOverride,
    sceneTransition: Boolean(params.sceneTransition),
    sceneTransitionReason: params.sceneTransitionReason,
    resolvedBackgroundId: params.resolvedBackgroundId,
    resolvedLocationName: params.resolvedLocationName,
    resolvedLocationDescription: params.resolvedLocationDescription,
    resolvedLighting: params.resolvedLighting,
    resolvedSceneId: params.resolvedSceneId,
    resolvedTurnCharacters: params.resolvedTurnCharacters,
    turnId: params.turnId,
    protagonistChar,
  });
}

/**
 * Chronologically evaluates interaction lifecycle across all segments of a StoryTurn.
 * Guarantees an interaction only activates at the exact segment beat where it begins
 * (never on earlier planning/anticipation segments) and ends/restores at the exact segment where it stops.
 */
export function evaluateTurnInteractionLifecycle(
  params: EvaluateInteractionLifecycleParams
): EvaluateTurnInteractionLifecycleResult {
  const {
    rawInteractionUpdate,
    availableInteractions,
    activeBook,
    allCharacters,
    playerCharacterProfile,
    currentScene,
    previousTurn,
    narration = '',
    dialogue = '',
    speaker,
    speakerCharacterId,
    segments = [],
    playerAction = '',
    aiDirectionText = '',
    recentContextText = '',
    decisionSourceOverride,
    sceneTransition = false,
    sceneTransitionReason,
    resolvedSceneId,
    resolvedTurnCharacters,
    resolvedBackgroundId,
    resolvedLocationName,
    resolvedLocationDescription,
    resolvedLighting,
    turnId,
  } = params;

  const accessibleInteractions = filterInteractionsForBook(availableInteractions, activeBook, {
    enabledOnly: false,
  });
  const enabledInteractions = accessibleInteractions.filter((i) => i.enabled !== false);
  const protagonistChar = identifyProtagonistCharacter(
    allCharacters,
    playerCharacterProfile,
    activeBook
  );

  if (!segments || segments.length <= 1) {
    const singleSeg = segments?.[0];
    const res = evaluateSingleBeatInteraction({
      rawInteractionUpdate: singleSeg?.interactionUpdate || rawInteractionUpdate,
      enabledInteractions,
      allCharacters,
      playerCharacterProfile,
      currentScene,
      prevActive: previousTurn?.activeInteraction || null,
      previousTurn,
      narration: [narration, singleSeg?.narration].filter(Boolean).join(' ').trim(),
      dialogue: (singleSeg?.text || dialogue || '').trim(),
      speaker: singleSeg?.speaker || speaker,
      speakerCharacterId: singleSeg?.characterId || speakerCharacterId,
      playerAction,
      aiDirectionText,
      recentContextText,
      decisionSourceOverride,
      sceneTransition,
      sceneTransitionReason,
      resolvedBackgroundId,
      resolvedLocationName,
      resolvedLocationDescription,
      resolvedLighting,
      resolvedSceneId,
      resolvedTurnCharacters,
      turnId,
      protagonistChar,
    });
    return {
      ...res,
      segmentActiveInteractions: segments?.length === 1 ? [res.activeInteraction] : [],
      segmentDecisions: segments?.length === 1 ? [res.decision] : [],
    };
  }

  let runningActive: ActiveInteractionState | null = previousTurn?.activeInteraction || null;
  let startedWithinCurrentTurn = false;
  let finalDecision: TurnInteractionDecisionRecord = {
    action: 'none',
    source: 'none',
    reason: 'No active interaction in this beat.',
  };
  let finalAcceptedProposal: TurnInteractionProposal | undefined;
  let lastRestoredSnapshot: InteractionPreviousSceneSnapshot | null | undefined;
  const segmentActiveInteractions: Array<ActiveInteractionState | null> = [];
  const segmentDecisions: TurnInteractionDecisionRecord[] = [];

  const topAction =
    typeof rawInteractionUpdate?.action === 'string'
      ? rawInteractionUpdate.action.trim().toLowerCase()
      : undefined;
  const explicitStartIdx =
    typeof rawInteractionUpdate?.startSegmentIndex === 'number' &&
    Number.isInteger(rawInteractionUpdate.startSegmentIndex)
      ? Math.max(0, rawInteractionUpdate.startSegmentIndex)
      : undefined;
  const explicitEndIdx =
    typeof rawInteractionUpdate?.endSegmentIndex === 'number' &&
    Number.isInteger(rawInteractionUpdate.endSegmentIndex)
      ? Math.max(0, rawInteractionUpdate.endSegmentIndex)
      : undefined;

  let consumedTopStart = false;
  let consumedTopEnd = false;
  const priorTurnContextParts: string[] = recentContextText ? [recentContextText] : [];

  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    // Player action context applies most directly on the opening segment
    const segPlayerAction = idx === 0 ? playerAction : '';

    let segProposal: any = seg?.interactionUpdate;
    if (!segProposal && rawInteractionUpdate) {
      if (topAction === 'start') {
        if (explicitStartIdx !== undefined) {
          if (idx === explicitStartIdx) {
            segProposal = rawInteractionUpdate;
          }
        } else if (!consumedTopStart) {
          // Defer top-level start to the first segment whose timing & participants actually begin
          segProposal = rawInteractionUpdate;
        }
      } else if (topAction === 'end') {
        if (explicitEndIdx !== undefined) {
          if (idx === explicitEndIdx) {
            segProposal = rawInteractionUpdate;
          }
        } else if (!consumedTopEnd) {
          segProposal = rawInteractionUpdate;
        }
      } else if (topAction === 'continue' && idx === 0) {
        segProposal = rawInteractionUpdate;
      }
    }

    // Use each segment's reconciled authoritative physical location when available
    // so multi-segment location transitions end/update Type B assets on the exact segment where they occur.
    const segBackgroundId =
      seg.beatSceneState?.locationId || seg.backgroundId || resolvedBackgroundId;
    const segLocationName =
      seg.beatSceneState?.locationName || seg.locationName || resolvedLocationName;
    const segLocationDescription =
      seg.beatSceneState?.locationDescription || seg.locationDescription || resolvedLocationDescription;
    const segSceneTransition = Boolean(
      seg.sceneUpdate?.transition || (idx === segments.length - 1 ? sceneTransition : false)
    );
    const segSceneTransitionReason = seg.sceneUpdate?.reason || sceneTransitionReason;

    const segResult = evaluateSingleBeatInteraction({
      rawInteractionUpdate: segProposal,
      enabledInteractions,
      allCharacters,
      playerCharacterProfile,
      currentScene,
      prevActive: runningActive,
      previousTurn,
      narration: seg.narration || '',
      dialogue: seg.text || '',
      speaker: seg.speaker,
      speakerCharacterId: seg.characterId,
      playerAction: segPlayerAction,
      aiDirectionText,
      recentContextText: priorTurnContextParts.join(' '),
      decisionSourceOverride,
      startedWithinCurrentTurn,
      sceneTransition: segSceneTransition,
      sceneTransitionReason: segSceneTransitionReason,
      resolvedBackgroundId: segBackgroundId,
      resolvedLocationName: segLocationName,
      resolvedLocationDescription: segLocationDescription,
      resolvedLighting,
      resolvedSceneId,
      resolvedTurnCharacters,
      turnId,
      protagonistChar,
    });

    if (segResult.decision.action === 'start') {
      startedWithinCurrentTurn = true;
      if (topAction === 'start') consumedTopStart = true;
    }
    if (segResult.decision.action === 'end') {
      startedWithinCurrentTurn = false;
      if (topAction === 'end') consumedTopEnd = true;
    }

    runningActive = segResult.activeInteraction;
    segmentActiveInteractions.push(runningActive);
    segmentDecisions.push(segResult.decision);

    const segSummary = [seg.narration, seg.text].filter(Boolean).join(' ').trim();
    if (segSummary) {
      priorTurnContextParts.push(segSummary);
    }

    if (
      segResult.decision.action !== 'none' ||
      segResult.decision.aiProposalRejectionReason ||
      idx === segments.length - 1
    ) {
      // Preserve a meaningful start/end decision across trailing neutral segments unless ended later
      if (
        finalDecision.action === 'none' ||
        segResult.decision.action === 'start' ||
        segResult.decision.action === 'end'
      ) {
        finalDecision = segResult.decision;
      } else if (
        finalDecision.action === 'start' &&
        segResult.decision.action === 'continue'
      ) {
        // Keep the initial 'start' decision as the turn's headline event while continuing
        finalAcceptedProposal = finalAcceptedProposal || segResult.acceptedProposal;
      } else {
        finalDecision = segResult.decision;
      }
    }
    if (segResult.acceptedProposal) {
      if (
        !finalAcceptedProposal ||
        segResult.acceptedProposal.action === 'start' ||
        segResult.acceptedProposal.action === 'end'
      ) {
        finalAcceptedProposal = segResult.acceptedProposal;
      }
    }
    if (segResult.restoredSceneSnapshot) {
      lastRestoredSnapshot = segResult.restoredSceneSnapshot;
    }
  }

  return {
    activeInteraction: runningActive,
    decision: finalDecision,
    acceptedProposal: finalAcceptedProposal,
    restoredSceneSnapshot: runningActive ? null : lastRestoredSnapshot || null,
    segmentActiveInteractions,
    segmentDecisions,
  };
}

/**
 * Resolves the authoritative ActiveInteractionState for the currently displayed segment in StoryPlay.
 */
export function resolveActiveSegmentInteractionState(params: {
  turn: StoryTurn;
  activeSegment: StoryBeatSegment | null;
  segmentIndex?: number;
}): ActiveInteractionState | null {
  const { turn, activeSegment } = params;
  if (activeSegment && activeSegment.activeInteraction !== undefined) {
    return activeSegment.activeInteraction;
  }
  return turn.activeInteraction ?? null;
}
