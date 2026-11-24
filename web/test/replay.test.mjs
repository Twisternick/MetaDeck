// Replays (src/engine/replay.js): a recorded match plays again move for move, including online matches,
// whose decks are shuffled with outside randomness and whose engine is reseeded before every move.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyAction, decisionPlayer } from '../src/engine/game.js';
import { chooseAction } from '../src/engine/ai.js';
import { starterDecks } from '../src/data/index.js';
import { REPLAY_FORMAT, recordShuffle, playReplay } from '../src/engine/replay.js';
import { openDb, logReplay, loadReplay } from '../server/db.mjs';
import { RULES } from '../server/replays.mjs';

const names = ['Seat 1', 'Seat 2'];
const randomInt = n => Math.floor(Math.random() * n);
const outsideShuffle = list => { for (let i = list.length - 1; i > 0; i--) { const j = randomInt(i + 1); [list[i], list[j]] = [list[j], list[i]]; } };
const snapshot = game => JSON.stringify({ players: game.players, turn: game.turn, winner: game.winner, log: game.log });

// Play a match the way the online lobby does, and return it with its replay.
function playOnline(a, b) {
  const deal = { decks: [starterDecks(a)[1].cards, starterDecks(b)[2].cards], deckIds: [a, b], firstPlayer: randomInt(2), seed: randomInt(2 ** 31), mulligan: true };
  const dealt = recordShuffle(outsideShuffle);
  const game = createGame({ ...deal, names, shuffle: dealt.shuffle });
  game.events.length = 0;
  const replay = { format: REPLAY_FORMAT, kind: 'online', ...deal, order: dealt.order, moves: [] };
  while (!game.over) {
    const actor = decisionPlayer(game);
    const action = chooseAction(game);
    const rng = game.rng = randomInt(2 ** 31);
    const applied = structuredClone(action);
    assert.equal(applyAction(game, action).ok, true);
    replay.moves.push([actor, applied, rng]);
    game.events.length = 0;
  }
  return { game, replay: { ...replay, winner: game.winner, turns: game.turn, ending: 'hero' } };
}

test('an online-style match replays to the exact same state', () => {
  for (const [a, b] of [['FPS', 'Horror'], ['CardGame', 'Racing'], ['Strategy', 'RPG']]) {
    const { game, replay } = playOnline(a, b);
    const again = playReplay(JSON.parse(JSON.stringify(replay)));
    assert.equal(again.ok, true, again.reason);
    assert.equal(snapshot(again.game), snapshot(game), `${a} vs ${b}: every card, hit and log line matches`);
  }
});

test('a replay that no longer adds up says where it went wrong', () => {
  const { replay } = playOnline('Sports', 'Fighting');
  const forged = structuredClone(replay);
  forged.moves.splice(3, 0, [0, { type: 'attack', uid: 99999, target: 'P1' }, null]);
  const res = playReplay(forged);
  assert.equal(res.ok, false);
  assert.match(res.reason, /move 4 \(attack\) was illegal/);
  const short = { ...structuredClone(replay), moves: replay.moves.slice(0, -1) };
  assert.match(playReplay(short).reason, /moves ran out/);
});

test('a forfeit replays to the recorded winner', () => {
  const { replay } = playOnline('Platformer', 'CityBuilder');
  const left = { ...replay, moves: replay.moves.slice(0, 4), winner: 1, ending: 'left' };
  const probe = playReplay({ ...left, turns: -1 }); // only to learn the turn it was left on
  const res = playReplay({ ...left, turns: probe.game.turn });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.game.winner, 1);
  assert.equal(res.game.ending, 'left');
});

test('replays are stored with the card data of the day, kept once per version', () => {
  const db = openDb(':memory:');
  db.exec("INSERT INTO matches (id, at, kind, deck0, deck1, turns, ending) VALUES (1, 'x', 'online', 'FPS', 'Horror', 1, 'hero'), (2, 'x', 'online', 'FPS', 'Horror', 1, 'hero')");
  const { replay } = playOnline('FPS', 'Horror');
  logReplay(db, { match: 1, replay, rules: RULES });
  logReplay(db, { match: 2, replay, rules: RULES });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM card_sets').get().n, 1);
  const saved = loadReplay(db, 2);
  assert.equal(saved.cards, RULES.cards);
  assert.equal(saved.engine, RULES.engine);
  assert.deepEqual(saved.replay, JSON.parse(JSON.stringify(replay)));
  assert.equal(saved.cardSet.FPS_M01_SidearmSpecialist.cost, 1);
  assert.equal(loadReplay(db, 3), null);
});
