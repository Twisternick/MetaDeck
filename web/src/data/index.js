import fps from './decks/fps.js';
import horror from './decks/horror.js';
import platformer from './decks/platformer.js';
import rpg from './decks/rpg.js';
import racing from './decks/racing.js';
import fighting from './decks/fighting.js';
import sports from './decks/sports.js';
import strategy from './decks/strategy.js';
import cityBuilder from './decks/citybuilder.js';
import cardGame from './decks/cardgame.js';
import { TOKENS } from './tokens.js';
import { STARTERS } from './starters.js';
import { LEADERS, LEADER_CARDS, CREATED_CARDS } from './leaders.js';
export { STYLES } from './starters.js';

export const DECKS = [fps, horror, platformer, rpg, racing, fighting, sports, strategy, cityBuilder, cardGame];

// Every card (deck cards + tokens) by id, with `archetypes` filled in from the deck it belongs to.
export const CARDS = {};
for (const deck of DECKS) {
  for (const card of deck.cards) CARDS[card.cardId] = { ...card, archetypes: [deck.name], deckId: deck.id };
}
for (const t of TOKENS) CARDS[t.cardId] = { ...t, archetypes: ['Token'], deckId: null };
// Leader cards belong to their genre but sit outside its pool (deck.cards), so packs never hold them.
for (const deck of DECKS) {
  const card = LEADER_CARDS[deck.id];
  if (card) CARDS[card.cardId] = { ...card, archetypes: [deck.name], deckId: deck.id };
}
// So do created cards (OP Card), which only a Leader makes mid-match: nobody owns one or puts one in a deck.
for (const card of CREATED_CARDS) CARDS[card.cardId] = { ...card, archetypes: [getDeckName(card.deck)], deckId: card.deck };
function getDeckName(id) { return DECKS.find(d => d.id === id).name; }
export const leaderCard = archetypeId => LEADER_CARDS[archetypeId];
export const isLeaderCard = id => !!CARDS[id]?.leader;
export const isCreatedCard = id => !!CARDS[id]?.created;
export const createdCards = archetypeId => CREATED_CARDS.filter(c => c.deck === archetypeId);

export const getDeck = id => DECKS.find(d => d.id === id);

// The archetype's pool: every card in it, once (40 each; Card Game has 41, with OP Card).
export const deckList = id => getDeck(id).cards.map(c => c.cardId);

// Deck building rules: a deck is DECK_SIZE cards from one archetype's pool, at most MAX_COPIES of each.
export const DECK_SIZE = 40;
export const MAX_COPIES = 2;

export const countCards = cards => cards.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map());

// Problems with a deck list, as player-facing strings. Empty means it's legal.
export function deckErrors(archetypeId, cards) {
  const deck = getDeck(archetypeId);
  if (!deck) return [`Unknown archetype ${archetypeId}.`];
  const errors = [];
  if (cards.length !== DECK_SIZE) errors.push(`A deck needs exactly ${DECK_SIZE} cards (this one has ${cards.length}).`);
  for (const [id, n] of countCards(cards)) {
    if (CARDS[id]?.deckId !== archetypeId) errors.push(`${CARDS[id]?.displayName ?? id} isn't a ${deck.name} card.`);
    else if (CARDS[id].created) errors.push(`${CARDS[id].displayName} can't go in a deck: only a Leader can make one.`);
    else if (CARDS[id].leader && n > 1) errors.push(`${CARDS[id].displayName} is a Leader: one copy only.`);
    else if (n > MAX_COPIES) errors.push(`${CARDS[id].displayName}: at most ${MAX_COPIES} copies.`);
  }
  return errors;
}

const byCode = (archetypeId, code) => {
  const card = getDeck(archetypeId).cards.find(c => c.cardId.split('_')[1] === code);
  if (!card) throw new Error(`Starter refers to unknown card ${archetypeId} ${code}`);
  return card.cardId;
};

// Starter decks as { key, archetype, name, blurb, cards }. The key ('RPG:starter:0') is stable for prefs.
export const starterDecks = archetypeId => (STARTERS[archetypeId] ?? []).map((s, i) => {
  const cards = [...s.two, ...s.two, ...s.one].map(code => byCode(archetypeId, code));
  return { key: `${archetypeId}:starter:${i}`, archetype: archetypeId, name: s.name, style: s.style, blurb: s.blurb, cards, starter: true };
});

// The archetype's Leader deck (data/leaders.js), shaped like a starter, with leader: true.
export const leaderDeck = archetypeId => {
  const l = LEADERS[archetypeId];
  if (!l) return null;
  const cards = [LEADER_CARDS[archetypeId].cardId, ...[...l.two, ...l.two, ...l.one].map(code => byCode(archetypeId, code))];
  return { key: `${archetypeId}:leader`, archetype: archetypeId, name: l.name, style: l.style, blurb: l.blurb, cards, leader: true };
};

// The play style a deck list is built for, which the AI plays it by (engine/ai.js): a starter's own style,
// or for any other list a guess: Solitaire if it runs two copies of an objective starter, otherwise from its curve (low
// is Aggro, high is Control, the rest Midrange).
const listKey = cards => [...cards].sort().join();
let starterStyles = null; // list key -> style, built on first use
export function deckStyle(archetypeId, cards) {
  starterStyles ??= new Map(DECKS.flatMap(d => [...starterDecks(d.id), leaderDeck(d.id)].filter(Boolean)
    .map(s => [`${d.id}|${listKey(s.cards)}`, s.style])));
  const known = starterStyles.get(`${archetypeId}|${listKey(cards)}`);
  if (known) return known;
  const startsObjective = id => CARDS[id]?.effects.some(e => e.effectType === 'StartObjective');
  if ([...countCards(cards)].some(([id, n]) => n >= 2 && startsObjective(id))) return 'Solitaire';
  const avg = cards.reduce((t, id) => t + (CARDS[id]?.cost ?? 0), 0) / Math.max(1, cards.length);
  return avg <= 2.6 ? 'Aggro' : avg >= 3.4 ? 'Control' : 'Midrange';
}
