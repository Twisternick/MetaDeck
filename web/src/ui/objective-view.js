// Objectives on the match screen (OBJECTIVES in engine/constants.js): each genre's own way to win.
//   objectivePlate   the big plate beside the mat: the objective, a track drawn its own way per genre
//                    (a Bomb fuse, clock hours, Coins, laps, goals, the Solitaire foundation...), and a
//                    line saying what wins it next. Before a Solitaire deck has started its objective, the
//                    player's own plate waits, dimmed, naming the cards that start it.
//   objectivePill    the same at a glance for narrow screens, where the plate has no room.
//   boardBadge       a tag on the monster an objective hangs on: the Bomb's countdown, the hero's level.
//   handRibbon       a tag on a hand card that moves the objective: the next Solitaire number, a starter.

import { h } from './dom.js';
import { kwIcon } from './keywords.js';
import { OBJECTIVES, LEVEL_UP_XP } from '../engine/constants.js';
import { objectiveProgress, monsters, defOf, effectiveCost } from '../engine/game.js';
import { CARDS } from '../data/index.js';

const plural = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;
const levelOf = m => 1 + Math.floor(m.xp / LEVEL_UP_XP);
const startsWhich = id => CARDS[id]?.effects.find(e => e.effectType === 'StartObjective')?.objective ?? null;

// The objective a player plays for: the one in play, or (own side only) the one their deck can start.
function objectiveOf(state, pid, { ownSide }) {
  const p = state.players[pid];
  if (p.objective) return { id: p.objective.id, started: true };
  if (!ownSide) return null;
  const ids = [...p.hand, ...p.deck, ...p.grave].map(c => startsWhich(c.id)).filter(Boolean);
  return ids.length ? { id: ids[0], started: false } : null;
}

// The monster Max Level counts: the highest level, most XP first.
function leader(state, pid) {
  return monsters(state, pid).slice().sort((a, b) => b.xp - a.xp)[0] ?? null;
}

// One line on what wins it next, in the player's words ("your") or about the opponent ("their").
function hint(state, pid, id, n, mine) {
  const o = OBJECTIVES[id];
  const left = o.goal - n;
  const your = mine ? 'your' : 'their';
  switch (id) {
    case 'SearchAndDestroy': {
      const bomb = monsters(state, pid).find(m => m.id === o.needs);
      if (!bomb) return mine ? 'No Bomb on the board: plant one to start the count.' : 'No Bomb on their board.';
      return left === 1 ? `Goes off when ${your} next turn starts!` : `${plural(left, o.unit)} to go. Keep the Bomb alive.`;
    }
    case 'SurviveTheNight': return left === 1 ? `Dawn breaks when ${your} next turn starts!` : `Dawn in ${left} of ${your} turns.`;
    case 'CoinRush': return `${plural(left, o.unit)} to go: hit the enemy player or win a fight.`;
    case 'MaxLevel': {
      const m = leader(state, pid);
      if (!m) return 'No monster on the board to level.';
      const xpLeft = (o.goal - 1) * LEVEL_UP_XP - m.xp;
      return `${defOf(m).displayName}: Level ${levelOf(m)}, ${xpLeft} XP to Level ${o.goal}.`;
    }
    case 'FinalLap': return `Lap ${Math.min(3, Math.floor(n / (o.goal / 3)) + 1)} of 3 · ${left} Nitro to the line.`;
    case 'UltraCombo': return state.active === pid ? `${plural(n, o.unit)} this turn, ${left} more to finish it.` : `The count starts over each turn.`;
    case 'Championship': {
      const scored = state.players[pid].objective?.lastHit === state.turn;
      return scored ? `Scored this turn. ${plural(left, o.unit)} to win the title.` : `${plural(left, o.unit)} to win: hit the enemy player once this turn to score.`;
    }
    case 'WorldConquest': {
      const on = monsters(state, pid).length;
      return `${on} of ${o.hold} on the board now. It counts when ${your} turn starts.`;
    }
    case 'Metropolis': return `${left} Population to go: Citizens +1, Districts +2.`;
    case 'Solitaire': return `Next: play a card that costs ${n + 1}.`;
    default: return '';
  }
}

// The track: one mark per step, drawn per objective by CSS ([data-obj]).
function track(id, n) {
  const o = OBJECTIVES[id];
  const marks = Array.from({ length: o.goal }, (_, i) => {
    const label = id === 'Solitaire' ? (i === 0 ? 'A' : String(i + 1)) : id === 'SurviveTheNight' ? String(i + 1) : null;
    const lap = id === 'FinalLap' && i > 0 && i % (o.goal / 3) === 0 ? ' lap-start' : '';
    return h('i', { class: `mark${i < n ? ' on' : ''}${i === n ? ' next' : ''}${lap}` }, label);
  });
  return h('div', { class: 'obj-track', 'aria-hidden': 'true' }, marks);
}

// `side` is where it sits ('mine' below the End Turn button, 'theirs' above); `mine` is whose words it uses.
export function objectivePlate(state, pid, { mine, side }) {
  const which = objectiveOf(state, pid, { ownSide: mine });
  if (!which) return null;
  const o = OBJECTIVES[which.id];
  const n = which.started ? objectiveProgress(state, pid) : 0;
  const near = which.started && n >= o.goal - 1;
  const starters = [...new Set(state.players[pid].deck.concat(state.players[pid].hand).map(c => c.id).filter(id => startsWhich(id) === which.id))]
    .map(id => CARDS[id].displayName);
  const line = which.started ? hint(state, pid, which.id, n, mine) : `Not started: play ${starters.join(' or ') || 'its card'} to begin.`;
  return h('div', {
    class: `objective-plate ${side}${mine ? ' own' : ''}${which.started ? '' : ' waiting'}${near ? ' near' : ''}`,
    'data-obj': which.id, role: 'status',
    'data-tip': o.text, 'data-tip-title': o.name, tabindex: '0',
    'aria-label': `${o.name}: ${n} of ${o.goal}. ${line}`,
  },
    h('div', { class: 'obj-kicker' }, mine ? 'Your objective' : `${state.players[pid].name === 'You' ? 'Your' : `${state.players[pid].name}’s`} objective`),
    h('div', { class: 'obj-head' }, kwIcon(o.name), h('b', { class: 'obj-name' }, o.name), h('span', { class: 'obj-count' }, `${n}/${o.goal}`)),
    track(which.id, n),
    h('div', { class: 'obj-hint' }, line));
}

export function objectivePill(state, pid, { mine }) {
  const which = objectiveOf(state, pid, { ownSide: mine });
  if (!which?.started) return null;
  const o = OBJECTIVES[which.id];
  const n = objectiveProgress(state, pid);
  return h('span', {
    class: `objective-pill${n >= o.goal - 1 ? ' near' : ''}`, 'data-obj': which.id,
    style: { '--pct': `${Math.min(100, (n / o.goal) * 100)}%` },
    'data-tip': `${o.text} ${hint(state, pid, which.id, n, mine)}`, 'data-tip-title': o.name, tabindex: '0',
    'aria-label': `${o.name}: ${n} of ${o.goal}`,
  }, kwIcon(o.name), h('b', null, `${n}/${o.goal}`));
}

// A tag on the monster an objective depends on, so it's obvious what to protect (or to kill).
export function boardBadge(state, m) {
  const o = state.players[m.owner].objective;
  if (!o) return null;
  const def = OBJECTIVES[o.id];
  if (o.id === 'SearchAndDestroy' && m.id === def.needs) {
    const left = def.goal - o.progress;
    return h('div', { class: `obj-badge bomb${left === 1 ? ' hot' : ''}` }, left === 1 ? 'Goes off next turn' : `${left} ticks left`);
  }
  if (o.id === 'MaxLevel' && leader(state, m.owner)?.uid === m.uid) {
    return h('div', { class: 'obj-badge level' }, `Lv ${levelOf(m)}/${def.goal}`);
  }
  return null;
}

// A tag on a hand card that moves its owner's objective right now.
export function handRibbon(state, pid, card) {
  const p = state.players[pid];
  const starts = startsWhich(card.id);
  if (starts && p.objective?.id !== starts) return h('div', { class: 'obj-ribbon start' }, 'Starts objective');
  if (p.objective?.id === 'Solitaire' && effectiveCost(state, card) === p.objective.progress + 1) {
    return h('div', { class: 'obj-ribbon next' }, `Next: ${p.objective.progress + 1}`);
  }
  return null;
}
