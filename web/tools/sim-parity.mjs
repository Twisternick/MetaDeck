// Parity check: plays the same seeded games in the JS engine (as the Balance lab's worker does) and in the Rust
// simulator (tools/sim-rs), and compares every outcome: winner, turns, final HP, uids used, mulligan swaps, lead
// changes, objective endings and the turn each card was first played. Run it after changing the engine on either
// side; a mismatch means the Rust port no longer plays the same game.
//
//   node tools/sim-parity.mjs [--games 300] [--exe path/to/metadeck-sim(.exe)]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGame, applyAction, isLeader } from '../src/engine/game.js';
import { chooseAction } from '../src/engine/ai.js';
import { cardLog } from '../src/engine/card-log.js';
import { leadTracker } from '../src/engine/snowball.js';
import { ENTRY, matchupsOf, starterCheckJobs } from '../src/engine/balance-scopes.js';
import { nextRandom } from '../src/engine/rng.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const count = Number(args.games ?? 300);
const exe = args.exe ?? path.join(here, 'sim-rs', 'target', 'release', process.platform === 'win32' ? 'metadeck-sim.exe' : 'metadeck-sim');
const dataFile = path.join(here, 'sim-rs', 'data.json');

// The decks behind each key: the lab's entries, plus the free starters and full pools the new player check plays.
const decks = Object.fromEntries(Object.values(ENTRY).map(e => [e.key, { arch: e.arch, cards: e.cards }]));
for (const j of starterCheckJobs()) { decks[`${j.a}:starter:0`] ??= { arch: j.a, cards: j.aCards }; decks[j.b] ??= { arch: j.b, cards: j.bCards }; }

// A spread of games: every scope's matchups, with and without the mulligan, and the card guide's random mulligans.
const pool = [...matchupsOf('all'), ...matchupsOf('archetypes'), ...starterCheckJobs().map(j => ({ a: `${j.a}:starter:0`, b: j.b }))];
const rng = { rng: 20261125 };
const games = Array.from({ length: count }, (_, i) => {
  const m = pool[Math.floor(nextRandom(rng) * pool.length)];
  return { a: m.a, b: m.b, seed: 1000 + i * 7919, first: i % 2, mulligan: i % 5 !== 4, explore: i % 7 === 3 };
});

function coinFlips(seed) {
  let t = Math.imul(seed ^ 0x5bd1e995, 0x9e3779b1) | 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let x = Math.imul(t ^ (t >>> 15), t | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296 < 0.5;
  };
}

// The Balance lab worker's game loop (src/ui/balance-worker.js).
function playJs(g) {
  const A = decks[g.a], B = decks[g.b];
  const state = createGame({ decks: [A.cards, B.cards], deckIds: [A.arch, B.arch], seed: g.seed, firstPlayer: g.first, mulligan: g.mulligan });
  const log = cardLog();
  log.watch(state);
  state.events.length = 0;
  const coin = coinFlips(g.seed);
  const lead = leadTracker();
  let guard = 0;
  while (!state.over && guard++ < 4000) {
    const action = g.explore && state.mulligan
      ? { type: 'mulligan', uids: state.players[state.mulligan.indexOf(true)].hand.filter(c => coin() && !isLeader(c)).map(c => c.uid) }
      : chooseAction(state);
    if (!applyAction(state, action).ok) throw new Error('illegal action');
    log.watch(state);
    lead.watch(state);
    state.log.length = 0;
    state.events.length = 0;
  }
  const cards = log.result();
  return {
    winner: state.over ? state.winner : 'draw', turns: state.turn, uidSeq: state.uidSeq, hp: state.players.map(p => p.hp),
    swaps: cards.map(s => s.offered.length - s.kept.length), flips: lead.result().flips, ending: state.ending ?? null,
    played: cards.map(s => Object.entries(s.played)),
  };
}

if (!fs.existsSync(exe)) { console.error(`No simulator at ${exe}. Build it: cd tools/sim-rs && cargo build --release`); process.exit(1); }
execFileSync(process.execPath, [path.join(here, 'sim-data.mjs'), dataFile], { stdio: 'inherit' });
const list = path.join(os.tmpdir(), `metadeck-parity-${process.pid}.json`);
fs.writeFileSync(list, JSON.stringify(games));
let t = Date.now();
const js = games.map(playJs);
const jsMs = Date.now() - t;
t = Date.now();
const rs = JSON.parse(execFileSync(exe, ['replay', list, '--data', dataFile], { maxBuffer: 1 << 30 }).toString());
const rsMs = Date.now() - t;
fs.rmSync(list);

const fields = ['winner', 'turns', 'uidSeq', 'hp', 'swaps', 'flips', 'ending', 'played'];
const norm = (f, v) => (f === 'played' ? JSON.stringify(v.map(side => [...side].sort())) : JSON.stringify(v));
let same = 0;
const mismatches = [];
games.forEach((g, i) => {
  const bad = fields.filter(f => norm(f, js[i][f]) !== norm(f, rs[i][f]));
  if (!bad.length) same++;
  else mismatches.push({ i, g, bad });
});
console.log(`\n${same} / ${games.length} games identical in JS and Rust (JS ${jsMs} ms, Rust ${rsMs} ms single-threaded).`);
for (const m of mismatches.slice(0, 8)) {
  console.log(`  #${m.i} ${m.g.a} vs ${m.g.b} seed ${m.g.seed} first ${m.g.first}${m.g.mulligan ? '' : ' no-mulligan'}${m.g.explore ? ' explore' : ''}: differs in ${m.bad.join(', ')}`);
  for (const f of m.bad.slice(0, 2)) console.log(`      ${f}: JS ${norm(f, js[m.i][f]).slice(0, 160)}\n      ${' '.repeat(f.length)}  RS ${norm(f, rs[m.i][f]).slice(0, 160)}`);
}
process.exit(mismatches.length ? 1 : 0);
