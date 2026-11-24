// Card statistics per genre deck, in the spirit of HSReplay's mulligan guide (engine/card-guide.js): what to
// keep in the mulligan, and how each card does when it's drawn and played.
//
//   GET /api/card-stats?deck=FPS&days=30&source=all
//
// `players` comes from real players' finished games (the match_cards table): 'pvp' is both sides of every
// online match, 'ai' the player's side of server-checked vs-AI matches, 'all' both. Games that ended in a
// dropped connection or a player who stopped taking turns say nothing about the cards, so they're left out.
// `lab` is the Balance lab's card guide when one has been saved (reports/card-guide.json, written by the lab's
// "Send stats to Claude"), from AI-vs-AI games where every opening card was kept or swapped at random.
// Each has { games, rate, cards: guideRows(...) }. Results are cached for CACHE_MS per deck, window and source.

import fs from 'node:fs';
import { DECKS } from '../src/data/index.js';
import { newGuide, addToGuide, guideRows, guideRate } from '../src/engine/card-guide.js';

export const WINDOWS = [7, 30, 90];
export const SOURCES = ['all', 'pvp', 'ai'];
const CACHE_MS = 60_000;
const known = new Set(DECKS.map(d => d.id));

export function createCardStats({ db, labFile = null, now = () => new Date() }) {
  const q = db.prepare(`SELECT c.kind, c.score, c.cards FROM match_cards c JOIN matches m ON m.id = c.match
    WHERE c.deck = ? AND c.at >= ? AND m.ending NOT IN ('disconnected', 'inactive')`);
  const cache = new Map();
  let lab = { mtime: -1, data: null };

  // The saved lab guide, re-read when the file changes.
  function labGuide() {
    if (!labFile) return null;
    let mtime = 0;
    try { mtime = fs.statSync(labFile).mtimeMs; } catch { /* none saved yet */ }
    if (mtime !== lab.mtime) {
      let data = null;
      try { data = mtime ? JSON.parse(fs.readFileSync(labFile, 'utf8')) : null; } catch { /* unreadable: no lab guide */ }
      lab = { mtime, data: data?.decks ? data : null };
      cache.clear();
    }
    return lab.data;
  }

  const summary = d => (d ? { games: d.games, rate: guideRate(d), cards: guideRows(d) } : null);

  return {
    get({ deck, days = 30, source = 'all' } = {}) {
      if (!known.has(deck)) return { ok: false, reason: 'Unknown deck.' };
      days = WINDOWS.includes(Number(days)) ? Number(days) : 30;
      source = SOURCES.includes(source) ? source : 'all';
      const saved = labGuide();
      const key = `${deck}|${days}|${source}`;
      const at = now();
      const hit = cache.get(key);
      if (hit && hit.until > at.getTime()) return hit.data;
      const guide = newGuide();
      for (const row of q.all(deck, new Date(at.getTime() - days * 86_400_000).toISOString())) {
        if (source === 'pvp' && row.kind !== 'online') continue;
        if (source === 'ai' && row.kind !== 'ai') continue;
        let cards;
        try { cards = JSON.parse(row.cards); } catch { continue; }
        addToGuide(guide, deck, cards, row.score);
      }
      const data = {
        ok: true, deck, days, source,
        players: summary(guide[deck]) ?? { games: 0, rate: null, cards: [] },
        lab: saved?.decks?.[deck] ? { generated: saved.generated, gamesPer: saved.gamesPer, ...summary(saved.decks[deck]) } : null,
      };
      cache.set(key, { until: at.getTime() + CACHE_MS, data });
      return data;
    },
    // Changes whenever a new lab guide is saved, so pages built from it know to rebuild.
    stamp() {
      labGuide();
      return lab.mtime;
    },
    // The saved lab guide's rows for one deck, for the deck guide pages (server/pages.mjs).
    lab(deck) {
      const saved = labGuide();
      return saved?.decks?.[deck] ? { generated: saved.generated, gamesPer: saved.gamesPer, ...summary(saved.decks[deck]) } : null;
    },
  };
}
