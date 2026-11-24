// Admin: play a recorded match again, move for move, from its replay (src/engine/replay.js).
//
//   npm run replay -- 1234            check that match 1234 still plays out as it did, and summarize it
//   npm run replay -- 1234 --log      ... and print everything that happened, turn by turn
//   npm run replay -- --list [--days 1]   the recorded matches of the last days, newest first
//
// A replay is played under the card data it was recorded with (kept in the database per version), so a
// balance pass since doesn't change it. A change to the rules code can: the tool says when the engine
// differs and checks whether the match still ends with the same winner on the same turn.
// Safe to run while the server is running.

import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './admin-call.mjs';
import { openDb, loadReplay } from '../server/db.mjs';
import { RULES } from '../server/replays.mjs';
import { CARDS, getDeck } from '../src/data/index.js';
import { playReplay } from '../src/engine/replay.js';

const args = process.argv.slice(2);
const file = path.join(dataDir, 'metadeck.db');
if (!fs.existsSync(file)) { console.error(`No database at ${file}. Start the server once first.`); process.exit(1); }
const db = openDb(file);
const deckName = id => getDeck(id)?.name ?? id;

if (args.includes('--list')) {
  const days = Math.max(1, Number(args[args.indexOf('--days') + 1]) || 1);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = db.prepare(`SELECT m.id, m.at, m.kind, m.deck0, m.deck1, m.winner, m.turns, m.ending, r.match IS NOT NULL AS replay
    FROM matches m LEFT JOIN match_replays r ON r.match = m.id WHERE m.at >= ? ORDER BY m.id DESC`).all(since);
  for (const r of rows) {
    const result = r.winner === null ? 'draw' : `seat ${r.winner + 1} won`;
    console.log(`${String(r.id).padStart(6)}  ${r.at.slice(0, 16).replace('T', ' ')}  ${r.kind.padEnd(6)}  ${deckName(r.deck0)} vs ${deckName(r.deck1)}, ${result} on turn ${r.turns}${r.ending === 'hero' ? '' : ` (${r.ending})`}${r.replay ? '' : '  · no replay'}`);
  }
  if (!rows.length) console.log(`No recorded matches in the last ${days} day${days === 1 ? '' : 's'}.`);
  process.exit(0);
}

const id = Number(args.find(a => /^\d+$/.test(a)));
if (!id) { console.error('Usage: npm run replay -- <match id> [--log]   or   npm run replay -- --list [--days 1]'); process.exit(1); }
const saved = loadReplay(db, id);
if (!saved) { console.error(`Match ${id} has no replay (matches recorded before replays existed don't).`); process.exit(1); }
const { replay } = saved;

const notes = [];
if (saved.cards !== RULES.cards) {
  if (saved.cardSet) {
    for (const k of Object.keys(CARDS)) delete CARDS[k];
    Object.assign(CARDS, saved.cardSet);
    notes.push('The cards have changed since: playing it with the card data of the day.');
  } else notes.push("The cards have changed since and that version wasn't kept: playing it with today's cards.");
}
if (saved.engine !== RULES.engine) notes.push('The rules code has changed since, so the match may no longer play out the same.');

const res = playReplay(replay);
const { game } = res;
console.log(`Match ${id} · ${saved.at.slice(0, 16).replace('T', ' ')} · ${replay.kind === 'ai' ? `vs AI (${replay.difficulty ?? 'normal'})` : 'online'}`);
console.log(`Seat 1: ${deckName(replay.deckIds[0])}${replay.firstPlayer === 0 ? ' (went first)' : ''} · Seat 2: ${deckName(replay.deckIds[1])}${replay.firstPlayer === 1 ? ' (went first)' : ''}`);
const recorded = replay.winner === 0 || replay.winner === 1 ? `seat ${replay.winner + 1} won` : 'a draw';
console.log(`Recorded: ${recorded} on turn ${replay.turns}${replay.ending === 'hero' ? '' : ` (${replay.ending})`} · ${replay.moves.length} moves`);
for (const n of notes) console.log(n);
if (game) console.log(`Final HP: seat 1 ${game.players[0].hp}, seat 2 ${game.players[1].hp}`);
console.log(res.ok ? 'Replay matches: same winner on the same turn.' : `Replay differs: ${res.reason}`);

if (args.includes('--log') && game) {
  let turn = null;
  for (const entry of game.log) {
    if (entry.turn !== turn) { turn = entry.turn; console.log(`\nTurn ${turn}`); }
    console.log(`  ${entry.text}`);
  }
}
process.exit(res.ok ? 0 : 2);
