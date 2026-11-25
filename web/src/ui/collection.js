// Collection: every card with how many copies you own, crafting and disenchanting with Dust, your
// unopened packs and your cosmetics (card backs, arenas, premium art).

import { h, storage, rectOf } from './dom.js';
import { renderCard, renderCardBack, glossaryFor, arenaFx, flavorLine } from './card-view.js';
import { removeFx, sparkle, motionOK, deckEmblem, currency, uiIcon } from './fx.js';
import { glossaryList } from './keywords.js';
import { profile, act, walletBar } from './profile.js';
import { openPacks, packArt, packName, rarityColor, toast } from './packs.js';
import {
  RARITY, RARITY_ORDER, rarityOf, owned, ownedTotal, spareCopies, craftCost, dustValue, upgradeCost,
  COSMETICS, ownsCosmetic, CORE_COPIES, bestFinish, cosmetic, LEADER_LEVEL, LEADER_DUST,
} from '../data/economy.js';
import { DECKS, CARDS, MAX_COPIES, leaderCard, leaderDeck } from '../data/index.js';
import { tip } from './tutorial.js';

const byCost = (a, b) => a.cost - b.cost || (a.type === b.type ? 0 : a.type === 'Monster' ? -1 : 1) || a.displayName.localeCompare(b.displayName);

// tab: 'cards' | 'packs' | 'cosmetics'
export function collection(root, { onBack, nav, tab = null, deckId = null }) {
  tip('collection', "Your cards live here. Disenchant spare copies into Dust, and use Dust to craft any card you’re missing.");
  removeFx();
  const prefs = storage.get('metadeck.collection', { tab: 'cards', deck: DECKS[0].id, show: 'all', rarity: 'all' });
  if (tab) prefs.tab = tab;
  if (deckId) prefs.deck = deckId;
  const savePrefs = () => storage.set('metadeck.collection', prefs);
  const body = h('div', { class: 'col-body' });
  const tabs = h('nav', { class: 'col-tabs', role: 'tablist' });

  const render = () => {
    savePrefs();
    const p = profile();
    const packs = Object.values(p.packs).reduce((s, n) => s + n, 0);
    tabs.replaceChildren(...[['cards', 'Cards'], ['packs', `Packs${packs ? ` (${packs})` : ''}`], ['cosmetics', 'Cosmetics']].map(([id, label]) =>
      h('button', { class: `col-tab${prefs.tab === id ? ' selected' : ''}`, role: 'tab', 'aria-selected': String(prefs.tab === id), onclick: () => { prefs.tab = id; render(); } }, label)));
    body.replaceChildren(prefs.tab === 'packs' ? packsTab() : prefs.tab === 'cosmetics' ? cosmeticsTab() : cardsTab());
  };

  // ---------- cards
  function cardsTab() {
    const p = profile();
    const deck = DECKS.find(d => d.id === prefs.deck);
    // The genre's Leader card is shown with its pool, locked until its Leader deck is bought.
    const all = [...deck.cards, ...[leaderCard(deck.id)].filter(Boolean)].map(c => CARDS[c.cardId]);
    const have = all.filter(d => ownedTotal(p, d.cardId) > 0).length;
    const complete = all.filter(d => ownedTotal(p, d.cardId) >= MAX_COPIES).length;
    const shown = all
      .filter(d => prefs.rarity === 'all' || rarityOf(d.cardId) === prefs.rarity)
      .filter(d => prefs.show === 'all' || (prefs.show === 'owned') === (ownedTotal(p, d.cardId) > 0))
      .sort(byCost);
    const chip = (key, value, label, color) => h('button', {
      class: `chip${prefs[key] === value ? ' selected' : ''}`, style: { '--deck': color ?? deck.color },
      onclick: () => { prefs[key] = value; render(); },
    }, label);
    return h('div', { style: { '--deck': deck.color } },
      h('nav', { class: 'chips', 'aria-label': 'Archetypes' }, DECKS.map(d => h('button', {
        class: `chip${d.id === deck.id ? ' selected' : ''}`, style: { '--deck': d.color }, onclick: () => { prefs.deck = d.id; render(); },
      }, deckEmblem(d, 'chip-emblem'), d.name))),
      h('div', { class: 'col-filters' },
        h('div', { class: 'col-progress' },
          h('b', null, `${have} / ${all.length}`), ' cards owned · ', h('b', null, complete), ' complete',
          h('div', { class: 'meter' }, h('i', { style: { '--pct': `${(have / all.length) * 100}%` } }))),
        h('div', { class: 'chips filter-chips' }, chip('show', 'all', 'All'), chip('show', 'owned', 'Owned'), chip('show', 'missing', 'Missing')),
        h('div', { class: 'chips filter-chips' }, chip('rarity', 'all', 'Any rarity'),
          RARITY_ORDER.map(r => chip('rarity', r, RARITY[r].name, rarityColor(r))))),
      h('p', { class: 'muted gallery-hint' }, 'Click a card to craft it, upgrade it to premium or disenchant spare copies. Your core set copies are always kept.'),
      shown.length ? h('div', { class: 'card-grid col-grid' }, shown.map((def, i) => colTile(def, i))) : h('p', { class: 'muted' }, 'No cards match.'));
  }

  function colTile(def, i) {
    const p = profile();
    const c = owned(p, def.cardId);
    const n = c.n + c.p + c.h;
    return h('div', {
      class: `col-tile rise${n ? '' : ' unowned'}`, style: { '--i': Math.min(i, 24) }, role: 'button', tabindex: '0',
      onclick: () => craftDialog(def), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); craftDialog(def); } },
    },
      renderCard(def, { premium: p.cosmetics.premiumArt && bestFinish(p, def.cardId) }),
      h('div', { class: 'col-count' },
        Array.from({ length: def.leader ? 1 : MAX_COPIES }, (_, k) => h('span', { class: `pip${k < c.h ? ' holo' : k < c.h + c.p ? ' premium' : k < n ? ' on' : ''}` })),
        n ? null : def.leader ? h('span', { class: 'col-craft' }, uiIcon('lock', 'Locked'), ' Leader deck')
          : h('span', { class: 'col-craft' }, currency('dust'), ` ${craftCost(def.cardId)}`)));
  }

  function craftDialog(def) {
    const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); render(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    const panel = h('div', { class: 'craft-panel' });
    const overlay = h('div', { class: 'zoom craft-zoom', role: 'dialog', 'aria-label': def.displayName, onclick: e => { if (e.target === overlay) close(); } },
      h('div', { class: 'zoom-inner craft-inner' }, panel));
    const paint = (flash = null) => {
      const p = profile();
      const c = owned(p, def.cardId);
      const rarity = rarityOf(def.cardId);
      const spare = spareCopies(p, def.cardId);
      const full = c.n + c.p + c.h >= MAX_COPIES;
      const run = (op, args, msg) => async e => {
        e.currentTarget.disabled = true;
        const res = await act(op, { id: def.cardId, ...args });
        if (!res.ok) { paint(); return toast(res.reason, 'bad'); }
        toast(msg(res));
        paint(true);
      };
      const btn = (label, cost, enabled, onclick, cls = 'primary') =>
        h('button', { class: `btn ${cls}`, disabled: enabled ? null : true, onclick }, label, cost ? h('span', { class: 'btn-cost' }, cost) : null);
      const cardEl = renderCard(def, { classes: 'large', large: true, premium: p.cosmetics.premiumArt && bestFinish(p, def.cardId) });
      const kinds = [c.n && `${c.n} normal`, c.p && `${c.p} premium`, c.h && `${c.h} hologram`].filter(Boolean);
      panel.replaceChildren(
        h('div', { class: 'craft-card' }, cardEl),
        h('div', { class: 'craft-side' },
          h('div', { class: 'craft-rarity', style: { '--glow': rarityColor(rarity) } }, RARITY[rarity].name, CORE_COPIES[def.cardId] ? ' · Core set' : ''),
          h('h2', null, def.displayName),
          flavorLine(def),
          h('p', { class: 'muted' }, `You own ${kinds.length ? kinds.join(', ').replace(/, ([^,]*)$/, ' and $1') : 0} ${c.n + c.p + c.h === 1 ? 'copy' : 'copies'} (max ${def.leader ? 1 : MAX_COPIES} in a deck).`),
          h('p', { class: 'craft-dust' }, currency('dust'), ' ', h('b', null, p.dust.toLocaleString()), ' Dust'),
          // A Leader card can't be crafted or disenchanted: it comes only with its Leader deck.
          def.leader ? h('p', { class: 'muted' }, `${def.displayName} only comes with ${leaderDeck(def.deckId).name}, the ${CARDS[def.cardId].archetypes[0]} Leader deck: reach level ${LEADER_LEVEL} with ${CARDS[def.cardId].archetypes[0]}, then unlock it for ${LEADER_DUST.toLocaleString()} Dust in the deck list. One copy per deck.`) : null,
          def.leader ? h('div', { class: 'craft-actions' },
            c.n || c.p ? btn('Upgrade to premium', [currency('dust'), ` ${upgradeCost(def.cardId)}`], c.n > 0 && p.dust >= upgradeCost(def.cardId),
              run('upgrade', {}, () => `${def.displayName} is now premium`), 'ghost') : null,
            c.p ? btn('Upgrade to hologram', [currency('dust'), ` ${upgradeCost(def.cardId, true)}`], p.dust >= upgradeCost(def.cardId, true),
              run('upgrade', { holo: true }, () => `${def.displayName} is now a hologram`), 'holo-btn') : null) :
          h('div', { class: 'craft-actions' },
            btn('Craft', [currency('dust'), ` ${craftCost(def.cardId)}`], !full && p.dust >= craftCost(def.cardId),
              run('craft', {}, r => `Crafted ${def.displayName} (−${r.cost} Dust)`)),
            btn('Craft premium', [currency('dust'), ` ${craftCost(def.cardId, true)}`], !full && p.dust >= craftCost(def.cardId, true),
              run('craft', { premium: true }, () => `Crafted premium ${def.displayName}`), 'primary online'),
            btn('Upgrade to premium', [currency('dust'), ` ${upgradeCost(def.cardId)}`], c.n > 0 && p.dust >= upgradeCost(def.cardId),
              run('upgrade', {}, () => `${def.displayName} is now premium`), 'ghost'),
            btn('Upgrade to hologram', [currency('dust'), ` ${upgradeCost(def.cardId, true)}`], c.p > 0 && p.dust >= upgradeCost(def.cardId, true),
              run('upgrade', { holo: true }, () => `${def.displayName} is now a hologram`), 'holo-btn'),
            btn('Disenchant', `+${dustValue(def.cardId)}`, spare > 0 && c.n > 0,
              run('disenchant', {}, r => `+${r.value} Dust`), 'danger'),
            c.p ? btn('Disenchant premium', `+${dustValue(def.cardId, true)}`, spare > 0,
              run('disenchant', { premium: true }, r => `+${r.value} Dust`), 'danger') : null,
            c.h ? btn('Disenchant hologram', `+${dustValue(def.cardId, false, true)}`, spare > 0,
              run('disenchant', { holo: true }, r => `+${r.value} Dust`), 'danger') : null),
          spare || def.leader ? null : h('p', { class: 'muted small' }, 'Core set copies can’t be disenchanted, so your free starter deck always works.'),
          glossaryList(glossaryFor(def))),
        h('button', { class: 'btn ghost small craft-close', onclick: close }, 'Close'));
      if (flash && motionOK()) requestAnimationFrame(() => sparkle(rectOf(cardEl), rarityColor(rarity), 22));
    };
    paint();
    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
  }

  // ---------- packs
  function packsTab() {
    const p = profile();
    const kinds = Object.keys(p.packs);
    if (!kinds.length) {
      return h('div', { class: 'col-empty rise' },
        h('p', null, 'No unopened packs. You earn them by levelling up an archetype and on the season track, or buy them with Gold in the shop.'),
        nav.shop ? h('button', { class: 'btn primary', onclick: nav.shop }, 'Go to the shop') : null);
    }
    return h('div', { class: 'pack-shelf' }, kinds.map((kind, i) => h('div', { class: 'shelf-pack rise', style: { '--i': i } },
      h('button', { class: 'pack-button', onclick: () => openPacks(kind, render), 'aria-label': `Open ${packName(kind)}` }, packArt(kind, 'idle')),
      h('div', { class: 'shelf-label' }, `${packName(kind)} × ${p.packs[kind]}`),
      h('button', { class: 'btn primary small', onclick: () => openPacks(kind, render) }, 'Open'))));
  }

  // ---------- cosmetics
  // `prefs.look` is whose look is being dressed: 'all' (the defaults) or one archetype, which can have
  // its own back, arena and frame (anything it doesn't pick uses the default).
  function cosmeticsTab() {
    const p = profile();
    const scope = prefs.look && prefs.look !== 'all' ? DECKS.find(d => d.id === prefs.look) : null;
    const own = scope ? p.cosmetics.perDeck?.[scope.id] ?? {} : {};
    const scopeChip = (id, label, color, emblem) => h('button', {
      class: `chip${(prefs.look ?? 'all') === id ? ' selected' : ''}${id !== 'all' && p.cosmetics.perDeck?.[id] ? ' has-look' : ''}`, style: { '--deck': color },
      title: id !== 'all' && p.cosmetics.perDeck?.[id] ? 'Has its own picks' : null,
      onclick: () => { prefs.look = id; render(); },
    }, emblem, label);
    const section = (kind, title) => {
      // A deck's own themed items first when dressing that deck.
      const items = COSMETICS.filter(c => c.kind === kind).sort((a, b) => (scope ? (b.deck === scope.id) - (a.deck === scope.id) : 0));
      const status = scope ? h('div', { class: 'look-status' },
        own[kind]
          ? [h('span', null, `${scope.name} uses `, h('b', null, cosmetic(own[kind]).name)),
            h('button', { class: 'btn ghost small', onclick: async () => { await act('unequip', { kind, deck: scope.id }); render(); } }, 'Use my default')]
          : h('span', { class: 'muted' }, `${scope.name} uses your default: `, h('b', null, cosmetic(p.cosmetics[kind]).name))) : null;
      return h('section', null, h('h2', null, title), status, h('div', { class: 'cos-grid' }, items.map((c, i) => cosmeticTile(c, i, scope))));
    };
    return h('div', null,
      h('label', { class: 'toggle cos-toggle' },
        h('input', { type: 'checkbox', checked: p.cosmetics.premiumArt || null, onchange: e => act('premiumArt', { on: e.target.checked }) }),
        ' Show premium and hologram versions of cards I own'),
      h('section', { class: 'look-scope' },
        h('h2', null, 'Equip for'),
        h('div', { class: 'chips' },
          scopeChip('all', 'All decks (default)', '#ffc53d', h('span', { class: 'chip-emblem', 'aria-hidden': 'true' }, '✦')),
          DECKS.map(d => scopeChip(d.id, d.name, d.color, deckEmblem(d, 'chip-emblem')))),
        h('p', { class: 'muted' }, scope
          ? `What you play with as ${scope.name}. Anything you don’t pick here uses your default.`
          : 'Your default look, used by every deck that doesn’t have its own pick. Choose a deck above to give it its own.')),
      section('back', 'Card backs'),
      section('arena', 'Arenas'),
      section('frame', 'Card frames'));
  }

  function cosmeticTile(c, i, scope = null) {
    const p = profile();
    const have = ownsCosmetic(p, c.id);
    const on = scope ? p.cosmetics.perDeck?.[scope.id]?.[c.kind] === c.id : p.cosmetics[c.kind] === c.id;
    const themed = c.deck ? DECKS.find(d => d.id === c.deck) : null;
    const how = c.default ? 'Default' : c.founder ? 'Meta Founders only' : c.gems ? [currency('gems'), ` ${c.gems} in the shop`] : `Season tier ${c.season.tier} (${c.season.track === 'premium' ? 'premium' : 'free'} track)`;
    return h('div', { class: `cos-tile rise${on ? ' equipped' : ''}${have ? '' : ' locked'}`, style: { '--i': i } },
      cosmeticPreview(c),
      h('div', { class: 'cos-name' }, c.name, themed ? h('span', { class: 'cos-deck', style: { '--deck': themed.color } }, themed.name) : null),
      h('div', { class: 'cos-blurb muted' }, c.blurb),
      have
        ? h('button', {
          class: `btn small ${on ? 'ghost' : 'primary'}`, disabled: on || null,
          onclick: async () => { await act('equip', scope ? { id: c.id, deck: scope.id } : { id: c.id }); render(); },
        }, on ? (scope ? `Equipped for ${scope.name}` : 'Equipped') : (scope ? `Equip for ${scope.name}` : 'Equip'))
        : h('span', { class: 'cos-how' }, uiIcon('lock', 'Locked'), ' ', how));
  }

  root.replaceChildren(h('main', { class: 'collection' },
    h('header', { class: 'page-head' },
      h('button', { class: 'btn ghost small', onclick: onBack }, '← Menu'),
      h('h1', null, 'Collection'),
      walletBar({ nav: { shop: nav.shop, season: nav.season, account: nav.account } })),
    tabs, body));
  render();
}

// A small live preview of a cosmetic: a card back, a card in the frame, or a slice of the arena.
export function cosmeticPreview(c) {
  if (c.kind === 'frame') {
    const sample = CARDS.PLA_M08_AirborneAce; // a blue deck, so the gold frame stands out against the standard one
    return h('div', { class: 'cos-preview frame' }, renderCard(sample, { classes: c.id === 'frame:standard' ? '' : `frame-${c.id.split(':')[1]}` }));
  }
  return c.kind === 'back'
    ? h('div', { class: 'cos-preview back' }, renderCardBack('', c.id))
    : h('div', { class: 'cos-preview arena-swatch', 'data-arena': c.id.split(':')[1] }, arenaFx(c.id.split(':')[1]), h('div', { class: 'swatch-mat' }));
}
