// Balance lab worker: plays one AI-vs-AI pairing at a time and reports every game as it finishes.
// Same loop as tools/simulate.mjs, so the numbers match `npm run simulate`.

import { createGame, applyAction, isLeader } from '../engine/game.js';
import { chooseAction } from '../engine/ai.js';
import { deckList } from '../data/index.js';
import { leadTracker } from '../engine/snowball.js';
import { cardLog } from '../engine/card-log.js';

self.onmessage = ({ data: job }) => {
  // a / b are the lab's deck keys ('FPS' or 'FPS:starter:0'); aArch / bArch the archetypes they belong to;
  // aCards / bCards the lists to play (the archetype's full pool when left out). mulligan: false skips the
  // opening mulligan, for the lab's mulligan check. explore: true keeps or swaps each opening card at random
  // instead of as the AI would, so the card guide can compare keeping a card with swapping it fairly.
  const { key, a, b, games, seed, mulligan = true, explore = false } = job;
  const aArch = job.aArch ?? a, bArch = job.bArch ?? b;
  const decks = [job.aCards ?? deckList(aArch), job.bCards ?? deckList(bArch)];
  for (let g = 0; g < games; g++) {
    const first = g % 2;
    const state = createGame({ decks, deckIds: [aArch, bArch], seed: seed + g, firstPlayer: first, mulligan });
    const log = cardLog();
    log.watch(state);
    state.events.length = 0;
    const coin = coinFlips(seed + g);
    const lead = leadTracker();
    let guard = 0;
    while (!state.over && guard++ < 4000) {
      // (A Leader can't be swapped away, so it is always kept; its coin is still flipped, to keep the sequence.)
      const action = explore && state.mulligan
        ? { type: 'mulligan', uids: state.players[state.mulligan.indexOf(true)].hand.filter(c => coin() && !isLeader(c)).map(c => c.uid) }
        : chooseAction(state);
      const res = applyAction(state, action);
      if (!res.ok) { self.postMessage({ type: 'error', key, message: `AI chose an illegal action (${res.reason})` }); return; }
      log.watch(state);
      lead.watch(state);
      state.log.length = 0;
      state.events.length = 0;
    }
    const cards = log.result();
    const swaps = cards.map(s => s.offered.length - s.kept.length);
    const played = cards.map(s => Object.entries(s.played)); // [[card id, turn first played], ...] per side
    self.postMessage({ type: 'game', key, result: { a, b, first, mulligan, swaps, cards, winner: state.over ? state.winner : 'draw', turns: state.turn, ending: state.ending ?? null, played, ...lead.result() } });
  }
  self.postMessage({ type: 'done', key });
};

// A fair coin per call, from a seed (mulberry32), so a card guide run can be repeated exactly. The seed is
// scrambled first: the game's own shuffle runs mulberry32 from the same seed, and the same numbers would
// tie each keep-or-swap to where the card sat in the deck.
function coinFlips(seed) {
  let t = Math.imul(seed ^ 0x5bd1e995, 0x9e3779b1) | 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let x = Math.imul(t ^ (t >>> 15), t | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296 < 0.5;
  };
}
