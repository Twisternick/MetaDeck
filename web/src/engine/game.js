// MetaDeck rules engine. Ported from the Unity C# engine (GameFlowStateMachine, CombatResolver,
// CleanupResolver, the effect classes and keyword handlers) into plain functions over a plain-data
// state, so a match can be cloned for AI lookahead and run headless in Node for balance simulation.
//
// Flow: with `mulligan` on, the match opens with both players choosing which opening cards to replace
// (once each, Hearthstone style). Then the decision player (active player, or the responder during an
// attack's response window) picks one of legalActions(state); applyAction(state, action) validates and resolves it, appends
// UI events to state.events and readable lines to state.log, then sweeps deaths and checks for a win.

import { CARDS, deckStyle } from '../data/index.js';
import {
  START_HP, BOARD_SLOTS, MAX_HAND, MAX_BANDWIDTH, OPENING_HAND, TURN_LIMIT,
  LEVEL_UP_XP, LEVEL_UP_BONUS, CHOSEN_TARGETINGS,
  RULES, RULE_TURNS, LIMITED_BOARD, PAUPER_MAX_COST, RULE_HAND, ON_PLAY_KEYWORDS, OBJECTIVES,
} from './constants.js';
import { pick, randInt, shuffleInPlace } from './rng.js';

// ---------------------------------------------------------------- setup

// `shuffle(list)` replaces the seeded opening shuffle. The online server shuffles with crypto randomness,
// so a client can't brute-force the 31-bit seed from its own opening hand and learn the opponent's deck.
// `mulligan`: both players get one chance to replace any of their opening cards before turn 1.
export function createGame({ decks, names = ['Player 1', 'Player 2'], deckIds = [null, null], seed, firstPlayer = 0, shuffle = null, mulligan = false }) {
  const state = {
    rng: (seed ?? Math.floor(Math.random() * 2 ** 31)) | 0,
    turn: 1,
    active: firstPlayer,
    uidSeq: 1,
    players: [0, 1].map(pid => ({
      id: pid, name: names[pid], deckId: deckIds[pid],
      style: deckIds[pid] ? deckStyle(deckIds[pid], decks[pid]) : 'Midrange', // how the AI plays this side
      hp: START_HP, maxBw: 0, bw: 0, nitro: 0, fatigue: 0,
      deck: [], hand: [], grave: [], board: Array(BOARD_SLOTS).fill(null),
      playedThisTurn: 0, attacksThisTurn: 0, revealedTurn: -1,
      objection: false, // Rules Lawyer: this player's next spell does nothing
      objective: null, // this player's own way to win, once a card starts it: { id, progress } (OBJECTIVES)
    })),
    // The House Rule in play: { id, owner, until (its last turn), keyword (Errata Week) }, or null.
    rule: null,
    // Opening mulligan: [p0, p1], true while that player still has to choose; null once both have.
    mulligan: mulligan ? [true, true] : null,
    pending: null,
    over: false,
    winner: null, // 0 | 1 | 'draw'
    log: [],
    events: [],
  };

  for (const pid of [0, 1]) {
    const p = state.players[pid];
    p.deck = decks[pid].map(id => newCard(state, id, pid));
    if (shuffle) shuffle(p.deck); else shuffleInPlace(state, p.deck);
    // A deck's cheapest objective card always starts in its opening hand (the deck is drawn from the end).
    const starters = p.deck.filter(c => CARDS[c.id].effects.some(e => e.effectType === 'StartObjective'));
    if (starters.length) {
      const first = starters.reduce((a, b) => (CARDS[b.id].cost < CARDS[a.id].cost ? b : a));
      p.deck.splice(p.deck.indexOf(first), 1);
      p.deck.push(first);
    }
    // So does its Leader.
    const leader = p.deck.find(c => isLeader(c));
    if (leader) {
      p.deck.splice(p.deck.indexOf(leader), 1);
      p.deck.push(leader);
    }
  }

  const first = state.players[firstPlayer];
  first.maxBw = 1;
  first.bw = 1;
  draw(state, firstPlayer, OPENING_HAND[0], { triggers: false });
  draw(state, 1 - firstPlayer, OPENING_HAND[1], { triggers: false });
  for (const p of state.players) for (const c of p.hand) Object.assign(c, { turn: 0, via: 'opening' });
  log(state, `${says(first, 'go', 'goes')} first.`);
  return state;
}

function newCard(state, id, owner) {
  if (!CARDS[id]) throw new Error(`Unknown card id: ${id}`);
  return { uid: state.uidSeq++, id, owner };
}

export const defOf = card => CARDS[card.id];
// A genre hero's card (data/leaders.js): it opens in its owner's hand and can't be mulliganed away.
export const isLeader = card => !!CARDS[card.id].leader;
const P = (state, pid) => state.players[pid];
const opp = pid => 1 - pid;

// The AI clones the state for every action it considers, so this is the simulator's hot path. It copies
// the known shape directly, which is far faster than a JSON round trip. Scalar fields are carried over by
// the spreads; a new nested field (an array or object on the state, a player, a card or a monster) must be
// copied here too, or clones would share it. test/engine.test.mjs checks that nothing is shared.
export function cloneState(state) {
  return {
    ...state,
    rng: (state.rng ^ 0x5bd1e995) | 0, // simulations must not "see" the real future draws
    players: state.players.map(clonePlayer),
    rule: state.rule && { ...state.rule },
    mulligan: state.mulligan && state.mulligan.slice(),
    pending: state.pending && { ...state.pending },
    log: [],
    events: [],
  };
}

const cloneCard = c => ({ ...c });
const cloneMonster = m => m && ({
  ...m,
  mods: m.mods.map(x => ({ ...x })),
  kw: m.kw.slice(),
  tempKw: m.tempKw.slice(),
});

function clonePlayer(p) {
  return {
    ...p,
    deck: p.deck.map(cloneCard),
    hand: p.hand.map(cloneCard),
    grave: p.grave.map(cloneCard),
    board: p.board.map(cloneMonster),
    objective: p.objective && { ...p.objective },
  };
}

// ---------------------------------------------------------------- queries

// During the mulligan both players choose at once (online each seat sends its own); everything else
// that asks whose move it is takes them in seat order.
export function decisionPlayer(state) {
  if (state.mulligan) return state.mulligan.indexOf(true);
  return state.pending ? state.pending.responder : state.active;
}

export function monsters(state, pid) {
  return P(state, pid).board.filter(Boolean);
}

export function allMonsters(state) {
  return [...monsters(state, 0), ...monsters(state, 1)];
}

export function findMonster(state, uid) {
  for (const p of state.players) for (const m of p.board) if (m && m.uid === uid) return m;
  return null;
}

export function hasKeyword(m, k) {
  return m.kw.includes(k) || m.tempKw.includes(k);
}

// A monster's printed stats, unless Errata rewrote them (baseAtk / baseHp on the monster).
export const baseAttackOf = m => m.baseAtk ?? defOf(m).baseAttack;
export const baseHealthOf = m => m.baseHp ?? defOf(m).baseHealth;

export function getMaxHealth(m) {
  return baseHealthOf(m) + m.mods.reduce((s, x) => s + (x.hp || 0), 0);
}

export function getHealth(m) {
  return getMaxHealth(m) - m.damage;
}

const alive = m => getHealth(m) > 0;
// Will this monster still be on the board after cleanup? (Checkpoint saves it from lethal damage.)
const survives = m => alive(m) || hasKeyword(m, 'Checkpoint');
const isDamaged = m => m.damage > 0;

// The conditional Attack bonuses currently active on a monster: [{ keyword, amount }].
// These are the keywords whose bonus comes and goes with the game state (not permanent buffs).
export function attackBonuses(state, m) {
  const owner = P(state, m.owner);
  const out = [];
  if (hasKeyword(m, 'Slipstream') && owner.nitro > 0) out.push({ keyword: 'Slipstream', amount: 1 });
  if (hasKeyword(m, 'Momentum') && state.active === m.owner && owner.attacksThisTurn >= 1) out.push({ keyword: 'Momentum', amount: 1 });
  if (hasKeyword(m, 'Clutch') && owner.hp < P(state, opp(m.owner)).hp) out.push({ keyword: 'Clutch', amount: 2 });
  if (hasKeyword(m, 'Combo') && state.active === m.owner) {
    const others = owner.playedThisTurn - (m.playedTurn === state.turn ? 1 : 0);
    const n = Math.min(2, Math.max(0, others));
    if (n) out.push({ keyword: 'Combo', amount: n });
  }
  let inspire = 0;
  for (const ally of monsters(state, m.owner)) {
    if (ally !== m && hasKeyword(ally, 'Inspire') && alive(ally)) inspire += 1;
  }
  if (inspire) out.push({ keyword: 'Inspire', amount: inspire });
  if (state.rule?.id === 'HandSize' && owner.hand.length > P(state, opp(m.owner)).hand.length) out.push({ keyword: 'Hand Size Errata', amount: 1 });
  return out;
}

export function getAttack(state, m) {
  let atk = baseAttackOf(m) + m.mods.reduce((s, x) => s + (x.atk || 0), 0);
  for (const b of attackBonuses(state, m)) atk += b.amount;
  return Math.max(0, atk);
}

// A side's board power: total ATK + health of its monsters. Used by the snowball check.
export function boardPower(state, pid) {
  return monsters(state, pid).reduce((t, m) => t + getAttack(state, m) + getHealth(m), 0);
}

// A hand card's cost before Tax: printed, unless Alt Art rewrote it (card.cost; card.atk is its new Attack).
export const printedCost = card => card.cost ?? defOf(card).cost;
export const handAttack = card => card.atk ?? defOf(card).baseAttack;

export function effectiveCost(state, card) {
  const def = defOf(card);
  if (def.type !== 'Spell') return printedCost(card);
  const tax = monsters(state, opp(card.owner)).filter(m => hasKeyword(m, 'Tax')).length;
  return printedCost(card) + tax;
}

// ---------------------------------------------------------------- House Rules

// How many monsters a side may have: fewer under Limited Format.
export const boardLimit = state => (state.rule?.id === 'LimitedFormat' ? LIMITED_BOARD : BOARD_SLOTS);
export const canSummon = (state, pid) => P(state, pid).board.includes(null) && monsters(state, pid).length < boardLimit(state);
// How many cards a hand may hold: more under Hand Size Errata.
export const handLimit = state => (state.rule?.id === 'HandSize' ? RULE_HAND : MAX_HAND);
// Turns a House Rule has left after the current one (0: this is its last turn).
export const ruleTurnsLeft = state => (state.rule ? state.rule.until - state.turn : 0);

// The keyword Errata Week would switch off if `pid` played it now: the one most common on the enemy
// board (first on the board breaks a tie), never one that only acts as a monster is played. Null if none.
export function errataWeekKeyword(state, pid) {
  const counts = new Map();
  for (const m of monsters(state, opp(pid))) {
    if (!alive(m)) continue;
    for (const k of m.kw) if (!ON_PLAY_KEYWORDS.has(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best = null;
  for (const [k, n] of counts) if (!best || n > counts.get(best)) best = k;
  return best;
}

const ruleOf = def => def.effects.find(e => e.effectType === 'SetRule')?.rule ?? null;

function setRule(state, pid, id) {
  if (state.rule) endRule(state);
  const rule = { id, owner: pid, until: state.turn + RULE_TURNS, keyword: null };
  state.rule = rule;
  if (id === 'ErrataWeek') {
    rule.keyword = errataWeekKeyword(state, pid);
    for (const m of allMonsters(state)) errataKeyword(state, m);
  }
  state.events.push({ type: 'rule', id, pid, keyword: rule.keyword });
  log(state, `House Rule: ${RULES[id].name}${rule.keyword ? ` (${rule.keyword})` : ''} for ${RULE_TURNS} turns.`);
}

function endRule(state) {
  const { id, keyword } = state.rule;
  state.rule = null;
  for (const m of allMonsters(state)) {
    if (!m.ruled) continue;
    if (!m.silenced) addKeyword(m, m.ruled);
    m.ruled = null;
  }
  state.events.push({ type: 'rule', id: null, ended: id, keyword });
  log(state, `${RULES[id].name} ends.`);
}

// A monster's Attack before this turn's bonuses: what Balance Patch and Errata go by.
const standingAttack = m => Math.max(0, baseAttackOf(m) + m.mods.reduce((s, x) => s + (x.temp ? 0 : x.atk || 0), 0));

// Balance Patch, at the start of each turn: the strongest monster on the board (highest Attack, then
// Health, then the oldest) gets -1 Attack and the weakest (lowest Attack, then Health, then the oldest)
// +1. With fewer than two monsters there's nothing to balance.
function balancePatch(state) {
  const all = allMonsters(state).filter(alive);
  if (all.length < 2) return;
  const by = (a, b) => standingAttack(a) - standingAttack(b) || getHealth(a) - getHealth(b);
  const strongest = all.reduce((x, m) => (by(m, x) > 0 || (by(m, x) === 0 && m.uid < x.uid) ? m : x));
  const weakest = all.reduce((x, m) => (by(m, x) < 0 || (by(m, x) === 0 && m.uid < x.uid) ? m : x));
  if (strongest === weakest) return;
  strongest.mods.push({ atk: -1, hp: 0 });
  weakest.mods.push({ atk: 1, hp: 0 });
  keywordEvent(state, 'Balance Patch', strongest, 'Nerfed: -1 ATK');
  keywordEvent(state, 'Balance Patch', weakest, 'Buffed: +1 ATK');
  log(state, `Balance Patch: ${defOf(strongest).displayName} -1 Attack, ${defOf(weakest).displayName} +1 Attack.`);
}

// Under Errata Week, take the rule's keyword off a monster; it comes back when the rule ends.
function errataKeyword(state, m) {
  const k = state.rule?.keyword;
  if (!k || !(m.kw.includes(k) || m.tempKw.includes(k))) return;
  if (m.kw.includes(k)) m.ruled = k;
  m.kw = m.kw.filter(x => x !== k);
  m.tempKw = m.tempKw.filter(x => x !== k);
}

const controls = (state, pid, kw) => monsters(state, pid).some(m => alive(m) && hasKeyword(m, kw));

function checkCondition(state, pid, cond) {
  const p = P(state, pid);
  switch (cond) {
    case undefined: case 'None': case 'TargetMustBeDamaged': return true;
    case 'CardsPlayed1': return p.playedThisTurn >= 1;
    case 'CardsPlayed2': return p.playedThisTurn >= 2;
    case 'Attacked3': return p.attacksThisTurn >= 3;
    case 'FriendlyAttackedThisTurn': return p.attacksThisTurn >= 1;
    case 'ControlsDistrict': return controls(state, pid, 'District');
    case 'ControlsStructure': return controls(state, pid, 'Structure');
    case 'ControlsDrone': return controls(state, pid, 'Drone');
    case 'FriendlyBoardAtLeast3': return monsters(state, pid).length >= 3;
    case 'HealthLessThanOpponent': return p.hp < P(state, opp(pid)).hp;
    default: throw new Error(`Unknown condition: ${cond}`);
  }
}

// The chosen-target effects of a card's play trigger. All of them share one target.
export function chosenEffects(def) {
  return def.effects.filter(e => (e.trigger || 'play') === 'play' && CHOSEN_TARGETINGS.has(e.targeting));
}

// Boost: the Nitro a card's optional play effects cost (0 when it has none). The player chooses to Boost
// when playing it ({ boost: true } on the action); without that, the boosted effects are skipped.
export const boostCost = def => def.effects.reduce((n, e) => n + ((e.trigger || 'play') === 'play' && e.nitroCost ? e.nitroCost : 0), 0);
export function canBoost(state, pid, card) {
  const cost = boostCost(defOf(card));
  return cost > 0 && P(state, pid).nitro >= cost;
}

export const playerRef = pid => `P${pid}`;
const refToPid = ref => (typeof ref === 'string' && ref[0] === 'P' ? Number(ref.slice(1)) : null);

// Valid chosen targets for a card played by `pid`, as refs (monster uid or 'P0'/'P1').
export function validTargets(state, pid, def) {
  const effects = chosenEffects(def);
  if (!effects.length) return null;
  const targeting = effects[0].targeting;
  const mustBeDamaged = effects.some(e => e.cond === 'TargetMustBeDamaged');
  const enemy = opp(pid);
  const ok = m => alive(m) && (!mustBeDamaged || isDamaged(m));
  const enemyOk = m => ok(m) && !hasKeyword(m, 'Stealth');
  const refs = [];
  if (targeting === 'EnemyMonster' || targeting === 'AnyMonster' || targeting === 'EnemyCharacter') {
    for (const m of monsters(state, enemy)) if (enemyOk(m)) refs.push(m.uid);
  }
  if (targeting === 'FriendlyMonster' || targeting === 'OtherFriendlyMonster' || targeting === 'AnyMonster') {
    for (const m of monsters(state, pid)) if (ok(m)) refs.push(m.uid);
  }
  if (targeting === 'EnemyCharacter') refs.push(playerRef(enemy));
  return refs;
}

// Can `pid` play this hand card right now? Returns { ok, reason, targets }.
export function playInfo(state, pid, card, { asResponse = false } = {}) {
  const def = defOf(card);
  const p = P(state, pid);
  if (state.over) return { ok: false, reason: 'The game is over.' };
  if (!p.hand.some(c => c.uid === card.uid)) return { ok: false, reason: 'Card is not in your hand.' };
  if (asResponse) {
    if (!state.pending || state.pending.responder !== pid) return { ok: false, reason: 'Nothing to respond to.' };
    if (def.speedWindow !== 'Quick') return { ok: false, reason: 'Only Quick cards can respond.' };
  } else {
    if (state.pending) return { ok: false, reason: 'Waiting for a response.' };
    if (state.active !== pid) return { ok: false, reason: 'Not your turn.' };
  }
  const cost = effectiveCost(state, card);
  if (p.bw < cost) return { ok: false, reason: `Needs ${cost} Bandwidth.` };
  if (state.rule?.id === 'PauperFormat' && cost > PAUPER_MAX_COST) return { ok: false, reason: `Pauper Format: cards costing ${PAUPER_MAX_COST + 1} or more can't be played.` };
  if (def.type === 'Monster' && !canSummon(state, pid)) {
    return { ok: false, reason: p.board.includes(null) ? `Limited Format: boards hold ${LIMITED_BOARD} monsters.` : 'Your board is full.' };
  }
  if (ruleOf(def) === 'ErrataWeek' && !errataWeekKeyword(state, pid)) return { ok: false, reason: 'No enemy keyword to errata.' };
  const targets = validTargets(state, pid, def);
  if (def.type === 'Spell' && targets && targets.length === 0) return { ok: false, reason: 'No valid target.' };
  return { ok: true, targets };
}

// Attacker-side legality (CombatRules.CanAttack).
export function attackInfo(state, m) {
  if (state.over) return { ok: false, reason: 'The game is over.' };
  if (state.pending) return { ok: false, reason: 'Waiting for a response.' };
  if (state.active !== m.owner) return { ok: false, reason: 'Not your turn.' };
  if (hasKeyword(m, 'Structure')) return { ok: false, reason: "Structures can't attack." };
  if (!alive(m)) return { ok: false, reason: 'This monster is destroyed.' };
  if (m.summonedTurn === state.turn && !hasKeyword(m, 'Rush')) return { ok: false, reason: 'Summoning sickness (needs Rush).' };
  if (state.turn <= m.suppressedUntil) return { ok: false, reason: "Suppressed — can't attack this turn." };
  if (m.attacks >= 1) return { ok: false, reason: 'Already attacked this turn.' };
  if (getAttack(state, m) <= 0) return { ok: false, reason: 'Has no Attack.' };
  return { ok: true };
}

// A Stealthed Guard can't be attacked, so it doesn't force attacks onto itself either.
const isGuarding = m => alive(m) && hasKeyword(m, 'Guard') && !hasKeyword(m, 'Stealth');
export const hasGuard = (state, pid) => monsters(state, pid).some(isGuarding);

// Legal attack targets for a monster that can attack (Guard / Stealth / Double Jump rules).
export function attackTargets(state, m) {
  const enemy = opp(m.owner);
  const guarded = hasGuard(state, enemy) && !hasKeyword(m, 'DoubleJump');
  const refs = [];
  for (const d of monsters(state, enemy)) {
    if (!alive(d) || hasKeyword(d, 'Stealth')) continue;
    if (guarded && !hasKeyword(d, 'Guard')) continue;
    refs.push(d.uid);
  }
  if (!guarded) refs.push(playerRef(enemy));
  return refs;
}

export function legalActions(state) {
  if (state.over) return [];
  const pid = decisionPlayer(state);
  const p = P(state, pid);
  if (state.mulligan) return [{ type: 'mulligan', uids: [] }]; // keeping is always legal; any subset may go back
  const actions = [];
  const expand = (type, card, info) => {
    const variants = canBoost(state, pid, card) ? [{}, { boost: true }] : [{}];
    for (const extra of variants) {
      if (info.targets && info.targets.length) for (const t of info.targets) actions.push({ type, uid: card.uid, target: t, ...extra });
      else actions.push({ type, uid: card.uid, ...extra });
    }
  };

  if (state.pending) {
    actions.push({ type: 'pass' });
    for (const c of p.hand) {
      const info = playInfo(state, pid, c, { asResponse: true });
      if (info.ok) expand('respond', c, info);
    }
    return actions;
  }

  actions.push({ type: 'end' });
  for (const c of p.hand) {
    const info = playInfo(state, pid, c);
    if (info.ok) expand('play', c, info);
  }
  for (const m of monsters(state, pid)) {
    if (!attackInfo(state, m).ok) continue;
    for (const t of attackTargets(state, m)) actions.push({ type: 'attack', uid: m.uid, target: t });
  }
  return actions;
}

// ---------------------------------------------------------------- actions

export function applyAction(state, action) {
  if (state.over) return fail('The game is over.');
  if (state.mulligan && action.type !== 'mulligan') return fail('Choose your opening hand first.');
  let result;
  switch (action.type) {
    case 'mulligan': result = doMulligan(state, action); break;
    case 'play': result = doPlay(state, action, false); break;
    case 'respond': result = doPlay(state, action, true); break;
    case 'attack': result = doAttack(state, action); break;
    case 'pass': result = doPass(state); break;
    case 'end': result = doEndTurn(state); break;
    default: return fail(`Unknown action ${action.type}`);
  }
  if (result.ok) cleanup(state);
  return result;
}

const fail = reason => ({ ok: false, reason });
const OK = { ok: true };

// A keyword did something visible. `ref` is a monster (uid) or a player ({ pid }); `text` is a short
// caption for the UI callout ("+1/+1", "Blocked", ...).
function keywordEvent(state, keyword, ref, text = null, extra = {}) {
  const e = { type: 'keyword', keyword, ...extra };
  if (ref && ref.uid !== undefined) e.uid = ref.uid; else if (ref && ref.pid !== undefined) e.pid = ref.pid;
  if (text) e.text = text;
  state.events.push(e);
}

// Replace any of the opening hand, once: { uids } are the cards going back, and `pid` (online, where both
// seats choose at once) says whose hand it is. Replacements come off the top before the replaced cards are
// shuffled back in, so a card you send away can't come straight back, and each one takes its card's place.
function doMulligan(state, action) {
  if (!state.mulligan) return fail('The opening hands are already chosen.');
  const pid = action.pid ?? decisionPlayer(state);
  if (!state.mulligan[pid]) return fail('You already chose your opening hand.');
  const p = P(state, pid);
  const uids = Array.isArray(action.uids) ? action.uids : [];
  if (new Set(uids).size !== uids.length) return fail('Choose each card once.');
  const out = uids.map(uid => p.hand.find(c => c.uid === uid));
  if (out.some(c => !c)) return fail('That card is not in your opening hand.');
  if (out.some(isLeader)) return fail('Your Leader stays in your opening hand.');
  const back = [];
  p.hand = p.hand.map(c => {
    if (!out.includes(c) || !p.deck.length) return c;
    back.push(strip(c));
    return { ...strip(p.deck.pop()), turn: 0, via: 'mulligan' };
  });
  for (const c of back) p.deck.splice(randInt(state, p.deck.length + 1), 0, c);
  state.mulligan[pid] = false;
  state.events.push({ type: 'mulligan', pid, count: back.length });
  log(state, back.length
    ? `${says(p, 'replace', 'replaces')} ${back.length} opening card${back.length === 1 ? '' : 's'}.`
    : `${says(p, 'keep', 'keeps')} ${p.name === 'You' ? 'your' : 'their'} opening hand.`);
  if (!state.mulligan.includes(true)) state.mulligan = null;
  return OK;
}

function doPlay(state, action, asResponse) {
  const pid = decisionPlayer(state);
  const p = P(state, pid);
  const card = p.hand.find(c => c.uid === action.uid);
  if (!card) return fail('Card is not in your hand.');
  const info = playInfo(state, pid, card, { asResponse });
  if (!info.ok) return info;
  const target = action.target ?? null;
  if (info.targets && info.targets.length && !info.targets.includes(target)) return fail('Choose a valid target.');
  const boost = action.boost === true;
  if (boost && !canBoost(state, pid, card)) return fail('Not enough Nitro to Boost.');

  const def = defOf(card);
  const cost = effectiveCost(state, card);
  p.bw -= cost;
  p.hand = p.hand.filter(c => c !== card);
  state.events.push({ type: 'play', pid, id: card.id, uid: card.uid });
  if (cost > printedCost(card)) {
    const taxer = monsters(state, opp(pid)).find(m => alive(m) && hasKeyword(m, 'Tax'));
    if (taxer) keywordEvent(state, 'Tax', taxer, `+${cost - printedCost(card)} cost`);
  }
  log(state, `${says(p, 'play', 'plays')} ${def.displayName}${describeTarget(state, target)}.`);

  if (def.type === 'Monster') {
    const m = summon(state, pid, card, { played: true });
    resolveEffects(state, m, 'play', target, boost);
    if (hasKeyword(m, 'Populate') && summonToken(state, pid, 'token_citizen')) {
      keywordEvent(state, 'Populate', m, 'Summons a Citizen');
    }
    if (hasKeyword(m, 'JudgeCall')) {
      const victim = pick(state, monsters(state, opp(pid)).filter(e => alive(e) && !e.silenced));
      if (victim) { keywordEvent(state, 'JudgeCall', m); silence(state, victim); }
    }
    if (hasKeyword(m, 'Copy')) {
      // The deck is drawn from the end, so this lands somewhere in the top 3 cards.
      const copy = newCard(state, card.id, pid);
      p.deck.splice(p.deck.length - randInt(state, Math.min(3, p.deck.length + 1)), 0, copy);
      keywordEvent(state, 'Copy', m, 'Copy shuffled near the top');
      log(state, `A copy of ${def.displayName} is shuffled into the top of the deck.`);
    }
  } else if (p.objection) {
    // Rules Lawyer: paid for, then nothing happens.
    p.objection = false;
    keywordEvent(state, 'Objection', { pid }, 'Spell does nothing');
    state.events.push({ type: 'countered', pid, id: card.id });
    log(state, `Objection! ${def.displayName} does nothing.`);
    p.grave.push(strip(card));
  } else {
    resolveEffects(state, card, 'play', target, boost);
    p.grave.push(strip(card));
  }
  if (!asResponse) p.playedThisTurn++;
  if (p.objective && OBJECTIVES[p.objective.id].measure === 'foundation' && cost === p.objective.progress + 1) advanceObjective(state, pid, 1);

  if (asResponse) resolvePending(state);
  return OK;
}

function doAttack(state, action) {
  const m = findMonster(state, action.uid);
  if (!m || m.owner !== state.active) return fail('Choose one of your monsters.');
  const info = attackInfo(state, m);
  if (!info.ok) return info;
  if (!attackTargets(state, m).includes(action.target)) return fail('Invalid attack target.');

  const responder = opp(m.owner);
  state.events.push({ type: 'attack', uid: m.uid, target: action.target });
  log(state, `${defOf(m).displayName} attacks ${describeRef(state, action.target)}.`);
  if (m.summonedTurn === state.turn && hasKeyword(m, 'Rush')) keywordEvent(state, 'Rush', m, 'Attacks right away');
  if (hasKeyword(m, 'DoubleJump') && hasGuard(state, responder)) {
    const tgt = refToPid(action.target) === null ? findMonster(state, action.target) : null;
    if (!tgt || !hasKeyword(tgt, 'Guard')) keywordEvent(state, 'DoubleJump', m, 'Leaps past Guard');
  }
  for (const b of attackBonuses(state, m)) keywordEvent(state, b.keyword, m, `+${b.amount} ATK`);

  const canRespond = P(state, responder).hand.some(c => playInfoResponseProbe(state, responder, c));
  if (canRespond) {
    state.pending = { attacker: m.uid, target: action.target, responder };
    return OK;
  }
  resolveAttack(state, m, action.target);
  return OK;
}

// Would `c` be a playable response if a window were open? (Opens a temporary window to ask.)
function playInfoResponseProbe(state, pid, c) {
  if (defOf(c).speedWindow !== 'Quick') return false;
  const saved = state.pending;
  state.pending = { responder: pid };
  const ok = playInfo(state, pid, c, { asResponse: true }).ok;
  state.pending = saved;
  return ok;
}

function doPass(state) {
  if (!state.pending) return fail('Nothing to pass on.');
  resolvePending(state);
  return OK;
}

function resolvePending(state) {
  const { attacker, target } = state.pending;
  state.pending = null;
  cleanup(state);
  if (state.over) return;
  const m = findMonster(state, attacker);
  const fizzle = (why, keyword = null, ref = null) => {
    if (m) m.attacks++;
    state.events.push({ type: 'fizzle', uid: attacker, why, keyword });
    if (keyword && ref) keywordEvent(state, keyword, ref, 'Attack fizzles');
    log(state, `The attack fizzles (${why}).`);
  };
  if (!m || !alive(m)) return fizzle('attacker is gone');
  if (state.turn <= m.suppressedUntil) return fizzle('attacker was suppressed', 'Suppression', m);
  const pid = refToPid(target);
  if (pid !== null) {
    if (hasGuard(state, pid) && !hasKeyword(m, 'DoubleJump')) {
      const g = monsters(state, pid).find(isGuarding);
      return fizzle('a Guard stepped in', 'Guard', g);
    }
  } else {
    const d = findMonster(state, target);
    if (!d || !alive(d)) return fizzle('target is gone');
    if (hasKeyword(d, 'Stealth')) return fizzle('target vanished into Stealth', 'Stealth', d);
  }
  resolveAttack(state, m, target);
}

function resolveAttack(state, att, target) {
  const owner = P(state, att.owner);
  if (hasKeyword(att, 'Stealth')) keywordEvent(state, 'Stealth', att, 'Revealed');
  removeKeyword(att, 'Stealth');
  const facePid = refToPid(target);

  if (facePid !== null) {
    const dmg = getAttack(state, att);
    att.attacks++;
    owner.attacksThisTurn++;
    damagePlayer(state, facePid, dmg);
    if (dmg > 0) {
      objectiveOn(state, att.owner, 'face');
      const o = owner.objective;
      if (o && o.lastHit !== state.turn) { o.lastHit = state.turn; objectiveOn(state, att.owner, 'faceTurn'); }
    }
    afterAttack(state, att, false);
    return;
  }

  const def = findMonster(state, target);
  if (hasKeyword(att, 'Fear')) {
    def.mods.push({ atk: -1, hp: 0, temp: true });
    keywordEvent(state, 'Fear', att);
    keywordEvent(state, 'Fear', def, '-1 ATK');
  }
  const aAtk = getAttack(state, att);
  const dAtk = getAttack(state, def);
  att.attacks++;
  owner.attacksThisTurn++;

  if (hasKeyword(att, 'Headshot') && isDamaged(def)) {
    def.damage = getMaxHealth(def);
    keywordEvent(state, 'Headshot', att);
    state.events.push({ type: 'damage', uid: def.uid, amount: 'HEADSHOT' });
    log(state, `Headshot! ${defOf(def).displayName} is destroyed.`);
  } else {
    const aFirst = hasKeyword(att, 'FirstStrike');
    const dFirst = hasKeyword(def, 'FirstStrike') || hasKeyword(def, 'Counter');
    const dKw = hasKeyword(def, 'Counter') ? 'Counter' : 'FirstStrike';
    if (aFirst && !dFirst) {
      keywordEvent(state, 'FirstStrike', att, 'Strikes first');
      damageMonster(state, att, def, aAtk);
      if (alive(def)) damageMonster(state, def, att, dAtk);
      else keywordEvent(state, 'FirstStrike', att, 'No retaliation');
    } else if (dFirst && !aFirst) {
      keywordEvent(state, dKw, def, 'Strikes first');
      damageMonster(state, def, att, dAtk);
      if (alive(att)) damageMonster(state, att, def, aAtk);
      else keywordEvent(state, dKw, def, 'No retaliation');
    } else {
      damageMonster(state, att, def, aAtk);
      damageMonster(state, def, att, dAtk);
    }
  }
  afterAttack(state, att, !survives(def));
}

function afterAttack(state, att, killed) {
  if (killed) objectiveOn(state, att.owner, 'kill');
  if (!survives(att)) return;
  if (killed && hasKeyword(att, 'Devour')) {
    att.mods.push({ atk: 1, hp: 1 });
    keywordEvent(state, 'Devour', att, '+1/+1');
    state.events.push({ type: 'buff', uid: att.uid });
    log(state, `${defOf(att).displayName} devours its prey (+1/+1).`);
  }
  if (hasKeyword(att, 'Overtake')) { keywordEvent(state, 'Overtake', att, '+1 Nitro'); gainNitro(state, att.owner, 1); }
  if (hasKeyword(att, 'XP')) { keywordEvent(state, 'XP', att, '+1 XP'); gainXP(state, att, 1); }
}

function doEndTurn(state) {
  if (state.pending) return fail('Waiting for a response.');
  const ap = state.active;
  log(state, `${says(P(state, ap), 'end your', 'ends their')} turn.`);
  runTriggers(state, ap, 'turnEnd');
  droneFire(state, ap);
  cleanup(state);
  if (state.over) return OK;

  for (const m of allMonsters(state)) {
    m.mods = m.mods.filter(x => !x.temp);
    m.tempKw = [];
    m.attacks = 0;
  }
  state.active = opp(ap);
  state.turn++;
  if (state.rule && state.turn > state.rule.until) endRule(state);
  for (const p of state.players) {
    p.playedThisTurn = 0;
    p.attacksThisTurn = 0;
  }
  const np = P(state, state.active);
  np.maxBw = Math.min(MAX_BANDWIDTH, np.maxBw + 1);
  const generators = monsters(state, np.id).filter(m => hasKeyword(m, 'Generate'));
  np.bw = np.maxBw + generators.length;
  state.events.push({ type: 'turn', pid: np.id, turn: state.turn });
  for (const g of generators) keywordEvent(state, 'Generate', g, '+1 Bandwidth');

  if (state.turn > TURN_LIMIT) {
    state.over = true;
    state.winner = 'draw';
    log(state, 'Turn limit reached — the match is a draw.');
    return OK;
  }
  draw(state, np.id, 1, { triggers: false }); // Topdeck and draw triggers count only extra draws
  if (state.rule?.id === 'DraftNight') {
    keywordEvent(state, 'Draft Night', { pid: np.id }, 'Extra card');
    draw(state, np.id, 1); // the extra card is an extra draw: Topdeck counts it
  }
  if (state.rule?.id === 'BalancePatch') balancePatch(state);
  runTriggers(state, np.id, 'turnStart');
  const held = np.objective && OBJECTIVES[np.objective.id];
  if (held?.measure === 'held' && monsters(state, np.id).filter(alive).length >= held.hold) advanceObjective(state, np.id, 1);
  objectiveOn(state, np.id, 'turnStart');
  return OK;
}

// ---------------------------------------------------------------- zones

function strip(card) {
  return { uid: card.uid, id: card.id, owner: card.owner };
}

function summon(state, pid, card, { played = false } = {}) {
  const p = P(state, pid);
  if (!canSummon(state, pid)) return null;
  const slot = p.board.indexOf(null);
  const def = defOf(card);
  const m = {
    uid: card.uid, id: card.id, owner: pid,
    damage: 0, mods: [], kw: [...def.keywords], tempKw: [],
    silenced: false, xp: 0,
    summonedTurn: state.turn, playedTurn: played ? state.turn : -1,
    attacks: 0, suppressedUntil: 0, isToken: !!def.isToken, ruled: null,
  };
  if (card.atk !== undefined) m.baseAtk = card.atk; // played after Alt Art
  errataKeyword(state, m);
  p.board[slot] = m;
  state.events.push({ type: 'summon', uid: m.uid, deckId: p.deckId });
  if (card.id === 'token_citizen') objectiveOn(state, pid, 'citizen');
  if (def.keywords.includes('District')) objectiveOn(state, pid, 'district');
  return m;
}

// Put a card straight onto the board (free, no Play effects). Used by tests and tools.
export function placeMonster(state, pid, cardId) {
  return summon(state, pid, newCard(state, cardId, pid));
}

// Put a fresh copy of a card into a player's hand. Used by tests and tools.
export function giveCard(state, pid, cardId) {
  const card = newCard(state, cardId, pid);
  state.players[pid].hand.push(card);
  return card;
}

// A Citizen or District token with no room on the board still moves into the city: it counts for
// Metropolis all the same.
function summonToken(state, pid, tokenId) {
  const m = summon(state, pid, newCard(state, tokenId, pid));
  if (!m && tokenId === 'token_citizen') objectiveOn(state, pid, 'citizen');
  if (!m && CARDS[tokenId].keywords.includes('District')) objectiveOn(state, pid, 'district');
  return m;
}

function removeFromBoard(state, m) {
  const p = P(state, m.owner);
  const slot = p.board.indexOf(m);
  if (slot >= 0) p.board[slot] = null;
}

// `via` says how the card got there ('draw', 'returned' from the board or graveyard, or 'created'), and the
// card keeps it with the turn it arrived: public facts (a tracker shows them on the opponent's face-down
// cards, as card age), and only the UI and statistics read them.
function addToHand(state, pid, card, via) {
  const p = P(state, pid);
  if (p.hand.length >= handLimit(state)) {
    p.grave.push(strip(card));
    state.events.push({ type: 'burn', pid, id: card.id });
    log(state, `${p.name === 'You' ? 'Your' : `${p.name}'s`} hand is full — ${defOf(card).displayName} is burned.`);
    return false;
  }
  p.hand.push({ ...strip(card), turn: state.turn, via });
  return true;
}

export function draw(state, pid, n, { triggers = true } = {}) {
  const p = P(state, pid);
  for (let i = 0; i < n; i++) {
    if (state.over) return;
    if (!p.deck.length) {
      p.fatigue++;
      log(state, `${says(p, 'have', 'has')} no cards left and ${p.name === 'You' ? 'take' : 'takes'} ${p.fatigue} fatigue damage.`);
      damagePlayer(state, pid, p.fatigue);
      continue;
    }
    const card = p.deck.pop();
    const kept = addToHand(state, pid, card, 'draw');
    if (kept) state.events.push({ type: 'draw', pid, uid: card.uid, id: card.id });
    if (triggers) onDraw(state, pid);
  }
}

function onDraw(state, pid) {
  for (const m of monsters(state, pid)) {
    if (!alive(m)) continue;
    if (hasKeyword(m, 'Topdeck')) {
      m.mods.push({ atk: 1, hp: 1 });
      keywordEvent(state, 'Topdeck', m, '+1/+1');
      state.events.push({ type: 'buff', uid: m.uid });
    }
    resolveEffects(state, m, 'draw', null);
  }
}

// ---------------------------------------------------------------- damage & death

function damageMonster(state, src, m, amount) {
  if (amount <= 0 || !findMonster(state, m.uid)) return 0;
  if (hasKeyword(m, 'PoweredUp')) {
    removeKeyword(m, 'PoweredUp');
    keywordEvent(state, 'PoweredUp', m, 'Blocked');
    state.events.push({ type: 'shield', uid: m.uid });
    return 0;
  }
  if (hasKeyword(m, 'Fortify')) { amount -= 1; keywordEvent(state, 'Fortify', m, '-1 damage'); }
  if (amount <= 0) {
    state.events.push({ type: 'damage', uid: m.uid, amount: 0 });
    return 0;
  }
  m.damage += amount;
  state.events.push({ type: 'damage', uid: m.uid, amount });
  if (src && src.kw && hasKeyword(src, 'Suppression') && src.owner !== m.owner) {
    keywordEvent(state, 'Suppression', src);
    suppress(state, m);
  }
  return amount;
}

// Drone: at the end of its owner's turn, the player's Drones fire together, once however many there are: 1 damage
// to a random enemy monster, marking it for Headshot. Drones that died earlier in the turn, or were Silenced,
// don't count. (One shot per Drone made every Drone deck too strong: see BALANCE.md.)
function droneFire(state, pid) {
  const drone = monsters(state, pid).find(m => alive(m) && hasKeyword(m, 'Drone') && m.summonedTurn < state.turn);
  const target = drone && pick(state, monsters(state, opp(pid)).filter(alive));
  if (!target) return;
  keywordEvent(state, 'Drone', target, 'Spotted');
  damageMonster(state, drone, target, 1);
}

function damagePlayer(state, pid, amount) {
  if (amount <= 0) return;
  P(state, pid).hp -= amount;
  state.events.push({ type: 'damage', pid, amount });
}

// Sweep dead monsters until the board is stable (death triggers can kill more), then check for a win.
function cleanup(state) {
  for (let pass = 0; pass < 30; pass++) {
    const dead = allMonsters(state).filter(m => !alive(m));
    if (!dead.length) break;
    const died = [];
    for (const m of dead) {
      if (hasKeyword(m, 'Checkpoint')) {
        removeKeyword(m, 'Checkpoint');
        m.damage = getMaxHealth(m) - 1;
        keywordEvent(state, 'Checkpoint', m, 'Survives at 1');
        state.events.push({ type: 'checkpoint', uid: m.uid });
        log(state, `${defOf(m).displayName} hits a Checkpoint and survives at 1 health.`);
        continue;
      }
      removeFromBoard(state, m);
      if (!m.isToken) P(state, m.owner).grave.push(strip(m));
      state.events.push({ type: 'death', uid: m.uid, id: m.id, owner: m.owner });
      log(state, `${defOf(m).displayName} is destroyed.`);
      died.push(m);
    }
    for (const m of died) {
      if (m.silenced) continue;
      resolveEffects(state, m, 'death', null);
      if (hasKeyword(m, 'Haunt')) {
        const victim = pick(state, monsters(state, opp(m.owner)).filter(alive));
        if (victim) { keywordEvent(state, 'Haunt', victim, 'Haunted'); damageMonster(state, m, victim, 2); }
      }
    }
    for (const m of died) {
      for (const ally of monsters(state, m.owner)) if (alive(ally)) resolveEffects(state, ally, 'allyDeath', null);
    }
  }
  checkWinner(state);
}

function checkWinner(state) {
  if (state.over) return;
  const dead = state.players.filter(p => p.hp <= 0);
  if (!dead.length) return checkObjectives(state);
  state.over = true;
  state.pending = null;
  state.winner = dead.length === 2 ? 'draw' : opp(dead[0].id);
  log(state, state.winner === 'draw' ? 'Both players fall — draw!' : `${says(P(state, state.winner), 'win', 'wins')}!`);
}

// ---------------------------------------------------------------- objectives

// Progress toward a player's objective (OBJECTIVES), as far as it can be read off the state now: the stored
// count, except `level` and `hits`, which are read live.
export function objectiveProgress(state, pid) {
  const p = P(state, pid);
  const o = p.objective;
  if (!o) return 0;
  switch (OBJECTIVES[o.id].measure) {
    case 'level': return Math.max(0, ...monsters(state, pid).filter(alive).map(m => 1 + Math.floor(m.xp / LEVEL_UP_XP)));
    case 'hits': return state.active === pid ? p.playedThisTurn + p.attacksThisTurn : 0;
    default: return o.progress;
  }
}

function startObjective(state, pid, id) {
  const p = P(state, pid);
  if (p.objective?.id === id) return;
  p.objective = { id, progress: 0 };
  state.events.push({ type: 'objective', pid, id, progress: 0, start: true });
  log(state, `${says(p, 'start', 'starts')} ${OBJECTIVES[id].name}.`);
}

// Something that counts toward objectives happened for `pid` (the `on` kinds in OBJECTIVES).
// An objective that `needs` a monster (the Bomb) ticks at turn start only while one works (isn't Silenced).
function objectiveOn(state, pid, kind, n = 1) {
  const o = P(state, pid).objective;
  const def = o && OBJECTIVES[o.id];
  const per = def?.on?.[kind];
  if (!per) return;
  if (kind === 'turnStart' && def.needs && !monsters(state, pid).some(m => m.id === def.needs && alive(m) && !m.silenced)) return;
  advanceObjective(state, pid, per * n);
}

function advanceObjective(state, pid, n) {
  const o = P(state, pid).objective;
  if (o) setObjective(state, pid, o.progress + n);
}

function setObjective(state, pid, progress) {
  const o = P(state, pid).objective;
  const def = OBJECTIVES[o.id];
  progress = Math.max(0, Math.min(def.goal, progress));
  if (progress === o.progress) return;
  o.progress = progress;
  state.events.push({ type: 'objective', pid, id: o.id, progress });
  log(state, `${def.name}: ${progress}/${def.goal}.`);
}

// A completed objective wins the match (the active player's first, if both finish at once). One that
// `needs` a monster on the board (the Bomb) starts over whenever there's none.
function checkObjectives(state) {
  for (const pid of [state.active, opp(state.active)]) {
    const p = P(state, pid);
    if (!p.objective) continue;
    const def = OBJECTIVES[p.objective.id];
    if (def.needs && !monsters(state, pid).some(m => m.id === def.needs && alive(m))) setObjective(state, pid, 0);
    const live = def.measure === 'level' || def.measure === 'hits';
    if ((live ? objectiveProgress(state, pid) : p.objective.progress) < def.goal) continue;
    state.over = true;
    state.pending = null;
    state.winner = pid;
    state.ending = p.objective.id;
    state.events.push({ type: 'objective', pid, id: p.objective.id, progress: def.goal, done: true });
    log(state, `${says(p, 'complete', 'completes')} ${def.name} and ${p.name === 'You' ? 'win' : 'wins'}!`);
    return;
  }
}

// ---------------------------------------------------------------- effects

function runTriggers(state, pid, trigger) {
  for (const m of monsters(state, pid)) {
    if (state.over) return;
    if (findMonster(state, m.uid) && alive(m)) resolveEffects(state, m, trigger, null);
  }
}

// `boost`: the player chose to Boost this play, so play effects with a Nitro cost run (and are paid for).
function resolveEffects(state, source, trigger, chosen, boost = false) {
  const def = defOf(source);
  for (const e of def.effects) {
    if (state.over) return;
    if ((e.trigger || 'play') !== trigger) continue;
    if (trigger !== 'play' && source.silenced) continue;
    if (!checkCondition(state, source.owner, e.cond)) continue;
    if (e.nitroCost) {
      if (trigger === 'play' && !boost) continue;
      const p = P(state, source.owner);
      if (p.nitro < e.nitroCost) continue;
      p.nitro -= e.nitroCost;
      state.events.push({ type: 'nitro', pid: p.id, amount: -e.nitroCost, boost: true });
    }
    applyEffect(state, source, e, effectTargets(state, source, e, chosen));
  }
}

function effectTargets(state, source, e, chosen) {
  const pid = source.owner;
  const onBoard = m => findMonster(state, m.uid) && alive(m);
  const friendly = () => monsters(state, pid).filter(onBoard);
  const enemies = () => monsters(state, opp(pid)).filter(onBoard);
  switch (e.targeting) {
    case 'None': return [];
    case 'Self': return findMonster(state, source.uid) ? [source] : [];
    case 'FriendlyPlayer': return [{ pid }];
    case 'EnemyPlayer': return [{ pid: opp(pid) }];
    case 'RandomEnemyMonster': { const m = pick(state, enemies()); return m ? [m] : []; }
    case 'RandomOtherFriendlyMonster': { const m = pick(state, friendly().filter(x => x.uid !== source.uid)); return m ? [m] : []; }
    case 'AllFriendlyMonsters': return friendly();
    case 'AllOtherFriendlyMonsters': return friendly().filter(x => x.uid !== source.uid);
    case 'AllEnemyMonsters': return enemies();
    case 'AllMonsters': return [...friendly(), ...enemies()];
    case 'AllDamagedMonsters': return [...friendly(), ...enemies()].filter(isDamaged);
    case 'SmallEnemyAttackers': return enemies().filter(m => getAttack(state, m) <= 2);
    case 'LowCostNonDistricts': return [...friendly(), ...enemies()].filter(m => defOf(m).cost <= 2 && !hasKeyword(m, 'District'));
    case 'HighAttackMonsters': return [...friendly(), ...enemies()].filter(m => getAttack(state, m) >= 4);
    default: { // chosen targeting
      if (chosen === null || chosen === undefined) return [];
      const tpid = refToPid(chosen);
      if (tpid !== null) return [{ pid: tpid }];
      const m = findMonster(state, chosen);
      if (!m || !alive(m)) return [];
      if (e.cond === 'TargetMustBeDamaged' && !isDamaged(m)) return [];
      return [m];
    }
  }
}

function applyEffect(state, src, e, targets) {
  const pid = src.owner;
  const p = P(state, pid);
  const n = e.amount;
  const mons = targets.filter(t => t.uid !== undefined);
  const players = targets.filter(t => t.uid === undefined).map(t => t.pid);

  switch (e.effectType) {
    case 'Draw': draw(state, pid, n); break;
    case 'DealDamage':
      for (const m of mons) damageMonster(state, src, m, n);
      for (const t of players) damagePlayer(state, t, n);
      break;
    case 'Buff':
    case 'Equip':
      for (const m of mons) {
        m.mods.push({ atk: e.attack ?? n, hp: e.health ?? n });
        if (e.keyword) { addKeyword(m, e.keyword); errataKeyword(state, m); }
        state.events.push({ type: 'buff', uid: m.uid });
      }
      break;
    case 'BuffAttackThisTurn': for (const m of mons) { m.mods.push({ atk: n, hp: 0, temp: true }); state.events.push({ type: 'buff', uid: m.uid, temp: true, text: `+${n} ATK` }); } break;
    case 'DebuffAttack': for (const m of mons) { m.mods.push({ atk: -n, hp: 0, temp: true }); state.events.push({ type: 'debuff', uid: m.uid, text: `-${n} ATK` }); } break;
    case 'Heal':
      for (const t of players) {
        const tp = P(state, t);
        const before = tp.hp;
        tp.hp = Math.min(START_HP, tp.hp + n);
        if (tp.hp > before) state.events.push({ type: 'heal', pid: t, amount: tp.hp - before });
      }
      for (const m of mons) {
        const before = m.damage;
        m.damage = n ? Math.max(0, m.damage - n) : 0;
        if (m.damage < before) state.events.push({ type: 'heal', uid: m.uid, amount: before - m.damage });
      }
      break;
    case 'Destroy':
      for (const m of mons) m.damage = Math.max(m.damage, getMaxHealth(m));
      break;
    case 'Silence': for (const m of mons) silence(state, m); break;
    case 'Suppress': for (const m of mons) suppress(state, m); break;
    case 'Bounce':
      for (const m of mons) {
        removeFromBoard(state, m);
        state.events.push({ type: 'bounce', uid: m.uid });
        log(state, `${defOf(m).displayName} returns to its owner's hand.`);
        if (!m.isToken) addToHand(state, m.owner, m, 'returned');
      }
      break;
    case 'GrantKeyword':
      for (const m of mons) {
        addKeyword(m, e.keyword);
        errataKeyword(state, m);
        keywordEvent(state, e.keyword, m, state.rule?.keyword === e.keyword ? 'Errata Week: no effect' : 'Gained');
      }
      break;
    case 'GrantKeywordThisTurn':
      if (state.rule?.keyword === e.keyword) break;
      for (const m of mons) if (!m.tempKw.includes(e.keyword)) { m.tempKw.push(e.keyword); keywordEvent(state, e.keyword, m, 'This turn'); }
      break;
    case 'StartObjective': startObjective(state, pid, e.objective); break;
    case 'Advance': if (p.objective?.id === e.objective) advanceObjective(state, pid, n); break;
    case 'RemoveKeyword': for (const m of mons) { removeKeyword(m, e.keyword); keywordEvent(state, e.keyword, m, 'Lost'); } break;
    case 'SummonToken': for (let i = 0; i < Math.max(1, n); i++) summonToken(state, pid, e.token); break;
    case 'Revive': {
      if (!canSummon(state, pid)) break;
      const idx = p.grave.map(c => defOf(c).type).lastIndexOf('Monster');
      if (idx < 0) break;
      const [card] = p.grave.splice(idx, 1);
      summon(state, pid, card);
      log(state, `${defOf(card).displayName} is revived.`);
      break;
    }
    case 'ReturnFromGraveyardToHand': {
      const card = p.grave.pop();
      if (card) addToHand(state, pid, card, 'returned');
      break;
    }
    case 'Respawn': {
      // A death trigger: the card itself goes from the graveyard back to its owner's hand.
      const at = p.grave.findIndex(c => c.uid === src.uid);
      if (at < 0) break;
      const [card] = p.grave.splice(at, 1);
      if (addToHand(state, pid, card, 'returned')) log(state, `${defOf(card).displayName} respawns in ${p.name === 'You' ? 'your' : `${p.name}'s`} hand.`);
      break;
    }
    case 'AddCard': {
      // A new copy of e.card, `n` cheaper than printed while it's in hand.
      if (!addToHand(state, pid, newCard(state, e.card, pid), 'created')) break;
      if (n) p.hand[p.hand.length - 1].cost = Math.max(0, CARDS[e.card].cost - n);
      log(state, `${says(p, 'add', 'adds')} ${CARDS[e.card].displayName} to ${p.name === 'You' ? 'your' : 'their'} hand.`);
      break;
    }
    case 'DiscardRandom':
      for (const t of players) {
        const tp = P(state, t);
        for (let i = 0; i < Math.max(1, n) && tp.hand.length; i++) {
          const [card] = tp.hand.splice(randInt(state, tp.hand.length), 1);
          tp.grave.push(card);
          state.events.push({ type: 'discard', pid: t, id: card.id });
          log(state, `${says(tp, 'discard', 'discards')} ${defOf(card).displayName}.`);
        }
      }
      break;
    case 'RevealHand': P(state, opp(pid)).revealedTurn = state.turn; break;
    case 'GainNitro': gainNitro(state, pid, n); break;
    case 'GainXP': for (const m of mons) gainXP(state, m, n); break;
    case 'Generate': p.bw += n; state.events.push({ type: 'bandwidth', pid, amount: n }); break;
    case 'GainMaxBandwidth': p.maxBw = Math.min(MAX_BANDWIDTH, p.maxBw + n); break;
    case 'ShuffleGraveyardIntoDeck':
      p.deck.push(...p.grave);
      p.grave = [];
      shuffleInPlace(state, p.deck);
      break;
    case 'CopyBestHandCard': {
      for (let i = 0; i < Math.max(1, n); i++) {
        const top = Math.max(...p.hand.map(c => defOf(c).cost));
        const original = pick(state, p.hand.filter(c => defOf(c).cost === top));
        if (original) addToHand(state, pid, newCard(state, original.id, pid), 'created');
      }
      break;
    }
    case 'SwapStats': for (const m of mons) swapStats(state, m); break;
    case 'AltArt': {
      let count = 0;
      for (const c of p.hand) {
        const def = defOf(c);
        if (def.type !== 'Monster') continue;
        const cost = printedCost(c), atk = handAttack(c);
        c.cost = atk;
        c.atk = cost;
        if (c.cost === def.cost && c.atk === def.baseAttack) { delete c.cost; delete c.atk; } // back to the print
        count++;
      }
      state.events.push({ type: 'altart', pid, count });
      log(state, `${says(p, 'swap', 'swaps')} the cost and Attack of ${count} monster${count === 1 ? '' : 's'} in hand.`);
      break;
    }
    case 'SetRule': setRule(state, pid, e.rule); break;
    case 'ExileGraveyards': {
      const n = state.players.reduce((s, x) => s + x.grave.length, 0);
      for (const x of state.players) x.grave = [];
      keywordEvent(state, 'Exile', { pid }, `${n} card${n === 1 ? '' : 's'} exiled`);
      state.events.push({ type: 'exile', pid, count: n });
      log(state, `Both graveyards are exiled (${n} card${n === 1 ? '' : 's'}).`);
      break;
    }
    case 'Typo':
      for (const t of players) {
        const tp = P(state, t);
        let count = 0;
        for (const c of tp.hand) if (defOf(c).type === 'Monster') { c.cost = printedCost(c) + 1; count++; }
        keywordEvent(state, 'Typo', { pid: t }, `${count} monster${count === 1 ? '' : 's'} cost +1`);
        log(state, `Typo! ${count} monster${count === 1 ? '' : 's'} in ${tp.name === 'You' ? 'your' : `${tp.name}'s`} hand cost 1 more.`);
      }
      break;
    case 'ReprintErrata':
      // A copy of the monster as printed, with its printed Attack and Health swapped. It's a token: it
      // never reaches the graveyard.
      for (const m of mons) {
        const def = defOf(m);
        const copy = summon(state, pid, newCard(state, m.id, pid));
        if (!copy) break;
        copy.isToken = true;
        copy.baseAtk = def.baseHealth;
        copy.baseHp = def.baseAttack;
        keywordEvent(state, 'Errata', copy, `Reprinted ${def.baseHealth}/${def.baseAttack}`);
        log(state, `An alternate printing of ${def.displayName} arrives as a ${def.baseHealth}/${def.baseAttack}.`);
      }
      break;
    case 'Objection':
      for (const t of players) {
        const tp = P(state, t);
        tp.objection = true;
        keywordEvent(state, 'Objection', { pid: t }, 'Next spell does nothing');
        log(state, `Objection! ${tp.name === 'You' ? 'Your' : `${tp.name}'s`} next spell will do nothing.`);
      }
      break;
    default: throw new Error(`Unknown effect type: ${e.effectType}`);
  }
}

function addKeyword(m, k) {
  if (!m.kw.includes(k)) m.kw.push(k);
}

function removeKeyword(m, k) {
  m.kw = m.kw.filter(x => x !== k);
  m.tempKw = m.tempKw.filter(x => x !== k);
}

// Errata: the monster's current Attack (without this turn's bonuses) and Health trade places, as its new
// printed stats. Buffs and damage are folded in; Silence doesn't undo it.
function swapStats(state, m) {
  const atk = standingAttack(m);
  const hp = getHealth(m);
  m.baseAtk = hp;
  m.baseHp = atk;
  m.mods = [];
  m.damage = 0;
  keywordEvent(state, 'Errata', m, `Now ${hp}/${atk}`);
  state.events.push({ type: 'swap', uid: m.uid });
  log(state, `${defOf(m).displayName} is Errata'd: now ${hp}/${atk}.`);
}

function silence(state, m) {
  m.kw = [];
  m.tempKw = [];
  m.mods = [];
  m.xp = 0;
  m.ruled = null;
  m.silenced = true;
  m.damage = Math.min(m.damage, getMaxHealth(m) - 1);
  state.events.push({ type: 'silence', uid: m.uid });
  log(state, `${defOf(m).displayName} is Silenced.`);
}

function suppress(state, m) {
  // Through the end of its controller's next turn.
  m.suppressedUntil = Math.max(m.suppressedUntil, state.turn + (state.active === m.owner ? 2 : 1));
  state.events.push({ type: 'suppress', uid: m.uid });
  log(state, `${defOf(m).displayName} is Suppressed.`);
}

function gainNitro(state, pid, n) {
  const p = P(state, pid);
  p.nitro = Math.max(0, p.nitro + n);
  state.events.push({ type: 'nitro', pid, amount: n });
  if (n > 0) objectiveOn(state, pid, 'nitro', n);
}

function gainXP(state, m, n) {
  const previousLevels = Math.floor(m.xp / LEVEL_UP_XP);
  m.xp += n;
  const newLevels = Math.floor(m.xp / LEVEL_UP_XP);
  for (let level = previousLevels; level < newLevels; level++) {
    m.mods.push({ atk: LEVEL_UP_BONUS, hp: LEVEL_UP_BONUS });
    keywordEvent(state, 'Level Up', m, `+${LEVEL_UP_BONUS}/+${LEVEL_UP_BONUS}`);
    state.events.push({ type: 'levelup', uid: m.uid });
    log(state, `${defOf(m).displayName} Levels Up! (+${LEVEL_UP_BONUS}/+${LEVEL_UP_BONUS})`);
  }
}

// ---------------------------------------------------------------- log helpers

function log(state, text) {
  state.log.push({ turn: state.turn, text });
}

// "You play" / "FPS AI plays"
const says = (p, youVerb, theyVerb) => `${p.name} ${p.name === 'You' ? youVerb : theyVerb}`;

function describeRef(state, ref) {
  const pid = refToPid(ref);
  if (pid !== null) return P(state, pid).name === 'You' ? 'you' : P(state, pid).name;
  const m = findMonster(state, ref);
  return m ? defOf(m).displayName : 'a target';
}

function describeTarget(state, ref) {
  return ref === null || ref === undefined ? '' : ` targeting ${describeRef(state, ref)}`;
}
