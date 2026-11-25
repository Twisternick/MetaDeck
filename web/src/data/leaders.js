import { M, fx, LEADER, NEW } from './helpers.js';

// Leader decks: each genre's hero (data/lore.js HEROES) takes the field in person. A Leader deck unlocks at
// its genre's top level (economy.js LEADER_LEVEL) and is bought whole for Dust (LEADER_DUST), well above
// what any starter costs. It's the genre's strongest list, tuned to win 60%+ against the starters
// (tools/simulate.mjs --leaders), and it runs one card nobody else can: its hero, a Legendary with the Leader
// keyword (one copy, always in the opening hand). Leader cards never come from packs and can't be crafted or
// disenchanted; buying the deck is the only way to own one. Vesper Ace also deals herself the card up her
// sleeve, the OP Card, cheap: her deck is meant to be the strongest of them all.
// Lists are like STARTERS (data/starters.js): `two` is 15 codes played twice, `one` 9 played once, and the
// Leader card makes 40.

// Cards that only exist once a Leader makes them in a match. They belong to their genre but sit outside its
// pool and every collection: no packs, crafting or deck can hold one (data/index.js deckErrors).
export const CREATED_CARDS = [
  // Every keyword in the game but Structure, which would stop it attacking, and Leader, which only heroes have. Its
  // stats barely matter: Rush, Guard, Powered Up, Checkpoint and Fortify make any body a wall, so its price is the
  // 8 HP.
  M('CCG_M26_OPCard', 'OP Card', 10, 7, 7, ['Rush', 'Guard', 'FirstStrike', 'Counter', 'Stealth', 'Suppression', 'Headshot',
    'Drone', 'Fear', 'Haunt', 'Devour', 'DoubleJump', 'PoweredUp', 'Checkpoint', 'XP', 'Momentum', 'Clutch', 'Combo', 'Fortify',
    'Generate', 'District', 'Tax', 'Populate', 'Topdeck', 'JudgeCall', 'Copy', 'Overtake', 'Slipstream', 'Inspire'], [fx('DealDamage', 8, 'FriendlyPlayer')],
    { ...NEW, rarity: 'legendary', created: true, deck: 'CardGame' }),
];

export const LEADER_CARDS = {
  RPG: M('RPG_L01_AldrenVale', 'Sir Aldren Vale', 5, 4, 6, ['Leader', 'Guard', 'XP'],
    [fx('GainXP', 2, 'AllOtherFriendlyMonsters'), fx('GainXP', 1, 'AllFriendlyMonsters', { trigger: 'turnEnd' })], LEADER),
  FPS: M('FPS_L01_ColeMercer', 'Sgt. Cole Mercer', 6, 4, 5, ['Leader', 'Headshot', 'Checkpoint'],
    [fx('DealDamage', 1, 'AllEnemyMonsters', { trigger: 'turnStart' })], LEADER),
  Horror: M('HOR_L01_TheTenant', 'The Tenant', 6, 5, 7, ['Leader', 'Fear', 'Haunt'],
    [fx('Revive', 0, 'None', { trigger: 'turnEnd' })], LEADER),
  Platformer: M('PLA_L01_KipLightfoot', 'Kip Lightfoot', 3, 3, 3, ['Leader', 'Rush', 'DoubleJump'],
    [fx('Respawn', 0, 'None', { trigger: 'death' })], LEADER),
  Racing: M('RAC_L01_RheaCastell', 'Rhea Castell', 4, 4, 3, ['Leader', 'Rush', 'Slipstream', 'Overtake', 'Inspire'],
    [fx('GainNitro', 3), fx('GainNitro', 1, 'None', { trigger: 'turnStart' })], LEADER),
  Fighting: M('FIG_L01_RookAkagi', 'Rook Akagi', 4, 3, 4, ['Leader', 'FirstStrike', 'Counter', 'Combo'],
    [fx('Draw', 1), fx('DealDamage', 2, 'EnemyPlayer', { trigger: 'turnEnd', cond: 'CardsPlayed2' })], LEADER),
  Sports: M('SPO_L01_MarcusHale', 'Marcus Hale', 5, 5, 5, ['Leader', 'Inspire', 'Momentum'],
    [fx('Buff', 1, 'AllOtherFriendlyMonsters', { trigger: 'turnEnd' })], LEADER),
  Strategy: M('STR_L01_IvoKestrel', 'Marshal Ivo Kestrel', 5, 3, 7, ['Leader', 'Guard', 'Fortify', 'Inspire'],
    [fx('SummonToken', 1, 'None', { token: 'token_soldier', trigger: 'turnStart' })], LEADER),
  CityBuilder: M('CTY_L01_BramHollis', 'Governor Bram Hollis', 5, 3, 5, ['Leader', 'Guard', 'District', 'Tax'],
    [fx('SummonToken', 2, 'None', { token: 'token_citizen' }), fx('DiscardRandom', 1, 'EnemyPlayer'), fx('SummonToken', 1, 'None', { token: 'token_citizen', trigger: 'turnStart' })], LEADER),
  CardGame: M('CCG_L01_VesperAce', 'Vesper Ace', 3, 2, 4, ['Leader', 'Guard'],
    [fx('AddCard', 4, 'None', { card: 'CCG_M26_OPCard' })], LEADER),
};

export const LEADERS = {
  RPG: { name: 'The Lionheart’s Party', style: 'Midrange',
    blurb: 'Sir Aldren leads from the front: every turn he’s on the board, the whole party levels up.',
    two: ['M01', 'M23', 'M12', 'M05', 'M07', 'S01', 'M14', 'S05', 'S14', 'M09', 'S06', 'M21', 'S12', 'M22', 'M11'],
    one: ['S13', 'S02', 'M20', 'M08', 'M16', 'M10', 'M24', 'S15', 'M02'] },
  FPS: { name: 'Static’s Squad', style: 'Aggro',
    blurb: 'Mercer wounds every enemy each turn, and the squad finishes them with Headshots.',
    two: ['M01', 'M29', 'M09', 'M05', 'M06', 'M03', 'S06', 'S11', 'M25', 'M26', 'M10', 'S14', 'M22', 'M28', 'M17'],
    one: ['M21', 'S02', 'S13', 'S07', 'M13', 'S05', 'S04', 'M12', 'S03'] },
  Horror: { name: 'The Basement', style: 'Midrange',
    blurb: 'Nothing stays dead around the Tenant: he brings a fallen monster back at the end of every turn.',
    two: ['M03', 'M19', 'S11', 'S07', 'S14', 'M05', 'M08', 'M20', 'M16', 'M21', 'S09', 'M17', 'M14', 'M24', 'M18'],
    one: ['S05', 'S02', 'S06', 'M07', 'M09', 'M11', 'M22', 'S12', 'M13'] },
  Platformer: { name: 'The Last Jump', style: 'Aggro',
    blurb: 'Kip jumps every wall and never stays down: when he falls, he’s back in your hand.',
    two: ['M14', 'M13', 'S03', 'M04', 'M03', 'S12', 'S01', 'S14', 'M17', 'M21', 'M10', 'M08', 'M23', 'M11', 'M24'],
    one: ['M02', 'M05', 'S13', 'M22', 'S04', 'M20', 'S07', 'M01', 'M19'] },
  Racing: { name: 'Redline', style: 'Midrange',
    blurb: 'Rhea floods the tank with Nitro and drags the whole field faster behind her.',
    two: ['M19', 'M04', 'M11', 'M13', 'S11', 'S03', 'S12', 'M21', 'M06', 'S15', 'M09', 'M24', 'M16', 'S10', 'M18'],
    one: ['S01', 'S13', 'M03', 'M20', 'S04', 'M15', 'M22', 'S14', 'M23'] },
  Fighting: { name: 'The Challenger', style: 'Midrange',
    blurb: 'Rook hands you the cards for a combo, then lands a hit on the enemy every turn you chain one.',
    two: ['S04', 'M03', 'M04', 'M20', 'S12', 'M06', 'M14', 'M15', 'M23', 'S11', 'S16', 'S10', 'M17', 'M24', 'M10'],
    one: ['S14', 'S01', 'S03', 'M12', 'S05', 'S06', 'M16', 'M22', 'M07'] },
  Sports: { name: 'Captain’s Armband', style: 'Midrange',
    blurb: 'Marcus gives the halftime speech every turn: the whole team gets +1/+1 for as long as he stands.',
    two: ['M01', 'M03', 'M16', 'M20', 'M18', 'S13', 'M06', 'S04', 'M22', 'M23', 'S11', 'M02', 'M17', 'S03', 'S06'],
    one: ['M09', 'S15', 'M15', 'M05', 'S09', 'M11', 'M10', 'M24', 'M12'] },
  Strategy: { name: 'The Long Map', style: 'Aggro',
    blurb: 'The Marshal holds the line behind Fortified walls and sends a fresh Soldier out every turn.',
    two: ['M01', 'M19', 'S01', 'M04', 'M05', 'M20', 'M08', 'M09', 'M10', 'M22', 'S06', 'M12', 'S08', 'S13', 'M18'],
    one: ['M02', 'S02', 'M03', 'S07', 'M06', 'M13', 'S12', 'M14', 'M25'] },
  CityBuilder: { name: 'Everyone Pays', style: 'Control',
    blurb: 'Governor Hollis taxes every spell and fills the streets with Citizens, a new one every turn.',
    two: ['M01', 'M02', 'S09', 'M06', 'S05', 'S13', 'M08', 'M10', 'M13', 'M22', 'M23', 'S12', 'S15', 'M24', 'M25'],
    one: ['S02', 'M03', 'M20', 'M07', 'S08', 'M11', 'M14', 'M17', 'S01'] },
  CardGame: { name: 'Up Her Sleeve', style: 'Combo',
    blurb: 'Vesper plays fair, until she doesn’t: the moment she’s played, the OP Card slides out of her sleeve, cheap.',
    two: ['M01', 'M16', 'M03', 'S13', 'M09', 'M08', 'S07', 'M17', 'M21', 'S01', 'M12', 'M22', 'M04', 'M10', 'M14'],
    one: ['M02', 'M23', 'M15', 'M25', 'M18', 'S14', 'M06', 'S08', 'S03'] },
};
