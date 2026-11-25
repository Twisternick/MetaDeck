// The Profile screen: your ranked season (rank, stars, peak), match history and win rate per deck, your own
// stats (matchups, going first or second, and your mulligan guide, from server/my-stats.mjs), the season
// leaderboard, and friends (requests, who's online, challenges, unfriend, block). Everything comes from the
// server (server/social.mjs), so it needs an account; guests are asked to sign in.

import { h } from './dom.js';
import { removeFx, deckEmblem, uiIcon } from './fx.js';
import { getDeck, DECKS } from '../data/index.js';
import { seasonName, seasonKey } from '../data/economy.js';
import { rankBadge } from './rank-badge.js';
import {
  signedIn, profile, walletBar, matchHistory, myStats, leaderboard, friendsList, addFriend, removeFriend, blockPlayer, unblockPlayer,
} from './profile.js';
import { toast } from './packs.js';
import { tip } from './tutorial.js';
import { founderBadge } from './founder.js';
import { cardStatsTable } from './card-stats-table.js';
import { MIN_SAMPLE } from '../engine/card-guide.js';

const TABS = [['rank', 'Rank & history'], ['stats', 'My stats'], ['leaderboard', 'Leaderboard'], ['friends', 'Friends']];
const MODE = { ai: 'vs AI', online: 'Online' };
const WINDOWS = [['7', '7 days'], ['30', '30 days'], ['90', '90 days']];
const SOURCES = [['all', 'All games'], ['pvp', 'Online'], ['ai', 'vs AI']];

// A { games, wins } tally as a win rate, with the record under it. Draws count as half a win.
const winRate = t => (t?.games ? t.wins / t.games : null);
const pctText = x => (x === null ? '—' : `${Math.round(x * 100)}%`);
const tone = x => (x === null ? 'muted' : x >= 0.55 ? 'good' : x <= 0.45 ? 'bad' : '');

export { rankBadge };

const ago = iso => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
};
const daysLeft = () => {
  const n = new Date();
  return Math.ceil((new Date(n.getFullYear(), n.getMonth() + 1, 1) - n) / 86_400_000);
};

export function playerHub(root, { onBack, nav, tab = 'rank', onChallenge }) {
  removeFx();
  tip('players', 'Quick find against another signed-in player is ranked: win stars to climb from Bronze to Meta. Add friends here to challenge them.');
  let current = tab;
  const pick = { days: '30', source: 'all', deck: null }; // My stats filters
  const body = h('div', { class: 'hub-body' });
  const tabs = h('nav', { class: 'col-tabs', role: 'tablist' });

  function render() {
    tabs.replaceChildren(...TABS.map(([id, label]) => h('button', {
      class: `col-tab${current === id ? ' selected' : ''}`, role: 'tab', 'aria-selected': String(current === id),
      onclick: () => { current = id; render(); },
    }, label)));
    if (!signedIn()) {
      body.replaceChildren(h('section', { class: 'acct-card rise hub-guest' },
        h('div', { class: 'acct-badge', 'aria-hidden': 'true' }, uiIcon('trophy', 'Trophy')),
        h('h2', null, 'Ranked, history and friends need an account'),
        h('p', { class: 'muted' }, 'Sign in to play ranked, keep a history of your matches, climb the leaderboard and add friends. Guests can still play online, unranked.'),
        h('button', { class: 'btn primary', onclick: nav.account }, 'Sign in or create an account')));
      return;
    }
    const view = current;
    // A new filter or deck on My stats dims the stats already there instead of emptying the page.
    const shown = view === 'stats' && body.querySelector('.my-stats');
    if (shown) shown.classList.add('refreshing');
    else body.replaceChildren(h('p', { class: 'muted hub-loading' }, 'Loading…'));
    const load = view === 'rank' ? matchHistory() : view === 'stats' ? myStats(pick) : view === 'leaderboard' ? leaderboard() : friendsList();
    load.then(data => {
      if (view !== current) return;
      if (!data?.ok) { body.replaceChildren(h('p', { class: 'lobby-error' }, data?.reason ?? 'Couldn’t load that.')); return; }
      body.replaceChildren(view === 'rank' ? rankView(data) : view === 'stats' ? statsView(data)
        : view === 'leaderboard' ? boardView(data) : friendsView(data));
      if (shown) body.firstElementChild.classList.add('settled'); // already on screen: no entrance again
    });
  }

  // ---------------------------------------------------------------- my stats
  function statsView({ days, total, decks, guide }) {
    const seg = (list, key, label) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, list.map(([value, text]) =>
      h('button', { type: 'button', 'aria-pressed': String(pick[key] === value), onclick: () => { pick[key] = value; render(); } }, text)));
    const filters = h('div', { class: 'my-stats-filters' }, seg(SOURCES, 'source', 'Which games'), seg(WINDOWS, 'days', 'How far back'));
    if (!total.games) {
      return h('div', { class: 'my-stats' }, filters,
        h('section', { class: 'acct-card rise my-stats-empty' },
          h('h2', null, `No games in the last ${days} days`),
          h('p', { class: 'muted' }, 'Every match you finish while signed in, online or vs AI, counts here: your win rate with each deck against each deck, going first or second, and which cards to keep in your opening hand.')));
    }

    const tile = (label, t, note) => {
      const x = winRate(t);
      return h('div', { class: `stat-tile ${tone(x)}`, style: { '--pct': `${Math.round((x ?? 0) * 100)}%` } },
        h('div', { class: 'stat-tile-label' }, label),
        h('div', { class: 'stat-tile-num' }, pctText(x)),
        h('div', { class: 'deck-rate-bar' }, h('i')),
        h('small', { class: 'muted' }, t?.games ? `${t.games} game${t.games === 1 ? '' : 's'}` : note));
    };
    const unknown = total.games - total.first.games - total.second.games;
    const summary = h('section', { class: 'rise' },
      h('div', { class: 'stat-tiles' },
        tile('Win rate', total),
        tile('Going first', total.first, 'No games yet'),
        tile('Going second', total.second, 'No games yet')),
      unknown > 0 ? h('p', { class: 'muted small' }, `${unknown} older game${unknown === 1 ? ' doesn’t' : 's don’t'} record who went first, so ${unknown === 1 ? 'it’s' : 'they’re'} only in the overall win rate.`) : null);

    // Your decks down the side, the decks you faced across the top.
    const faced = DECKS.filter(d => decks.some(m => m.vs[d.id]));
    const cell = (t, cls = '') => {
      const x = winRate(t);
      return h('td', { class: `${cls} ${t?.games ? tone(x) : 'muted'}`.trim() }, t?.games ? [pctText(x), h('small', null, ` ${t.games}`)] : '–');
    };
    const matchups = h('section', { class: 'rise', style: { '--i': 1 } },
      h('h2', null, 'Matchups'),
      h('p', { class: 'muted small' }, 'Your win rate with each deck against each deck you faced. Small numbers are games played.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'my-matchups' },
        h('thead', null, h('tr', null,
          h('th', { scope: 'col' }, 'Your deck'), h('th', { scope: 'col' }, 'All'), h('th', { scope: 'col' }, '1st'), h('th', { scope: 'col' }, '2nd'),
          faced.map(d => h('th', { scope: 'col', class: 'vs', title: `vs ${d.name}` }, deckEmblem(d, 'chip-emblem'), h('span', { class: 'sr-only' }, `vs ${d.name}`))))),
        h('tbody', null, decks.map(m => {
          const d = getDeck(m.deck);
          return h('tr', { style: { '--deck': d.color } },
            h('th', { scope: 'row' }, h('span', { class: 'my-deck' }, deckEmblem(d, 'chip-emblem'), d.name)),
            cell(m, 'all'), cell(m.first), cell(m.second),
            faced.map(o => cell(m.vs[o.id])));
        })))));

    // The mulligan guide for one of the decks played in the window.
    const g = guide;
    const table = h('div');
    if (g?.games) table.innerHTML = cardStatsTable(g, { keepCol: true });
    const mulligan = h('section', { class: 'rise', style: { '--i': 2 } },
      h('h2', null, 'Your mulligan guide'),
      h('div', { class: 'my-guide-decks', role: 'group', 'aria-label': 'Deck' }, decks.map(m => {
        const d = getDeck(m.deck);
        return h('button', {
          type: 'button', class: 'my-guide-deck', style: { '--deck': d.color }, 'aria-pressed': String(g?.deck === m.deck),
          onclick: () => { pick.deck = m.deck; render(); },
        }, deckEmblem(d, 'chip-emblem'), d.name);
      })),
      g?.games
        ? h('p', { class: 'muted small' }, `${g.games} of your games with ${getDeck(g.deck).name}, which you won ${pctText(g.rate)} of. Kept and Swapped compare the games where the card was in your opening hand and you kept it or swapped it away; Keep or Swap shows once both have ${MIN_SAMPLE} games. Small numbers are games.`)
        : h('p', { class: 'muted' }, 'No card details for these games yet. Each match you finish from now on records your opening hand, what you swapped, and when you drew and played each card.'),
      table);

    return h('div', { class: 'my-stats' }, filters, summary, matchups, mulligan);
  }

  // ---------------------------------------------------------------- rank & history
  function rankView({ rank, matches, decks }) {
    const card = h('section', { class: 'hub-rank rise', style: { '--tier': rank.color } },
      rankBadge(rank, { big: true }),
      signedIn() && profile().founder ? founderBadge(profile().founder) : null,
      h('div', { class: 'hub-rank-info' },
        h('div', { class: 'vs-sub' }, `${seasonName(rank.season)} · ${daysLeft()} days left`),
        h('p', null, rank.games ? `${rank.wins} wins in ${rank.games} ranked games` : 'No ranked games yet this season. Quick find against another signed-in player is ranked.'),
        rank.streak >= 2 ? h('p', { class: 'hub-streak' }, uiIcon('streak', 'Streak'), ` ${rank.streak} wins in a row`) : null,
        h('p', { class: 'muted small' }, `Peak this season: ${rank.peakLabel}. A win is a star (a third win in a row is two); a loss takes one. You keep any tier you reach until the season ends.`)));

    const byDeck = new Map(decks.map(d => [d.deck, d]));
    const deckStats = h('section', { class: 'rise', style: { '--i': 1 } },
      h('h2', null, 'Your decks'),
      h('div', { class: 'deck-rates' }, DECKS.map(d => {
        const s = byDeck.get(d.id);
        const pct = s?.games ? Math.round((100 * s.wins) / s.games) : null;
        return h('div', { class: 'deck-rate', style: { '--deck': d.color, '--pct': `${pct ?? 0}%` } },
          deckEmblem(d, 'chip-emblem'),
          h('div', { class: 'deck-rate-name' }, d.name),
          h('div', { class: 'deck-rate-bar' }, h('i')),
          h('div', { class: 'deck-rate-num' }, pct === null ? '—' : `${pct}%`, s?.games ? h('small', null, ` ${s.wins}/${s.games}`) : null));
      })));

    const history = h('section', { class: 'rise', style: { '--i': 2 } },
      h('h2', null, 'Recent matches'),
      matches.length ? h('ol', { class: 'match-history-list' }, matches.map(m => {
        const mine = getDeck(m.deck), theirs = getDeck(m.oppDeck);
        return h('li', { class: `history-row ${m.result}` },
          h('span', { class: 'history-result' }, m.result === 'win' ? 'Win' : m.result === 'loss' ? 'Loss' : 'Draw'),
          h('span', { class: 'history-decks' }, deckEmblem(mine, 'chip-emblem'), h('span', { class: 'muted' }, 'vs'), deckEmblem(theirs, 'chip-emblem')),
          h('span', { class: 'history-who' }, m.opponent ?? `${theirs?.name ?? ''} AI`, h('small', null, m.rated ? 'Ranked' : MODE[m.kind] ?? m.kind)),
          h('span', { class: 'history-stars' }, m.rated && m.stars ? `${m.stars > 0 ? '+' : ''}${m.stars}★` : ''),
          h('span', { class: 'history-when muted' }, `${m.turns} turns · ${ago(m.at)}`));
      })) : h('p', { class: 'muted' }, 'Matches you play while signed in show up here.'));
    return h('div', { class: 'hub-rank-view' }, card, deckStats, history);
  }

  // ---------------------------------------------------------------- leaderboard
  function boardView({ players }) {
    const me = signedIn()?.name;
    if (!players.length) return h('p', { class: 'muted' }, 'Nobody has played ranked this season yet. Be the first!');
    return h('section', { class: 'rise' },
      h('h2', null, `${seasonName(seasonKey())} leaderboard`),
      h('ol', { class: 'leaderboard-list' }, players.map(p => h('li', { class: `board-row${p.name === me ? ' me' : ''}` },
        h('span', { class: 'board-place' }, `#${p.place}`),
        h('span', { class: 'board-name' }, p.name, ' ', founderBadge(p.title)),
        rankBadge(p),
        h('span', { class: 'board-record muted' }, `${p.wins}–${p.games - p.wins}`)))));
  }

  // ---------------------------------------------------------------- friends
  function friendsView({ friends, incoming, outgoing, blocked }) {
    const act = async (fn, name, done) => {
      const r = await fn(name);
      if (!r.ok) toast(r.reason, 'bad'); else if (done) toast(done);
      render();
    };
    const input = h('input', { class: 'acct-input', type: 'text', maxlength: '20', placeholder: 'Player name', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Player name' });
    const add = h('form', { class: 'friend-add', onsubmit: async e => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      const r = await addFriend(name);
      if (!r.ok) toast(r.reason, 'bad');
      else toast(r.accepted ? `You and ${r.name} are now friends.` : `Friend request sent to ${r.name}.`);
      render();
    } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Add friend'));

    const presence = p => (p === 'match' ? ['In a match', 'busy'] : p === 'lobby' ? ['In the online lobby', 'on'] : ['Offline', 'off']);
    const friendRow = f => {
      const [label, cls] = presence(f.presence);
      return h('li', { class: 'friend-row' },
        h('span', { class: `presence ${cls}`, 'aria-hidden': 'true' }),
        h('span', { class: 'friend-name' }, h('span', null, f.name, ' ', founderBadge(f.title)), h('small', null, label)),
        h('button', {
          class: 'btn primary small', disabled: f.presence !== 'lobby' || null,
          title: f.presence === 'lobby' ? `Challenge ${f.name} to a friendly match` : 'They need to be in the online lobby',
          onclick: () => onChallenge(f.name),
        }, 'Challenge'),
        h('details', { class: 'friend-more' },
          h('summary', { 'aria-label': `More for ${f.name}` }, '⋯'),
          h('div', { class: 'friend-menu' },
            h('button', { class: 'btn ghost small', onclick: () => act(removeFriend, f.name, `Removed ${f.name}.`) }, 'Unfriend'),
            h('button', { class: 'btn danger small', onclick: () => { if (confirm(`Block ${f.name}? You won’t be matched with them, and they can’t add or challenge you.`)) act(blockPlayer, f.name, `Blocked ${f.name}.`); } }, 'Block'))));
    };

    return h('div', { class: 'friends rise' },
      h('section', null, h('h2', null, 'Add a friend'), add,
        h('p', { class: 'muted small' }, 'Friends who are in the online lobby can be challenged to a friendly (unranked) match.')),
      incoming.length ? h('section', null, h('h2', null, `Requests · ${incoming.length}`),
        h('ul', { class: 'friend-list' }, incoming.map(name => h('li', { class: 'friend-row' },
          h('span', { class: 'friend-name' }, name, h('small', null, 'wants to be friends')),
          h('button', { class: 'btn primary small', onclick: () => act(addFriend, name, `You and ${name} are now friends.`) }, 'Accept'),
          h('button', { class: 'btn ghost small', onclick: () => act(removeFriend, name) }, 'Decline'))))) : null,
      h('section', null, h('h2', null, `Friends · ${friends.length}`),
        friends.length ? h('ul', { class: 'friend-list' }, friends.map(friendRow)) : h('p', { class: 'muted' }, 'No friends yet. Add someone by their name above.')),
      outgoing.length ? h('section', null, h('h2', null, 'Sent requests'),
        h('ul', { class: 'friend-list' }, outgoing.map(name => h('li', { class: 'friend-row' },
          h('span', { class: 'friend-name' }, name, h('small', null, 'waiting for them to accept')),
          h('button', { class: 'btn ghost small', onclick: () => act(removeFriend, name) }, 'Cancel'))))) : null,
      blocked.length ? h('section', null, h('h2', null, 'Blocked'),
        h('ul', { class: 'friend-list' }, blocked.map(name => h('li', { class: 'friend-row' },
          h('span', { class: 'friend-name' }, name),
          h('button', { class: 'btn ghost small', onclick: () => act(unblockPlayer, name, `Unblocked ${name}.`) }, 'Unblock'))))) : null);
  }

  root.replaceChildren(h('main', { class: 'hub' },
    h('header', { class: 'page-head' },
      h('button', { class: 'btn ghost small', onclick: onBack }, '← Menu'),
      h('h1', null, 'Profile'),
      walletBar({ nav })),
    tabs, body));
  render();
  window.scrollTo(0, 0);
}
