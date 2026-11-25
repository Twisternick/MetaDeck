// Greedy one-ply AI: try every legal action on a cloned state, score the result with a board
// evaluation, and take the best one if it beats doing nothing. Spells that set up an attack
// (pumps, Rush grants) also get credit for the best attack they enable. The same AI plays both
// sides in tools/simulate.mjs, so it doubles as the balance-testing opponent.
//
// { difficulty: 'easy' } (a new player's first matches) sometimes passes on its best move and takes
// one of the next best instead. It stays deterministic, choosing from a hash of the game state rather
// than Math.random, because the server replays vs-AI matches to check them (server/ai-match.mjs).

import {
  legalActions, applyAction, cloneState, decisionPlayer, monsters, getAttack, getHealth,
  hasKeyword, defOf, effectiveCost, handAttack, objectiveProgress, attackInfo, isLeader,
} from './game.js';
import { PAUPER_MAX_COST, OBJECTIVES, LEVEL_UP_XP } from './constants.js';

// Bandwidth left unspent at end of turn is wasted, so spending it is worth a little on its own.
// This is what makes the AI cycle card-neutral spells (Draw 1, Copy Card) instead of passing.
const MANA_USE_BONUS = 0.35;

export const KEYWORD_VALUE = {
  Guard: 1, Stealth: 1, FirstStrike: 1, Counter: 0.5, PoweredUp: 1.5, Checkpoint: 2, Fortify: 1.5,
  Inspire: 1.5, Haunt: 1, Devour: 1, Suppression: 1, Headshot: 1.5, Generate: 1.5, Tax: 1,
  Topdeck: 1.5, XP: 0.5, DoubleJump: 0.5, Overtake: 0.5,
};

function monsterValue(state, m) {
  const def = defOf(m);
  const hp = getHealth(m);
  if (hp <= 0) return 0;
  const tempAtk = m.mods.filter(x => x.temp).reduce((s, x) => s + x.atk, 0);
  const atk = hasKeyword(m, 'Structure') ? 0 : Math.max(0, getAttack(state, m) - tempAtk);
  let v = atk * 1.1 + hp * 0.9 + 0.5;
  for (const k of [...m.kw, ...m.tempKw]) v += KEYWORD_VALUE[k] ?? 0;
  if (!m.silenced) {
    for (const e of def.effects) {
      const trig = e.trigger || 'play';
      if (trig === 'turnStart' || trig === 'turnEnd' || trig === 'draw' || trig === 'allyDeath') v += 2.5;
      else if (trig === 'death') v += 1.5;
    }
  }
  v += m.xp * 0.6;
  if (state.turn <= m.suppressedUntil && m.owner !== state.active) v -= atk * 0.4;
  return v;
}

// Life is worth more the lower it gets.
const lifeValue = hp => (hp <= 0 ? -1000 : hp * 0.8 - Math.max(0, 12 - hp) * 0.7);

// How each play style weighs the board, so the AI plays a deck the way it's built (a side's style is set
// when the game is created, from its deck list: data/index.js deckStyle). Every move is scored the same
// way; only what counts for more changes:
//   Aggro    the enemy's life above all: hits face rather than trading, cares little for its own life
//   Control  a clear enemy board and its own life: trades and sweeps, rarely races
//   Combo    cards in hand: digs for its pieces and keeps the hand full
//   Ramp     Bandwidth: spends early turns growing it, and stays alive for the big cards
//   Solitaire its own objective (OBJECTIVES): starts it and pushes it, and races the enemy's life little
//   Midrange the balance in between (the weights the AI always had)
// Weights: own / enemy life, own / enemy board, own / enemy hand, Bandwidth, the penalty for an enemy
// board that could kill next turn, and own / enemy objective progress.
export const STYLE_WEIGHTS = {
  Midrange: { myLife: 1, theirLife: 1, myBoard: 1, theirBoard: 1.05, myHand: 1.4, theirHand: 1, bw: 1.2, lethal: 30, myGoal: 1, theirGoal: 1 },
  Aggro: { myLife: 0.9, theirLife: 1.25, myBoard: 1, theirBoard: 0.95, myHand: 1.1, theirHand: 0.8, bw: 1, lethal: 28, myGoal: 1, theirGoal: 0.8 },
  Control: { myLife: 1.3, theirLife: 0.6, myBoard: 0.9, theirBoard: 1.5, myHand: 1.7, theirHand: 1.2, bw: 1.2, lethal: 45, myGoal: 1, theirGoal: 1.3 },
  Combo: { myLife: 1.1, theirLife: 0.9, myBoard: 1, theirBoard: 1.1, myHand: 2, theirHand: 0.8, bw: 1.3, lethal: 35, myGoal: 1, theirGoal: 1 },
  Ramp: { myLife: 1.2, theirLife: 0.8, myBoard: 1, theirBoard: 1.3, myHand: 1.5, theirHand: 1, bw: 2.2, lethal: 40, myGoal: 1, theirGoal: 1 },
  Solitaire: { myLife: 1.2, theirLife: 0.5, myBoard: 1, theirBoard: 1.1, myHand: 1.6, theirHand: 0.8, bw: 1.2, lethal: 40, myGoal: 4, theirGoal: 1 },
};

// An objective in play, worth more the nearer it is to done (a done one has already won the game). It's
// scored by where it's heading (goalPotential), not only by the count, so the AI plays each one the way a
// player focused on it would.
const GOAL_VALUE = 24;
function goalValue(state, pid) {
  const o = state.players[pid].objective;
  if (!o) return 0;
  const frac = Math.min(1, goalPotential(state, pid) / OBJECTIVES[o.id].goal);
  return 3 + GOAL_VALUE * frac ** 1.2;
}

// Cards in hand that fit in `bw` Bandwidth, cheapest first.
function affordable(state, hand, bw) {
  let n = 0;
  for (const c of hand.map(c => effectiveCost(state, c)).sort((a, b) => a - b)) { if (c > bw) break; bw -= c; n++; }
  return n;
}

// An objective's progress plus what's already lined up for it, in the objective's own units:
//   Search and Destroy  a living Bomb is half a tick ahead (it ticks next turn if it survives)
//   Max Level           the leading monster's XP toward its next level counts, not only whole levels
//   Ultra Combo         the hits reachable this turn (if they finish it) or next turn: attackers plus the
//                       cards Bandwidth will pay for, so the AI saves its hand for one big turn
//   World Conquest      a board that would count at the next turn start is most of a turn held already
//   Solitaire           the next numbers already in hand, in order, count half each, and any later number
//                       a little, so it holds them; a monster among them counts only while the board has
//                       room for it, so it keeps a slot open
function goalPotential(state, pid) {
  const p = state.players[pid];
  const o = p.objective;
  const def = OBJECTIVES[o.id];
  const n = objectiveProgress(state, pid);
  switch (o.id) {
    case 'SearchAndDestroy':
      return n + (monsters(state, pid).some(m => m.id === def.needs) ? 0.5 : 0);
    case 'MaxLevel':
      return Math.max(0, ...monsters(state, pid).map(m => 1 + m.xp / LEVEL_UP_XP));
    case 'WorldConquest':
      return n + 0.7 * Math.min(1, monsters(state, pid).length / def.hold);
    case 'UltraCombo': {
      const fighters = monsters(state, pid).filter(m => !hasKeyword(m, 'Structure'));
      if (state.active === pid) {
        const now = n + fighters.filter(m => attackInfo(state, m).ok).length + affordable(state, p.hand, p.bw);
        if (now >= def.goal) return def.goal - 0.1;
      }
      const next = fighters.length + affordable(state, p.hand, Math.min(10, p.maxBw + 1)) + 1; // +1: the card drawn
      return Math.min(def.goal - 1, next * 0.9);
    }
    case 'Solitaire': {
      const room = p.board.includes(null);
      const costs = new Set(p.hand.filter(c => room || defOf(c).type !== 'Monster').map(c => effectiveCost(state, c)));
      let chain = 0;
      while (costs.has(n + 1 + chain)) chain++;
      const later = [...costs].filter(c => c > n + 1 + chain && c <= def.goal).length;
      return n + chain * 0.5 + later * 0.15;
    }
    default: return n;
  }
}

export function evaluate(state, pid) {
  if (state.over) return state.winner === pid ? 1e6 : state.winner === 'draw' ? -5e5 : -1e6;
  const me = state.players[pid];
  const them = state.players[1 - pid];
  const w = STYLE_WEIGHTS[me.style] ?? STYLE_WEIGHTS.Midrange;
  let s = lifeValue(me.hp) * w.myLife - lifeValue(them.hp) * w.theirLife;
  for (const m of monsters(state, pid)) s += monsterValue(state, m) * w.myBoard;
  for (const m of monsters(state, 1 - pid)) s -= monsterValue(state, m) * w.theirBoard;
  s += Math.min(me.hand.length, 9) * w.myHand - Math.min(them.hand.length, 9) * w.theirHand;
  s += (me.maxBw - them.maxBw) * w.bw;
  s += Math.min(me.nitro, 5) * 0.6;
  // Threat: how much the enemy board could hit us for next turn.
  const threat = monsters(state, 1 - pid).reduce((t, m) => t + (hasKeyword(m, 'Structure') ? 0 : getAttack(state, m)), 0);
  if (threat >= me.hp) s -= w.lethal;
  s += goalValue(state, pid) * w.myGoal - goalValue(state, 1 - pid) * w.theirGoal;
  return s + rulesValue(state, me, them);
}

// The Card Game deck's rule edits pay off later than one ply can see, so the board alone would miss
// them. Rough worth: a board cap favours whoever has more monsters; Pauper Format hurts big hands (ours
// we can see; theirs we guess from their Bandwidth); a pending Objection is a spell lost; Draft Night
// feeds Topdeckers; Hand Size Errata favours the bigger hand; Balance Patch favours whoever has the
// weaker monsters. Rewritten hand cards (Alt Art, Typo) are worth the Bandwidth saved and Attack gained.
function rulesValue(state, me, them) {
  let s = 0;
  const count = pid => monsters(state, pid).length;
  const topdeckers = pid => monsters(state, pid).filter(m => hasKeyword(m, 'Topdeck')).length;
  const strongest = pid => Math.max(0, ...monsters(state, pid).map(m => getAttack(state, m)));
  switch (state.rule?.id) {
    case 'LimitedFormat': s += 0.8 * (count(me.id) - count(them.id)); break;
    case 'PauperFormat':
      s -= 0.8 * me.hand.filter(c => effectiveCost(state, c) > PAUPER_MAX_COST).length;
      if (them.maxBw > PAUPER_MAX_COST) s += 1.5;
      break;
    case 'DraftNight': s += 0.8 * (topdeckers(me.id) - topdeckers(them.id)); break;
    case 'HandSize': s += 0.3 * Math.max(-3, Math.min(3, me.hand.length - them.hand.length)); break; // the Attack bonus itself is on the board
    case 'BalancePatch': s += 0.5 * Math.max(-3, Math.min(3, strongest(them.id) - strongest(me.id))); break;
  }
  if (them.objection) s += 1.5;
  if (me.objection) s -= 1.5;
  const rewritten = p => p.hand.reduce((v, c) => {
    if (c.cost === undefined) return v;
    const def = defOf(c);
    return v + (def.cost - c.cost) * 0.5 + (handAttack(c) - def.baseAttack) * 0.3;
  }, 0);
  return s + rewritten(me) - rewritten(them);
}

function simulate(state, action) {
  const next = cloneState(state);
  const res = applyAction(next, action);
  return res.ok ? next : null;
}

function bestFollowUpAttack(state, pid) {
  let best = -Infinity;
  for (const a of legalActions(state)) {
    if (a.type !== 'attack') continue;
    const next = simulate(state, a);
    if (next) best = Math.max(best, scoreAfter(next, pid));
  }
  return best;
}

// If the opponent gets a response window, assume they pass (we can't see their hand).
function scoreAfter(state, pid) {
  if (state.pending && state.pending.responder !== pid) {
    const passed = simulate(state, { type: 'pass' });
    if (passed) return evaluate(passed, pid);
  }
  return evaluate(state, pid);
}

export function chooseAction(state, { difficulty = 'normal' } = {}) {
  const pid = decisionPlayer(state);
  if (state.mulligan) return { type: 'mulligan', uids: difficulty === 'easy' ? [] : chooseMulligan(state, pid) };
  const actions = legalActions(state);
  if (!actions.length) return null;
  const easy = difficulty === 'easy' && !state.pending;
  const options = []; // easy only: every action that beat doing nothing, with its score

  if (state.pending) {
    const passed = simulate(state, { type: 'pass' });
    const baseline = passed ? evaluate(passed, pid) : -Infinity;
    let best = { type: 'pass' }, bestScore = baseline + 1.5; // only respond if it clearly helps
    for (const a of actions) {
      if (a.type !== 'respond') continue;
      const next = simulate(state, a);
      if (!next) continue;
      const sc = evaluate(next, pid);
      if (sc > bestScore) { best = a; bestScore = sc; }
    }
    return best;
  }

  const baseline = evaluate(state, pid);
  let best = { type: 'end' }, bestScore = baseline + 0.05;
  for (const a of actions) {
    if (a.type === 'end') continue;
    const next = simulate(state, a);
    if (!next) continue;
    let sc = scoreAfter(next, pid);
    const card = a.type === 'play' && state.players[pid].hand.find(c => c.uid === a.uid);
    if (card) sc += MANA_USE_BONUS * effectiveCost(state, card);
    if (card && defOf(card).type === 'Spell') {
      sc = Math.max(sc, bestFollowUpAttack(next, pid) - 0.5);
    }
    if (easy && sc > baseline + 0.05) options.push({ a, sc });
    if (sc > bestScore) { best = a; bestScore = sc; }
  }
  if (easy && options.length > 1) {
    const roll = stateHash(state);
    if (roll % 100 < EASY_MISS_PCT) {
      options.sort((x, y) => y.sc - x.sc);
      return options[1 + (Math.floor(roll / 100) % Math.min(2, options.length - 1))].a;
    }
  }
  return best;
}

// The opening mulligan: send back what can't be played in the first few turns, the way a player hunts
// for a curve. Aggro keeps cards costing up to 2, everyone else up to 3, and of the dearest of those
// only one, unless the hand already has something cheaper to play first. A card that starts an objective
// is always kept, and a Leader can't be sent back. (Easy keeps whatever it's dealt.)
export function chooseMulligan(state, pid) {
  const hand = state.players[pid].hand;
  const cost = c => effectiveCost(state, c);
  const keepUpTo = state.players[pid].style === 'Aggro' ? 2 : 3;
  const hasEarly = hand.some(c => cost(c) < keepUpTo);
  let threes = 0;
  return hand.filter(c => {
    if (isLeader(c) || defOf(c).effects.some(e => e.effectType === 'StartObjective')) return false;
    if (cost(c) < keepUpTo) return false;
    if (cost(c) === keepUpTo && (hasEarly || threes++ === 0)) return false;
    return true;
  }).map(c => c.uid);
}

const EASY_MISS_PCT = 35;
// A player's first matches against the AI are on easy.
export const EASY_FIRST_GAMES = 3;
export const difficultyFor = gamesPlayed => (gamesPlayed < EASY_FIRST_GAMES ? 'easy' : 'normal');

// A number from the visible game state: the same state always gives the same number.
function stateHash(state) {
  let h = 2166136261;
  const mix = n => { h = Math.imul(h ^ (n & 0xffff), 16777619) >>> 0; };
  mix(state.turn); mix(state.uidSeq);
  for (const p of state.players) {
    mix(p.hp); mix(p.bw); mix(p.hand.length); mix(p.deck.length);
    for (const m of p.board) if (m) { mix(m.uid); mix(m.attacks ?? 0); }
  }
  return h;
}
