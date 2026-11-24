// Replays: every action of a recorded match, enough to play it again move for move (tools/replay.mjs).
//
// A replay is { format, kind, deckIds, decks, firstPlayer, seed, mulligan, order, moves, winner, turns, ending }:
//   decks     each side's deck list as dealt (card ids)
//   order     each side's deck order after the opening shuffle, as card uids, when the shuffle wasn't the
//             seeded one (online matches shuffle with crypto randomness); null replays the seeded shuffle
//   moves     [actor, action, rng] for every action that was applied, the AI's included, so a replay doesn't
//             depend on how the AI plays. `rng` is the seed the engine was reseeded with before that action
//             (online matches reseed before every move), or null to carry on from the last one.
//   winner, turns, ending   how it ended, to check the replay against; ending is 'hero', an objective id
//             (the winner completed it), or 'left', 'disconnected' or 'inactive' for a forfeit, which no
//             action records.
// The engine is deterministic, so this reproduces the match exactly under the card data and rules it was
// played with. The server stores which those were next to each replay (server/db.mjs logReplay).

import { createGame, applyAction } from './game.js';

export const REPLAY_FORMAT = 1;

// Wraps a shuffle so each side's resulting order is kept, for a replay's `order`.
export function recordShuffle(shuffle) {
  const order = [];
  return { order, shuffle: list => { shuffle(list); order.push(list.map(c => c.uid)); } };
}

const FORFEITS = new Set(['left', 'disconnected', 'inactive']);

// Play a replay from the start. `onStep(game, move, i)` sees the game after each move.
// Returns { ok: true, game } when it ends as recorded, or { ok: false, game, reason }.
export function playReplay(replay, { onStep } = {}) {
  const { decks, deckIds, firstPlayer, seed, mulligan, order, moves } = replay;
  const game = createGame({
    decks, deckIds, firstPlayer, seed, mulligan,
    names: [0, 1].map(i => `Seat ${i + 1}`),
    shuffle: order ? (seats => list => {
      const at = new Map(seats.shift().map((uid, i) => [uid, i]));
      list.sort((a, b) => at.get(a.uid) - at.get(b.uid));
    })([...order]) : null,
  });
  game.events.length = 0;
  for (let i = 0; i < moves.length; i++) {
    const [, action, rng] = moves[i];
    if (game.over) return { ok: false, game, reason: `the game was already over before move ${i + 1}` };
    if (rng !== null && rng !== undefined) game.rng = rng;
    const res = applyAction(game, structuredClone(action));
    if (!res.ok) return { ok: false, game, reason: `move ${i + 1} (${action.type}) was illegal: ${res.reason}` };
    onStep?.(game, moves[i], i);
    game.events.length = 0;
  }
  if (!game.over && FORFEITS.has(replay.ending)) {
    game.over = true;
    game.winner = replay.winner;
    game.ending = replay.ending;
  }
  if (!game.over) return { ok: false, game, reason: `the moves ran out with the game still going (turn ${game.turn})` };
  const winner = game.winner === 0 || game.winner === 1 ? game.winner : null;
  const recorded = replay.winner === 0 || replay.winner === 1 ? replay.winner : null;
  if (winner !== recorded || game.turn !== replay.turns) {
    return { ok: false, game, reason: `it ended differently: winner ${winner ?? 'none'} on turn ${game.turn}, recorded ${recorded ?? 'none'} on turn ${replay.turns}` };
  }
  return { ok: true, game };
}
