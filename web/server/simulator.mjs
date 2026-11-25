// The native simulator (tools/sim-rs) for the Balance lab: its game data, exported from the JS sources, and a
// download of the whole thing as a zip, for running the lab's checks on a faster PC.
//
// The zip holds the built exe and launchers from tools/sim-rs/dist (npm run sim-build) and a data.json made fresh
// from this server's cards and decks, so it always plays the game this server runs. It's offered only to this
// machine and the home network (serve.mjs decides): it's a tool for whoever runs the server, not for players.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CARDS, deckStyle } from '../src/data/index.js';
import * as C from '../src/engine/constants.js';
import { STYLE_WEIGHTS, KEYWORD_VALUE } from '../src/engine/ai.js';
import { SCOPES, ENTRY, matchupsOf, starterCheckJobs } from '../src/engine/balance-scopes.js';

// Everything the simulator reads at run time: the cards, every deck the Balance lab plays with the AI style it
// plays by, each lab scope's matchups, the rule constants, the objectives and the AI's weights.
export function simData() {
  const effect = e => Object.fromEntries(Object.entries({
    type: e.effectType, amount: e.amount ?? 0, targeting: e.targeting ?? 'None', trigger: e.trigger || 'play', cond: e.cond || null,
    keyword: e.keyword ?? null, attack: e.attack ?? null, health: e.health ?? null, token: e.token ?? null,
    objective: e.objective ?? null, nitroCost: e.nitroCost ?? 0, rule: e.rule ?? null, card: e.card ?? null,
  }).filter(([, v]) => v !== null));
  const cards = Object.values(CARDS).map(c => ({
    id: c.cardId, name: c.displayName, type: c.type, cost: c.cost, atk: c.baseAttack, hp: c.baseHealth,
    quick: c.speedWindow === 'Quick', token: !!c.isToken, leader: !!c.leader, keywords: c.keywords, effects: c.effects.map(effect),
  }));
  // Every deck any scope plays, keyed as the lab keys it, with the style the AI plays it by (as createGame sets it).
  const decks = {};
  const addDeck = (key, arch, list, extra = {}) => { decks[key] ??= { arch, style: deckStyle(arch, list), cards: list, ...extra }; };
  for (const e of Object.values(ENTRY)) addDeck(e.key, e.arch, e.cards, { name: e.name, leader: !!e.leader });
  const starterJobs = starterCheckJobs();
  for (const j of starterJobs) addDeck(`${j.a}:starter:0`, j.a, j.aCards);
  return {
    generated: new Date().toISOString(),
    constants: {
      START_HP: C.START_HP, BOARD_SLOTS: C.BOARD_SLOTS, MAX_HAND: C.MAX_HAND, MAX_BANDWIDTH: C.MAX_BANDWIDTH, OPENING_HAND: C.OPENING_HAND,
      TURN_LIMIT: C.TURN_LIMIT, LEVEL_UP_XP: C.LEVEL_UP_XP, LEVEL_UP_BONUS: C.LEVEL_UP_BONUS, RULE_TURNS: C.RULE_TURNS,
      LIMITED_BOARD: C.LIMITED_BOARD, PAUPER_MAX_COST: C.PAUPER_MAX_COST, RULE_HAND: C.RULE_HAND,
    },
    keywords: Object.keys(C.KEYWORDS),
    onPlayKeywords: [...C.ON_PLAY_KEYWORDS],
    objectives: Object.fromEntries(Object.entries(C.OBJECTIVES).map(([id, o]) => [id, {
      goal: o.goal, hold: o.hold ?? 0, needs: o.needs ?? null, measure: o.measure ?? null, on: o.on ?? {},
    }])),
    ai: { styleWeights: STYLE_WEIGHTS, keywordValue: KEYWORD_VALUE },
    cards, decks,
    scopes: Object.fromEntries(Object.entries(SCOPES).map(([k, s]) => [k, {
      ids: s.entries.map(e => e.key), rows: s.rows, matchups: matchupsOf(k).map(m => [m.a, m.b]),
    }])),
    starterCheck: starterJobs.map(j => [j.a, j.b]),
  };
}

// A zip archive (stored with deflate) from [{ name, data }]. Names are UTF-8.
export function zip(files, now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const packed = zlib.deflateRawSync(f.data, { level: 9 });
    const crc = zlib.crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt16LE(time, 12); central.writeUInt16LE(date, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(f.data.length, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const FOLDER = 'MetaDeck Simulator';
const EXE = 'metadeck-sim.exe';

// `allowed(req)`: may this request have it (this machine or the home network).
export function createSimulator({ distDir, allowed }) {
  let cached = null; // { stamp, body }: rebuilt when the exe changes
  const exePath = () => path.join(distDir, EXE);
  const built = () => { try { return fs.statSync(exePath()); } catch { return null; } };

  function archive() {
    const st = built();
    const stamp = `${st.mtimeMs}:${st.size}`;
    if (cached?.stamp === stamp) return cached.body;
    const files = fs.readdirSync(distDir).filter(f => f !== 'data.json' && !/^metadeck-(check-all|balance)-.*\.json$/.test(f))
      .map(f => ({ name: `${FOLDER}/${f}`, data: fs.readFileSync(path.join(distDir, f)) }));
    files.push({ name: `${FOLDER}/data.json`, data: Buffer.from(JSON.stringify(simData())) });
    cached = { stamp, body: zip(files) };
    return cached.body;
  }

  return {
    // GET /api/simulator: whether the lab should offer the download. Players never see it.
    info(req, res) {
      const st = allowed(req) ? built() : null;
      const body = JSON.stringify(st ? { ok: true, available: true, built: st.mtime.toISOString() } : { ok: true, available: false });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(body);
    },
    // GET /api/simulator.zip
    download(req, res) {
      if (!allowed(req)) { res.writeHead(403).end('The simulator is only offered on the machine running the server and its home network.'); return; }
      if (!built()) { res.writeHead(404).end('The simulator is not built yet: run `npm run sim-build` on the server.'); return; }
      const body = archive();
      res.writeHead(200, {
        'Content-Type': 'application/zip', 'Content-Length': body.length, 'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="MetaDeck-Simulator.zip"', 'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    },
  };
}
