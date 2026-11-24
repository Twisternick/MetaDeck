// The deck guide pages (/decks/<genre>): a Copy button next to each deck code (without the clipboard API
// the button stays hidden and the code is still there to select by hand), and real players' card stats.

import { cardStatsTable } from './card-stats-table.js';

if (navigator.clipboard) {
  // The button's own label change isn't read out by screen readers, so the result is also said here.
  const status = document.createElement('p');
  status.className = 'sr-only';
  status.setAttribute('role', 'status');
  document.body.append(status);

  for (const button of document.querySelectorAll('.copy-code')) {
    const code = button.parentElement.querySelector('code').textContent;
    let reset = 0;
    button.hidden = false;
    button.addEventListener('click', () => {
      navigator.clipboard.writeText(code).then(() => {
        button.textContent = 'Copied';
        status.textContent = 'Deck code copied.';
      }, () => {
        button.textContent = 'Select and copy';
        status.textContent = 'Couldn’t copy. Select the deck code and copy it by hand.';
      });
      clearTimeout(reset);
      reset = setTimeout(() => { button.textContent = 'Copy'; status.textContent = ''; }, 1500);
    });
  }
}

// Real players' mulligan guide and card stats (/api/card-stats, server/card-stats.mjs), with a choice of where
// the games come from and how far back. The Balance lab's guide below it is part of the page already.

const statsRoot = document.querySelector('.card-stats-players');
if (statsRoot) {
  const SOURCES = [['all', 'All games'], ['pvp', 'Online'], ['ai', 'vs AI']];
  const WINDOWS = [['7', '7 days'], ['30', '30 days'], ['90', '90 days']];
  const pick = { source: 'all', days: '30' };
  const seg = (list, key) => {
    const el = document.createElement('div');
    el.className = 'seg';
    el.setAttribute('role', 'group');
    for (const [value, label] of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-pressed', String(pick[key] === value));
      b.addEventListener('click', () => { pick[key] = value; load(); });
      el.append(b);
    }
    return el;
  };
  const body = document.createElement('div');
  async function load() {
    statsRoot.replaceChildren(heading(), filters(), body);
    body.innerHTML = '<p class="muted">Loading players’ games…</p>';
    try {
      const res = await fetch(`/api/card-stats?deck=${encodeURIComponent(statsRoot.dataset.deck)}&days=${pick.days}&source=${pick.source}`);
      const data = await res.json();
      const p = data.players;
      body.innerHTML = p?.games
        ? `<p class="muted">${p.games.toLocaleString('en-US')} games by players in the last ${pick.days} days, which the deck won ${(p.rate * 100).toFixed(1)}% of. Kept is how often players keep a card when it’s in their opening hand; small numbers are how many games a rate comes from.</p>${cardStatsTable(p, { keepCol: true })}`
        : '<p class="muted">No player games in this window yet. Until there are, the lab’s guide below is the best guess.</p>';
    } catch {
      body.innerHTML = '<p class="muted">Players’ card stats need the game’s server.</p>';
    }
  }
  const heading = () => Object.assign(document.createElement('h3'), { textContent: 'From players’ games' });
  const filters = () => {
    const el = document.createElement('div');
    el.className = 'card-stats-filters';
    el.append(seg(SOURCES, 'source'), seg(WINDOWS, 'days'));
    return el;
  };
  load();
}
