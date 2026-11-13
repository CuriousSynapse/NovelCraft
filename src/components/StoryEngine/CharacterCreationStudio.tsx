import React, { useState } from 'react';
import {
  BookRecord,
  ImportedStoryRecord,
  PlayerCharacterProfile,
  BookInitializationWorkflow,
} from '../../types/vn';
import {
  Sparkles,
  Dices,
  Edit3,
  Check,
  ChevronRight,
  ArrowLeft,
  Scroll,
  Shield,
  Wand2,
  User,
  Heart,
  Feather,
} from 'lucide-react';

interface CharacterCreationStudioProps {
  book: BookRecord;
  story: ImportedStoryRecord;
  onUpdateStory: (updatedStory: ImportedStoryRecord, updatedBook: BookRecord) => Promise<void>;
  onComplete: () => void;
}

// Canonical random pools for Harry Potter / Fantasy characters
const HP_RANDOM_POOLS: Record<string, string[]> = {
  'Full Name': [
    'Cassian Blackwood',
    'Lyra Rosier',
    'Felix Vance',
    'Morrigan Gaunt',
    'Julian Avery',
    'Seraphina Carrow',
    'Theron Sallow',
    'Rowena Selwyn',
    'Alastair Greengrass',
    'Elowen Shafiq',
  ],
  'Blood Status': [
    'Pure-blood (Sacred Twenty-Eight lineage)',
    'Half-blood (Muggle-born father, Pure-blood mother)',
    'Half-blood (Wizard father, Muggle mother)',
    'Pure-blood (Impoverished ancient house)',
    'Muggle-born (First witch/wizard in family)',
  ],
  'House / Alignment': [
    'Slytherin — Cunning, ambitious, deeply loyal to chosen allies',
    'Ravenclaw — Intellectual, analytical, insatiably curious',
    'Gryffindor — Daring, chivalrous, fierce defender',
    'Hufflepuff — Tenacious, loyal, grounded in justice',
  ],
  'Appearance': [
    'Dark wavy hair, piercing silver eyes, sharp patrician features, and an observant demeanor',
    'Auburn hair, hazel-green eyes with gold flecks, light freckles, and a quiet posture',
    'Raven-black hair worn neatly, deep slate-grey eyes, tall and poised with a subtle scar on the wrist',
    'Pale platinum-blond hair, thoughtful azure eyes, neat Hogwarts robes with silver cuffs',
    'Chestnut curls, honey-colored eyes, expressive smile, and an effortless charm',
  ],
  'Wand': [
    '11½ inches, Black Walnut with Dragon Heartstring core, slightly yielding flexibility',
    '10¾ inches, Rowan with Phoenix Feather core, surprisingly swishy',
    '12 inches, Yew with Unicorn Hair core, unyielding',
    '11 inches, Ebony with Horned Serpent horn fragment core, rigid',
    '9½ inches, Vine wood with Thestral Tail Hair core, supple',
  ],
  'Patronus': [
    'Thestral — Symbolizing profound understanding of mortality and unseen truths',
    'Silver Fox — Cunning, evasive, and fiercely loyal to close companions',
    'Barn Owl — Quiet wisdom, nocturnal vigilance, and hidden instincts',
    'Black Mare — Independent, unbridled spirit with enduring loyalty',
    'Dragon — Fiery passion, formidable ambition, and protective instincts',
  ],
  'Personality Trait': [
    'Quietly observant, calculating, dry wit, fiercely protective of inner circle',
    'Insatiably inquisitive, philosophical, reserved until intrigued',
    'Charming, resourceful, hides inner turmoil behind courteous composure',
    'Defiant against arbitrary authority, fiercely principled, quietly brooding',
  ],
  'Magical Aptitude': [
    'Exceptional talent for Potions and Mind Arts (Occlumency)',
    'Prodigious instinctive mastery of Charms and Transfiguration',
    'Intuitive affinity for Ancient Runes and Defensive Magic',
    'Deep resonance with Care of Magical Creatures and Herbology',
    'Gifted in non-verbal spellcasting and tactical dueling',
  ],
  'Ambition': [
    'To uncover forbidden historical arcana and forge an independent legacy free of family expectations',
    'To master experimental alchemy and reinvent restorative potions',
    'To protect Hogwarts and those caught in the rising shadow of conflict',
    'To achieve mastery in ancient warding magic and explore forgotten magical realms',
  ],
  'Family Background': [
    'Ancient wizarding line burdened with high social expectations and dark ancestral secrets',
    'Modest half-blood household with a sprawling apothecary shop in Diagon Alley',
    'Outcast branch of a prominent pure-blood dynasty, determined to carve their own path',
    'Supportive Muggle-born upbringing, fascinated by the hidden wonders of wizarding Britain',
  ],
  'Boggart': [
    'A reflection of oneself powerless in the dark, stripped of magic and voice',
    'The burning crest of the ancestral manor, consumed by green fire',
    'Betrayal by those one trusted implicitly',
    'A spectral Dementor cloaked in suffocating fog',
  ],
};

export const CharacterCreationStudio: React.FC<CharacterCreationStudioProps> = ({
  book,
  story,
  onUpdateStory,
  onComplete,
}) => {
  const gameConfig = story.gameBibleConfig || book.gameBibleConfig;
  const initialWorkflow = story.initializationWorkflow || {
    state: 'awaiting_character_creation_method',
    creationMethod: undefined,
    requiredAttributes: gameConfig?.requiredAttributes || [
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
      'Boggart',
    ],
    currentAttributeIndex: 0,
    collectedAttributes: {},
    isConfirmed: false,
  };

  const attributesList: string[] =
    initialWorkflow.requiredAttributes && initialWorkflow.requiredAttributes.length > 0
      ? initialWorkflow.requiredAttributes
      : [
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
          'Boggart',
        ];

  // Local state for interactive editing
  const [method, setMethod] = useState<'random' | 'manual'>(
    initialWorkflow.creationMethod || 'random'
  );
  const [characterName, setCharacterName] = useState<string>(
    initialWorkflow.collectedAttributes?.['Full Name'] ||
      initialWorkflow.collectedAttributes?.['Name'] ||
      'Cassian Blackwood'
  );
  const [attributes, setAttributes] = useState<Record<string, string>>(() => {
    const existing = { ...(initialWorkflow.collectedAttributes || {}) };
    attributesList.forEach((attr) => {
      if (!existing[attr]) {
        // Pick a default or random initial value
        const pool = HP_RANDOM_POOLS[attr];
        existing[attr] = pool ? pool[0] : '';
      }
    });
    return existing;
  });

  const [step, setStep] = useState<'method' | 'attributes' | 'confirm'>(() => {
    if (initialWorkflow.state === 'awaiting_character_confirmation') return 'confirm';
    if (initialWorkflow.state === 'awaiting_character_details') return 'attributes';
    return 'method';
  });

  const [isSaving, setIsSaving] = useState(false);

  // Helper to roll random attributes
  const handleRollAllRandom = () => {
    const rolled: Record<string, string> = {};
    attributesList.forEach((attr) => {
      const pool = HP_RANDOM_POOLS[attr];
      if (pool && pool.length > 0) {
        const randIdx = Math.floor(Math.random() * pool.length);
        rolled[attr] = pool[randIdx];
      } else {
        rolled[attr] = attributes[attr] || `Unique ${attr} trait`;
      }
    });
    if (rolled['Full Name']) {
      setCharacterName(rolled['Full Name']);
    }
    setAttributes(rolled);
  };

  const handleRollSingle = (attr: string) => {
    const pool = HP_RANDOM_POOLS[attr];
    if (pool && pool.length > 0) {
      const filtered = pool.filter((val) => val !== attributes[attr]);
      const nextPool = filtered.length > 0 ? filtered : pool;
      const randIdx = Math.floor(Math.random() * nextPool.length);
      const chosen = nextPool[randIdx];
      setAttributes((prev) => ({ ...prev, [attr]: chosen }));
      if (attr === 'Full Name') {
        setCharacterName(chosen);
      }
    }
  };

  // Transition from Step 1 (Method) to Step 2 (Attributes)
  const handleSelectMethod = async (selectedMethod: 'random' | 'manual') => {
    setMethod(selectedMethod);
    let updatedAttributes = { ...attributes };

    if (selectedMethod === 'random') {
      // Roll fresh attributes
      attributesList.forEach((attr) => {
        const pool = HP_RANDOM_POOLS[attr];
        if (pool && pool.length > 0) {
          const randIdx = Math.floor(Math.random() * pool.length);
          updatedAttributes[attr] = pool[randIdx];
        }
      });
      if (updatedAttributes['Full Name']) {
        setCharacterName(updatedAttributes['Full Name']);
      }
      setAttributes(updatedAttributes);
    } else {
      // Manual mode: start with clean or existing inputs
      if (!updatedAttributes['Full Name']) {
        updatedAttributes['Full Name'] = characterName || '';
      }
    }

    const updatedWorkflow: BookInitializationWorkflow = {
      ...initialWorkflow,
      state: 'awaiting_character_details',
      creationMethod: selectedMethod,
      collectedAttributes: updatedAttributes,
    };

    setStep('attributes');

    // Persist step to IndexedDB so refresh stays on attributes
    try {
      await onUpdateStory(
        { ...story, initializationWorkflow: updatedWorkflow },
        { ...book, initializationWorkflow: updatedWorkflow }
      );
    } catch (e) {
      console.warn('Could not persist workflow step:', e);
    }
  };

  // Transition from Step 2 (Attributes) to Step 3 (Confirmation Review)
  const handleProceedToReview = async () => {
    const finalizedAttributes = { ...attributes, 'Full Name': characterName || attributes['Full Name'] || 'Unknown' };

    const updatedWorkflow: BookInitializationWorkflow = {
      ...initialWorkflow,
      state: 'awaiting_character_confirmation',
      creationMethod: method,
      collectedAttributes: finalizedAttributes,
    };

    setStep('confirm');

    try {
      await onUpdateStory(
        { ...story, initializationWorkflow: updatedWorkflow },
        { ...book, initializationWorkflow: updatedWorkflow }
      );
    } catch (e) {
      console.warn('Could not persist workflow step:', e);
    }
  };

  // Final Confirmation: Launch Story
  const handleConfirmAndLaunch = async () => {
    try {
      setIsSaving(true);
      const startingScene = gameConfig?.startingSceneName || 'One Month Before Hogwarts Begins — The Owl Post';

      const playerProfile: PlayerCharacterProfile = {
        name: characterName || attributes['Full Name'] || 'Protagonist',
        creationMethod: method,
        attributes: { ...attributes, 'Full Name': characterName },
        startingScene,
        startingFavorability: gameConfig?.initialFavorability,
        confirmedAt: Date.now(),
      };

      const completedWorkflow: BookInitializationWorkflow = {
        state: 'story_in_progress',
        creationMethod: method,
        requiredAttributes: attributesList,
        collectedAttributes: playerProfile.attributes,
        isConfirmed: true,
      };

      // Set up the starting continuation point with the created character's opening scene
      const updatedContinuation = {
        lastSpeaker: 'Narrator',
        lastDialogue: startingScene,
        narration: `${startingScene}\n\nLetters from Hogwarts School of Witchcraft and Wizardry arrive by owl post. The parchment envelope is addressed to ${playerProfile.name}.`,
        backgroundId: story.continuationPoint?.backgroundId || 'bedroom_night',
        characters: [],
        choices: [
          {
            id: 'c1',
            text: 'Break the Wax Seal & Read the Letter',
            promptHint: `Open the Hogwarts acceptance letter delivered to ${playerProfile.name} and read the contents.`,
          },
          {
            id: 'c2',
            text: 'Inspect the Owl & Envelope Carefully',
            promptHint: `Examine the emerald ink and heavy parchment addressed to ${playerProfile.name} before opening.`,
          },
        ],
      };

      const updatedStory: ImportedStoryRecord = {
        ...story,
        playerCharacterProfile: playerProfile,
        initializationWorkflow: completedWorkflow,
        continuationPoint: updatedContinuation,
        updatedAt: Date.now(),
      };

      const updatedBook: BookRecord = {
        ...book,
        playerCharacterProfile: playerProfile,
        initializationWorkflow: completedWorkflow,
        currentChapter: 'The Owl Post',
        updatedAt: Date.now(),
      };

      await onUpdateStory(updatedStory, updatedBook);
      onComplete();
    } catch (err) {
      console.error('Failed to confirm character creation:', err);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-full w-full bg-slate-950 text-slate-100 flex flex-col justify-start items-center p-4 md:p-8 overflow-y-auto">
      <div className="max-w-3xl w-full bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col my-4">
        {/* Top Header Banner */}
        <div className="bg-gradient-to-r from-amber-950/80 via-slate-900 to-indigo-950/80 p-6 border-b border-amber-900/30">
          <div className="flex items-center gap-3 mb-2">
            <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
              Interactive Setup
            </span>
            <span className="text-xs text-slate-400">
              {book.universe} • {book.title}
            </span>
          </div>

          <h2 className="text-2xl md:text-3xl font-serif font-bold text-slate-100 flex items-center gap-3">
            <Wand2 className="w-7 h-7 text-amber-400 shrink-0" />
            <span>Character Creation &amp; Initialization</span>
          </h2>

          <p className="text-xs md:text-sm text-slate-300 mt-2 leading-relaxed">
            {gameConfig?.title || 'Operational Game Bible'} defines explicit character creation parameters.
            Complete character setup before embarking on your adventure.
          </p>

          {/* Stepper Indicator */}
          <div className="flex items-center gap-2 mt-5 text-xs">
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                step === 'method'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'bg-slate-800/80 text-slate-300'
              }`}
            >
              <span>1. Creation Mode</span>
            </div>
            <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                step === 'attributes'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'bg-slate-800/80 text-slate-300'
              }`}
            >
              <span>2. {attributesList.length} Attributes</span>
            </div>
            <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                step === 'confirm'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'bg-slate-800/80 text-slate-300'
              }`}
            >
              <span>3. Review &amp; Launch</span>
            </div>
          </div>
        </div>

        {/* STEP 1: Choose Creation Method */}
        {step === 'method' && (
          <div className="p-6 md:p-8 space-y-6">
            <div className="text-center space-y-2 max-w-xl mx-auto">
              <h3 className="text-lg font-serif font-semibold text-slate-100">
                How would you like to build your protagonist?
              </h3>
              <p className="text-xs text-slate-400">
                As prescribed in the Game Bible, you may roll a canonical random profile or customize each attribute manually.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
              {/* Option A: Random Generation */}
              <button
                type="button"
                onClick={() => handleSelectMethod('random')}
                className="group p-6 rounded-2xl bg-slate-950/70 border border-slate-800 hover:border-amber-500/60 transition-all text-left flex flex-col justify-between hover:bg-slate-850 hover:shadow-xl cursor-pointer"
              >
                <div>
                  <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-4 group-hover:scale-105 transition-transform">
                    <Dices className="w-6 h-6" />
                  </div>
                  <h4 className="text-base font-serif font-bold text-slate-100 group-hover:text-amber-300 transition-colors">
                    🎲 Random Character Generation
                  </h4>
                  <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                    The Sorting Quill rolls a complete, canonically rich profile with authentic Hogwarts wand woods, Patronuses, bloodlines, and nuanced traits.
                  </p>
                </div>
                <div className="mt-6 flex items-center gap-2 text-xs font-semibold text-amber-400 group-hover:translate-x-1 transition-transform">
                  <span>Roll Random Profile</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>

              {/* Option B: Manual Creation */}
              <button
                type="button"
                onClick={() => handleSelectMethod('manual')}
                className="group p-6 rounded-2xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/60 transition-all text-left flex flex-col justify-between hover:bg-slate-850 hover:shadow-xl cursor-pointer"
              >
                <div>
                  <div className="w-12 h-12 rounded-xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400 mb-4 group-hover:scale-105 transition-transform">
                    <Edit3 className="w-6 h-6" />
                  </div>
                  <h4 className="text-base font-serif font-bold text-slate-100 group-hover:text-indigo-300 transition-colors">
                    ✍️ Manual Character Creation
                  </h4>
                  <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                    Carefully define your character&apos;s full name, house allegiance, wand specifications, and ambitions attribute by attribute.
                  </p>
                </div>
                <div className="mt-6 flex items-center gap-2 text-xs font-semibold text-indigo-400 group-hover:translate-x-1 transition-transform">
                  <span>Enter Details Manually</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Configure Attributes */}
        {step === 'attributes' && (
          <div className="p-6 md:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-lg font-serif font-semibold text-slate-100 flex items-center gap-2">
                  <span>Character Attributes</span>
                  <span className="text-xs font-normal text-amber-400 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/20">
                    Mode: {method === 'random' ? 'Randomized' : 'Manual'}
                  </span>
                </h3>
                <p className="text-xs text-slate-400">
                  Refine the parameters below before confirming your character sheet.
                </p>
              </div>

              {method === 'random' && (
                <button
                  type="button"
                  onClick={handleRollAllRandom}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 hover:text-amber-200 text-xs font-semibold rounded-xl border border-amber-500/30 flex items-center gap-2 transition-colors cursor-pointer shrink-0"
                >
                  <Dices className="w-4 h-4 text-amber-400" />
                  <span>Reroll All Attributes</span>
                </button>
              )}
            </div>

            {/* Protagonist Name Primary Field */}
            <div className="bg-slate-950/80 p-4 rounded-xl border border-amber-500/30 space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center justify-between">
                <span>Protagonist Full Name *</span>
                {HP_RANDOM_POOLS['Full Name'] && (
                  <button
                    type="button"
                    onClick={() => handleRollSingle('Full Name')}
                    className="text-[11px] text-slate-400 hover:text-amber-400 flex items-center gap-1 font-normal"
                  >
                    <Dices className="w-3 h-3" />
                    <span>Random Name</span>
                  </button>
                )}
              </label>
              <input
                type="text"
                value={characterName}
                onChange={(e) => {
                  setCharacterName(e.target.value);
                  setAttributes((prev) => ({ ...prev, 'Full Name': e.target.value }));
                }}
                placeholder="e.g. Cassian Blackwood"
                className="w-full px-3.5 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-slate-100 text-sm focus:outline-none focus:border-amber-500"
              />
            </div>

            {/* List of remaining attributes */}
            <div className="space-y-4 max-h-[50vh] overflow-y-auto pr-2">
              {attributesList
                .filter((attr) => attr !== 'Full Name' && attr !== 'Name')
                .map((attr, idx) => {
                  const hasPool = !!HP_RANDOM_POOLS[attr];
                  return (
                    <div
                      key={attr}
                      className="bg-slate-950/50 p-3.5 rounded-xl border border-slate-800 space-y-2 hover:border-slate-700 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-200 flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-slate-800 text-[10px] flex items-center justify-center font-mono text-slate-400">
                            {idx + 2}
                          </span>
                          <span>{attr}</span>
                        </label>
                        {hasPool && (
                          <button
                            type="button"
                            onClick={() => handleRollSingle(attr)}
                            className="text-[11px] text-slate-400 hover:text-amber-400 flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Dices className="w-3 h-3" />
                            <span>Roll Value</span>
                          </button>
                        )}
                      </div>

                      <textarea
                        rows={2}
                        value={attributes[attr] || ''}
                        onChange={(e) =>
                          setAttributes((prev) => ({ ...prev, [attr]: e.target.value }))
                        }
                        placeholder={`Enter details for ${attr}...`}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700/80 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-500 resize-none"
                      />
                    </div>
                  );
                })}
            </div>

            {/* Bottom Actions */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setStep('method')}
                className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Change Mode</span>
              </button>

              <button
                type="button"
                onClick={handleProceedToReview}
                className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-md flex items-center gap-2 transition-colors cursor-pointer"
              >
                <span>Review Character Sheet</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Full Review & Confirmation */}
        {step === 'confirm' && (
          <div className="p-6 md:p-8 space-y-6">
            <div className="text-center space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
                Official Character Sheet
              </span>
              <h3 className="text-xl md:text-2xl font-serif font-bold text-slate-100">
                {characterName || 'Unknown Protagonist'}
              </h3>
              <p className="text-xs text-slate-400">
                Starting Scene: &ldquo;{gameConfig?.startingSceneName || 'One Month Before Hogwarts Begins — The Owl Post'}&rdquo;
              </p>
            </div>

            {/* Visual Parchment Card */}
            <div className="bg-slate-950 rounded-2xl border border-amber-500/40 p-5 md:p-6 shadow-xl space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {Object.entries(attributes).map(([key, val]) => (
                  <div
                    key={key}
                    className="p-3 bg-slate-900/80 rounded-xl border border-slate-800/80 flex flex-col justify-between"
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400/90 mb-1">
                      {key}
                    </span>
                    <p className="text-slate-200 text-xs leading-relaxed font-sans">
                      {val || '—'}
                    </p>
                  </div>
                ))}
              </div>

              {gameConfig?.initialFavorability && Object.keys(gameConfig.initialFavorability).length > 0 && (
                <div className="pt-3 border-t border-slate-800">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
                    Initial Canon Favorability Ratings
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(gameConfig.initialFavorability).map(([char, rating]) => (
                      <span
                        key={char}
                        className="px-2.5 py-1 bg-slate-900 border border-slate-700/80 rounded-lg text-xs text-slate-300 flex items-center gap-1.5"
                      >
                        <Heart className="w-3 h-3 text-rose-400" />
                        <span>{char}:</span>
                        <strong className="text-amber-300 font-mono">{rating}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Launch Actions */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setStep('attributes')}
                className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Modify Details</span>
              </button>

              <button
                type="button"
                onClick={handleConfirmAndLaunch}
                disabled={isSaving}
                className="px-7 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-slate-950 font-bold text-sm shadow-xl flex items-center gap-2.5 transition-all cursor-pointer disabled:opacity-50"
              >
                <Check className="w-5 h-5" />
                <span>Confirm Character &amp; Launch Story</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
