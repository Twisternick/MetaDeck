// The Story page: the world the decks live in (data/lore.js), told as a book of chapters with a table of
// contents, and the cast of heroes, one per deck. Picking a hero's portrait shows who they are and how they meet the others; each tie links
// on to that hero.

import { h, rectOf, storage } from './dom.js';
import { artSlot, heroArtUrls, deckEmblem, removeFx, motionOK } from './fx.js';
import { DECKS, getDeck } from '../data/index.js';
import { WORLD, HEROES } from '../data/lore.js';

export function storyPage(root, { onBack, heroId = DECKS[0].id }) {
  removeFx();
  let current = getDeck(heroId) ? heroId : DECKS[0].id;
  const panel = h('section', { class: 'story-hero', 'aria-live': 'polite' });
  const cast = h('nav', { class: 'story-cast', 'aria-label': 'Champions' }, DECKS.map((d, i) => h('button', {
    class: 'cast-pick rise', style: { '--deck': d.color, '--i': i }, 'data-deck': d.id,
    'aria-label': `${HEROES[d.id].name}, ${d.name}`, onclick: () => pick(d.id, true),
  },
    artSlot('cast-art', heroArtUrls(d.id), deckEmblem(d)),
    h('span', { class: 'cast-name' }, HEROES[d.id].name.replace(/^(Sir|Sgt\.|Marshal|Governor) /, '')))));

  function pick(id, fromUser = false) {
    current = id;
    for (const b of cast.children) b.setAttribute('aria-pressed', b.dataset.deck === id ? 'true' : 'false');
    const deck = getDeck(id), hero = HEROES[id];
    root.querySelector('main.story')?.style.setProperty('--deck', deck.color);
    panel.style.setProperty('--deck', deck.color);
    panel.replaceChildren(
      artSlot('story-portrait', heroArtUrls(id), deckEmblem(deck), { alt: hero.name }),
      h('div', { class: 'story-hero-text' },
        h('p', { class: 'story-realm' }, deckEmblem(deck), ` ${deck.name} · ${hero.realm}`),
        h('h2', null, hero.name, ' ', h('span', { class: 'story-title' }, hero.title)),
        h('blockquote', { class: 'story-quote' }, `“${hero.quote}”`),
        hero.bio.map(p => h('p', null, p)),
        h('h3', null, 'Ties'),
        h('ul', { class: 'story-ties' }, hero.ties.map(t => {
          const other = getDeck(t.deck);
          return h('li', null,
            h('button', { class: 'tie-pick', style: { '--deck': other.color }, onclick: () => pick(t.deck, true) },
              artSlot('tie-art', heroArtUrls(t.deck), deckEmblem(other)),
              h('b', null, HEROES[t.deck].name)),
            h('span', null, t.text));
        }))));
    if (fromUser && motionOK()) {
      panel.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
        { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' });
      // Bring the hero's name back into view when it's scrolled up under the sticky page head.
      if (rectOf(panel).top < rectOf(root.querySelector('.story .page-head')).bottom) panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }

  root.replaceChildren(h('main', { class: 'story', style: { '--deck': getDeck(current).color } },
    h('header', { class: 'page-head' },
      h('button', { class: 'btn ghost small', onclick: onBack }, '← Menu'),
      h('h1', null, 'The Story')),
    h('section', { class: 'story-intro rise' },
      h('p', { class: 'story-kicker' }, WORLD.name),
      h('p', { class: 'story-lede' }, WORLD.intro)),
    h('h2', { class: 'story-head' }, 'The champions'),
    cast,
    panel,
    h('h2', { class: 'story-head', id: 'story-so-far' }, 'The story so far'),
    storyBook(root),
  ));
  pick(current);
  window.scrollTo(0, 0);
}

const num = i => String(i + 1).padStart(2, '0');

// The story so far as a book: the table of contents is the tab list, one chapter shows at a time, and the
// chapter last read is remembered. Arrow keys move through the contents; Home and End jump to either end.
function storyBook(root) {
  const chapters = WORLD.chapters;
  let open = Math.min(Math.max(0, storage.get('metadeck.storyChapter', 0) | 0), chapters.length - 1);
  const page = h('article', { class: 'book-page', role: 'tabpanel', tabindex: '0' });
  const tabs = chapters.map((c, i) => h('button', {
    class: 'toc-entry', role: 'tab', id: `story-tab-${i}`, 'aria-controls': 'story-page',
    onclick: () => show(i, true), onkeydown: e => onKey(e, i),
  },
    h('span', { class: 'toc-n' }, num(i)),
    h('span', { class: 'toc-text' }, h('b', null, c.title), h('small', null, c.teaser))));

  function onKey(e, i) {
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: chapters.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + chapters.length) % chapters.length;
    show(next, true);
    tabs[next].focus();
  }

  function show(i, fromUser = false) {
    open = i;
    storage.set('metadeck.storyChapter', i);
    tabs.forEach((t, j) => {
      t.setAttribute('aria-selected', j === i ? 'true' : 'false');
      t.tabIndex = j === i ? 0 : -1;
    });
    // On a phone the contents is a sideways strip: slide the open entry into view without moving the page
    // (after layout, since on the first call the book isn't on the page yet).
    requestAnimationFrame(() => {
      const list = tabs[i].parentElement;
      if (list.scrollWidth > list.clientWidth) {
        list.scrollTo({ left: tabs[i].offsetLeft - 16, behavior: fromUser && motionOK() ? 'smooth' : 'auto' });
      }
    });
    const c = chapters[i];
    page.setAttribute('aria-labelledby', `story-tab-${i}`);
    page.replaceChildren(
      h('p', { class: 'book-kicker' }, `Chapter ${num(i)} of ${String(chapters.length).padStart(2, '0')}`),
      h('h3', { class: 'book-title' }, c.title),
      h('p', { class: 'book-teaser' }, c.teaser),
      h('div', { class: 'book-text' }, c.text.map(p => h('p', null, p))),
      h('footer', { class: 'book-turn' },
        i > 0 ? h('button', { class: 'btn ghost small', onclick: () => turn(i - 1) }, `← ${chapters[i - 1].title}`) : h('span'),
        i < chapters.length - 1
          ? h('button', { class: 'btn primary small', onclick: () => turn(i + 1) }, `${chapters[i + 1].title} →`)
          : h('span', { class: 'book-end' }, 'To be continued…')));
    if (fromUser && motionOK()) {
      page.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
        { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' });
    }
  }

  // Next/previous from the foot of a chapter: open it and bring its title back up under the sticky page head.
  function turn(i) {
    show(i, true);
    const head = rectOf(root.querySelector('.story .page-head')).bottom;
    if (rectOf(page).top < head) page.scrollIntoView({ block: 'start', behavior: motionOK() ? 'smooth' : 'auto' });
  }

  page.id = 'story-page';
  const book = h('section', { class: 'story-book' },
    h('nav', { class: 'book-toc', 'aria-label': 'Contents' },
      h('h3', null, 'Contents'),
      h('div', { class: 'toc-list', role: 'tablist', 'aria-orientation': 'vertical' }, tabs)),
    page);
  show(open);
  return book;
}
