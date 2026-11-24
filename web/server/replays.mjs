// What a replay was played under (engine/replay.js), fingerprinted once at startup and stored next to each
// replay (db.mjs logReplay): `cards` hashes the card data (every card and token, src/data), `engine` the
// rules code that plays it. A balance pass changes `cards`; the replay tool then plays an old match under
// the card data kept for its version. A rules change changes `engine`, which can't be put back, so the tool
// says so and checks whether the replay still ends as it did.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { CARDS } from '../src/data/index.js';

const hash = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
const ENGINE_FILES = ['game.js', 'constants.js', 'rng.js'];
const engineSource = ENGINE_FILES.map(f => fs.readFileSync(new URL(`../src/engine/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')).join('\n');

const cardsJson = JSON.stringify(CARDS);
export const RULES = { cards: hash(cardsJson), engine: hash(engineSource), cardsJson };
