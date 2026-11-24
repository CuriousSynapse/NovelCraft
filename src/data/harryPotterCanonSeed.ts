import {
  CanonCollection,
  CanonEntityEntry,
  CanonSourceReference,
} from '../types/vn';

const SEED_TS = 1730000000000;

const OFFICIAL_CANON_SRC: CanonSourceReference = {
  title: 'Harry Potter Novels & Official Wizarding World Canon',
  url: 'https://www.harrypotter.com/',
  publisher: 'Bloomsbury / Pottermore / Wizarding World',
  sourceType: 'wizarding_world',
  reliability: 'authoritative',
};

const LEXICON_SRC: CanonSourceReference = {
  title: 'The Harry Potter Lexicon',
  url: 'https://www.hp-lexicon.org/',
  publisher: 'The Harry Potter Lexicon',
  sourceType: 'hp_lexicon',
  reliability: 'authoritative',
};

function hpEntry(
  partial: Omit<
    CanonEntityEntry,
    'universeId' | 'sourceReferences' | 'verificationStatus' | 'createdAt' | 'updatedAt'
  > & { sourceReferences?: CanonSourceReference[] }
): CanonEntityEntry {
  return {
    universeId: 'canon_harry_potter',
    sourceReferences: partial.sourceReferences || [OFFICIAL_CANON_SRC, LEXICON_SRC],
    verificationStatus: 'verified_canon',
    createdAt: SEED_TS,
    updatedAt: SEED_TS,
    ...partial,
  };
}

export const HARRY_POTTER_CANON_ENTRIES: CanonEntityEntry[] = [
  // =========================================================================
  // HOUSES (4)
  // =========================================================================
  hpEntry({
    id: 'hp_house_gryffindor',
    category: 'house',
    canonicalName: 'Gryffindor',
    aliases: ['Gryffindor House', 'House of Gryffindor'],
    attributes: {
      founder: 'Godric Gryffindor',
      colors: 'Scarlet and gold',
      emblem: 'Lion',
      element: 'Fire',
      headOfHouse: 'Minerva McGonagall',
      ghost: 'Nearly Headless Nick (Sir Nicholas de Mimsy-Porpington)',
      commonRoom: 'Gryffindor Tower (behind the Fat Lady portrait)',
      traits: 'Courage, bravery, nerve, chivalry',
    },
    description:
      'One of the four Hogwarts houses, founded by Godric Gryffindor, valuing courage, daring, nerve, and chivalry.',
    keyTraits: ['brave', 'chivalrous', 'daring', 'loyal'],
  }),
  hpEntry({
    id: 'hp_house_slytherin',
    category: 'house',
    canonicalName: 'Slytherin',
    aliases: ['Slytherin House', 'House of Slytherin'],
    attributes: {
      founder: 'Salazar Slytherin',
      colors: 'Emerald green and silver',
      emblem: 'Serpent',
      element: 'Water',
      headOfHouse: 'Severus Snape (succeeded later by Horace Slughorn)',
      ghost: 'The Bloody Baron',
      commonRoom: 'Slytherin Dungeon (beneath the Black Lake)',
      traits: 'Ambition, cunning, resourcefulness, leadership',
    },
    description:
      'One of the four Hogwarts houses, founded by Salazar Slytherin, valuing ambition, cunning, resourcefulness, and self-preservation.',
    keyTraits: ['ambitious', 'cunning', 'resourceful', 'proud'],
  }),
  hpEntry({
    id: 'hp_house_ravenclaw',
    category: 'house',
    canonicalName: 'Ravenclaw',
    aliases: ['Ravenclaw House', 'House of Ravenclaw'],
    attributes: {
      founder: 'Rowena Ravenclaw',
      colors: 'Blue and bronze',
      emblem: 'Eagle',
      element: 'Air',
      headOfHouse: 'Filius Flitwick',
      ghost: 'The Grey Lady (Helena Ravenclaw)',
      commonRoom: 'Ravenclaw Tower (entered by answering a riddle)',
      traits: 'Intelligence, wit, wisdom, learning, creativity',
    },
    description:
      'One of the four Hogwarts houses, founded by Rowena Ravenclaw, valuing intelligence, wit, learning, and originality.',
    keyTraits: ['intelligent', 'analytical', 'curious', 'creative'],
  }),
  hpEntry({
    id: 'hp_house_hufflepuff',
    category: 'house',
    canonicalName: 'Hufflepuff',
    aliases: ['Hufflepuff House', 'House of Hufflepuff'],
    attributes: {
      founder: 'Helga Hufflepuff',
      colors: 'Yellow and black',
      emblem: 'Badger',
      element: 'Earth',
      headOfHouse: 'Pomona Sprout',
      ghost: 'The Fat Friar',
      commonRoom: 'Hufflepuff Basement (near the Hogwarts kitchens)',
      traits: 'Hard work, patience, dedication, loyalty, fair play',
    },
    description:
      'One of the four Hogwarts houses, founded by Helga Hufflepuff, valuing dedication, patience, loyalty, and fair play.',
    keyTraits: ['loyal', 'patient', 'hard-working', 'fair'],
  }),

  // =========================================================================
  // CHARACTERS
  // =========================================================================
  hpEntry({
    id: 'hp_char_harry_potter',
    category: 'character',
    canonicalName: 'Harry Potter',
    aliases: ['Harry James Potter', 'Harry', 'The Boy Who Lived'],
    attributes: {
      house: 'Gryffindor',
      born: '31 July 1980',
      bloodStatus: 'Half-blood',
      parents: 'James Potter and Lily Potter (née Evans)',
      godfather: 'Sirius Black',
      wand: '11 inches, holly, phoenix feather core',
      patronus: 'Stag',
    },
    description:
      'Orphaned son of James and Lily Potter who survived Lord Voldemort’s Killing Curse as an infant, Sorted into Gryffindor in 1991.',
    keyTraits: ['brave', 'impulsive', 'protective', 'resilient'],
    relationships: [
      { targetId: 'hp_char_hermione_granger', targetName: 'Hermione Granger', relation: 'Best friend' },
      { targetId: 'hp_char_ron_weasley', targetName: 'Ron Weasley', relation: 'Best friend' },
      { targetId: 'hp_char_sirius_black', targetName: 'Sirius Black', relation: 'Godfather' },
    ],
  }),
  hpEntry({
    id: 'hp_char_hermione_granger',
    category: 'character',
    canonicalName: 'Hermione Granger',
    aliases: ['Hermione Jean Granger', 'Hermione', 'Miss Granger', 'Granger'],
    attributes: {
      house: 'Gryffindor',
      born: '19 September 1979',
      bloodStatus: 'Muggle-born',
      parents: 'Two Muggle dentists (Mr. and Mrs. Granger)',
      wand: '10¾ inches, vine wood, dragon heartstring core',
      patronus: 'Otter',
      pet: 'Crookshanks (half-Kneazle cat, from third year)',
    },
    description:
      'Brilliant Muggle-born witch Sorted into Gryffindor (not Ravenclaw) in 1991; fiercely loyal, studious, and quick-thinking under pressure.',
    keyTraits: ['intelligent', 'diligent', 'principled', 'loyal', 'outspoken'],
    relationships: [
      { targetId: 'hp_char_harry_potter', targetName: 'Harry Potter', relation: 'Best friend' },
      { targetId: 'hp_char_ron_weasley', targetName: 'Ron Weasley', relation: 'Best friend / future spouse' },
    ],
  }),
  hpEntry({
    id: 'hp_char_ron_weasley',
    category: 'character',
    canonicalName: 'Ron Weasley',
    aliases: ['Ronald Bilius Weasley', 'Ronald Weasley', 'Ron', 'Weasley'],
    attributes: {
      house: 'Gryffindor',
      born: '1 March 1980',
      bloodStatus: 'Pure-blood',
      parents: 'Arthur Weasley and Molly Weasley',
      patronus: 'Jack Russell terrier',
    },
    description:
      'Sixth son of Arthur and Molly Weasley, Sorted into Gryffindor in 1991, known for loyalty, wizard chess strategy, and dry humor.',
    keyTraits: ['loyal', 'humorous', 'protective', 'strategic at chess'],
    relationships: [
      { targetId: 'hp_char_harry_potter', targetName: 'Harry Potter', relation: 'Best friend' },
      { targetId: 'hp_char_hermione_granger', targetName: 'Hermione Granger', relation: 'Best friend / future spouse' },
    ],
  }),
  hpEntry({
    id: 'hp_char_draco_malfoy',
    category: 'character',
    canonicalName: 'Draco Malfoy',
    aliases: ['Draco Lucius Malfoy', 'Draco', 'Malfoy'],
    attributes: {
      house: 'Slytherin',
      born: '5 June 1980',
      bloodStatus: 'Pure-blood',
      parents: 'Lucius Malfoy and Narcissa Malfoy (née Black)',
      wand: '10 inches, hawthorn, unicorn hair core',
      role: 'Slytherin Prefect (fifth year onward); Seeker for Slytherin Quidditch team',
    },
    description:
      'Only child of Lucius and Narcissa Malfoy, Sorted into Slytherin in 1991; raised in pure-blood privilege with aristocratic pride and guarded ambition.',
    keyTraits: ['proud', 'ambitious', 'guarded', 'calculating'],
    relationships: [
      { targetId: 'hp_char_lucius_malfoy', targetName: 'Lucius Malfoy', relation: 'Father' },
      { targetId: 'hp_char_narcissa_malfoy', targetName: 'Narcissa Malfoy', relation: 'Mother' },
      { targetId: 'hp_char_blaise_zabini', targetName: 'Blaise Zabini', relation: 'Slytherin classmate' },
    ],
  }),
  hpEntry({
    id: 'hp_char_luna_lovegood',
    category: 'character',
    canonicalName: 'Luna Lovegood',
    aliases: ['Luna', 'Lovegood'],
    attributes: {
      house: 'Ravenclaw',
      born: '13 February 1981',
      bloodStatus: 'Pure-blood or Half-blood (daughter of wizard Xenophilius Lovegood and witch Pandora Lovegood)',
      parents: 'Xenophilius Lovegood and Pandora Lovegood',
      patronus: 'Hare',
      hogwartsYear: 'One year below Harry Potter (started Hogwarts in 1992)',
    },
    description:
      'Dreamy, perceptive Ravenclaw witch one year below Harry Potter; candid, unbothered by ridicule, and deeply loyal to her friends.',
    keyTraits: ['eccentric', 'candid', 'observant', 'serene', 'loyal'],
  }),
  hpEntry({
    id: 'hp_char_blaise_zabini',
    category: 'character',
    canonicalName: 'Blaise Zabini',
    aliases: ['Blaise', 'Zabini'],
    attributes: {
      house: 'Slytherin',
      hogwartsYear: 'Same year as Harry Potter and Draco Malfoy (started Hogwarts in 1991)',
      bloodStatus: 'Pure-blood or Half-blood (aristocratic wizarding background; canonical mother married seven times)',
      membership: 'Slug Club member (invited by Horace Slughorn)',
    },
    description:
      'Slytherin student in Harry Potter’s year; composed, vain, observant, and detached from foolish bravado.',
    keyTraits: ['composed', 'observant', 'aristocratic', 'guarded'],
  }),
  hpEntry({
    id: 'hp_char_neville_longbottom',
    category: 'character',
    canonicalName: 'Neville Longbottom',
    aliases: ['Neville', 'Longbottom'],
    attributes: {
      house: 'Gryffindor',
      born: '30 July 1980',
      bloodStatus: 'Pure-blood',
      parents: 'Frank Longbottom and Alice Longbottom',
      strength: 'Herbology',
    },
    description:
      'Gryffindor student raised by his grandmother Augusta Longbottom after his Auror parents were incapacitated; grows into a courageous leader.',
    keyTraits: ['kind', 'steadfast', 'courageous', 'gifted at Herbology'],
  }),
  hpEntry({
    id: 'hp_char_ginny_weasley',
    category: 'character',
    canonicalName: 'Ginny Weasley',
    aliases: ['Ginevra Molly Weasley', 'Ginevra Weasley', 'Ginny'],
    attributes: {
      house: 'Gryffindor',
      born: '11 August 1981',
      bloodStatus: 'Pure-blood',
      parents: 'Arthur Weasley and Molly Weasley',
      patronus: 'Horse',
      hogwartsYear: 'One year below Harry Potter (started Hogwarts in 1992)',
    },
    description:
      'Youngest child and only daughter of the Weasley family; spirited, athletic Gryffindor skilled at hexes and Quidditch.',
    keyTraits: ['spirited', 'fearless', 'sharp-tongued', 'athletic'],
  }),
  hpEntry({
    id: 'hp_char_albus_dumbledore',
    category: 'character',
    canonicalName: 'Albus Dumbledore',
    aliases: ['Albus Percival Wulfric Brian Dumbledore', 'Professor Dumbledore', 'Dumbledore'],
    attributes: {
      house: 'Gryffindor',
      bloodStatus: 'Half-blood',
      role: 'Headmaster of Hogwarts School of Witchcraft and Wizardry; former Transfiguration Professor',
      wand: 'Elder Wand (15 inches, elder, Thestral tail hair core)',
      patronus: 'Phoenix',
      familiar: 'Fawkes (phoenix)',
    },
    description:
      'Headmaster of Hogwarts and Chief Warlock of the Wizengamot; legendary wizard known for defeating Grindelwald in 1945.',
    keyTraits: ['wise', 'enigmatic', 'calm', 'strategic'],
  }),
  hpEntry({
    id: 'hp_char_minerva_mcgonagall',
    category: 'character',
    canonicalName: 'Minerva McGonagall',
    aliases: ['Professor McGonagall', 'McGonagall', 'Deputy Headmistress'],
    attributes: {
      house: 'Gryffindor',
      bloodStatus: 'Half-blood',
      role: 'Deputy Headmistress, Head of Gryffindor House, Professor of Transfiguration',
      animagus: 'Registered tabby cat Animagus',
      patronus: 'Cat',
    },
    description:
      'Strict yet deeply fair Transfiguration professor, Head of Gryffindor House, and Deputy Headmistress of Hogwarts.',
    keyTraits: ['strict', 'fair', 'dry-witted', 'formidable'],
  }),
  hpEntry({
    id: 'hp_char_severus_snape',
    category: 'character',
    canonicalName: 'Severus Snape',
    aliases: ['Professor Snape', 'Snape', 'Half-Blood Prince'],
    attributes: {
      house: 'Slytherin',
      born: '9 January 1960',
      bloodStatus: 'Half-blood',
      role: 'Potions Master and Head of Slytherin House (later Defence Against the Dark Arts Professor and Headmaster)',
      patronus: 'Doe',
    },
    description:
      'Potions Master and Head of Slytherin House; acerbic, guarded master of Occlumency and Legilimency.',
    keyTraits: ['guarded', 'acerbic', 'brilliant at Potions', 'stoic'],
  }),
  hpEntry({
    id: 'hp_char_rubeus_hagrid',
    category: 'character',
    canonicalName: 'Rubeus Hagrid',
    aliases: ['Hagrid'],
    attributes: {
      house: 'Gryffindor',
      species: 'Half-giant',
      role: 'Keeper of Keys and Grounds at Hogwarts; later Care of Magical Creatures Professor',
    },
    description:
      'Half-giant Keeper of Keys and Grounds at Hogwarts who holds fierce loyalty to Albus Dumbledore and deep affection for dangerous magical creatures.',
    keyTraits: ['warm-hearted', 'fiercely loyal', 'fond of magical beasts'],
  }),
  hpEntry({
    id: 'hp_char_sirius_black',
    category: 'character',
    canonicalName: 'Sirius Black',
    aliases: ['Sirius', 'Padfoot', 'Snuffles'],
    attributes: {
      house: 'Gryffindor',
      bloodStatus: 'Pure-blood',
      family: 'House of Black (rebelled against family ideology)',
      animagus: 'Unregistered large black dog Animagus',
      godson: 'Harry Potter',
    },
    description:
      'First member of the Noble and Most Ancient House of Black to be Sorted into Gryffindor; James Potter’s best friend and Harry’s godfather.',
    keyTraits: ['reckless', 'loyal', 'defiant', 'protective'],
  }),
  hpEntry({
    id: 'hp_char_remus_lupin',
    category: 'character',
    canonicalName: 'Remus Lupin',
    aliases: ['Remus John Lupin', 'Professor Lupin', 'Moony'],
    attributes: {
      house: 'Gryffindor',
      bloodStatus: 'Half-blood',
      affliction: 'Werewolf',
      role: 'Defence Against the Dark Arts Professor (1993–1994); Marauder',
      patronus: 'Wolf',
    },
    description:
      'Gentle, perceptive Gryffindor Marauder and accomplished Defence Against the Dark Arts teacher living with lycanthropy.',
    keyTraits: ['empathetic', 'composed', 'scholarly', 'guarded'],
  }),
  hpEntry({
    id: 'hp_char_cho_chang',
    category: 'character',
    canonicalName: 'Cho Chang',
    aliases: ['Cho'],
    attributes: {
      house: 'Ravenclaw',
      hogwartsYear: 'One year above Harry Potter (started Hogwarts in 1990)',
      role: 'Seeker for Ravenclaw Quidditch team',
      patronus: 'Swan',
    },
    description:
      'Ravenclaw Seeker one year ahead of Harry Potter.',
    keyTraits: ['athletic', 'sensitive', 'polite'],
  }),
  hpEntry({
    id: 'hp_char_cedric_diggory',
    category: 'character',
    canonicalName: 'Cedric Diggory',
    aliases: ['Cedric', 'Diggory'],
    attributes: {
      house: 'Hufflepuff',
      parents: 'Amos Diggory',
      role: 'Hufflepuff Prefect, Quidditch Seeker and Captain, Hogwarts Triwizard Champion (1994–1995)',
    },
    description:
      'Honourable, talented Hufflepuff Prefect and Triwizard Champion selected alongside Harry Potter in 1994.',
    keyTraits: ['honourable', 'modest', 'capable', 'fair'],
  }),
  hpEntry({
    id: 'hp_char_pansy_parkinson',
    category: 'character',
    canonicalName: 'Pansy Parkinson',
    aliases: ['Pansy', 'Parkinson'],
    attributes: {
      house: 'Slytherin',
      hogwartsYear: 'Same year as Harry Potter and Draco Malfoy (started Hogwarts in 1991)',
      role: 'Slytherin Prefect (fifth year onward)',
    },
    description:
      'Slytherin student and Prefect in Draco Malfoy’s circle.',
    keyTraits: ['sharp-tongued', 'status-conscious', 'partisan'],
  }),
  hpEntry({
    id: 'hp_char_tom_riddle',
    category: 'character',
    canonicalName: 'Lord Voldemort',
    aliases: ['Tom Marvolo Riddle', 'Tom Riddle', 'Voldemort', 'You-Know-Who', 'The Dark Lord'],
    attributes: {
      house: 'Slytherin',
      born: '31 December 1926',
      bloodStatus: 'Half-blood (son of Merope Gaunt and Muggle Tom Riddle Sr.)',
      wand: '13½ inches, yew, phoenix feather core (twin to Harry Potter’s wand)',
      ancestry: 'Last known descendant of Salazar Slytherin through the Gaunt family',
    },
    description:
      'Dark wizard born Tom Marvolo Riddle, Sorted into Slytherin, obsessed with immortality through Horcruxes and pure-blood supremacy.',
    keyTraits: ['ruthless', 'charismatic in youth', 'obsessed with power'],
  }),
  hpEntry({
    id: 'hp_char_lucius_malfoy',
    category: 'character',
    canonicalName: 'Lucius Malfoy',
    aliases: ['Lucius'],
    attributes: {
      house: 'Slytherin',
      bloodStatus: 'Pure-blood',
      spouse: 'Narcissa Malfoy (née Black)',
      children: 'Draco Malfoy',
    },
    description:
      'Wealthy pure-blood aristocrat, Hogwarts Governor (formerly), and influential figure within the Ministry of Magic and Death Eaters.',
    keyTraits: ['calculating', 'haughty', 'influential'],
  }),
  hpEntry({
    id: 'hp_char_narcissa_malfoy',
    category: 'character',
    canonicalName: 'Narcissa Malfoy',
    aliases: ['Narcissa Black', 'Narcissa'],
    attributes: {
      house: 'Slytherin',
      bloodStatus: 'Pure-blood',
      family: 'House of Black (sister to Bellatrix Lestrange and Andromeda Tonks)',
      spouse: 'Lucius Malfoy',
      children: 'Draco Malfoy',
    },
    description:
      'Born Narcissa Black, Sorted into Slytherin; fiercely devoted mother to Draco Malfoy.',
    keyTraits: ['poised', 'fiercely protective of family', 'aristocratic'],
  }),
  hpEntry({
    id: 'hp_char_filius_flitwick',
    category: 'character',
    canonicalName: 'Filius Flitwick',
    aliases: ['Professor Flitwick', 'Flitwick'],
    attributes: {
      house: 'Ravenclaw',
      role: 'Charms Master and Head of Ravenclaw House',
    },
    description:
      'Diminitive, former duelling champion who serves as Charms Professor and Head of Ravenclaw House.',
    keyTraits: ['enthusiastic', 'scholarly', 'skilled duellist'],
  }),
  hpEntry({
    id: 'hp_char_pomona_sprout',
    category: 'character',
    canonicalName: 'Pomona Sprout',
    aliases: ['Professor Sprout', 'Sprout'],
    attributes: {
      house: 'Hufflepuff',
      role: 'Herbology Professor and Head of Hufflepuff House',
    },
    description:
      'Practical, nurturing Herbology Professor and Head of Hufflepuff House.',
    keyTraits: ['warm', 'practical', 'resilient'],
  }),
  hpEntry({
    id: 'hp_char_horace_slughorn',
    category: 'character',
    canonicalName: 'Horace Slughorn',
    aliases: ['Professor Slughorn', 'Slughorn'],
    attributes: {
      house: 'Slytherin',
      role: 'Potions Master and Head of Slytherin House (former and returned 1996)',
    },
    description:
      'Master Potioneer and former Head of Slytherin fond of networking with promising students through the Slug Club.',
    keyTraits: ['gregarious', 'status-minded', 'clever'],
  }),

  // =========================================================================
  // FAMILIES
  // =========================================================================
  hpEntry({
    id: 'hp_family_weasley',
    category: 'family',
    canonicalName: 'Weasley Family',
    aliases: ['The Weasleys', 'Burrow'],
    attributes: {
      bloodStatus: 'Pure-blood',
      residence: 'The Burrow (Ottery St Catchpole, Devon)',
      hogwartsHouseTradition: 'All known Weasleys Sorted into Gryffindor',
      members: 'Arthur, Molly, Bill, Charlie, Percy, Fred, George, Ron, Ginny',
    },
    description:
      'Warm, impoverished pure-blood family living at The Burrow, traditionally Sorted into Gryffindor and allied with the Order of the Phoenix.',
  }),
  hpEntry({
    id: 'hp_family_malfoy',
    category: 'family',
    canonicalName: 'Malfoy Family',
    aliases: ['The Malfoys', 'Malfoy Manor'],
    attributes: {
      bloodStatus: 'Pure-blood',
      residence: 'Malfoy Manor (Wiltshire)',
      hogwartsHouseTradition: 'Slytherin',
      members: 'Lucius, Narcissa, Draco Malfoy',
    },
    description:
      'Wealthy, aristocratic pure-blood wizarding family residing at Malfoy Manor in Wiltshire, traditionally Sorted into Slytherin.',
  }),
  hpEntry({
    id: 'hp_family_black',
    category: 'family',
    canonicalName: 'House of Black',
    aliases: ['Black Family', 'Noble and Most Ancient House of Black'],
    attributes: {
      bloodStatus: 'Pure-blood',
      residence: 'Number Twelve, Grimmauld Place (London)',
      motto: 'Toujours Pur (Always Pure)',
      notableMembers: 'Sirius Black, Regulus Black, Bellatrix Lestrange, Andromeda Tonks, Narcissa Malfoy',
    },
    description:
      'One of the oldest pure-blood wizarding families; most members held Slytherin and blood-purity traditions, though Sirius Black was Sorted into Gryffindor.',
  }),

  // =========================================================================
  // LOCATIONS
  // =========================================================================
  hpEntry({
    id: 'hp_loc_hogwarts',
    category: 'location',
    canonicalName: 'Hogwarts School of Witchcraft and Wizardry',
    aliases: ['Hogwarts', 'Hogwarts Castle'],
    attributes: {
      region: 'Scottish Highlands (unplottable castle)',
      founded: 'c. 990 AD by Godric Gryffindor, Helga Hufflepuff, Rowena Ravenclaw, Salazar Slytherin',
      protection: 'Anti-Apparition charms and ancient protective enchantments (you cannot Apparate or Disapparate inside Hogwarts grounds under normal circumstances)',
      houses: 'Gryffindor, Hufflepuff, Ravenclaw, Slytherin',
    },
    description:
      'Ancient British boarding school of magic located in the Scottish Highlands; protected against Muggle detection and Apparition.',
  }),
  hpEntry({
    id: 'hp_loc_great_hall',
    category: 'location',
    canonicalName: 'Great Hall',
    aliases: ['The Great Hall'],
    attributes: {
      parentLocation: 'Hogwarts Castle (Ground Floor, off the Entrance Hall)',
      keyFeature: 'Enchanted ceiling reflecting the sky outside; four long House tables plus the High Table for staff',
    },
    description:
      'Main dining and assembly hall of Hogwarts Castle featuring an enchanted sky-mirroring ceiling, floating candles, four House tables, and the staff High Table.',
  }),
  hpEntry({
    id: 'hp_loc_platform_934',
    category: 'location',
    canonicalName: 'Platform Nine and Three-Quarters',
    aliases: ['Platform 9 3/4', 'Platform 9¾', 'King\'s Cross Platform 9¾'],
    attributes: {
      parentLocation: 'King\'s Cross Station, London',
      access: 'Walk straight through the magical barrier between Platforms 9 and 10',
      transport: 'Hogwarts Express (departs 1 September at 11:00 AM sharp)',
    },
    description:
      'Hidden magical railway platform at King’s Cross Station accessed through the barrier between Platforms 9 and 10, serving as the departure point for the Hogwarts Express.',
  }),
  hpEntry({
    id: 'hp_loc_hogwarts_express',
    category: 'location',
    canonicalName: 'Hogwarts Express',
    aliases: ['The Hogwarts Express'],
    attributes: {
      appearance: 'Scarlet steam locomotive with compartments/carriages',
      route: 'Platform 9¾ (King’s Cross, London) to Hogsmeade Station',
      departure: '11:00 AM on 1 September',
    },
    description:
      'Scarlet steam train that carries students between London’s Platform 9¾ and Hogsmeade Station at the start and end of Hogwarts terms.',
  }),
  hpEntry({
    id: 'hp_loc_diagon_alley',
    category: 'location',
    canonicalName: 'Diagon Alley',
    aliases: ['Diagon Alley'],
    attributes: {
      location: 'Hidden behind the Leaky Cauldron pub in London',
      notableShops: 'Gringotts Wizarding Bank, Ollivanders Wand Shop, Flourish and Blotts, Quality Quidditch Supplies, Weasleys\' Wizard Wheezes',
    },
    description:
      'Cobblestone wizarding shopping street in London accessed via a brick wall behind the Leaky Cauldron.',
  }),
  hpEntry({
    id: 'hp_loc_hogsmeade',
    category: 'location',
    canonicalName: 'Hogsmeade',
    aliases: ['Hogsmeade Village'],
    attributes: {
      status: 'Only all-wizarding village in Britain',
      access: 'Open to Hogwarts students in third year and above on weekends with signed guardian permission',
      notablePlaces: 'The Three Broomsticks, Honeydukes, Zonko\'s, Shrieking Shack, Hog\'s Head',
    },
    description:
      'Britain’s only all-wizarding village, situated near Hogwarts; third-year and older students may visit with signed permission.',
  }),
  hpEntry({
    id: 'hp_loc_forbidden_forest',
    category: 'location',
    canonicalName: 'Forbidden Forest',
    aliases: ['The Forbidden Forest', 'Dark Forest'],
    attributes: {
      location: 'Borders Hogwarts grounds',
      rules: 'Strictly out of bounds to Hogwarts students except in supervised detentions or Care of Magical Creatures classes',
      inhabitants: 'Centaurs, unicorns, Acromantulas, Thestrals, hippogriffs',
    },
    description:
      'Dense, ancient forest bordering Hogwarts grounds inhabited by magical creatures including centaurs, unicorns, and Thestrals; forbidden to students.',
  }),

  // =========================================================================
  // OBJECTS & SPELLS
  // =========================================================================
  hpEntry({
    id: 'hp_obj_sorting_hat',
    category: 'object_spell',
    canonicalName: 'Sorting Hat',
    aliases: ['The Sorting Hat'],
    attributes: {
      type: 'Sentient enchanted hat formerly owned by Godric Gryffindor',
      purpose: 'Sorts first-year students into Gryffindor, Hufflepuff, Ravenclaw, or Slytherin and can yield Godric Gryffindor’s sword to a true Gryffindor',
    },
    description:
      'Ancient enchanted hat of Godric Gryffindor that reads students’ minds and traits to Sort them into their Hogwarts houses during the Start-of-Term Feast.',
  }),
  hpEntry({
    id: 'hp_obj_marauders_map',
    category: 'object_spell',
    canonicalName: 'Marauder\'s Map',
    aliases: ['The Marauder\'s Map'],
    attributes: {
      creators: 'Moony (Remus Lupin), Wormtail (Peter Pettigrew), Padfoot (Sirius Black), and Prongs (James Potter)',
      activationPhrase: 'I solemnly swear that I am up to no good',
      deactivationPhrase: 'Mischief managed',
    },
    description:
      'Enchanted parchment created by the four Marauders showing Hogwarts Castle, its secret passages, and the real-time location of everyone within it.',
  }),
  hpEntry({
    id: 'hp_obj_deathly_hallows',
    category: 'object_spell',
    canonicalName: 'Deathly Hallows',
    aliases: ['The Deathly Hallows', 'Elder Wand', 'Resurrection Stone', 'Cloak of Invisibility'],
    attributes: {
      components: 'Elder Wand, Resurrection Stone, Invisibility Cloak',
      tradition: 'Associated with the Peverell brothers (Antioch, Cadmus, Ignotus)',
    },
    description:
      'Three legendary magical objects: the Elder Wand (unbeatable wand), the Resurrection Stone (summons echoes of the dead), and the true Invisibility Cloak.',
  }),
  hpEntry({
    id: 'hp_obj_time_turner',
    category: 'object_spell',
    canonicalName: 'Time-Turner',
    aliases: ['Time Turner'],
    attributes: {
      regulation: 'Strictly controlled by the Ministry of Magic (Department of Mysteries); safe maximum backward limit ~5 hours',
      notableUse: 'Hermione Granger used one in her third year (1993–1994) to attend overlapping classes',
    },
    description:
      'Small hourglass pendant allowing short-term backward time travel (one turn per hour), issued strictly under Ministry regulation.',
  }),
  hpEntry({
    id: 'hp_spell_patronus',
    category: 'object_spell',
    canonicalName: 'Patronus Charm (Expecto Patronum)',
    aliases: ['Expecto Patronum', 'Patronus Charm', 'Patronus'],
    attributes: {
      incantation: 'Expecto Patronum',
      type: 'Advanced defensive charm',
      effect: 'Conjures a silver-white guardian powered by a happy memory to repel Dementors and Lethifolds; can also carry spoken messages',
    },
    description:
      'Complex defensive charm fueled by a powerful happy memory, producing either a mist or a unique corporeal animal guardian capable of driving away Dementors.',
  }),
  hpEntry({
    id: 'hp_spell_unforgivable',
    category: 'object_spell',
    canonicalName: 'Unforgivable Curses',
    aliases: ['Avada Kedavra', 'Crucio', 'Imperio', 'Killing Curse', 'Cruciatus Curse', 'Imperius Curse'],
    attributes: {
      curses: 'Imperius Curse (Imperio - control), Cruciatus Curse (Crucio - torture), Killing Curse (Avada Kedavra - instant death)',
      legalStatus: 'Strictly illegal; use on another human carries a mandatory life sentence in Azkaban',
    },
    description:
      'The three darkest Dark Arts curses classified by the Ministry of Magic; using any of them on a human being warrants a life sentence in Azkaban.',
  }),

  // =========================================================================
  // HISTORICAL EVENTS & TIMELINE
  // =========================================================================
  hpEntry({
    id: 'hp_hist_halloween_1981',
    category: 'historical_event',
    canonicalName: 'Attack at Godric\'s Hollow (31 October 1981)',
    aliases: ['Fall of Voldemort 1981', 'Godric\'s Hollow Attack'],
    timePeriod: '31 October 1981',
    attributes: {
      date: '31 October 1981',
      location: 'Godric\'s Hollow',
      outcome: 'James and Lily Potter died protecting infant Harry; Voldemort’s Killing Curse rebounded, destroying his body and leaving Harry with a lightning-shaped scar',
    },
    description:
      'Turning point ending the First Wizarding War when Lily Potter’s sacrificial protection caused Lord Voldemort’s Killing Curse to rebound off one-year-old Harry Potter.',
  }),
  hpEntry({
    id: 'hp_timeline_hogwarts_years',
    category: 'timeline',
    canonicalName: 'Harry Potter Era Timeline (1991–1998)',
    aliases: ['Hogwarts Timeline', 'Canon Timeline 1991-1998'],
    timePeriod: '1991–1998',
    attributes: {
      year1: '1991–1992: Harry, Hermione, Ron, Draco enter Hogwarts; Philosopher\'s Stone protected',
      year2: '1992–1993: Chamber of Secrets reopened; Ginny Weasley & Luna Lovegood start first year',
      year3: '1993–1994: Sirius Black escapes Azkaban; Remus Lupin teaches DADA',
      year4: '1994–1995: Triwizard Tournament at Hogwarts; Cedric Diggory killed; Voldemort regains a body',
      year5: '1995–1996: Dolores Umbridge at Hogwarts; Dumbledore\'s Army formed; Battle of the Department of Mysteries',
      year6: '1996–1997: Half-Blood Prince year; Horace Slughorn teaches Potions; Death of Albus Dumbledore',
      year7: '1997–1998: Horcrux hunt; Battle of Hogwarts on 2 May 1998',
    },
    description:
      'Core seven-year chronological reference for Harry Potter’s Hogwarts era from 1 September 1991 to the Battle of Hogwarts on 2 May 1998.',
  }),
];

export const HARRY_POTTER_DEFAULT_COLLECTION: CanonCollection = {
  id: 'canon_harry_potter',
  name: 'Harry Potter (Wizarding World Canon)',
  universeSlug: 'harry_potter',
  description:
    'Structured canonical reference covering Hogwarts houses, core characters, families, locations, spells, magical objects, and 1981–1998 timeline milestones.',
  authoritativeSources: [
    'Harry Potter Books I–VII (J.K. Rowling / Bloomsbury)',
    'Official Wizarding World (harrypotter.com)',
    'The Harry Potter Lexicon (hp-lexicon.org)',
  ],
  entries: HARRY_POTTER_CANON_ENTRIES,
  isBuiltInSeed: true,
  createdAt: SEED_TS,
  updatedAt: SEED_TS,
};
