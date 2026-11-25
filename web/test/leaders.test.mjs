import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyAction, giveCard, placeMonster, effectiveCost } from '../src/engine/game.js';
import { chooseMulligan } from '../src/engine/ai.js';
import { DECKS, CARDS, leaderDeck, leaderCard, deckErrors, deckStyle, starterDecks, countCards } from '../src/data/index.js';
import { LEADERS } from '../src/data/leaders.js';
import { rulesText } from '../src/engine/text.js';
import {
  newProfile, runOp, recordMatch, levelRewards, rewardLabel, ownsLeader, leaderUnlocked, LEADER_LEVEL, LEADER_DUST,
  ARCH_LEVEL_XP, craft, disenchant, openPack, rarityOf, missingCards, CORE_COPIES, craftCost, spareCopies, normalizeProfile,
} from '../src/data/economy.js';
import { nextRandom } from '../src/engine/rng.js';

const ok = res => assert.ok(res.ok, res.reason);
const at = () => new Date('2026-11-25T12:00:00');
const levelTo = (p, deckId, level) => { p.arch[deckId] = { xp: (level - 1) * ARCH_LEVEL_XP, games: 0, wins: 0 }; };

test('every genre has a legal 40-card Leader deck with one copy of its own Legendary Leader card', () => {
  for (const d of DECKS) {
    const deck = leaderDeck(d.id);
    const card = leaderCard(d.id);
    assert.ok(deck && card, d.id);
    assert.equal(deck.cards.length, 40, d.id);
    assert.deepEqual(deckErrors(d.id, deck.cards), [], d.id);
    assert.equal(countCards(deck.cards).get(card.cardId), 1, `${d.id} runs its Leader once`);
    assert.ok(card.keywords.includes('Leader'), card.cardId);
    assert.equal(rarityOf(card.cardId), 'legendary', card.cardId);
    assert.equal(CARDS[card.cardId].deckId, d.id);
    assert.ok(!d.cards.some(c => c.cardId === card.cardId), `${card.cardId} stays out of the pack pool`);
    assert.ok(!rulesText(card).includes('['), `${card.cardId}: ${rulesText(card)}`);
    assert.equal(deckStyle(d.id, deck.cards), LEADERS[d.id].style, `${deck.name} plays as its style`);
  }
});

test('the OP Card only exists when Vesper makes it: no pool, deck, pack, craft or collection holds one', () => {
  const op = 'CCG_M26_OPCard';
  assert.ok(CARDS[op].created);
  assert.ok(!DECKS.some(d => d.cards.some(c => c.cardId === op)), 'not in any pool');
  assert.ok(!DECKS.some(d => [...starterDecks(d.id), leaderDeck(d.id)].some(s => s.cards.includes(op))), 'not in any list');
  const list = [...leaderDeck('CardGame').cards];
  list[list.length - 1] = op;
  assert.ok(deckErrors('CardGame', list).some(e => /only a Leader can make one/.test(e)));
  const p = newProfile(at());
  p.dust = 1e6;
  assert.equal(craft(p, op).ok, false);

  // Anyone who already owned copies gets their full crafting price back in Dust, once.
  const old = newProfile(at());
  old.cards[op] = { n: 1, p: 1, h: 0 };
  const dust = old.dust;
  const fixed = normalizeProfile(JSON.parse(JSON.stringify(old)), at());
  assert.equal(fixed.cards[op], undefined);
  assert.equal(fixed.dust, dust + craftCost(op) + craftCost(op, true));
  assert.equal(normalizeProfile(JSON.parse(JSON.stringify(fixed)), at()).dust, fixed.dust);
});

test('a deck may run only one copy of a Leader', () => {
  const two = [...leaderDeck('RPG').cards];
  two[two.length - 1] = 'RPG_L01_AldrenVale';
  assert.ok(deckErrors('RPG', two).some(e => /one copy only/.test(e)));
});

test('the Leader always starts in the opening hand and survives the mulligan', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const s = createGame({ decks: [leaderDeck('Sports').cards, starterDecks('FPS')[0].cards], deckIds: ['Sports', 'FPS'], seed, firstPlayer: seed % 2, mulligan: true });
    const leader = s.players[0].hand.find(c => c.id === 'SPO_L01_MarcusHale');
    assert.ok(leader, `seed ${seed}`);
    assert.ok(!chooseMulligan(s, 0).includes(leader.uid), 'the AI keeps it');
    assert.equal(applyAction(s, { type: 'mulligan', pid: 0, uids: [leader.uid] }).ok, false, 'it cannot be sent back');
  }
});

test('Kip respawns in hand when he dies; Vesper deals herself a cheap OP Card', () => {
  const filler = Array(30).fill('CCG_M03_MonsterCard');
  const s = createGame({ decks: [filler, filler], seed: 3, firstPlayer: 0 });
  for (const p of s.players) { p.hand = []; p.maxBw = 10; p.bw = 10; }
  const kip = placeMonster(s, 1, 'PLA_L01_KipLightfoot');
  ok(applyAction(s, { type: 'play', uid: giveCard(s, 0, 'CCG_S14_BurnSpell').uid, target: kip.uid }));
  assert.ok(s.players[1].hand.some(c => c.id === 'PLA_L01_KipLightfoot'), 'Kip is back in hand');
  assert.ok(!s.players[1].grave.some(c => c.id === 'PLA_L01_KipLightfoot'));

  ok(applyAction(s, { type: 'play', uid: giveCard(s, 0, 'CCG_L01_VesperAce').uid }));
  const op = s.players[0].hand.find(c => c.id === 'CCG_M26_OPCard');
  assert.ok(op, 'the card up her sleeve');
  assert.equal(effectiveCost(s, op), CARDS.CCG_M26_OPCard.cost - 4);
});

test('the Leader deck unlocks at the top level, costs at least 2.5x any starter, and gives every missing card', () => {
  const dust = cards => [...countCards(cards)].reduce((s, [id, n]) => s + Math.max(0, n - (CORE_COPIES[id] ?? 0)) * craftCost(id), 0);
  const dearest = Math.max(...DECKS.flatMap(d => starterDecks(d.id).map(s => dust(s.cards))));
  assert.ok(LEADER_DUST >= 2.5 * dearest, `${LEADER_DUST} vs ${dearest}`);

  const p = newProfile(at());
  p.dust = LEADER_DUST;
  levelTo(p, 'Horror', LEADER_LEVEL - 1);
  assert.ok(!leaderUnlocked(p, 'Horror'));
  assert.equal(runOp(p, 'buyLeaderDeck', { deck: 'Horror' }, { now: at() }).ok, false, 'not before the top level');
  levelTo(p, 'Horror', LEADER_LEVEL);
  p.dust = LEADER_DUST - 1;
  assert.equal(runOp(p, 'buyLeaderDeck', { deck: 'Horror' }, { now: at() }).ok, false, 'not without the Dust');
  p.dust = LEADER_DUST + 7;
  ok(runOp(p, 'buyLeaderDeck', { deck: 'Horror' }, { now: at() }));
  assert.equal(p.dust, 7);
  assert.ok(ownsLeader(p, 'Horror'));
  assert.deepEqual(missingCards(p, leaderDeck('Horror').cards), []);
  assert.equal(runOp(p, 'buyLeaderDeck', { deck: 'Horror' }, { now: at() }).ok, false, 'only once');
});

test('reaching the top level announces the Leader deck', () => {
  const p = newProfile(at());
  levelTo(p, 'RPG', LEADER_LEVEL - 1);
  p.arch.RPG.xp = (LEADER_LEVEL - 1) * ARCH_LEVEL_XP - 1;
  const out = recordMatch(p, { deckId: 'RPG', won: true }, at(), () => 0.5);
  const top = out.levelUps.find(l => l.level === LEADER_LEVEL);
  assert.ok(top.rewards.some(r => r.type === 'leader' && r.deck === 'RPG'));
  assert.ok(levelRewards('RPG', LEADER_LEVEL).map(rewardLabel).some(l => /Leader deck unlocked/.test(l)));
});

test('Leader cards never come from packs and can’t be crafted or disenchanted', () => {
  const p = newProfile(at());
  p.dust = 1e6;
  assert.equal(craft(p, 'FPS_L01_ColeMercer').ok, false);
  const s = { rng: 9 };
  for (let i = 0; i < 300; i++) for (const c of openPack(p, 'FPS', () => nextRandom(s))) assert.ok(!CARDS[c.id].leader, c.id);
  levelTo(p, 'FPS', LEADER_LEVEL);
  ok(runOp(p, 'buyLeaderDeck', { deck: 'FPS' }, { now: at() }));
  assert.equal(spareCopies(p, 'FPS_L01_ColeMercer'), 0);
  assert.equal(disenchant(p, 'FPS_L01_ColeMercer').ok, false);
});
