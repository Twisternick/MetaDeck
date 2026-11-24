// The mulligan guide and card stats table (engine/card-guide.js rows) as HTML, for the deck guide pages: the
// server renders the Balance lab's guide (server/pages.mjs) and src/ui/deck-page.js renders real players' from
// /api/card-stats. No DOM, so it runs in both.

import { CARDS } from '../data/index.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = x => `${(x * 100).toFixed(1)}%`;
const signed = x => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;
// Keep first, then Either, then Swap, then the cards without enough games; within each, the biggest gap first.
const ORDER = { keep: 0, either: 1, swap: 2, few: 3 };

export const adviceTitle = a => (a.diff == null
  ? 'Not enough games where it was both kept and swapped to compare them yet.'
  : `Win rate kept minus swapped: ${signed(a.diff)} (±${pct(a.noise)} is noise).`);

// { rate, cards } from /api/card-stats. keepCol adds how often players keep the card (meaningless in the lab,
// where every card is kept half the time).
export function cardStatsTable({ rate, cards }, { keepCol = false } = {}) {
  const rows = cards.filter(r => CARDS[r.id] && !CARDS[r.id].isToken).sort((a, b) =>
    ORDER[a.advice.kind] - ORDER[b.advice.kind] || (b.advice.diff ?? 0) - (a.advice.diff ?? 0) || CARDS[a.id].cost - CARDS[b.id].cost);
  const wr = (x, n) => `<td class="${x == null ? 'muted' : x > rate + 0.03 ? 'good' : x < rate - 0.03 ? 'bad' : ''}">${x == null ? '–' : `${pct(x)}${n ? ` <small>${n}</small>` : ''}`}</td>`;
  return `<div class="table-wrap"><table class="card-stats-table">
<thead><tr><th>Cost</th><th>Card</th><th>Mulligan</th>${keepCol ? '<th>Kept</th>' : ''}<th>Kept WR</th><th>Swapped WR</th><th>Drawn WR</th><th>Played WR</th><th>Turn played</th></tr></thead>
<tbody>${rows.map(r => `<tr>
  <td class="cost">${CARDS[r.id].cost}</td>
  <td class="name"><a href="/cards#${esc(r.id)}">${esc(CARDS[r.id].displayName)}</a></td>
  <td><span class="advice advice-${r.advice.kind}" title="${esc(adviceTitle(r.advice))}">${esc(r.advice.kind === 'few' ? 'Too few games' : r.advice.label)}</span></td>
  ${keepCol ? `<td>${r.keep == null ? '–' : pct(r.keep)}</td>` : ''}
  ${wr(r.keptWR, r.keptN)}${wr(r.swappedWR, r.swappedN)}${wr(r.drawnWR, r.drawn)}${wr(r.playedWR, r.played)}
  <td>${r.turn == null ? '–' : r.turn.toFixed(1)}</td>
</tr>`).join('')}</tbody></table></div>`;
}
