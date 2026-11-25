// A signed-in player's own stats (server/my-stats.mjs): matchups, going first or second and their own mulligan
// guide, read from their own seats in matches and match_cards, served at /api/account/mystats and included in
// their data export.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb, logMatch, logCards } from '../server/db.mjs';
import { createMyStats } from '../server/my-stats.mjs';
import { createAccounts } from '../server/accounts.mjs';
import { createSocial } from '../server/social.mjs';
import { handleAccountApi } from '../server/account-api.mjs';

const NOW = new Date('2026-11-20T12:00:00Z');
const CARD = 'FPS_M01_A';

// One finished match: `me` plays `deck` in `seat` and wins (score 1), draws (0.5) or loses (0). `first` is null for
// a match logged before card logs, which has no match_cards row.
function play(db, me, { seat = 0, deck = 'FPS', opp = 'RPG', score = 1, first = true, kind = 'online', ending = 'hero', at = NOW, kept = true, other = 'rival' } = {}) {
  const players = seat === 0 ? [me, kind === 'ai' ? null : other] : [other, me];
  const decks = seat === 0 ? [deck, opp] : [opp, deck];
  const winner = score === 0.5 ? null : score ? seat : 1 - seat;
  const match = logMatch(db, { kind, players, decks, winner, turns: 9, ending, at });
  if (first === null) return;
  const cards = { offered: [CARD], kept: kept ? [CARD] : [], drawn: { [CARD]: 0 }, played: { [CARD]: 3 } };
  logCards(db, { match, seat, kind, deck, first, score, cards, at });
  // The other side's log, which must never count for `me`.
  if (kind !== 'ai') logCards(db, { match, seat: 1 - seat, kind, deck: opp, first: !first, score: 1 - score, cards, at });
}

test('my stats break win rates down by opponent deck and by going first or second', () => {
  const db = openDb(':memory:');
  const stats = createMyStats({ db, now: () => NOW });
  play(db, 'ann', { score: 1, first: true });
  play(db, 'ann', { seat: 1, score: 0, first: true });
  play(db, 'ann', { seat: 1, score: 1, first: false, opp: 'Horror' });
  play(db, 'ann', { score: 0.5, first: false, kind: 'ai', opp: 'Horror' });
  play(db, 'ann', { score: 1, first: null, deck: 'RPG', opp: 'FPS' }); // before card logs
  play(db, 'ann', { score: 1, at: new Date('2026-10-01T00:00:00Z') }); // outside 30 days, inside 90
  play(db, 'bob', { score: 1, other: 'ann2' }); // someone else's game

  const s = stats('ann');
  assert.equal(s.days, 30);
  assert.deepEqual([s.total.games, s.total.wins], [5, 3.5]);
  assert.deepEqual(s.total.first, { games: 2, wins: 1 });
  assert.deepEqual(s.total.second, { games: 2, wins: 1.5 }, 'the match without a card log is in neither');
  const fps = s.decks.find(d => d.deck === 'FPS');
  assert.equal(s.decks[0], fps, 'most-played deck first');
  assert.deepEqual([fps.games, fps.wins], [4, 2.5]);
  assert.deepEqual(fps.vs, { RPG: { games: 2, wins: 1 }, Horror: { games: 2, wins: 1.5 } });
  assert.deepEqual(s.decks.find(d => d.deck === 'RPG').vs, { FPS: { games: 1, wins: 1 } });

  assert.equal(stats('ann', { days: 90 }).total.games, 6);
  assert.equal(stats('ann', { days: 12345 }).days, 30, 'unknown windows fall back to 30 days');
  assert.equal(stats('ann', { source: 'ai' }).total.games, 1);
  assert.equal(stats('ann', { source: 'pvp' }).total.games, 4);
  assert.equal(stats('nobody').total.games, 0);
  assert.equal(stats('nobody').guide, null);
});

test('my mulligan guide uses only my own card logs, without dropped games', () => {
  const db = openDb(':memory:');
  const stats = createMyStats({ db, now: () => NOW });
  for (let i = 0; i < 3; i++) play(db, 'ann', { score: 1, kept: true });
  play(db, 'ann', { seat: 1, score: 0, kept: false });
  play(db, 'ann', { score: 1, kept: false, ending: 'disconnected' }); // counts as a win, says nothing about the cards
  play(db, 'ann', { deck: 'RPG', score: 0 });

  const { guide, total } = stats('ann');
  assert.equal(total.games, 6);
  assert.equal(guide.deck, 'FPS', 'the most-played deck by default');
  assert.equal(guide.games, 4);
  assert.equal(guide.rate, 0.75);
  const row = guide.cards.find(r => r.id === CARD);
  assert.deepEqual([row.keptN, row.keptWR, row.swappedN, row.swappedWR], [3, 1, 1, 0]);
  assert.equal(row.turn, 3);
  assert.equal(row.advice.kind, 'few');

  assert.equal(stats('ann', { deck: 'RPG' }).guide.games, 1);
  assert.equal(stats('ann', { deck: 'Horror' }).guide.deck, 'FPS', 'a deck not played in the window falls back');
});

test('/api/account/mystats is your own data only, and the export carries your card logs', async () => {
  const accounts = createAccounts({ now: () => NOW, founderSlots: 0 });
  const social = createSocial({ accounts });
  const ctx = { accounts, social, sameOrigin: () => true, clientIp: () => '127.0.0.1', secure: () => false, testPurchases: () => false, isAdmin: () => false };
  const server = http.createServer((req, res) => {
    const route = /^\/api\/account\/([a-z]+)$/.exec(new URL(req.url, 'http://x').pathname);
    if (route) handleAccountApi(req, res, route[1], ctx); else res.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ann = await accounts.signUp('Ann', 'longenough', '10.0.0.1', 2000);
    const bob = await accounts.signUp('Bob', 'longenough', '10.0.0.2', 2000);
    play(accounts.db, 'ann', { score: 1, first: true, other: 'bob' });
    play(accounts.db, 'ann', { score: 0, kind: 'ai', first: false });
    const get = async (route, token) => {
      const res = await fetch(`${base}/api/account/${route}`, { headers: token ? { cookie: `md_session=${token}` } : {} });
      return { status: res.status, body: await res.json() };
    };

    const mine = await get('mystats?days=7&source=all', ann.token);
    assert.equal(mine.status, 200);
    assert.deepEqual([mine.body.days, mine.body.total.games, mine.body.total.first.games], [7, 2, 1]);
    assert.equal(mine.body.guide.deck, 'FPS');
    const theirs = await get('mystats?deck=FPS', bob.token);
    assert.deepEqual([theirs.body.total.games, theirs.body.total.wins], [1, 0], 'Bob sees his side of the one game they played');
    assert.equal(theirs.body.decks[0].deck, 'RPG');
    assert.equal((await get('mystats')).status, 401);

    const exported = await get('export', ann.token);
    const [online, ai] = exported.body.matches;
    assert.equal(online.wentFirst, true);
    assert.deepEqual(online.cards.kept, [CARD]);
    assert.equal(ai.wentFirst, false);
  } finally {
    server.close();
    accounts.close();
  }
});
