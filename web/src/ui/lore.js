// The Story page: the world the decks live in (data/lore.js), told in chapters, and the cast of heroes,
// one per deck. Picking a hero's portrait shows who they are and how they meet the others; each tie links
// on to that hero.

import { h, rectOf } from './dom.js';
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
    h('h2', { class: 'story-head' }, 'The story so far'),
    h('section', { class: 'story-chapters' }, WORLD.chapters.map((c, i) => h('article', { class: 'chapter' },
      h('span', { class: 'chapter-n' }, String(i + 1).padStart(2, '0')),
      h('div', null, h('h3', null, c.title), c.text.map(p => h('p', null, p)))))),
  ));
  pick(current);
  window.scrollTo(0, 0);
}
