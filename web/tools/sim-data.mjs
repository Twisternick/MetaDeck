// Exports everything the Rust simulator (tools/sim-rs) reads at run time to one JSON file (server/simulator.mjs
// simData: the cards, decks, scopes, rule constants, objectives and AI weights). The JS files stay the single
// source: run this again after changing cards or decks, and the Rust build plays the new data without being
// rebuilt. (A change to the rules themselves, a new keyword or effect, needs the Rust engine updated too;
// tools/sim-parity.mjs catches it.) The Balance lab's download builds the same file fresh.
//
//   node tools/sim-data.mjs [out.json]     (default tools/sim-rs/data.json)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simData } from '../server/simulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ?? path.join(here, 'sim-rs', 'data.json');
const data = simData();
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data));
console.log(`Wrote ${out}: ${data.cards.length} cards, ${Object.keys(data.decks).length} decks, ${Object.values(data.scopes).reduce((n, s) => n + s.matchups.length, 0)} matchups.`);
