// Balance simulator: AI-vs-AI round robin between every pair of decks (mirrors excluded).
//
//   node tools/simulate.mjs [--games 20] [--deck FPS] [--seed 1] [--variants] [--leaders] [--cards] [--no-styles] [--json out.json]
//
// By default the decks are the ten archetype pools. --variants plays every starter variant instead: each one
// against the other themes' variants and against its own theme's other variants. Win rates then count only
// games against other themes, and a second grid shows each theme's variants against each other.
// --leaders plays each Leader deck (data/leaders.js) against every starter variant, its own genre's included, and
// against every other Leader deck, and reports its win rate against the starters (tuned to 60% or more), its worst
// matchups and, apart, its record against the other Leader decks.
// --games is per pairing, split evenly so each deck goes first half the time.
// Prints each deck's overall win rate, the full matchup grid, first-player win rate and game length.
// --cards adds each card's "win rate when played" against its deck's win rate from the same turn and lead (see
// src/engine/card-stats.js). The outliers are the cards most worth re-costing.
// The AI plays each deck by its style (Aggro races, Control clears the board; engine/ai.js); --no-styles
// plays every deck the same way instead, for comparison. With --variants it reports how each style played.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);

if (isMainThread) await main();
else await work();

async function main() {
  const { DECKS, deckList, starterDecks, leaderDeck } = await import('../src/data/index.js');
  const games = Number(args.games ?? 20);
  const baseSeed = Number(args.seed ?? 1);
  const leaders = 'leaders' in args;
  // Each deck: { key, arch, name, cards }. Keys are the archetype id, or 'FPS:starter:0' for a variant.
  const variant = s => ({ key: s.key, arch: s.archetype, name: s.name, cards: s.cards, leader: !!s.leader });
  const decks = leaders
    ? [...DECKS.map(d => variant(leaderDeck(d.id))), ...DECKS.flatMap(d => starterDecks(d.id).map(variant))]
    : 'variants' in args
      ? DECKS.flatMap(d => starterDecks(d.id).map(variant))
      : DECKS.map(d => ({ key: d.id, arch: d.id, name: d.id, cards: deckList(d.id) }));
  const ids = decks.map(d => d.key);
  const byKey = Object.fromEntries(decks.map(d => [d.key, d]));
  const jobs = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (args.deck && decks[i].arch !== args.deck && decks[j].arch !== args.deck) continue;
      if (leaders && !decks[i].leader && !decks[j].leader) continue; // every game has a Leader deck in it
      for (let g = 0; g < games; g++) jobs.push({ a: ids[i], b: ids[j], aArch: decks[i].arch, bArch: decks[j].arch, aCards: decks[i].cards, bCards: decks[j].cards, first: g % 2, seed: baseSeed * 100003 + jobs.length, noStyles: 'no-styles' in args });
    }
  }

  const threads = Math.max(1, Math.min(os.cpus().length - 1, 12));
  const chunks = Array.from({ length: threads }, (_, t) => jobs.filter((_, k) => k % threads === t));
  const started = Date.now();
  const results = (await Promise.all(chunks.map(chunk => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: chunk, argv: [] });
    w.on('message', resolve);
    w.on('error', reject);
  })))).flat();

  if (leaders) {
    leaderReport(ids, byKey, results, (Date.now() - started) / 1000);
    if ('cards' in args) await cardReport(results, byKey);
    return;
  }
  report(ids, byKey, results, (Date.now() - started) / 1000);
  styleReport(results);
  await winReport(ids, byKey, results);
  await snowballReport(ids, byKey, results);
  if ('cards' in args) await cardReport(results, byKey);
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(results));
}

async function work() {
  const { createGame, applyAction } = await import('../src/engine/game.js');
  const { chooseAction, STYLE_WEIGHTS } = await import('../src/engine/ai.js');
  // --no-styles: every deck plays with the Midrange weights, as the AI did before it had styles.
  if (workerData[0]?.noStyles) for (const k of Object.keys(STYLE_WEIGHTS)) STYLE_WEIGHTS[k] = STYLE_WEIGHTS.Midrange;
  const { leadTracker } = await import('../src/engine/snowball.js');
  const out = [];
  for (const job of workerData) {
    const state = createGame({ decks: [job.aCards, job.bCards], deckIds: [job.aArch, job.bArch], seed: job.seed, firstPlayer: job.first, mulligan: true });
    const played = [new Map(), new Map()]; // card id -> turn it was first played
    const lead = leadTracker();
    // How each side played: attacks, attacks at the enemy hero, enemy monsters it destroyed.
    const how = [0, 1].map(() => ({ attacks: 0, face: 0, kills: 0 }));
    let guard = 0;
    while (!state.over && guard++ < 4000) {
      const action = chooseAction(state);
      const actor = state.pending ? state.pending.responder : state.active;
      if (action.type === 'attack') { how[actor].attacks++; if (typeof action.target === 'string') how[actor].face++; }
      const res = applyAction(state, action);
      if (!res.ok) throw new Error(`AI chose an illegal action: ${JSON.stringify(action)} (${res.reason})`);
      for (const e of state.events) {
        if (e.type === 'play' && !played[e.pid].has(e.id)) played[e.pid].set(e.id, state.turn);
        if (e.type === 'death') how[1 - e.owner].kills++;
      }
      lead.watch(state);
      state.log.length = 0;
      state.events.length = 0;
    }
    out.push({ a: job.a, b: job.b, first: job.first, winner: state.winner, turns: state.turn, ending: state.ending ?? null, played: played.map(p => [...p]),
      styles: state.players.map(p => p.style), how, ...lead.result() });
  }
  parentPort.postMessage(out);
}

function report(ids, byKey, results, seconds) {
  const sameTheme = (x, y) => byKey[x].arch === byKey[y].arch;
  // wins / played count only games against other themes; same-theme games go in the grid alone.
  const wins = Object.fromEntries(ids.map(id => [id, 0]));
  const played = Object.fromEntries(ids.map(id => [id, 0]));
  const grid = {};
  let firstWins = 0, decided = 0, draws = 0, turns = 0;
  for (const r of results) {
    const cross = !sameTheme(r.a, r.b);
    if (cross) { played[r.a]++; played[r.b]++; }
    turns += r.turns;
    grid[r.a] ??= {}; grid[r.b] ??= {};
    grid[r.a][r.b] ??= [0, 0]; grid[r.b][r.a] ??= [0, 0];
    grid[r.a][r.b][1]++; grid[r.b][r.a][1]++;
    if (r.winner === 'draw') { draws++; if (cross) { wins[r.a] += 0.5; wins[r.b] += 0.5; } continue; }
    const winnerId = r.winner === 0 ? r.a : r.b;
    const loserId = winnerId === r.a ? r.b : r.a;
    if (cross) wins[winnerId]++;
    grid[winnerId][loserId][0]++;
    decided++;
    if (r.winner === r.first) firstWins++;
  }
  const pct = (w, n) => (n ? `${((100 * w) / n).toFixed(0)}%` : '  -');
  console.log(`\n${results.length} games in ${seconds.toFixed(1)}s · avg length ${(turns / results.length).toFixed(1)} turns · draws ${draws} · first player wins ${pct(firstWins, decided)}\n`);
  const name = id => (byKey[id].name === byKey[id].arch ? id : `${byKey[id].name} (${byKey[id].arch})`);
  const w = Math.max(15, ...ids.map(id => name(id).length));
  console.log(`${'Deck'.padEnd(w)} Win rate${ids.length > 10 ? ' (vs other themes)' : ''}`);
  for (const id of [...ids].sort((x, y) => wins[y] / (played[y] || 1) - wins[x] / (played[x] || 1))) {
    if (!played[id]) continue;
    const rate = wins[id] / played[id];
    console.log(`${name(id).padEnd(w)} ${pct(wins[id], played[id]).padStart(4)}  ${'█'.repeat(Math.round(rate * 40))}`);
  }
  const short = id => byKey[id].name.slice(0, 6).padStart(7);
  console.log(`\nMatchups (row deck's win rate vs column deck)\n${''.padEnd(12)}${ids.map(short).join('')}`);
  for (const r of ids) {
    if (!grid[r]) continue;
    console.log(byKey[r].name.slice(0, 11).padEnd(12) + ids.map(c => (grid[r]?.[c] ? pct(...grid[r][c]).padStart(7) : '      ·')).join(''));
  }
  const archs = [...new Set(ids.map(id => byKey[id].arch))].filter(a => ids.filter(id => byKey[id].arch === a).length > 1);
  if (!archs.length) return;
  console.log('\nWithin each theme (row variant vs column variant · its win rate vs other themes)');
  for (const a of archs) {
    const vs = ids.filter(id => byKey[id].arch === a && grid[id]);
    if (!vs.length) continue;
    console.log(`\n${a}\n${''.padEnd(20)}${vs.map(short).join('')}`);
    for (const r of vs) {
      console.log(byKey[r].name.slice(0, 19).padEnd(20) + vs.map(c => (r === c ? '      ·' : grid[r][c] ? pct(...grid[r][c]).padStart(7) : '      -')).join('') + `   ${pct(wins[r], played[r])}`);
    }
  }
}

// --leaders: each Leader deck's win rate against all the starters (the 60% target), going first and second, its
// three worst starter matchups, and apart from those its record against the other Leader decks.
function leaderReport(ids, byKey, results, seconds) {
  const tally = {}; // leader key -> { w, n, first: [w, n], second: [w, n], leaders: [w, n], vs: { starter key: [w, n] } }
  for (const r of results) {
    for (const side of [0, 1]) {
      const me = side ? r.b : r.a, them = side ? r.a : r.b;
      if (!byKey[me].leader) continue;
      const t = (tally[me] ??= { w: 0, n: 0, first: [0, 0], second: [0, 0], leaders: [0, 0], vs: {} });
      const won = r.winner === side ? 1 : r.winner === 'draw' ? 0.5 : 0;
      if (byKey[them].leader) { t.leaders[0] += won; t.leaders[1]++; continue; }
      const order = r.first === side ? t.first : t.second;
      const vs = (t.vs[them] ??= [0, 0]);
      t.w += won; t.n++; order[0] += won; order[1]++; vs[0] += won; vs[1]++;
    }
  }
  const pct = ([w, n]) => `${n ? Math.round((100 * w) / n) : 0}%`;
  const starters = ids.filter(id => !byKey[id].leader).length, leaders = ids.length - starters;
  console.log(`\n${results.length} games in ${seconds.toFixed(1)}s · each Leader deck against all ${starters} starters and the other ${leaders - 1} Leader decks\n`);
  console.log(`${'Leader deck'.padEnd(34)}${'win'.padStart(5)}${'1st'.padStart(6)}${'2nd'.padStart(6)}${'vs Leaders'.padStart(12)}   worst matchups`);
  for (const [id, t] of Object.entries(tally).sort((x, y) => y[1].w / y[1].n - x[1].w / x[1].n)) {
    const worst = Object.entries(t.vs).sort((x, y) => x[1][0] / x[1][1] - y[1][0] / y[1][1]).slice(0, 3)
      .map(([k, v]) => `${byKey[k].name} ${pct(v)}`).join(', ');
    const rate = t.w / t.n;
    console.log(`${`${byKey[id].name} (${byKey[id].arch})`.padEnd(34)}${pct([t.w, t.n]).padStart(5)}${pct(t.first).padStart(6)}${pct(t.second).padStart(6)}${pct(t.leaders).padStart(12)}   ${worst}${rate < 0.6 ? '   ← under 60%' : ''}`);
  }
  console.log('\nwin, 1st and 2nd count the games against the starters (target 60%+); vs Leaders is apart.');
}

// Whether the AI plays each style as designed (engine/ai.js STYLE_WEIGHTS): how many of its attacks go at the
// enemy hero rather than a monster, how many enemy monsters it destroys a game, and how long its games last.
function styleReport(results) {
  const by = {};
  for (const r of results) {
    for (const side of [0, 1]) {
      const st = (by[r.styles[side]] ??= { games: 0, wins: 0, attacks: 0, face: 0, kills: 0, turns: 0 });
      st.games++;
      if (r.winner === side) st.wins++;
      st.attacks += r.how[side].attacks;
      st.face += r.how[side].face;
      st.kills += r.how[side].kills;
      st.turns += r.turns;
    }
  }
  if (Object.keys(by).length < 2) return;
  console.log('\nPlay styles (how the AI plays each one)');
  console.log(`${'Style'.padEnd(10)}${'games'.padStart(7)}${'wins'.padStart(7)}${'at hero'.padStart(9)}${'kills/game'.padStart(12)}${'turns'.padStart(7)}`);
  for (const [style, st] of Object.entries(by).sort((x, y) => y[1].face / y[1].attacks - x[1].face / x[1].attacks)) {
    console.log(style.padEnd(10) + String(st.games).padStart(7) + `${((100 * st.wins) / st.games).toFixed(0)}%`.padStart(7)
      + `${((100 * st.face) / (st.attacks || 1)).toFixed(0)}%`.padStart(9) + (st.kills / st.games).toFixed(1).padStart(12) + (st.turns / st.games).toFixed(1).padStart(7));
  }
}

// How each deck won: by HP or through its objective, and on which turn (see src/engine/win-paths.js).
async function winReport(ids, byKey, results) {
  const { newWinTally, tallyWin, winPaths } = await import('../src/engine/win-paths.js');
  const { OBJECTIVES } = await import('../src/engine/constants.js');
  const t = newWinTally();
  for (const r of results) tallyWin(t, r);
  const rows = winPaths(t, ids);
  if (!rows.some(p => p.byObjective)) return;
  const turn = x => (x == null ? '-' : `T${x}`);
  console.log('\nHow decks win (turns count both players) · win turn median / fastest 10% · objective win median / fastest 10% / fastest');
  for (const p of rows) {
    const how = p.byObjective ? `${Math.round(p.byObjective * 100)}% ${OBJECTIVES[p.objective].name}` : 'all by HP';
    console.log(`${byKey[p.id].name.slice(0, 20).padEnd(21)}${how.padEnd(26)}${turn(p.median).padStart(5)}${turn(p.fast).padStart(5)}  ${turn(p.objMedian).padStart(5)}${turn(p.objFast).padStart(5)}${turn(p.objFastest).padStart(5)}  ${p.verdict.label}`);
  }
}

// How often the side ahead at turns 6 / 8 / 12 goes on to win, overall and per deck (see src/engine/snowball.js).
async function snowballReport(ids, byKey, results) {
  const { LEAD_TURNS, LEAD_MIN, newLeadTally, tallyLead } = await import('../src/engine/snowball.js');
  const t = newLeadTally();
  for (const r of results) tallyLead(t, r);
  if (!t.games) return;
  const pct = c => (c ? `${((100 * c[0]) / c[1]).toFixed(0)}%` : '-');
  console.log(`\nSnowball (a lead is ${LEAD_MIN}+ points) · ${(t.flips / t.games).toFixed(1)} lead changes per game · ${pct([t.flipless, t.games])} of games never change lead`);
  console.log(`Leader wins: ${LEAD_TURNS.map(turn => `turn ${turn} ${pct(t.all[turn])}`).join(' · ')}`);
  console.log(`${'Deck'.padEnd(15)}${LEAD_TURNS.map(turn => `lead T${turn}`.padStart(9)).join('')}${LEAD_TURNS.map(turn => `back T${turn}`.padStart(9)).join('')}`);
  for (const id of ids) {
    if (!t.lead[id] && !t.behind[id]) continue;
    console.log(byKey[id].name.slice(0, 14).padEnd(15) + LEAD_TURNS.map(turn => pct(t.lead[id]?.[turn]).padStart(9)).join('') + LEAD_TURNS.map(turn => pct(t.behind[id]?.[turn]).padStart(9)).join(''));
  }
}

async function cardReport(results, byKey) {
  const { CARDS, DECKS } = await import('../src/data/index.js');
  const { newCardTally, tallyCards, cardImpact } = await import('../src/engine/card-stats.js');
  const t = newCardTally();
  const deckGames = {}; // per archetype
  for (const r of results) {
    const deckOf = side => byKey[side === 0 ? r.a : r.b].arch;
    for (const side of [0, 1]) deckGames[deckOf(side)] = (deckGames[deckOf(side)] ?? 0) + 1;
    tallyCards(t, r, deckOf);
  }
  const impact = cardImpact(t);
  const rows = [];
  for (const d of DECKS) {
    if (!deckGames[d.id]) continue;
    for (const c of d.cards) {
      const st = impact[c.cardId];
      if (!st || st.n < 20) continue;
      rows.push({ deck: d.id, name: CARDS[c.cardId].displayName, cost: c.cost, delta: st.delta, playRate: st.n / deckGames[d.id] });
    }
  }
  rows.sort((x, y) => y.delta - x.delta);
  const line = r => `  ${(r.delta >= 0 ? '+' : '') + (100 * r.delta).toFixed(0)}%`.padEnd(8) + `${r.deck.padEnd(12)} ${r.cost}  ${r.name.padEnd(24)} played in ${(100 * r.playRate).toFixed(0)}% of games`;
  console.log('\nCards that over-perform their deck (win rate when played minus the deck\'s win rate from the same turn and lead):');
  rows.slice(0, 15).forEach(r => console.log(line(r)));
  console.log('\nCards that under-perform:');
  rows.slice(-15).forEach(r => console.log(line(r)));
  const unplayed = rows.filter(r => r.playRate < 0.15);
  if (unplayed.length) console.log(`\nRarely played (<15% of games): ${unplayed.map(r => r.name).join(', ')}`);
}
