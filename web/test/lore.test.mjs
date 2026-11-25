import test from 'node:test';
import assert from 'node:assert/strict';
import { DECKS, CARDS } from '../src/data/index.js';
import { WORLD, HEROES, FLAVOR, flavorOf } from '../src/data/lore.js';

test('every card and token has a flavor line, and every line belongs to a card', () => {
  for (const id of Object.keys(CARDS)) assert.ok(FLAVOR[id], `${id} has no flavor`);
  for (const id of Object.keys(FLAVOR)) assert.ok(CARDS[id], `flavor for unknown card ${id}`);
});

test('every deck has a hero whose ties point at other decks', () => {
  const ids = new Set(DECKS.map(d => d.id));
  for (const deck of DECKS) {
    const hero = HEROES[deck.id];
    assert.ok(hero?.name && hero.bio.length && hero.quote, `${deck.id} has no hero`);
    for (const t of hero.ties) assert.ok(ids.has(t.deck) && t.deck !== deck.id, `${deck.id} ties to ${t.deck}`);
  }
});

test('every chapter of the story has a title, a contents line and 5 to 8 paragraphs', () => {
  for (const c of WORLD.chapters) {
    assert.ok(c.title && c.teaser, `chapter ${c.title} needs a title and a teaser`);
    assert.ok(c.text.length >= 5 && c.text.length <= 8, `${c.title} has ${c.text.length} paragraphs`);
  }
});

// New genres join the Meta over time, so the story never says how many realms there are. Small counts for
// distances ("three realms away") are fine; a count of four or more reads as the size of the whole Meta.
test('the story never fixes how many realms or worlds there are', () => {
  const texts = [
    WORLD.intro,
    ...WORLD.chapters.flatMap(c => [c.title, c.teaser, ...c.text]),
    ...Object.values(HEROES).flatMap(h => [...h.bio, ...h.ties.map(t => t.text)]),
    ...Object.values(FLAVOR),
  ];
  const count = /\b([4-9]|\d{2,}|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen)\s+(\w+\s+)?(realms|worlds|genres)\b/i;
  for (const t of texts) assert.doesNotMatch(t, count, `fixed count in: ${t.slice(0, 80)}`);
});

test('flavorOf splits a quote from its speaker', () => {
  assert.deepEqual(flavorOf('RPG_M24_PartyLeader'), { text: 'Everyone in. No one left behind.', by: 'Sir Aldren Vale' });
  assert.equal(flavorOf('RPG_M19_NoviceCleric').by, null);
  assert.equal(flavorOf('nope'), null);
});
