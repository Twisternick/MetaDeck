// How decks win: by bringing the enemy to 0 HP, or through their objective (OBJECTIVES), and on which turn.
// Fed one finished game at a time by the Balance lab (ui/balance.js) and tools/simulate.mjs. Turns count
// both players' turns, as the turn counter in a match does.

import { OBJECTIVES } from './constants.js';

// A deck whose fastest tenth of objective wins come before this turn wins too early: in the lab, an aggro
// deck's fastest tenth of wins come around turn 11.
export const FAST_OBJECTIVE_TURN = 11;
// A deck built for an objective that wins this little through it isn't really playing for it.
const RARE_OBJECTIVE = 0.3;

export const newWinTally = () => ({});

// r: { a, b, winner (0 | 1 | 'draw'), turns, ending } with a and b the two decks' keys.
export function tallyWin(t, r) {
  if (r.winner !== 0 && r.winner !== 1) return;
  const d = (t[r.winner === 0 ? r.a : r.b] ??= { wins: 0, hp: {}, objective: {}, other: 0, objectiveId: null });
  d.wins++;
  if (OBJECTIVES[r.ending]) {
    d.objective[r.turns] = (d.objective[r.turns] ?? 0) + 1;
    d.objectiveId = r.ending;
  } else if (!r.ending || r.ending === 'hero') d.hp[r.turns] = (d.hp[r.turns] ?? 0) + 1;
  else d.other++; // the opponent left
}

const count = hist => Object.values(hist).reduce((a, b) => a + b, 0);
// The turn by which a share q of the games in a { turn: count } histogram were over.
function quantile(hist, q) {
  const n = count(hist);
  if (!n) return null;
  const need = Math.max(1, Math.ceil(q * n));
  let seen = 0;
  for (const turn of Object.keys(hist).map(Number).sort((a, b) => a - b)) {
    seen += hist[turn];
    if (seen >= need) return turn;
  }
  return null;
}

// One row per deck that won a game: how it won and when, objective decks first.
export function winPaths(t, ids = Object.keys(t)) {
  return ids.filter(id => t[id]?.wins).map(id => {
    const d = t[id];
    const all = { ...d.hp };
    for (const [turn, n] of Object.entries(d.objective)) all[turn] = (all[turn] ?? 0) + n;
    const objWins = count(d.objective);
    const row = {
      id, wins: d.wins, objective: d.objectiveId,
      byHp: count(d.hp) / d.wins, byObjective: objWins / d.wins, other: d.other / d.wins,
      median: quantile(all, 0.5), fast: quantile(all, 0.1),
      objMedian: quantile(d.objective, 0.5), objFast: quantile(d.objective, 0.1), objFastest: quantile(d.objective, 0),
    };
    row.verdict = !objWins ? { kind: 'ok', label: 'By HP', why: 'Wins by bringing the enemy to 0 HP.' }
      : row.objFast < FAST_OBJECTIVE_TURN ? { kind: 'strong', label: 'Fast objective', why: `One in ten of its objective wins comes by turn ${row.objFast}: earlier than an aggro deck could kill.` }
      : row.byObjective < RARE_OBJECTIVE ? { kind: 'watch', label: 'Rarely by objective', why: `Only ${Math.round(row.byObjective * 100)}% of its wins come through ${OBJECTIVES[d.objectiveId].name}.` }
      : { kind: 'ok', label: 'On pace', why: `Its objective wins come from turn ${row.objFast} (fastest tenth) to turn ${row.objMedian} (median).` };
    return row;
  }).sort((a, b) => b.byObjective - a.byObjective || (a.median ?? 99) - (b.median ?? 99));
}
