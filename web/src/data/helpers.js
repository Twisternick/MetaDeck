// Compact constructors for card data. The objects they build follow the original Unity JSON schema
// (cardId, displayName, type, cost, baseAttack, baseHealth, speedWindow, keywords, effects) with a few
// additions: effect.trigger, effect.token, effect.attack/health, effect.nitroCost and card.isNew.

export const M = (cardId, displayName, cost, baseAttack, baseHealth, keywords = [], effects = [], extra = {}) => ({
  cardId, displayName, type: 'Monster', cost, baseAttack, baseHealth,
  speedWindow: 'None', keywords, effects, ...extra,
});

export const S = (cardId, displayName, cost, effects, extra = {}) => ({
  cardId, displayName, type: 'Spell', cost, baseAttack: 0, baseHealth: 0,
  speedWindow: 'None', keywords: [], effects, ...extra,
});

// Effect: fx('DealDamage', 2, 'EnemyMonster', { cond: 'CardsPlayed1', trigger: 'death' })
export const fx = (effectType, amount = 0, targeting = 'None', opts = {}) => ({ effectType, amount, targeting, ...opts });

export const QUICK = { speedWindow: 'Quick' };
export const NEW = { isNew: true };
export const QUICK_NEW = { speedWindow: 'Quick', isNew: true };
// New cards that pin their own rarity (data/economy.js), so adding them shifts no other card's.
export const EPIC = { isNew: true, rarity: 'epic' };
export const RARE = { isNew: true, rarity: 'rare' };
export const QUICK_RARE = { speedWindow: 'Quick', isNew: true, rarity: 'rare' };
// A genre hero's own card, which only its Leader deck brings (data/leaders.js).
export const LEADER = { isNew: true, rarity: 'legendary', leader: true };
