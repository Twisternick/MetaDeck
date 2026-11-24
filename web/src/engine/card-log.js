// What happened to each side's cards in one game, for card statistics (the Balance lab's card guide and
// real players' card stats, server/card-stats.mjs): the opening hand the mulligan offered, which of those
// cards were kept, the turn each card was first drawn (0 for the final opening hand) and first played.
//
// Call watch(state) once right after createGame, then watch(state, events) after every action with that
// action's events. result() is [side 0, side 1], each { offered, kept, drawn, played }: offered and kept are
// lists of card ids, drawn and played map a card id to a turn. A copy of a card counts from its first.

export function cardLog() {
  const sides = [0, 1].map(() => ({ offered: null, kept: null, drawn: {}, played: {} }));
  const offeredUids = [null, null];
  let started = false;
  return {
    watch(state, events = state.events) {
      for (const pid of [0, 1]) {
        const s = sides[pid];
        const hand = state.players[pid].hand;
        if (!s.offered) {
          s.offered = hand.map(c => c.id);
          offeredUids[pid] = new Set(hand.map(c => c.uid));
        }
        if (!s.kept && !state.mulligan?.[pid]) {
          s.kept = hand.filter(c => offeredUids[pid].has(c.uid)).map(c => c.id);
          for (const c of hand) s.drawn[c.id] ??= 0;
        }
      }
      if (!started) { started = true; return; } // the creation events are the opening draws
      for (const e of events) {
        if (e.type === 'draw' && e.id && sides[e.pid].kept) sides[e.pid].drawn[e.id] ??= state.turn;
        else if (e.type === 'play') sides[e.pid].played[e.id] ??= state.turn;
      }
    },
    result: () => sides,
  };
}
