// Objectives (OBJECTIVES in engine/constants.js): each genre's own way to win, started by a card and
// tracked on the player. Each test plays one to completion on a quiet board. Goals are read from
// OBJECTIVES, so retuning a goal doesn't break these; what they pin down is how progress is counted.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyAction, placeMonster, giveCard, objectiveProgress, cloneState } from '../src/engine/game.js';
import { chooseAction } from '../src/engine/ai.js';
import { OBJECTIVES } from '../src/engine/constants.js';
import { DECKS, CARDS, starterDecks } from '../src/data/index.js';
import { newWinTally, tallyWin, winPaths } from '../src/engine/win-paths.js';

// Both decks are the vanilla Monster Card; player 0 is active on turn 3 with 10 Bandwidth.
function setup() {
  const filler = Array(30).fill('CCG_M03_MonsterCard');
  const s = createGame({ decks: [filler, filler], seed: 7, firstPlayer: 0 });
  for (const p of s.players) { p.hand = []; p.maxBw = 10; p.bw = 10; }
  s.turn = 3;
  return s;
}
const ok = res => assert.ok(res.ok, res.reason);
const play = (s, id, target) => ok(applyAction(s, { type: 'play', uid: giveCard(s, s.active, id).uid, ...(target ? { target } : {}) }));
// End our turn and the opponent's: back to player 0 at the start of a new turn.
const round = s => { ok(applyAction(s, { type: 'end' })); if (!s.over) ok(applyAction(s, { type: 'end' })); };
const ready = m => { m.summonedTurn = 0; return m; };
const won = (s, id) => { assert.equal(s.over, true); assert.equal(s.winner, 0); assert.equal(s.ending, id); };
const goal = id => OBJECTIVES[id].goal;
const nearly = (s, id, left = 1) => { s.players[0].objective.progress = goal(id) - left; };

test('every genre has an objective, and its objective cards say which one', () => {
  for (const deck of DECKS) {
    const ids = Object.keys(OBJECTIVES).filter(id => OBJECTIVES[id].deck === deck.id);
    assert.equal(ids.length, 1, deck.id);
    for (const c of deck.cards) for (const e of c.effects) if (e.objective) assert.equal(e.objective, ids[0], c.cardId);
  }
});

test('a deck with an objective card always has its cheapest one in the opening hand', () => {
  for (const deck of DECKS) {
    const list = starterDecks(deck.id)[3];
    const cheapest = Math.min(...list.cards.filter(id => CARDS[id].effects.some(e => e.effectType === 'StartObjective')).map(id => CARDS[id].cost));
    for (let seed = 1; seed <= 20; seed++) {
      const s = createGame({ decks: [list.cards, list.cards], seed, firstPlayer: seed % 2, mulligan: true });
      for (const p of s.players) {
        assert.ok(p.hand.some(c => CARDS[c.id].cost === cheapest && CARDS[c.id].effects.some(e => e.effectType === 'StartObjective')), `${list.name}, seed ${seed}`);
      }
    }
  }
});

test('Search and Destroy: the Bomb ticks each turn start, and starts over without a Bomb', () => {
  const s = setup();
  play(s, 'FPS_W01_PlantTheBomb');
  const bomb = s.players[0].board.find(m => m?.id === 'token_bomb');
  assert.ok(bomb);
  round(s);
  assert.equal(objectiveProgress(s, 0), 1);
  bomb.damage = 99; // destroyed on our turn
  ok(applyAction(s, { type: 'end' }));
  assert.equal(objectiveProgress(s, 0), 0, 'no Bomb, no count');
  ok(applyAction(s, { type: 'end' }));
  play(s, 'FPS_W01_PlantTheBomb');
  for (let i = 1; i < goal('SearchAndDestroy'); i++) { round(s); assert.equal(s.over, false); }
  round(s);
  won(s, 'SearchAndDestroy');
});

test('Survive the Night: an hour at the start of each of your turns, dawn at the last one', () => {
  const s = setup();
  play(s, 'HOR_W01_Midnight');
  play(s, 'HOR_W03_GrandfatherClock');
  assert.equal(objectiveProgress(s, 0), 1);
  for (let i = 0; i < goal('SurviveTheNight') - 2; i++) round(s);
  assert.equal(objectiveProgress(s, 0), goal('SurviveTheNight') - 1);
  assert.equal(s.over, false);
  round(s);
  won(s, 'SurviveTheNight');
});

test('Coin Rush: Coins for hitting the enemy player and for kills by attacking', () => {
  const s = setup();
  play(s, 'PLA_W01_CoinBlock');
  assert.equal(objectiveProgress(s, 0), 1);
  const a = ready(placeMonster(s, 0, 'CCG_M03_MonsterCard'));
  const b = ready(placeMonster(s, 0, 'CCG_M03_MonsterCard'));
  const victim = placeMonster(s, 1, 'token_citizen');
  ok(applyAction(s, { type: 'attack', uid: a.uid, target: victim.uid }));
  ok(applyAction(s, { type: 'attack', uid: b.uid, target: 'P1' }));
  assert.equal(objectiveProgress(s, 0), 3);
  nearly(s, 'CoinRush');
  round(s);
  ok(applyAction(s, { type: 'attack', uid: b.uid, target: 'P1' }));
  won(s, 'CoinRush');
});

test('Max Level: one monster reaching the top level wins, and losing it loses the levels', () => {
  const s = setup();
  const hero = placeMonster(s, 0, 'RPG_M01_LevelOneAdventurer');
  play(s, 'RPG_W01_EpicQuest', hero.uid);
  play(s, 'RPG_W03_Grindstone', hero.uid);
  assert.equal(objectiveProgress(s, 0), 2); // 4 XP
  hero.xp = (goal('MaxLevel') - 1) * 3 - 2; // two XP short of the top level
  assert.equal(objectiveProgress(s, 0), goal('MaxLevel') - 1);
  assert.equal(s.over, false);
  const lost = cloneState(s);
  lost.players[0].board.find(m => m?.uid === hero.uid).damage = 99;
  ok(applyAction(lost, { type: 'end' }));
  assert.equal(objectiveProgress(lost, 0), 0, 'the hero died and took its levels with it');
  play(s, 'RPG_S01_GainXP', hero.uid);
  won(s, 'MaxLevel');
});

test('Final Lap: only Nitro gained after the flag counts, spending none of it back', () => {
  const s = setup();
  s.players[0].nitro = 5;
  play(s, 'RAC_W01_GreenFlag');
  play(s, 'RAC_W03_SlingshotPass');
  assert.equal(objectiveProgress(s, 0), 4);
  s.players[0].nitro = 0; // spent
  assert.equal(objectiveProgress(s, 0), 4);
  nearly(s, 'FinalLap', 3);
  play(s, 'RAC_W03_SlingshotPass');
  won(s, 'FinalLap');
});

test('Ultra Combo: cards and attacks in one turn, starting over each turn', () => {
  const s = setup();
  s.players[0].maxBw = s.players[0].bw = 20;
  play(s, 'FIG_W01_UltraMeter');
  for (let i = 0; i < 3; i++) play(s, 'FIG_W02_FrameData');
  assert.equal(objectiveProgress(s, 0), 4);
  round(s);
  assert.equal(objectiveProgress(s, 0), 0, 'a new turn, a new combo');
  s.players[0].bw = 20;
  const attackers = [0, 1, 2].map(() => ready(placeMonster(s, 0, 'CCG_M03_MonsterCard')));
  for (const m of attackers) ok(applyAction(s, { type: 'attack', uid: m.uid, target: 'P1' }));
  while (objectiveProgress(s, 0) < goal('UltraCombo') - 1) play(s, 'FIG_W02_FrameData');
  assert.equal(s.over, false);
  play(s, 'FIG_W02_FrameData');
  won(s, 'UltraCombo');
});

test('Championship: one goal in each turn your monsters hit the enemy player', () => {
  const s = setup();
  play(s, 'SPO_W01_Kickoff');
  play(s, 'SPO_W04_PenaltyKick');
  const strikers = [0, 1].map(() => ready(placeMonster(s, 0, 'CCG_M03_MonsterCard')));
  for (const m of strikers) ok(applyAction(s, { type: 'attack', uid: m.uid, target: 'P1' }));
  assert.equal(objectiveProgress(s, 0), 2, 'two hits in one turn score once');
  nearly(s, 'Championship');
  round(s);
  ok(applyAction(s, { type: 'attack', uid: strikers[0].uid, target: 'P1' }));
  won(s, 'Championship');
});

test('World Conquest: a turn held each time your turn starts with enough monsters', () => {
  const s = setup();
  const def = OBJECTIVES.WorldConquest;
  play(s, 'STR_W01_DeclareConquest'); // and a Soldier
  play(s, 'STR_W02_Levy'); // two more
  while (s.players[0].board.filter(Boolean).length < def.hold) placeMonster(s, 0, 'CCG_M03_MonsterCard');
  assert.equal(objectiveProgress(s, 0), 0, 'only counted when your turn starts');
  round(s);
  assert.equal(objectiveProgress(s, 0), 1);
  const gone = s.players[0].board.find(Boolean);
  gone.damage = 99;
  round(s);
  assert.equal(objectiveProgress(s, 0), 1, 'a turn short of monsters holds nothing, but loses nothing');
  placeMonster(s, 0, 'CCG_M03_MonsterCard');
  for (let i = 1; i < def.goal; i++) round(s);
  won(s, 'WorldConquest');
});

test('Metropolis: Citizens and Districts, even with no room on the board', () => {
  const s = setup();
  play(s, 'CTY_W01_CityCharter'); // a Citizen: 1
  play(s, 'CTY_W02_Suburb'); // a District and a Citizen: 4
  assert.equal(objectiveProgress(s, 0), 4);
  while (s.players[0].board.includes(null)) placeMonster(s, 0, 'CCG_M03_MonsterCard');
  play(s, 'CTY_W03_BabyBoom'); // no room: three Citizens move into the city anyway
  assert.equal(objectiveProgress(s, 0), 7);
  play(s, 'CTY_S03_ConstructDistrict'); // a District Block with no room: 2
  assert.equal(objectiveProgress(s, 0), 9);
  nearly(s, 'Metropolis', 2);
  play(s, 'CTY_S03_ConstructDistrict');
  won(s, 'Metropolis');
});

test('Solitaire: costs 1 up to the top in order, other cards in between don’t break it', () => {
  const s = setup();
  play(s, 'CCG_W01_DealTheTableau'); // costs 1: the Ace
  assert.equal(objectiveProgress(s, 0), 1);
  play(s, 'CCG_M12_ComboPiece'); // a 4 out of order: nothing
  play(s, 'CCG_W02_CardSorter'); // 2
  play(s, 'CCG_W03_StackBuilder'); // 3
  assert.equal(objectiveProgress(s, 0), 3);
  round(s);
  play(s, 'CCG_M12_ComboPiece'); // 4
  play(s, 'CCG_W04_Patience'); // 5
  assert.equal(objectiveProgress(s, 0), 5);
  round(s);
  play(s, 'CCG_W05_KingOfTheStack'); // 6
  won(s, 'Solitaire');
});

test('objective state is copied, not shared, when the AI clones a game', () => {
  const s = setup();
  play(s, 'HOR_W01_Midnight');
  const c = cloneState(s);
  c.players[0].objective.progress = 5;
  assert.equal(s.players[0].objective.progress, 0);
});

test('the AI plays a Solitaire list toward its objective', () => {
  let started = 0, objectiveWins = 0;
  for (const deck of DECKS) {
    const sol = starterDecks(deck.id)[3];
    const other = DECKS.find(d => d.id !== deck.id);
    for (let seed = 1; seed <= 3; seed++) {
      const s = createGame({ decks: [sol.cards, starterDecks(other.id)[0].cards], deckIds: [deck.id, other.id], seed, firstPlayer: seed % 2, mulligan: true });
      for (let n = 0; n < 4000 && !s.over; n++) { ok(applyAction(s, chooseAction(s))); s.log.length = 0; s.events.length = 0; }
      assert.equal(s.over, true);
      if (s.players[0].objective) started++;
      if (s.winner === 0 && OBJECTIVES[s.ending]) objectiveWins++;
    }
  }
  assert.ok(started >= 25, `${started} of 30 games started the objective`);
  assert.ok(objectiveWins >= 8, `${objectiveWins} of 30 games won by objective`);
});

test('win paths: how and when each deck won, with early objective wins flagged', () => {
  const t = newWinTally();
  for (let turn = 6; turn < 26; turn++) tallyWin(t, { a: 'Fast', b: 'Foe', winner: 0, turns: turn, ending: 'Championship' }); // fastest tenth by turn 7
  for (let turn = 14; turn < 24; turn++) tallyWin(t, { a: 'Foe', b: 'Fast', winner: 0, turns: turn, ending: 'hero' });
  tallyWin(t, { a: 'Foe', b: 'Fast', winner: 'draw', turns: 90, ending: null });
  const [fast, foe] = winPaths(t);
  assert.equal(fast.id, 'Fast');
  assert.equal(fast.byObjective, 1);
  assert.equal(fast.objFastest, 6);
  assert.equal(fast.objFast, 7);
  assert.equal(fast.verdict.label, 'Fast objective');
  assert.equal(foe.byHp, 1);
  assert.equal(foe.median, 18);
  assert.equal(foe.verdict.label, 'By HP');
});
