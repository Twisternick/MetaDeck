// The deck tracker, in the spirit of Hearthstone Deck Tracker, built into the match screen (src/ui/match.js):
//   - a drawer with the cards left in your deck and the odds of drawing each next, and for the opponent their
//     hand and deck size, how many cards they swapped at the mulligan, the age of each card in their hand and
//     every card they've played
//   - card age on the opponent's face-down cards: the turn each came into their hand, and how
//   - mulligan advice on the opening-hand picker, from card stats (server/card-stats.mjs): real players' games
//     when there are enough, else the Balance lab's
// Settings can switch the in-match helpers (advice and card age) off; the drawer is only there when opened.

import { h, storage } from './dom.js';
import { CARDS } from '../data/index.js';
import { MIN_SAMPLE } from '../engine/card-guide.js';

const PREFS = 'metadeck.tracker';
export const trackerOn = () => storage.get(PREFS, {}).helpers !== false;
export const setTrackerOn = on => storage.set(PREFS, { ...storage.get(PREFS, {}), helpers: on });

const pct = x => `${Math.round(x * 100)}%`;
const ADVICE_MS = 10 * 60_000;
const adviceCache = new Map(); // deck id -> { at, promise }

// Mulligan advice for a deck's cards: { [cardId]: { kind: keep | swap | either | info, label, why } }, or {}
// when the server has no stats (a static host, say).
export function mulliganAdvice(deckId) {
  const hit = adviceCache.get(deckId);
  if (hit && Date.now() - hit.at < ADVICE_MS) return hit.promise;
  const promise = fetch(`/api/card-stats?deck=${encodeURIComponent(deckId)}&days=30&source=all`)
    .then(r => (r.ok ? r.json() : null)).then(adviceFrom).catch(() => ({}));
  adviceCache.set(deckId, { at: Date.now(), promise });
  return promise;
}

function adviceFrom(data) {
  const out = {};
  if (!data?.ok) return out;
  const players = Object.fromEntries((data.players?.cards ?? []).map(r => [r.id, r]));
  const lab = Object.fromEntries((data.lab?.cards ?? []).map(r => [r.id, r]));
  const label = { keep: 'Keep', swap: 'Swap', either: 'Either' };
  const detail = r => `Kept: ${pct(r.keptWR)} win rate · swapped: ${pct(r.swappedWR)}`;
  for (const id of new Set([...Object.keys(players), ...Object.keys(lab)])) {
    const p = players[id], l = lab[id];
    if (p && p.advice.kind !== 'few') out[id] = { kind: p.advice.kind, label: label[p.advice.kind], why: `${detail(p)}, from ${p.keptN + p.swappedN} players' games.` };
    else if (l && l.advice.kind !== 'few') out[id] = { kind: l.advice.kind, label: label[l.advice.kind], why: `${detail(l)}, from the Balance lab's simulated games.` };
    else if (p && p.offered >= MIN_SAMPLE) out[id] = { kind: 'info', label: `Kept ${pct(p.keep)}`, why: `Players keep it ${pct(p.keep)} of the time. Not enough games with it swapped to compare yet.` };
  }
  return out;
}

// What a card in someone's hand shows as its age: { text, title }, or null for a card with no history.
export function ageLabel(card) {
  switch (card.via) {
    case 'opening': return { text: 'Start', title: 'In the opening hand and kept through the mulligan' };
    case 'mulligan': return { text: 'Mull', title: 'Came in as a mulligan replacement' };
    case 'draw': return { text: `T${card.turn}`, title: `Drawn on turn ${card.turn}` };
    case 'returned': return { text: 'Back', title: `Returned to the hand on turn ${card.turn}` };
    case 'created': return { text: 'New', title: `Created on turn ${card.turn}` };
    default: return null;
  }
}

const counts = cards => {
  const out = {};
  for (const c of cards) if (c.id) out[c.id] = (out[c.id] ?? 0) + 1;
  return out;
};
const real = id => CARDS[id] && !CARDS[id].isToken;
const byCost = (a, b) => CARDS[a].cost - CARDS[b].cost || CARDS[a].displayName.localeCompare(CARDS[b].displayName);

// The drawer. `me` and `opp` are seat numbers; oppPlayed is [{ id, turn }] in the order they were played;
// oppSwaps the number of cards the opponent swapped at the mulligan (null before it's known); inspect(def, el)
// shows a card on hover.
export function trackerDrawer({ state, me, opp, oppPlayed, oppSwaps, inspect, hideInspect }) {
  const mine = state.players[me];
  const theirs = state.players[opp];
  // Online the deck is face-down even to its owner, so the server sends the counts (lobby.mjs view).
  const left = mine.remaining ?? counts(mine.deck);
  const deckSize = mine.deck.length;
  // Cards that were in the deck and aren't any more: in hand, on the board or in the graveyard.
  const out = new Set([...mine.hand, ...mine.board.filter(Boolean), ...mine.grave].map(c => c.id).filter(real));
  const ids = [...new Set([...Object.keys(left), ...out])].filter(real).sort(byCost);
  const hover = id => ({ onmouseenter: e => inspect(CARDS[id], e.currentTarget), onmouseleave: hideInspect });
  const row = (id, extra, cls = '') => h('li', { class: `trk-row ${cls}`, ...hover(id) },
    h('span', { class: 'trk-cost' }, CARDS[id].cost), h('span', { class: 'trk-name' }, CARDS[id].displayName), extra);

  const nextFatigue = mine.fatigue + 1;
  return h('div', { class: 'log-drawer tracker-drawer' },
    h('h3', null, 'Deck tracker'),
    h('div', { class: 'trk-body' },
      h('section', null,
        h('h4', null, 'Your deck ', h('b', null, `${deckSize} left`)),
        deckSize ? null : h('p', { class: 'trk-note bad' }, `Empty: your next draw deals ${nextFatigue} fatigue damage.`),
        h('ul', { class: 'trk-list' }, ids.map(id => {
          const n = left[id] ?? 0;
          return row(id, [
            h('span', { class: 'trk-count' }, n ? `×${n}` : '–'),
            h('span', { class: 'trk-odds', title: 'Chance it is your next draw' }, n && deckSize ? pct(n / deckSize) : ''),
          ], n ? '' : 'gone');
        }))),
      h('section', null,
        h('h4', null, theirs.name),
        h('p', { class: 'trk-note' }, `${theirs.hand.length} in hand · ${theirs.deck.length} in deck`,
          oppSwaps != null ? ` · swapped ${oppSwaps} at the mulligan` : ''),
        theirs.hand.length ? h('ul', { class: 'trk-ages' }, theirs.hand.map((c, i) => {
          const age = ageLabel(c);
          return h('li', { title: age?.title ?? 'Card ' + (i + 1) }, h('b', null, i + 1), ' ', age?.text ?? '?');
        })) : null,
        h('h4', null, 'Played ', h('b', null, oppPlayed.length)),
        oppPlayed.length
          ? h('ul', { class: 'trk-list' }, [...oppPlayed].reverse().filter(p => real(p.id)).map(p => row(p.id, h('span', { class: 'trk-turn' }, `T${p.turn}`))))
          : h('p', { class: 'trk-note' }, 'Nothing yet.'))));
}
