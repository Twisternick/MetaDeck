// The Balance lab's deck pools ("scopes"): which decks each one plays and which matchups that makes. Plain data,
// shared by the lab (ui/balance.js) and the Rust simulator's data export (tools/sim-data.mjs), so both play the
// same matchups with the same deck keys.

import { DECKS, starterDecks, deckList, leaderDeck } from '../data/index.js';

// Leader decks (data/leaders.js) are the top-level reward: each should win at least LEADER_TARGET against the starters.
// Their games against each other are shown apart (vs Leaders) and never count toward any deck's win rate, so the
// starters are judged against the starters and the Leaders against the starters too.
export const LEADER_TARGET = 0.60;

// The decks each scope plays: { key, arch, name, color, cards }. `rows` are the decks it ranks (the matchup grid's rows,
// the Win rate board and the verdicts); `cols` the grid's columns. A scope with `vs` plays each row against each column
// (a pair of rows only once); the others play every pair. Both default to every entry.
export const variantEntries = DECKS.flatMap(d => starterDecks(d.id).map(s => ({ key: s.key, arch: d.id, name: s.name, style: s.style, color: d.color, cards: s.cards })));
export const leaderEntries = DECKS.map(d => leaderDeck(d.id)).filter(Boolean)
  .map(l => ({ key: l.key, arch: l.archetype, name: l.name, style: l.style, color: DECKS.find(d => d.id === l.archetype).color, cards: l.cards, leader: true }));
export const SCOPES = {
  archetypes: {
    label: 'Archetypes',
    entries: DECKS.map(d => ({ key: d.id, arch: d.id, name: d.name, color: d.color, cards: deckList(d.id) })),
    blurb: "Plays every archetype's full card pool against every other archetype with the built-in AI on both sides, each deck going first half the time.",
  },
  variants: {
    label: 'Every variant',
    entries: variantEntries,
    blurb: "Plays every starter variant against every other theme's variants and against its own theme's other variants, with the built-in AI on both sides, each deck going first half the time.",
  },
  leaders: {
    label: 'Leader decks',
    entries: [...leaderEntries, ...variantEntries],
    rows: leaderEntries.map(e => e.key),
    cols: [...variantEntries, ...leaderEntries].map(e => e.key),
    vs: true,
    blurb: `Plays each Leader deck against every starter variant, its own genre's included, and against every other Leader deck, with the built-in AI on both sides, each deck going first half the time. Leader decks are the reward for maxing a genre: each should win ${Math.round(LEADER_TARGET * 100)}% or more against the starters.`,
  },
  all: {
    label: 'All decks',
    entries: [...variantEntries, ...leaderEntries],
    blurb: `Plays every deck in the game against every other: all ${variantEntries.length} starter variants and all ${leaderEntries.length} Leader decks. Starters are judged on their games against other themes' starters, and Leader decks on their games against the starters (target ${Math.round(LEADER_TARGET * 100)}%+); games against Leader decks are shown apart.`,
  },
};
for (const s of Object.values(SCOPES)) { s.rows ??= s.entries.map(e => e.key); s.cols ??= s.rows; }

// The scope's matchups as { a, b }: every pair, or with `vs` each row against each column, each pair once.
export const matchupsOf = scope => {
  const s = SCOPES[scope], out = [];
  if (s.vs) {
    const seen = new Set();
    for (const a of s.rows) for (const b of s.cols) {
      const pair = [a, b].sort().join('|');
      if (a !== b && !seen.has(pair)) { seen.add(pair); out.push({ a, b }); }
    }
  } else for (let i = 0; i < s.rows.length; i++) for (let j = i + 1; j < s.rows.length; j++) out.push({ a: s.rows[i], b: s.rows[j] });
  return out;
};
export const hasLeaders = scope => SCOPES[scope].entries.some(e => e.leader);
export const ENTRY = Object.fromEntries(Object.values(SCOPES).flatMap(s => s.entries.map(e => [e.key, e])));
// Variants of one theme. A Leader deck's games against its own genre's starters count like any other.
export const sameTheme = (x, y) => ENTRY[x].arch === ENTRY[y].arch && !ENTRY[x].leader && !ENTRY[y].leader;

// The new player check: each archetype's free starter (its core set) against every other archetype's full pool.
export const starterCheckJobs = () => DECKS.flatMap(a => DECKS.filter(b => b.id !== a.id)
  .map(b => ({ a: a.id, b: b.id, aCards: starterDecks(a.id)[0].cards, bCards: deckList(b.id) })));
