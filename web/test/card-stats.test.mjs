// Card statistics: where cards came from (engine/game.js hand tags), each game's card log (engine/card-log.js),
// the mulligan guide built from logs (engine/card-guide.js), and real players' stats served from the database
// (server/card-stats.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGame, applyAction } from '../src/engine/game.js';
import { chooseAction } from '../src/engine/ai.js';
import { cardLog } from '../src/engine/card-log.js';
import { newGuide, addToGuide, guideRows, advice, MIN_SAMPLE } from '../src/engine/card-guide.js';
import { deckList } from '../src/data/index.js';
import { openDb, logMatch, logCards } from '../server/db.mjs';
import { createCardStats } from '../server/card-stats.mjs';
import { view } from '../server/lobby.mjs';

const ok = res => assert.ok(res.ok, res.reason);

test('hand cards remember the turn they arrived and how', () => {
  const s = createGame({ decks: [deckList('FPS'), deckList('RPG')], seed: 4, firstPlayer: 0, mulligan: true });
  assert.ok(s.players.every(p => p.hand.every(c => c.turn === 0 && c.via === 'opening')));
  const swapped = s.players[0].hand[1];
  ok(applyAction(s, { type: 'mulligan', uids: [swapped.uid] }));
  ok(applyAction(s, { type: 'mulligan', uids: [] }));
  assert.equal(s.players[0].hand[1].via, 'mulligan');
  assert.equal(s.players[0].hand[0].via, 'opening');
  ok(applyAction(s, { type: 'end' }));
  const drawn = s.players[1].hand.at(-1);
  assert.deepEqual([drawn.turn, drawn.via], [2, 'draw']);
  assert.ok(s.events.some(e => e.type === 'draw' && e.pid === 1 && e.id === drawn.id), 'draw events name the card');
});

test("an online seat sees card age on the opponent's face-down cards and what's left in its own deck", () => {
  const s = createGame({ decks: [deckList('FPS'), deckList('RPG')], seed: 4, firstPlayer: 0, mulligan: true });
  const v = view(s, 0);
  assert.ok(v.players[1].hand.every(c => c.hidden && c.id === undefined && c.uid === undefined && c.turn === 0 && c.via === 'opening'));
  assert.equal(Object.values(v.players[0].remaining).reduce((a, b) => a + b, 0), s.players[0].deck.length);
  assert.equal(v.players[1].remaining, undefined, "never the opponent's deck");
});

test('a card log records the opening hand, the mulligan, draws and plays', () => {
  const s = createGame({ decks: [deckList('FPS'), deckList('RPG')], seed: 11, firstPlayer: 0, mulligan: true });
  const log = cardLog();
  log.watch(s);
  s.events.length = 0;
  const offered = s.players[0].hand.map(c => c.id);
  ok(applyAction(s, { type: 'mulligan', uids: [s.players[0].hand[0].uid] }));
  log.watch(s);
  s.events.length = 0;
  while (!s.over && s.turn < 8) {
    ok(applyAction(s, chooseAction(s)));
    log.watch(s);
    s.events.length = 0;
  }
  const [me] = log.result();
  assert.deepEqual(me.offered, offered);
  assert.deepEqual(me.kept, offered.slice(1));
  for (const c of s.players[0].hand) assert.ok(me.drawn[c.id] !== undefined, 'every card in hand was drawn');
  assert.ok(Object.values(me.drawn).some(t => t > 0), 'and later draws have their turn');
  for (const [id, turn] of Object.entries(me.played)) assert.ok(turn >= (me.drawn[id] ?? 0) && turn <= s.turn);
});

test('the guide compares kept and swapped win rates and only advises past the noise', () => {
  const g = newGuide();
  // Card X kept wins 70%, swapped wins 40%; card Y is the same either way.
  for (let i = 0; i < 100; i++) {
    addToGuide(g, 'FPS', { offered: ['X', 'Y'], kept: ['X', 'Y'], drawn: { X: 0, Y: 0 }, played: { X: 2 } }, i < 70 ? 1 : 0);
    addToGuide(g, 'FPS', { offered: ['X', 'Y'], kept: [], drawn: { Z: 3 }, played: {} }, i < 40 ? 1 : 0);
  }
  const rows = Object.fromEntries(guideRows(g.FPS).map(r => [r.id, r]));
  assert.equal(g.FPS.games, 200);
  assert.equal(rows.X.keep, 0.5);
  assert.equal(rows.X.keptWR, 0.7);
  assert.equal(rows.X.swappedWR, 0.4);
  assert.equal(rows.X.advice.kind, 'keep');
  assert.equal(rows.X.turn, 2);
  assert.equal(rows.Z.drawnWR, 0.4);
  assert.equal(rows.Z.offered, 0);
  assert.equal(advice([10, 20], [5, 20]).kind, 'either', 'a 25% gap over 20 games each is still noise');
  assert.equal(advice([5, MIN_SAMPLE - 1], [5, 50]).kind, 'few');
});

test('real players’ card stats come from logged matches, and the lab guide when one is saved', () => {
  const db = openDb(':memory:');
  const now = new Date('2026-11-20T12:00:00Z');
  const play = (score, kept, { ending = 'hero', kind = 'online', at = now } = {}) => {
    const match = logMatch(db, { kind, players: [null, null], decks: ['FPS', 'RPG'], winner: score ? 0 : 1, turns: 10, ending, at });
    logCards(db, { match, seat: 0, kind, deck: 'FPS', first: true, score, cards: { offered: ['FPS_M01_A'], kept: kept ? ['FPS_M01_A'] : [], drawn: {}, played: {} }, at });
  };
  for (let i = 0; i < 30; i++) { play(1, true); play(0, false); }
  play(1, false, { ending: 'disconnected' }); // says nothing about the cards
  play(1, false, { at: new Date('2026-09-01T00:00:00Z') }); // outside the window
  play(0, true, { kind: 'ai' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metadeck-guide-'));
  const labFile = path.join(dir, 'card-guide.json');
  const stats = createCardStats({ db, labFile, now: () => now });

  const all = stats.get({ deck: 'FPS' });
  assert.equal(all.players.games, 61);
  const card = all.players.cards.find(r => r.id === 'FPS_M01_A');
  assert.equal(card.keptN, 31);
  assert.equal(card.advice.kind, 'keep');
  assert.equal(all.lab, null);
  assert.equal(stats.get({ deck: 'FPS', source: 'pvp' }).players.games, 60);
  assert.equal(stats.get({ deck: 'Nope' }).ok, false);

  const lab = newGuide();
  addToGuide(lab, 'FPS', { offered: ['FPS_M01_A'], kept: ['FPS_M01_A'], drawn: { FPS_M01_A: 0 }, played: {} }, 1);
  fs.writeFileSync(labFile, JSON.stringify({ generated: '2026-11-19T00:00:00Z', scope: 'variants', gamesPer: 500, decks: lab }));
  assert.equal(stats.lab('FPS').games, 1);
  assert.equal(stats.lab('FPS').gamesPer, 500);
  assert.ok(stats.stamp() > 0);
});
