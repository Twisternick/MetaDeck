import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAccounts } from '../server/accounts.mjs';
import { missingCards, ownedTotal } from '../src/data/economy.js';
import { starterDecks } from '../src/data/index.js';

test('an assigned deck and its missing cards belong to the recipient alone', async t => {
  const accounts = createAccounts({ founderSlots: 0 });
  t.after(() => accounts.close());
  const owner = await accounts.signUp('DeckOwner', 'test-password', 'owner', 2000);
  const other = await accounts.signUp('OtherPlayer', 'test-password', 'other', 2000);
  const before = accounts.me(owner.token).profile;
  const otherBefore = accounts.me(other.token).profile;
  const archetype = 'CardGame';
  const op = 'CCG_M24_MythicRare';
  const cards = [...starterDecks(archetype)[0].cards.slice(2), op, op];
  const deck = { name: 'Private deck', archetype, cards };

  assert.equal(accounts.grantDeck('DeckOwner', { ...deck, cards: cards.slice(1) }).status, 400);
  assert.deepEqual(accounts.me(owner.token).profile, before);
  assert.equal(accounts.grantDeck('NoAccount', deck).status, 404);

  const assigned = accounts.grantDeck('deckowner', deck);
  assert.equal(assigned.ok, true);
  assert.equal(assigned.copiesAdded, 2);
  assert.equal(accounts.grantDeck('DeckOwner', deck).copiesAdded, 0);

  const profile = accounts.me(owner.token).profile;
  assert.deepEqual(profile.assignedDecks, [assigned.deck]);
  assert.deepEqual(missingCards(profile, cards), []);
  assert.equal(ownedTotal(profile, op), 2);
  assert.equal(profile.dust, before.dust);
  assert.deepEqual(accounts.me(other.token).profile, otherBefore);
  assert.equal(accounts.me(null), null);
});
