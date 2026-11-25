// A signed-in player's own stats, in the spirit of Hearthstone Deck Tracker's: win rate per deck against each
// opponent deck, going first against going second, and their own mulligan guide per deck (engine/card-guide.js).
//
//   GET /api/account/mystats?days=30&source=all&deck=FPS   (server/account-api.mjs, through social.myStats)
//
// Win rates come from every match the player finished in the window (the matches table, online and vs AI); a
// draw counts as half a win, as in the card guide. Going first or second, and the mulligan guide, need the
// player's card log (match_cards, matched on their seat), which only matches logged since the card logs began
// have; games that ended in a dropped connection or a player who stopped taking turns say nothing about the
// cards, so the guide leaves them out as server/card-stats.mjs does. `deck` picks the guide's deck when it was
// played in the window; otherwise it's the deck played most.

import { DECKS } from '../src/data/index.js';
import { newGuide, addToGuide, guideRows, guideRate } from '../src/engine/card-guide.js';
import { WINDOWS, SOURCES } from './card-stats.mjs';

const known = new Set(DECKS.map(d => d.id));

export function createMyStats({ db, now = () => new Date() }) {
  const q = db.prepare(`SELECT x.seat, x.kind, x.deck, x.opp, x.winner, x.ending, c.first, c.cards FROM (
      SELECT id, 0 AS seat, kind, deck0 AS deck, deck1 AS opp, winner, ending FROM matches WHERE p0 = ? AND at >= ?
      UNION ALL SELECT id, 1 AS seat, kind, deck1 AS deck, deck0 AS opp, winner, ending FROM matches WHERE p1 = ? AND at >= ?
    ) x LEFT JOIN match_cards c ON c.match = x.id AND c.seat = x.seat`);

  const tally = () => ({ games: 0, wins: 0 });
  const add = (t, score) => { t.games++; t.wins += score; };

  // `key` is the account key: only that account's own seats are ever read.
  return function myStats(key, { days = 30, source = 'all', deck = null } = {}) {
    days = WINDOWS.includes(Number(days)) ? Number(days) : 30;
    source = SOURCES.includes(source) ? source : 'all';
    const since = new Date(now().getTime() - days * 86_400_000).toISOString();
    const rows = q.all(key, since, key, since).filter(r =>
      known.has(r.deck) && (source === 'all' || (source === 'pvp' ? r.kind === 'online' : r.kind === 'ai')));

    const total = { ...tally(), first: tally(), second: tally() };
    const decks = new Map();
    for (const r of rows) {
      r.score = r.winner === null ? 0.5 : r.winner === r.seat ? 1 : 0;
      const d = decks.get(r.deck) ?? { deck: r.deck, ...tally(), first: tally(), second: tally(), vs: {} };
      decks.set(r.deck, d);
      for (const t of [total, d]) {
        add(t, r.score);
        if (r.first !== null) add(r.first ? t.first : t.second, r.score);
      }
      add((d.vs[r.opp] ??= tally()), r.score);
    }
    const list = [...decks.values()].sort((a, b) => b.games - a.games);

    const pick = decks.has(deck) ? deck : list[0]?.deck ?? null;
    const guide = newGuide();
    for (const r of rows) {
      if (r.deck !== pick || !r.cards || r.ending === 'disconnected' || r.ending === 'inactive') continue;
      let cards;
      try { cards = JSON.parse(r.cards); } catch { continue; }
      addToGuide(guide, pick, cards, r.score);
    }
    const g = guide[pick];
    return {
      ok: true, days, source, total, decks: list,
      guide: pick ? { deck: pick, games: g?.games ?? 0, rate: guideRate(g), cards: guideRows(g) } : null,
    };
  };
}
