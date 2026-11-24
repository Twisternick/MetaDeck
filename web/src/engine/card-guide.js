// Card statistics per deck, in the spirit of HSReplay's mulligan guide, from card logs (card-log.js). Shared by
// the Balance lab (simulated games, where each opening card is kept or swapped at random so the two can be
// compared fairly) and the server (real players' games, server/card-stats.mjs).
//
// Per card:
//   keep        how often it was kept when the opening hand offered it
//   keptWR      win rate of games where it was offered and kept
//   swappedWR   win rate of games where it was offered and swapped away
//   openingWR   win rate when it ended up in the opening hand after the mulligan (HSReplay's "mulligan win rate")
//   drawnWR     win rate when it was drawn at any point, opening hand included
//   playedWR    win rate when it was played
//   turn        the average turn it was first played; held: the average turns between drawing and playing it
// and advice: Keep, Swap or Either, from kept against swapped, once both have MIN_SAMPLE games.

export const MIN_SAMPLE = 20;

export function newGuide() {
  return {};
}

const pair = () => [0, 0];
const bump = (p, score) => { p[0] += score; p[1]++; };
const blank = () => ({ offered: pair(), kept: pair(), swapped: pair(), opening: pair(), drawn: pair(), played: pair(), turns: 0, held: 0 });

// Add one side of one game: `deck` names the group its cards are counted in (an archetype), `side` is one entry of
// a cardLog's result, and `score` 1 for a win, 0.5 for a draw and 0 for a loss.
export function addToGuide(guide, deck, side, score) {
  const d = (guide[deck] ??= { games: 0, wins: 0, cards: {} });
  d.games++;
  d.wins += score;
  const card = id => (d.cards[id] ??= blank());
  const kept = new Set(side.kept ?? side.offered ?? []);
  for (const id of new Set(side.offered ?? [])) {
    const c = card(id);
    bump(c.offered, score);
    bump(kept.has(id) ? c.kept : c.swapped, score);
  }
  for (const [id, turn] of Object.entries(side.drawn ?? {})) {
    bump(card(id).drawn, score);
    if (turn === 0) bump(card(id).opening, score);
  }
  for (const [id, turn] of Object.entries(side.played ?? {})) {
    const c = card(id);
    bump(c.played, score);
    c.turns += turn;
    c.held += Math.max(0, turn - (side.drawn?.[id] ?? turn));
  }
}

const rate = p => (p[1] ? p[0] / p[1] : null);

// Keep or swap: kept against swapped win rate, when the difference is bigger than its 95% noise.
export function advice(kept, swapped) {
  if (kept[1] < MIN_SAMPLE || swapped[1] < MIN_SAMPLE) return { kind: 'few', label: 'Too few games', diff: null, noise: null };
  const diff = rate(kept) - rate(swapped);
  const noise = 1.96 * Math.sqrt(0.25 / kept[1] + 0.25 / swapped[1]);
  if (diff > noise) return { kind: 'keep', label: 'Keep', diff, noise };
  if (diff < -noise) return { kind: 'swap', label: 'Swap', diff, noise };
  return { kind: 'either', label: diff >= 0 ? 'Either · leans keep' : 'Either · leans swap', diff, noise };
}

// One row per card seen in a deck's games (a guide[deck] entry), most-offered first.
export function guideRows(d) {
  if (!d) return [];
  return Object.entries(d.cards).map(([id, c]) => ({
    id,
    offered: c.offered[1], keptN: c.kept[1], swappedN: c.swapped[1], drawn: c.drawn[1], played: c.played[1],
    keep: c.offered[1] ? c.kept[1] / c.offered[1] : null,
    keptWR: rate(c.kept), swappedWR: rate(c.swapped), openingWR: rate(c.opening), drawnWR: rate(c.drawn), playedWR: rate(c.played),
    turn: c.played[1] ? c.turns / c.played[1] : null,
    held: c.played[1] ? c.held / c.played[1] : null,
    advice: advice(c.kept, c.swapped),
  })).sort((a, b) => b.offered - a.offered);
}

// The deck's own win rate over the guide's games.
export const guideRate = d => (d?.games ? d.wins / d.games : null);
