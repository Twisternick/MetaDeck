# Balance notes

This is the balance pass that came with the move to the web. It covers every card in all ten decks.

## How it was balanced

1. **Every card now does something.** In the Unity build, many cards relied on keywords or effects that were never implemented (`Silence`, `Combo`, `Counter`, `Slipstream`, `Population`, `Errata`, `Copy`, `District`, `Momentum`, `Clutch`, `XP`, `SwapBoardPositions`, `RevealOpponentHand`, …), so those cards were plain stat sticks or did nothing at all. Every keyword and effect now has a defined rule (see *How to play* in the game, or `src/engine/constants.js`).
2. **The starting point was a stat budget.** A vanilla monster gets roughly `2 × cost + 1` total stats, and 1-drops get +1. Keywords and effects cost stats from that budget.
3. **Then the AI played it out.** `tools/simulate.mjs` plays an AI-vs-AI round robin between all ten decks. Its `--cards` flag reports each card's win rate when played. I also ran ablations: swap a single card for a vanilla 2/3 and measure how far the deck's win rate drops. That finds the cards that are actually carrying a deck. The process took five passes. The biggest problems were Platformer (77% at first, mostly from cheap Powered Up bodies), Fighting's uncapped Combo, and Horror and Strategy (both 36%).

## Result

13,500 AI-vs-AI games (300 per pairing, each deck going first half the time):

```
13500 games in 39.5s · avg length 18.7 turns · draws 0 · first player wins 51%

Deck            Win rate
RPG              54%  ██████████████████████
Sports           51%  ████████████████████
Platformer       51%  ████████████████████
Horror           51%  ████████████████████
Fighting         51%  ████████████████████
CardGame         49%  ████████████████████
Strategy         49%  ████████████████████
CityBuilder      49%  ████████████████████
Racing           49%  ███████████████████
FPS              47%  ███████████████████

Matchups (row deck's win rate vs column deck)
                FPS Horror Platfo    RPG Racing Fighti Sports Strate CityBu CardGa
FPS               ·    45%    54%    36%    51%    57%    46%    43%    45%    47%
Horror          55%      ·    46%    39%    54%    59%    54%    50%    55%    46%
Platformer      46%    54%      ·    54%    54%    46%    55%    46%    58%    47%
RPG             64%    61%    46%      ·    51%    44%    51%    59%    64%    43%
Racing          49%    46%    46%    49%      ·    43%    50%    50%    43%    61%
Fighting        43%    41%    54%    56%    57%      ·    52%    43%    53%    58%
Sports          54%    46%    45%    49%    50%    48%      ·    58%    52%    57%
Strategy        57%    50%    54%    41%    50%    57%    42%      ·    40%    50%
CityBuilder     55%    45%    42%    36%    57%    47%    48%    60%      ·    50%
CardGame        53%    54%    53%    57%    39%    42%    43%    50%    50%      ·
```

All ten decks finish between 47% and 54%, and the player going first wins 51% of games. Re-run it with `npm run simulate`. The AI is a greedy one-ply searcher, so these numbers measure balance *for that AI*. A human who plans combo turns or holds Quick cards on purpose will get more out of some decks (Fighting, Racing) than it does.

## Rule changes

- **Starting hands**: 3 cards going first, 4 going second (the C# default was 3 for both).
- **Quick cards** (hand traps) can respond to an enemy **attack**, paid with Bandwidth you left unspent on your own turn. Each attack gets one response, and the Unity engine's chain-depth/priority loop is simplified away. If the response removes, Stealths, bounces or Suppresses either combatant, the attack fizzles. The old "Quick responses must cost 0–1" cap is gone, since Bandwidth already limits them.
- **First Strike** always strikes first; it is no longer once per round. **Counter** is new: First Strike that only works when defending.
- **Haunt** now deals 2 damage to a random enemy monster when it dies. The old curse ticked for 1 at end of turn.
- **Battle Training** grants 1 XP each time the monster attacks and survives. Any monster can gain XP from card effects and gets another +2/+2 for every 3 XP it earns. The separate `LevelUp` keyword is gone.
- **Combo** gives +1 ATK per other card played this turn, capped at +2.
- **Populate**, **Errata**, **Copy**, **Momentum**, **Clutch**, **Slipstream**, **Inspire** and **Tax** all have defined rules now.
- **Boost N** (Racing): spend N Nitro for a bonus effect. It replaces `SpendNitroForBuff` and the one-off "if Nitro ≥ 2" conditions.
- **Revive** returns your most recently destroyed monster at full stats. The old version picked the first card in the graveyard with −1/−1.
- **Triggers** are new: `Death`, `Turn start`, `Turn end`, `Whenever you draw` and `Whenever another friendly monster dies` (on-play was the only timing before). Most of the new cards use them.

## Card changes

Each archetype is now exactly 30 unique cards, and a deck is the whole archetype. That meant 10 new cards each for Fighting and Racing (which had 20), 5 for the 25-card decks, and 5 new FPS cards replacing 5 redundant ones (FPS already had 30). That's 60 new cards in total, marked 🆕 here and **NEW** in the game's gallery. (The decks have since grown to 40 cards each; see [The 40-card expansion](#the-40-card-expansion).)

### 🎯 FPS

Stealthy openers, Suppression, and Headshot finishers on damaged targets.

| Card | Before | After |
|---|---|---|
| Sidearm Specialist | unchanged |  |
| Recon Rookie | unchanged |  |
| **Recon Drone** 🆕 | — | 1 · 1/1 · Drone, Stealth · Death: Draw a card. |
| Smoke Screen | 1 · Quick · GrantKeywordThisTurn → FriendlyMonster [Stealth] | 1 · Quick · Give a friendly monster Stealth this turn. |
| Suppressing Fire | 3 · Quick · RemoveKeywordThisTurn → EnemyMonster [FirstStrike]; DebuffAttackThisCombat 2 → EnemyMonster | 1 · Quick · Give an enemy monster -2 ATK this turn. |
| Smoke Runner | 1 · 1/3 · Stealth | 2 · 2/3 · Stealth |
| Shotgun Enforcer | unchanged |  |
| Combat Medic | 2 · 2/3 · Buff 1 → FriendlyMonster | 2 · 2/2 · Play: Give another friendly monster +1/+1. |
| Cover Engineer | unchanged |  |
| Drone Spotter | 2 · 2/2 · Drone · RevealOpponentHand 1 | 2 · 1/2 · Drone · Play: Draw a card. |
| Tactical Breacher | 2 · 2/3 · Rush | 2 · 2/2 · Rush |
| Flashbang | 2 · Silence → EnemyMonster | 2 · Deal 1 damage to an enemy monster. Suppress it. |
| Frag Grenade | 2 · DealDamageAllEnemyMonsters 1 | 2 · Deal 1 damage to all enemy monsters. |
| Armor Plates | 2 · Buff 1 → FriendlyMonster | 2 · Give a friendly monster +1/+2. |
| Headshot | 3 · DestroyDamaged → EnemyMonster (if TargetMustBeDamaged) | 2 · Destroy a damaged enemy monster. |
| UAV Scan | 5 · RevealOpponentHand 3 | 2 · All enemy monsters lose Stealth. Draw a card. |
| **Lock On** 🆕 | — | 2 · Deal 1 damage to an enemy monster. Draw a card. |
| Sniper Operative | 3 · 3/3 · First Strike | 3 · 2/2 · First Strike, Headshot |
| Suppression Gunner | 3 · 3/4 · Suppression | 3 · 2/4 · Suppression |
| Respawn Specialist | 3 · 2/4 · Draw 1 | 3 · 2/3 · Play: Draw a card. |
| Demolition Expert | 3 · 4/2 | 3 · 2/2 · Play: Deal 1 damage to all enemy monsters. |
| **Overwatch Sentry** 🆕 | — | 3 · 1/4 · Guard · Turn end: Deal 1 damage to a random enemy monster. |
| Shield-Bearer Unit | unchanged |  |
| **Breach Charger** 🆕 | — | 4 · 3/4 · Play: Deal 2 damage to an enemy monster. |
| Respawn Timer | 6 · ReviveFromGraveyard → CardInYourGraveyard | 4 · Revive your most recently destroyed monster. |
| Killstreak Ace | 5 · 5/4 · Rush | 5 · 4/4 · Rush |
| Drone Commander | 5 · 4/6 · Drone · Draw 1 | 5 · 3/5 · Drone · Play: Summon two 1/1 Drones. |
| Juggernaut Exo-Suit | 6 · 6/7 · Guard | 6 · 5/7 · Guard |
| **Airstrike** 🆕 | — | 6 · Deal 3 damage to all enemy monsters. |
| Titan Operator | 7 · 7/7 | 7 · 7/7 · Suppression |

Retired to make room: Training Bot (1 · 1/1), Elite Operator (4 · 4/4), Heavy Gunner (4 · 4/5), Tactical Reload (1), Killstreak (4).

### 👻 Horror

Fear weakens attackers, Haunt punishes removal, and the dead keep coming back.

| Card | Before | After |
|---|---|---|
| Panicked Civilian | 1 · 1/2 · Fear | 1 · 1/3 · Fear |
| Possessed Vermin | unchanged |  |
| Grave Whisperer | 1 · 1/1 · Haunt | 1 · 1/2 · Haunt |
| **Blood Pact** 🆕 | — | 1 · Destroy a friendly monster. Draw 2 cards. |
| Jump Scare | 1 · Quick · DebuffAttackThisCombat 2 → EnemyMonster | 1 · Quick · Give an enemy monster -3 ATK this turn. |
| Flashlight Beam | 1 · DealDamage 1 → EnemyMonster | 1 · Deal 2 damage to an enemy monster. |
| Blood Trail | 2 · ReturnFromGraveyardToHand → CardInYourGraveyard | 1 · Return the last card in your graveyard to your hand. |
| Infected Host | 2 · 2/2 · Fear | 2 · 2/3 · Fear |
| Lone Survivor | 2 · 2/3 | 2 · 2/2 · Checkpoint |
| Shadow Stalker | 2 · 3/1 | 2 · 3/2 · Stealth |
| Safe Room Keeper | unchanged |  |
| Limited Supplies | 2 · DiscardRandom 1 → EnemyPlayer | 2 · Your opponent discards a random card. |
| Barricade | 2 · Buff 1 → FriendlyMonster | 2 · Give a friendly monster +0/+3 and Guard. |
| Panic | 3 · Quick · Silence → EnemyMonster | 2 · Quick · Silence an enemy monster. |
| Cursed Relic | 3 · GrantKeywordThisTurn → FriendlyMonster [Haunt] | 2 · Give a friendly monster +1/+1 and Haunt. |
| Possessed Doll | 3 · 2/3 · Haunt | 3 · 3/4 · Haunt |
| Relentless Pursuer | 3 · 3/4 | 3 · 3/3 · Fear, Checkpoint |
| Cult Devourer | 3 · 4/2 · Devour | 3 · 3/3 · Devour |
| **Bone Collector** 🆕 | — | 3 · 2/3 · Whenever another friendly monster dies, gain +1/+1. |
| Emergency Heal | 4 · Heal 4 → FriendlyPlayer | 2 · Restore 6 HP to you. |
| Grave Call | 5 · ReviveFromGraveyard → CardInYourGraveyard | 3 · Revive your most recently destroyed monster. |
| Last Bullet Guard | 4 · 2/6 · Guard | 4 · 3/6 · Guard |
| Nightmare Manifest | 4 · 4/4 · Fear | 4 · 5/5 · Fear |
| **Crypt Horde** 🆕 | — | 4 · 3/3 · Play: Summon two 1/1 Ghouls with Fear. |
| **Lights Out** 🆕 | — | 4 · Deal 1 damage to all enemy monsters. Give your monsters Fear. |
| Eldritch Abomination | 5 · 6/6 · Devour | 5 · 5/5 · Devour |
| Haunted Titan | 5 · 5/7 · Haunt | 5 · 4/6 · Haunt · Death: Summon a 1/1 Ghoul with Fear. |
| Night Falls | 6 · DealDamage 3 → EnemyPlayer; DealDamage 3 → EnemyMonster | 5 · Deal 2 damage to all enemy monsters. Deal 3 damage to the enemy player. |
| **Fog Lurker** 🆕 | — | 6 · 5/6 · Stealth, Haunt |
| Apex Nightmare | 7 · 8/8 · Fear | 7 · 7/8 · Fear, Devour |

### ⭐ Platformer

Hop over Guards with Double Jump and shrug off hits with Power-Ups and Checkpoints.

| Card | Before | After |
|---|---|---|
| Pixel Jumper | unchanged |  |
| Coin Collector | 1 · 2/1 | 1 · 2/1 · Death: Draw a card. |
| Bounce Pad | 1 · Quick · ReturnFromGraveyardToHand → CardInYourGraveyard | 1 · Quick · Return a friendly monster to its owner's hand. |
| Springboard | 3 · BuffAttackThisTurn 3 → FriendlyMonster | 1 · Give a friendly monster +2 ATK this turn. Give it Double Jump this turn. |
| Wall-Kick Specialist | unchanged |  |
| Speedrunner | unchanged |  |
| Hidden Path Scout | 2 · 2/2 · Draw 1 | 2 · 2/1 · Play: Draw a card. |
| Power-Up Carrier | 2 · 2/3 · Powered Up | 2 · 2/1 · Powered Up |
| Checkpoint Guardian | 2 · 1/4 · Guard | 2 · 1/3 · Guard, Checkpoint |
| **Treasure Chest** 🆕 | — | 2 · 0/3 · Guard · Death: Draw a card. |
| Double Jump | 1 · Quick · GrantKeywordThisTurn → FriendlyMonster [DoubleJump] | 2 · Give a friendly monster +1/+1 and Double Jump. |
| Checkpoint | 2 · GrantKeywordThisTurn → FriendlyMonster [Checkpoint] | 2 · Give a friendly monster Checkpoint. |
| Invincibility Star | 4 · Quick · PreventCombatDamageThisCombat → FriendlyMonster | 2 · Quick · Give a friendly monster Powered Up. |
| Airborne Ace | unchanged |  |
| Boss Door Sentinel | 3 · 3/4 · Guard | 3 · 2/5 · Guard |
| Springboard Trickster | 3 · 4/2 | 3 · 4/2 · Rush |
| **Extra Life Sprite** 🆕 | — | 3 · 2/1 · Checkpoint, Powered Up |
| Power-Up Mushroom | 2 · GrantKeywordThisTurn → FriendlyMonster [PoweredUp]; BuffAttackThisTurn 2 → FriendlyMonster | 3 · Give a friendly monster +1/+1 and Powered Up. |
| Warp Pipe | 3 · SwapBoardPositions → AnyMonster | 3 · Return a monster to its owner's hand. |
| Secret Area | 2 · Draw 2 | 3 · Draw 2 cards. |
| **Ground Pound** 🆕 | — | 3 · Deal 3 damage to an enemy monster. |
| Invincible Runner | 4 · 4/4 · Powered Up | 4 · 3/3 · Powered Up, Double Jump |
| Warp Pipe Hopper | 4 · 4/5 | 4 · 2/3 · Play: Return an enemy monster to its owner's hand. |
| Secret Stage Beast | 4 · 5/3 | 4 · 5/4 |
| One-Up | 5 · ReviveFromGraveyard → CardInYourGraveyard | 4 · Revive your most recently destroyed monster. |
| Final Level Hero | 5 · 6/6 · Checkpoint | 5 · 5/5 · Checkpoint |
| **Star Power** 🆕 | — | 5 · Give your monsters Powered Up. |
| **Speedrun Legend** 🆕 | — | 6 · 5/5 · Rush, Double Jump |
| Boss Key | 6 · Silence → EnemyMonster; DealDamage 4 → EnemyMonster | 6 · Destroy an enemy monster. |
| Final Boss | 7 · 8/8 · Guard | 7 · 6/7 · Guard, Checkpoint |

### ⚔️ RPG

Heroes earn XP in combat and Level Up; gear and spells make them legends.

| Card | Before | After |
|---|---|---|
| Level 1 Adventurer | unchanged |  |
| Dungeon Rogue | unchanged |  |
| Gain XP | 1 · GrantKeywordThisTurn → FriendlyMonster [XP] | 1 · Give a friendly monster 2 XP. |
| Dungeon Map | 1 · Draw 1 | 1 · Draw a card. |
| Potion Kit | 2 · Quick · Heal 3 → FriendlyMonster | 1 · Quick · Give a friendly monster +0/+2. |
| Party Healer | 2 · 1/3 · Heal 2 → FriendlyPlayer | 2 · 1/3 · Play: Restore 3 HP to you. |
| Shieldbearer | unchanged |  |
| Ranger Tracker | 2 · 2/2 · XP | 2 · 2/3 · Battle Training |
| Arcane Scholar | 2 · 2/2 · Draw 1 | 2 · 2/2 · Play: Give another friendly monster 1 XP. |
| Squire | 2 · 2/3 | 2 · 2/2 · Guard, Battle Training |
| **Mimic Chest** 🆕 | — | 2 · 2/3 · Devour |
| Equip Sword | 2 · Equip · Buff 1 → FriendlyMonster | 2 · Equip a friendly monster with +2/+1. |
| Mana Burst | 3 · GainMaxBandwidthNextTurn 1 → FriendlyPlayer | 2 · Gain an empty Bandwidth crystal. |
| Battle Mage | 3 · 3/3 | 3 · 3/3 · Play: Deal 1 damage to an enemy monster. |
| Questing Knight | unchanged |  |
| Loot Goblin | 3 · 3/2 · Draw 1 | 3 · 2/2 · Death: Draw 2 cards. |
| **Wandering Bard** 🆕 | — | 3 · 2/3 · Inspire |
| Side Quest | 2 · Draw 2 | 3 · Draw 2 cards. |
| Talent Point | 3 · Buff 2 → FriendlyMonster | 3 · Give a friendly monster +2/+2. Give it 1 XP. |
| **Enchant Armor** 🆕 | — | 3 · Equip a friendly monster with +0/+3 and Fortify. |
| Dragon Slayer | 4 · 5/4 · LevelUp | 4 · 4/3 · Battle Training · Play: Gain 1 XP. |
| Guardian Golem | unchanged |  |
| Elite Ranger | 4 · 4/4 · XP | 4 · 4/4 · Battle Training, First Strike |
| Revive Ally | 4 · ReviveFromGraveyard → CardInYourGraveyard | 4 · Revive your most recently destroyed monster. |
| Loot Drop | 5 · Draw 3 | 4 · Draw 3 cards. |
| **Fireball** 🆕 | — | 4 · Deal 5 damage to an enemy. |
| Legendary Hero | 5 · 6/6 · LevelUp | 5 · 5/4 · Battle Training · Play: Gain 2 XP. |
| Final Boss Raid | 6 · DealDamage 6 → EnemyMonster | 5 · Deal 6 damage to an enemy monster. Give your monsters 1 XP. |
| Raid Boss (was Final Boss) | 7 · 8/8 · Guard | 7 · 7/8 · Guard |
| **Ancient Dragon** 🆕 | — | 8 · 7/7 · Play: Deal 2 damage to all enemy monsters. |

### 🏁 Racing

Bank Nitro, then spend it on Boost effects and Slipstream-powered rushers.

| Card | Before | After |
|---|---|---|
| Street Racer | unchanged |  |
| Pit Crew Intern | 1 · 1/3 · Buff 1 → FriendlyMonster | 1 · 1/2 · Play: Give another friendly monster +1/+1. |
| Nitro Boost | 1 · BuffAttackThisTurn 2 → FriendlyMonster | 1 · Give a friendly monster +2 ATK this turn. Gain 1 Nitro. |
| Hard Brake | 1 · Quick · DebuffAttackThisCombat 3 → AnyMonster | 1 · Quick · Give an enemy monster -2 ATK this turn. Gain 1 Nitro. |
| Drift Technician | unchanged |  |
| Nitro Scout | 2 · 2/2 · GainNitro 1 | 2 · 2/2 · Play: Gain 1 Nitro. |
| Drafting Specialist | 2 · 3/2 · Slipstream | 2 · 2/2 · Slipstream, Rush |
| **Rally Navigator** 🆕 | — | 2 · 1/3 · Turn start: Gain 1 Nitro. |
| **Pace Car** 🆕 | — | 2 · 1/3 · Guard · Death: Gain 2 Nitro. |
| Drafting Line | 2 · Draw 1; GainNitroIfAttackedThisTurn 1 | 2 · Draw a card. Gain 1 Nitro. |
| Engine Tune-Up | 2 · Buff 1 → FriendlyMonster | 2 · Give a friendly monster +1/+1. Boost 1: give it another +1/+1. |
| Pit Stop | 3 · HealToFull → FriendlyMonster | 2 · Quick · Fully heal a friendly monster. Give it +0/+2. |
| Sharp Turn | 3 · SwapBoardPositions → AnyMonster; Draw 1 | 2 · Suppress an enemy monster. Draw a card. |
| Turbo Charger | 4 · GrantRushThisTurn → FriendlyMonster; BuffAttackThisTurn 2 → FriendlyMonster | 2 · Give a friendly monster Rush this turn. Give it +2 ATK this turn. |
| **Nitro Injection** 🆕 | — | 2 · Gain 2 Nitro. Draw a card. |
| **Photo Finish** 🆕 | — | 2 · Quick · Deal 2 damage to an enemy monster. Boost 1: deal 2 more damage to it. |
| Slipstream Driver | 3 · 3/3 · Slipstream | 3 · 3/3 · Slipstream · Play: Gain 1 Nitro. |
| Shortcut Saboteur | 3 · 3/4 · Silence → EnemyMonster | 3 · 2/3 · Play: Silence an enemy monster. |
| **Burnout Specialist** 🆕 | — | 3 · 3/2 · Rush, Slipstream |
| **Stunt Driver** 🆕 | — | 3 · 3/3 · Overtake, Slipstream |
| Clean Lap | 4 · DestroyDamaged → EnemyMonster (if TargetMustBeDamaged) | 3 · Destroy a damaged enemy monster. |
| Overtake Champion | 4 · 4/4 · Overtake | 4 · 4/5 · Overtake |
| **Turbo Interceptor** 🆕 | — | 4 · 4/3 · Rush, Overtake |
| **Rival Racer** 🆕 | — | 4 · 4/4 · Play: Suppress an enemy monster. |
| Full Throttle | 5 · BuffAllRacingAttackThisTurn 2 | 4 · Give your monsters +2 ATK this turn. |
| Nitro Veteran | 5 · 5/5 · Nitro · GainNitro 1 | 5 · 4/5 · Slipstream · Play: Gain 2 Nitro. |
| **Rocket Dragster** 🆕 | — | 5 · 6/3 · Rush · Play: Boost 2: gain +2/+2. |
| Podium Finish | 6 · DealDamage 5 → EnemyPlayer (if AttackedThreeTimesThisTurn) | 5 · Deal 4 damage to the enemy player. Boost 2: deal 4 more damage. |
| **Hover Champion** 🆕 | — | 6 · 5/6 · Slipstream, Overtake · Turn end: Gain 1 Nitro. |
| Grand Prix Legend | 7 · 7/7 · Overtake · GainKeywordFirstStrikeIfNitro2 2 | 7 · 6/6 · Rush, Overtake · Play: Boost 2: gain +2/+2. |

### 🥊 Fighting

Chain cheap cards into big Combo turns; Counter fighters punish attackers.

| Card | Before | After |
|---|---|---|
| Arcade Brawler | unchanged |  |
| Hit-Confirm Rookie | 1 · 1/2 · Draw 1 (if CardsPlayedAtLeast1ThisTurn) | 1 · 1/2 · Play: If you've played another card this turn, draw a card. |
| **Dojo Student** 🆕 | — | 1 · 1/2 · Combo |
| Perfect Block | 1 · Quick · PreventCombatDamageThisCombat → FriendlyMonster | 1 · Quick · Give a friendly monster Powered Up. |
| Wake-Up Reversal | 1 · Quick · GrantKeywordThisCombat → FriendlyMonster [Counter] | 1 · Quick · Give a friendly monster +2 ATK this turn. Give it Counter this turn. |
| Chain Combo | 2 · BuffAttackThisTurn 2 → FriendlyMonster | 1 · Give a friendly monster +2 ATK this turn. If you've played another card this turn, draw a card. |
| Training Mode | 2 · Draw 1 | 1 · Draw a card. |
| Frame-Perfect Striker | unchanged |  |
| Counter Specialist | 2 · 1/4 · Counter | 2 · 2/3 · Counter |
| **Footsies Expert** 🆕 | — | 2 · 3/2 · Counter |
| Whiff Punish | 2 · DestroyDamaged → EnemyMonster (if TargetMustBeDamaged) | 2 · Quick · Destroy a damaged enemy monster. |
| Corner Pressure | 3 · BuffAllFightingAttackThisTurn 1 | 2 · Give your monsters +1 ATK this turn. Draw a card. |
| Guard Break | 3 · Silence → EnemyMonster | 2 · Silence an enemy monster. |
| **Burst** 🆕 | — | 2 · Quick · Deal 2 damage to an enemy monster. |
| **Frame Trap** 🆕 | — | 2 · Quick · Give an enemy monster -2 ATK this turn. Suppress it. |
| Combo Extender | 3 · 3/3 · Combo | 3 · 2/4 · Combo |
| Stance Switcher | 3 · 2/4 · GrantKeywordThisTurn → Self [FirstStrike] | 3 · 3/3 · First Strike · Play: If you've played another card this turn, gain +1/+1. |
| **Rushdown Specialist** 🆕 | — | 3 · 3/2 · Rush, Combo |
| **Projectile Zoner** 🆕 | — | 3 · 2/3 · Turn end: Deal 1 damage to a random enemy monster. |
| **Tag Partner** 🆕 | — | 3 · 2/2 · Play: Summon a 2/1 Assist Fighter with Rush. |
| Super Meter Burst | 4 · DealDamage 4 → EnemyMonster (if CardsPlayedAtLeast3ThisTurn) | 3 · Deal 3 damage to an enemy monster. If you've played 2+ other cards this turn, deal 2 more damage to it. |
| Rage Activation | 5 · GrantKeywordAllFightingThisTurn [Combo] | 3 · Give your monsters Combo. Give your monsters +1 ATK this turn. |
| Grapple Technician | 4 · 3/5 · Silence → EnemyMonster | 4 · 3/4 · Counter · Play: Suppress an enemy monster. |
| Air-Juggle Ace | 4 · 4/3 · Combo | 4 · 4/3 · Combo, Rush |
| **Shoto Master** 🆕 | — | 4 · 3/3 · Play: Deal 2 damage to an enemy monster. |
| Sudden Death | 6 · DealDamage 5 → FriendlyPlayer; DealDamage 5 → EnemyPlayer | 4 · Deal 5 damage to you. Deal 5 damage to the enemy player. |
| **Super Art** 🆕 | — | 4 · Deal 5 damage to an enemy monster. If you've played 2+ other cards this turn, draw a card. |
| Super Meter Veteran | 5 · 5/5 · BuffAttackThisTurn 2 → Self (if CardsPlayedAtLeast3ThisTurn) | 5 · 5/5 · Combo · Play: If you've played 2+ other cards this turn, gain Rush this turn. |
| **Grand Master** 🆕 | — | 6 · 5/5 · First Strike, Inspire |
| Final Round Champion | 7 · 7/7 · First Strike · DealDamage 3 → EnemyPlayer (if CardsPlayedAtLeast3ThisTurn) | 7 · 7/7 · First Strike · Play: If you've played 2+ other cards this turn, deal 3 damage to the enemy player. |

### 🏆 Sports

Go wide, keep Momentum rolling, and turn it around in the Clutch.

| Card | Before | After |
|---|---|---|
| Rookie Prospect | unchanged |  |
| Bench Defender | 1 · 1/2 | 1 · 1/3 · Guard |
| Fast Break | 1 · GrantKeywordThisTurn → FriendlyMonster [Rush] | 1 · Give a friendly monster Rush this turn. Give it +1 ATK this turn. |
| Pep Talk | 2 · Draw 1 | 1 · Draw a card. |
| Power Play | 2 · BuffAttackThisTurn 3 → FriendlyMonster | 1 · Give a friendly monster +3 ATK this turn. |
| Timeout | 1 · Quick · DebuffAttackThisCombat 2 → EnemyMonster | 1 · Quick · Suppress an enemy monster. |
| Clutch Moment | 6 · BuffAttackThisTurn 4 → FriendlyMonster | 1 · Draw a card. If your HP is lower than your opponent's, draw a card. |
| Playmaker | 2 · 2/2 · Momentum | 2 · 2/2 · Play: Give another friendly monster +1/+1. |
| Defensive Wall | unchanged |  |
| Star Striker | unchanged |  |
| **Team Mascot** 🆕 | — | 2 · 2/2 · Play: Summon a 1/1 Benchwarmer with Momentum. |
| Defensive Formation | 3 · Buff 1 → FriendlyMonster | 2 · Give your monsters +0/+2. |
| Injury Reserve | 3 · Silence → EnemyMonster | 2 · Silence an enemy monster. |
| Team Synergy | 2 · BuffAllFriendlyMonsters 1 | 2 · Give your monsters +1/+1. |
| Team Captain | 2 · 2/3 | 3 · 2/3 · Inspire |
| Goalkeeper Anchor | 2 · 1/5 · Guard | 3 · 1/6 · Guard |
| Clutch Specialist | 3 · 3/3 · Clutch | 3 · 3/4 · Clutch |
| Power Forward | 3 · 4/3 | 3 · 4/3 · Momentum |
| Veteran Coach | 3 · 2/5 | 3 · 1/4 · Turn end: Give another random friendly monster +1/+1. |
| Comeback Season | 4 · Heal 5 → FriendlyPlayer | 3 · Restore 5 HP to you. If your HP is lower than your opponent's, draw a card. |
| **Halftime Speech** 🆕 | — | 3 · Give your monsters +1 ATK this turn. Draw a card. |
| MVP Contender | 4 · 4/4 · Momentum | 4 · 4/4 · Momentum, Rush |
| Defense Coordinator | unchanged |  |
| Overtime Runner | unchanged |  |
| **Star Quarterback** 🆕 | — | 4 · 3/4 · Play: Give your other monsters +1/+1. |
| Overtime Push | 5 · BuffAllFriendlyMonsters 2 | 4 · Give your monsters +2/+2. |
| MVP Legend | 5 · 6/6 · Clutch | 5 · 5/6 · Clutch, Momentum |
| **Hat-Trick Hero** 🆕 | — | 5 · 5/5 · Momentum · Turn end: If you've attacked 3+ times this turn, draw a card. |
| **Red Card** 🆕 | — | 5 · Destroy an enemy monster. |
| Hall of Famer | 7 · 8/8 · Momentum | 7 · 7/7 · Inspire |

### ♟️ Strategy

Ramp your Bandwidth behind Fortified walls, then let Structures grind the enemy down.

| Card | Before | After |
|---|---|---|
| Scout Unit | 1 · 2/1 | 1 · 2/1 · Stealth |
| Economy Aide | unchanged |  |
| Fog of War | 1 · Quick · RemoveKeywordThisTurn → EnemyMonster [Stealth] | 1 · Quick · Give a friendly monster Stealth this turn. |
| Trade Agreement | 1 · Draw 1 | 1 · Draw a card. |
| Defensive Engineer | 2 · 1/4 · Fortify | 2 · 1/3 · Guard, Fortify |
| Tech Researcher | 2 · 2/2 · Draw 1 | 2 · 1/2 · Play: Draw a card. |
| Expansion Settler | 2 · 2/3 · Generate | 2 · 2/2 · Generate |
| Structure Wall | 3 · 0/7 · Guard, Structure | 2 · 0/6 · Guard, Structure |
| Build Structure | 2 · SummonToken | 2 · Summon a 0/4 Barricade with Guard and Structure. |
| Fortify Position | 2 · Buff 2 → FriendlyMonster | 2 · Give a friendly monster +0/+2 and Fortify. |
| Counter-Intel | 3 · Quick · Silence → EnemyMonster | 2 · Quick · Silence an enemy monster. |
| **Supply Lines** 🆕 | — | 2 · Gain an empty Bandwidth crystal. If you control a Structure, draw a card. |
| Supply Officer | 2 · 2/3 | 3 · 2/3 · Play: Gain an empty Bandwidth crystal. |
| Diplomacy Envoy | 3 · 2/4 | 3 · 2/3 · Play: Suppress an enemy monster. |
| Siege Commander | 3 · 4/3 | 3 · 3/3 · Play: Deal 1 damage to an enemy monster. |
| War Planner | 3 · 3/3 | 3 · 2/3 · Inspire |
| **Command Tent** 🆕 | — | 3 · 0/5 · Structure · Turn end: Give another random friendly monster +1/+1. |
| Forward Base | 4 · 2/8 · Guard, Structure | 3 · 0/6 · Guard, Structure · Turn start: Summon a 2/1 Soldier. |
| **Artillery Battery** 🆕 | — | 3 · 0/5 · Structure · Turn end: Deal 2 damage to a random enemy monster. |
| Research Breakthrough | 2 · Draw 2 | 3 · Draw 2 cards. |
| Mobilize Army | 3 · SummonToken | 3 · Summon two 2/1 Soldiers. |
| Economic Boom | 5 · GainMaxBandwidthNextTurn 2 → FriendlyPlayer | 3 · Gain 2 empty Bandwidth crystals. |
| Grand Tactician | 4 · 4/5 | 4 · 4/4 · Play: Give another friendly monster Fortify. |
| Counter-Intel Chief | 4 · 3/5 | 4 · 3/4 · Play: Silence an enemy monster. |
| Upgrade Tree | 4 · BuffAllFriendlyMonsters 1 | 4 · Give your monsters +1/+1. Draw a card. |
| **Scorched Earth** 🆕 | — | 4 · Deal 2 damage to all enemy monsters. |
| War Council Chair | 5 · 5/7 · Fortify | 5 · 5/6 · Fortify |
| **Siege Tower** 🆕 | — | 5 · 3/5 · Fortify · Play: Deal 2 damage to an enemy monster. |
| Total War Doctrine | 6 · BuffAllFriendlyMonsters 2 | 6 · Summon two 2/1 Soldiers. Give your monsters +2/+2. |
| Total War Engine | 7 · 8/9 · Structure | 7 · 0/9 · Guard, Structure · Turn end: Deal 2 damage to a random enemy monster. Deal 2 damage to the enemy player. |

### 🏙️ City Builder

Populate the board with Citizens, Tax enemy spells, and reward Districts.

| Card | Before | After |
|---|---|---|
| Town Architect | 1 · 1/2 · District | 1 · 1/3 · District |
| Tax Clerk | 1 · 1/1 · Tax | 1 · 1/2 · Tax |
| **Street Vendor** 🆕 | — | 1 · 1/1 · Play: Summon a 1/1 Citizen. |
| Zoning Law | 1 · Quick · Silence → EnemyMonster | 1 · Quick · Suppress an enemy monster. |
| Trade Route | 1 · Draw 1 | 1 · Draw a card. If you control a District, draw a card. |
| Construct District | 2 · SummonToken | 1 · Summon a 0/3 District Block with Guard and District. |
| Utility Engineer | 2 · 2/3 | 2 · 2/2 · Play: If you control a District, draw a card. |
| Housing Planner | 2 · 1/4 · Population | 2 · 2/2 · Populate |
| Trade Merchant | 2 · 2/2 · Draw 1 | 2 · 1/2 · Play: Draw a card. |
| District Inspector | unchanged |  |
| **Commuter** 🆕 | — | 2 · 2/1 · Rush · Death: Summon a 1/1 Citizen. |
| Tax Hike | 2 · DiscardRandom 1 → EnemyPlayer | 2 · Your opponent discards a random card. |
| **Census** 🆕 | — | 2 · Draw a card. Summon a 1/1 Citizen. |
| Public Works | 2 · BuffAllFriendlyMonsters 1 | 2 · Give your monsters +1/+1. |
| Infrastructure Overseer | 3 · 3/4 | 3 · 3/3 · Turn end: If you control a District, give another random friendly monster +1/+1. |
| Public Safety Chief | unchanged |  |
| Festival Organizer | 3 · 3/3 · Population | 3 · 2/2 · Play: Summon two 1/1 Citizens. |
| Zoning Officer | unchanged |  |
| Emergency Services | 3 · Heal 4 → FriendlyPlayer | 3 · Restore 4 HP to you. Summon a 1/1 Citizen. |
| Urban Expansion | 3 · GainMaxBandwidthNextTurn 1 → FriendlyPlayer | 3 · Gain an empty Bandwidth crystal. Summon a 1/1 Citizen. |
| Industrial Boom | 4 · Draw 2 | 3 · Draw 2 cards. |
| **Eminent Domain** 🆕 | — | 3 · Destroy a damaged enemy monster. Summon a 1/1 Citizen. |
| City Wall District | 4 · 0/9 · Guard, District | 4 · 0/8 · Guard, District |
| City Hall Administrator | 4 · 4/5 | 4 · 3/4 · Turn start: Summon a 1/1 Citizen. |
| Metropolis Guardian | 4 · 5/5 · Guard | 4 · 4/5 · Guard |
| Landmark Titan | 5 · 6/8 · District | 5 · 5/6 · District |
| **Mayor** 🆕 | — | 5 · 4/5 · Inspire |
| Golden Age | 5 · BuffAllFriendlyMonsters 2 | 5 · Give your monsters +2/+2. |
| Landmark Construction | 6 · SummonToken | 6 · Summon a 6/8 Landmark with Guard and District. |
| Urban Colossus | 7 · 9/9 · Population | 7 · 6/6 · Play: Summon four 1/1 Citizens. |

### 🃏 Card Game

A card game about card games: draw piles of cards, grow Topdeckers, Errata the rules.

| Card | Before | After |
|---|---|---|
| Draw Card | unchanged |  |
| Token Summon | 1 · 1/1 | 1 · 1/1 · Play: Summon a 1/1 Proxy. |
| Mulligan | 1 · Draw 2 | 1 · Discard a random card. Draw 2 cards. |
| Hand Reveal | 1 · RevealOpponentHand 99 | 1 · Reveal your opponent's hand this turn. Draw a card. |
| Search Card | 2 · Draw 1 | 1 · Draw a card. |
| Monster Card | unchanged |  |
| Wild Card | 2 · 3/2 · Errata | 2 · 2/1 · Errata |
| Reverse Card | unchanged |  |
| Sleeve Guardian | 2 · 1/5 · Guard | 2 · 0/4 · Guard, Powered Up |
| Discard Card | 2 · Quick · DiscardRandom 1 → EnemyPlayer | 2 · Quick · Your opponent discards a random card. |
| Copy Card | 3 · Quick · GrantKeywordThisTurn → FriendlyPlayer [Copy] | 2 · Copy a random card in your hand. |
| Deckbox Mimic | 3 · 3/3 · Copy | 3 · 3/4 · Copy |
| Foil Showcase | unchanged |  |
| Rule Reminder | 3 · 3/4 | 3 · 2/3 · Errata |
| Rare Card | 3 · 4/3 | 3 · 4/2 · Death: Draw a card. |
| **Card Shark** 🆕 | — | 3 · 2/3 · Whenever you draw a card, deal 1 damage to a random enemy monster. |
| **Booster Pack** 🆕 | — | 3 · 1/3 · Guard · Death: Draw 2 cards. |
| Shuffle Deck | 2 · ShuffleGraveyardIntoDeck → FriendlyPlayer | 3 · Shuffle your graveyard into your deck. Draw 2 cards. |
| Errata | 3 · GrantKeywordThisTurn → FriendlyMonster [Errata]; Buff 1 → FriendlyMonster | 3 · Silence a monster. Draw a card. |
| Sideboard Swap | 5 · ReturnFromGraveyardToHand → CardInYourGraveyard; Draw 1 | 3 · Return the last card in your graveyard to your hand. Draw a card. |
| **Proxy Swarm** 🆕 | — | 3 · Summon three 1/1 Proxies. |
| Topdeck | 4 · Draw 2 | 3 · Draw 3 cards. |
| Reprint Beast | 4 · 4/5 | 4 · 4/4 · Copy |
| Combo Piece | 4 · 5/4 · Copy | 4 · 4/4 · Play: Draw a card. |
| Banned Card | 4 · 3/6 · Errata | 4 · 6/6 · Turn start: Discard a random card. |
| **Judge** 🆕 | — | 4 · 3/5 · Guard, Errata |
| Reprint | 6 · ReviveFromGraveyard → CardInYourGraveyard | 4 · Revive your most recently destroyed monster. |
| Sideboard Specialist | 5 · 5/7 | 5 · 4/5 · Play: Draw 2 cards. |
| **Ban Hammer** 🆕 | — | 5 · Destroy an enemy monster. |
| Tournament Winner | 7 · 8/9 · Topdeck | 6 · 6/6 · Topdeck · Play: Draw 2 cards. |

## The 40-card expansion

Every deck grew from 30 to 40 cards: 10 new cards per genre, 100 in total. They are marked **NEW** in the gallery alongside the 60 cards from the first pass. They use only keywords, effects, triggers and conditions the engine already had. No rules changed, and no existing card was touched.

### How they were made

- **Each deck got what it lacked.** FPS got cheap Headshot bodies and a mid-game sweeper; Horror more death value (Plague Rat, Seance Medium, Necromancer); Platformer more Double Jump and Powered Up; RPG more XP sources and gear; Racing more Nitro sinks; Fighting a 0-cost Combo enabler (Jab) and Counter walls; Sports more go-wide and Momentum; Strategy Structures that pressure the enemy hero; City Builder more Districts and District payoffs; Card Game a vanilla joke card (Bulk Common) and late-game Topdeck threats.
- **Costs follow the stat budget** from the first pass (about `2 × cost + 1` total stats, with keywords and effects paid out of that budget).
- **Then the simulator tuned them.** The first run put Card Game at 63%. Its new draw cards were part of the reason. The bigger reason is that a 40-card deck takes far longer to run out, so Card Game's heavy drawing stopped costing it fatigue damage. Three tuning passes followed:
  - **Card Game:** Holo Chase Dragon lost its card draw and went to 6/6, Mythic Rare lost its card draw, Card Collector went to 1/2, Game Store Owner to 2/4, and Burn Spell to 3 Bandwidth.
  - **Platformer:** Mini-Boss went to 4/5 and Time Trial Ace to 4/3.
  - **Sports:** Substitution first returned a friendly monster to your hand. The AI never cast it (1% of games), so it now summons a Benchwarmer and draws a card.
  - **Buffs for the low decks:**
    - Strategy: Trebuchet down to 4 Bandwidth with Guard, Watchtower to 0/5, Spymaster to 2/2, Grand Strategy down to 3, and Fortress Walls draws a card.
    - Fighting: Ultimate Combo down to 4, Combo Breaker to 3/5, Jump-In Specialist to 3/3.
    - Racing: Sponsor Rep to 3/3, Oil Slick down to 1.
    - Horror: Creeping Dread down to 1, Seance Medium to 2/3.
    - City Builder: Revenue Agent to 3/5, Bus Driver to 3/3.

### Result (40-card decks)

13,500 AI-vs-AI games (300 per pairing, each deck going first half the time):

```

13500 games in 47.4s · avg length 19.1 turns · draws 0 · first player wins 52%

Deck            Win rate
Strategy         54%  ██████████████████████
Platformer       54%  █████████████████████
Sports           53%  █████████████████████
CardGame         50%  ████████████████████
FPS              49%  ████████████████████
RPG              49%  ████████████████████
CityBuilder      49%  ███████████████████
Fighting         48%  ███████████████████
Racing           48%  ███████████████████
Horror           47%  ███████████████████

Matchups (row deck's win rate vs column deck)
                FPS Horror Platfo    RPG Racing Fighti Sports Strate CityBu CardGa
FPS               ·    55%    46%    48%    54%    57%    53%    33%    50%    45%
Horror          45%      ·    49%    45%    51%    56%    51%    37%    45%    41%
Platformer      54%    51%      ·    60%    61%    52%    49%    46%    54%    55%
RPG             52%    55%    40%      ·    48%    46%    52%    48%    61%    40%
Racing          46%    49%    39%    52%      ·    51%    42%    46%    47%    57%
Fighting        43%    44%    48%    54%    49%      ·    51%    39%    50%    57%
Sports          47%    49%    51%    48%    58%    49%      ·    54%    55%    63%
Strategy        67%    63%    54%    52%    54%    61%    46%      ·    47%    46%
CityBuilder     50%    55%    46%    39%    53%    50%    45%    53%      ·    47%
CardGame        55%    59%    45%    60%    43%    43%    37%    54%    53%      ·
```

All ten decks finish between 47% and 54%, the same spread as the 30-card decks. The player going first wins 52% of games, and games average 19.1 turns (18.7 before). The new cards' "win rate when played minus deck win rate" ranges from −7% to +11%. The high end is Holo Chase Dragon (a 7-drop, where late-game cards always score high) and Card Collector. On the low end, cheap reactive cards (Creeping Dread, Ultimate Combo, Water Carrier) score low partly because the AI tends to cast them when it is already behind.

### New cards

### 🎯 FPS

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Proximity Mine** | 1 | 0/2 | Guard · Death: Deal 2 damage to a random enemy monster. |
| **Designated Marksman** | 2 | 2/2 | Headshot |
| **Spec Ops Infiltrator** | 3 | 3/2 | Stealth, Headshot |
| **Riot Shield Trooper** | 3 | 2/4 | Guard, Suppression |
| **Loadout Officer** | 4 | 3/4 | Play: Give another friendly monster +2/+1. |
| **Ghost Sniper** | 5 | 4/3 | First Strike, Headshot · Play: Deal 1 damage to an enemy monster. |
| **Gunship Pilot** | 6 | 5/5 | Play: Deal 1 damage to all enemy monsters. |
| **Tactical Reload** | 1 | Spell | Draw a card. If you've attacked this turn, draw a card. |
| **Ricochet** | 3 | Spell | Deal 2 damage to an enemy monster. Deal 1 damage to a random enemy monster. |
| **Drone Strike** | 3 | Spell | Summon two 1/1 Drones. Deal 1 damage to a random enemy monster. |

### 👻 Horror

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Plague Rat** | 1 | 2/1 | Death: Summon a 1/1 Ghoul with Fear. |
| **Banshee** | 3 | 3/2 | Stealth, Haunt |
| **Seance Medium** | 3 | 2/3 | Whenever another friendly monster dies, draw a card. |
| **Asylum Warden** | 4 | 2/6 | Guard, Fear |
| **Reanimated Hulk** | 4 | 4/3 | Fear, Checkpoint |
| **Necromancer** | 5 | 3/4 | Play: Revive your most recently destroyed monster. |
| **Thing in the Walls** | 6 | 6/5 | Stealth, Devour |
| **Creeping Dread** | 1 | Spell | Quick · Give all enemy monsters -2 ATK this turn. |
| **Summoning Circle** | 2 | Spell | Summon three 1/1 Ghouls with Fear. |
| **Final Girl** | 4 | Spell | Deal 3 damage to an enemy monster. Restore 4 HP to you. |

### ⭐ Platformer

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Hop Sprite** | 1 | 1/1 | Powered Up, Double Jump |
| **Level Designer** | 2 | 2/2 | Play: Give another friendly monster Double Jump. |
| **Shell Hopper** | 3 | 3/2 | Rush, Double Jump |
| **Hidden Block Guardian** | 3 | 2/4 | Guard, Powered Up |
| **Sky Kingdom Knight** | 4 | 4/4 | Double Jump |
| **Time Trial Ace** | 5 | 4/3 | Rush, Checkpoint |
| **Mini-Boss** | 5 | 4/5 | Guard |
| **Coin Trail** | 2 | Spell | Give a friendly monster +1/+1. Draw a card. |
| **Head Stomp** | 2 | Spell | Deal 2 damage to an enemy monster. |
| **Continue Screen** | 3 | Spell | Return the last card in your graveyard to your hand. Draw a card. |

### ⚔️ RPG

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Novice Cleric** | 1 | 1/2 | Play: Restore 2 HP to you. |
| **Shadow Thief** | 2 | 2/2 | Stealth, Battle Training |
| **Blacksmith** | 3 | 2/3 | Play: Equip another friendly monster with +1/+1 and First Strike. |
| **Berserker** | 4 | 4/3 | Rush, Battle Training |
| **Paladin** | 4 | 3/5 | Guard, Battle Training |
| **Party Leader** | 5 | 4/5 | Play: Give your other monsters 1 XP. |
| **High Priestess** | 5 | 3/6 | Turn end: Restore 2 HP to you. |
| **Elixir** | 1 | Spell | Quick · Fully heal a friendly monster. Give it 1 XP. |
| **Lightning Bolt** | 2 | Spell | Deal 3 damage to an enemy monster. |
| **Level Grind** | 3 | Spell | Give your monsters 1 XP. Draw a card. |

### 🏁 Racing

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Kart Rookie** | 1 | 1/2 | Death: Gain 1 Nitro. |
| **Tire Changer** | 2 | 2/2 | Play: Give another friendly monster +1/+1. Boost 1: give it another +1/+1. |
| **Sponsor Rep** | 3 | 3/3 | Play: Gain 2 Nitro. |
| **Getaway Driver** | 3 | 3/3 | Rush · Play: Boost 1: gain Stealth. |
| **Rally Truck** | 4 | 3/5 | Guard, Slipstream |
| **Monster Truck** | 5 | 4/6 | Play: Boost 2: deal 2 damage to all enemy monsters. |
| **Formula Ace** | 6 | 5/4 | Rush, Slipstream, Overtake |
| **Oil Slick** | 1 | Spell | Quick · Suppress an enemy monster. Boost 1: deal 2 damage to it. |
| **Lap Record** | 3 | Spell | Draw 2 cards. Boost 2: draw a card. |
| **Spin Out** | 3 | Spell | Deal 3 damage to an enemy monster. Boost 2: deal 2 more damage to it. |

### 🥊 Fighting

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Button Masher** | 1 | 2/1 | Combo |
| **Kick Boxer** | 2 | 2/2 | First Strike · Play: If you've played another card this turn, gain Rush this turn. |
| **Sparring Partner** | 2 | 1/4 | Guard, Counter |
| **Jump-In Specialist** | 3 | 3/3 | Double Jump, Combo |
| **Mat Wrestler** | 3 | 2/4 | Guard, Counter |
| **Combo Breaker** | 4 | 3/5 | Counter · Play: Silence an enemy monster. |
| **Hidden Boss** | 6 | 6/6 | Counter · Play: Deal 2 damage to an enemy monster. |
| **Jab** | 0 | Spell | Deal 1 damage to an enemy monster. |
| **Taunt** | 1 | Spell | Give a friendly monster +0/+2 and Guard. |
| **Ultimate Combo** | 4 | Spell | Deal 3 damage to the enemy player. If you've played 2+ other cards this turn, deal 3 more damage. |

### 🏆 Sports

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Water Carrier** | 1 | 1/2 | Turn end: Restore 1 HP to you. |
| **Cheerleader** | 2 | 1/2 | Inspire |
| **Underdog** | 2 | 2/3 | Clutch |
| **Midfielder** | 3 | 3/3 | Momentum · Play: If you've attacked this turn, draw a card. |
| **Draft Day Pick** | 3 | 2/2 | Play: Summon two 1/1 Benchwarmers with Momentum. |
| **Linebacker** | 4 | 4/5 | Guard |
| **Superstar** | 6 | 6/5 | Rush, Momentum |
| **Substitution** | 2 | Spell | Summon a 1/1 Benchwarmer with Momentum. Draw a card. |
| **Hail Mary** | 2 | Spell | Deal 2 damage to the enemy player. If your HP is lower than your opponent's, deal 3 more damage. |
| **Full-Court Press** | 4 | Spell | Summon two 1/1 Benchwarmers with Momentum. Give your monsters Rush this turn. |

### ♟️ Strategy

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Pikeman** | 1 | 1/2 | Fortify |
| **Spymaster** | 2 | 2/2 | Stealth · Play: Reveal your opponent's hand this turn. Draw a card. |
| **Watchtower** | 2 | 0/5 | Structure · Turn end: Deal 1 damage to a random enemy monster. |
| **Cavalry Charger** | 3 | 3/3 | Rush |
| **Logistics Chief** | 4 | 3/4 | Play: Gain an empty Bandwidth crystal. Draw a card. |
| **Trebuchet** | 4 | 0/6 | Guard, Structure, Fortify · Turn end: Deal 2 damage to the enemy player. |
| **Field Marshal** | 6 | 5/6 | Inspire, Fortify |
| **Ambush** | 3 | Spell | Quick · Deal 3 damage to an enemy monster. |
| **Fortress Walls** | 3 | Spell | Summon two 0/4 Barricades with Guard and Structure. Draw a card. |
| **Grand Strategy** | 3 | Spell | Gain an empty Bandwidth crystal. Draw 2 cards. |

### 🏙️ City Builder

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Busker** | 1 | 2/1 | Death: Summon a 1/1 Citizen. |
| **Urban Planner** | 2 | 2/2 | Play: Summon a 0/3 District Block with Guard and District. |
| **Bus Driver** | 3 | 3/3 | Play: Summon a 1/1 Citizen. If you control a District, summon a 1/1 Citizen. |
| **Fire Station** | 4 | 2/5 | Guard, District · Play: Restore 3 HP to you. |
| **Revenue Agent** | 4 | 3/5 | Tax · Play: If you control a District, your opponent discards a random card. |
| **Real Estate Mogul** | 5 | 4/5 | Play: Draw a card. If you control a District, draw a card. |
| **Skyscraper** | 6 | 4/8 | Guard, District |
| **Building Permit** | 2 | Spell | Summon a 0/3 District Block with Guard and District. Draw a card. |
| **Rush Hour** | 2 | Spell | Give your monsters +1 ATK this turn. If you control 3+ monsters, draw a card. |
| **City Curfew** | 4 | Spell | Suppress all enemy monsters. |

### 🃏 Card Game

| Card | Cost | Stats | Text |
|---|---|---|---|
| **Bulk Common** | 1 | 2/2 |  |
| **Misprint** | 2 | 3/3 | Turn start: Discard a random card. |
| **Card Collector** | 3 | 1/2 | Topdeck · Play: Draw a card. |
| **Netdecker** | 3 | 2/3 | Play: Copy a random card in your hand. |
| **Game Store Owner** | 5 | 2/4 | Turn start: Draw a card. |
| **Mythic Rare** | 6 | 5/6 | Errata |
| **Holo Chase Dragon** | 7 | 6/6 | Guard, Topdeck |
| **Stack Response** | 2 | Spell | Quick · Give an enemy monster -2 ATK this turn. Draw a card. |
| **Burn Spell** | 3 | Spell | Deal 3 damage to an enemy. |
| **Board Wipe** | 5 | Spell | Deal 3 damage to all monsters. |

## Horror tuning

A 49,500-game round robin (100 and 1,000 games per pairing) put Horror at 46%. It was the only deck with no favored matchup: its best result was 53%, and it lost clearly to Strategy (37%), Card Game (39%) and RPG (44%). Every other deck had at least one matchup it wins and one it loses, which is the rock-paper-scissors shape we want. Horror's four lowest-scoring cards each got a small buff:

| Card | Before | After |
|---|---|---|
| Panicked Civilian | 1 · 1/2 · Fear | 1 · 1/3 · Fear |
| Jump Scare | 1 · Quick · -2 ATK this turn | 1 · Quick · -3 ATK this turn |
| Emergency Heal | 3 · Restore 6 HP | 2 · Restore 6 HP |
| Summoning Circle | 3 · Summon three Ghouls | 2 · Summon three Ghouls |

Result, 45,000 games (1,000 per pairing):

```
Deck         Overall  Favored(>55%) Even  Unfav(<45%)  Best              Worst
Strategy        53%          4        4         1     FPS 60%           CardGame 44%
Platformer      51%          1        7         1     RPG 58%           Strategy 43%
CardGame        51%          4        2         3     RPG 61%           Sports 41%
Sports          51%          3        4         2     CardGame 59%      FPS 41%
FPS             51%          2        5         2     Fighting 63%      Strategy 40%
Horror          51%          2        5         2     Fighting 60%      CardGame 41%
Fighting        49%          2        4         3     RPG 59%           FPS 37%
Racing          49%          2        6         1     RPG 59%           Sports 45%
CityBuilder     48%          0        7         2     Racing 55%        RPG 42%
RPG             47%          1        4         4     CityBuilder 58%   CardGame 40%
```

Horror is now at 51%. It beats Fighting (60%) and Sports (58%), and still loses to Strategy and Card Game. RPG's 47% in this run is run-to-run noise: two more 9,000-game RPG runs came out at 49% with the change, against 50% without it.

## Starter variant pass: Copy Combo, Topdeck, Final Round, Nitro Fuel

The first all-variants report (435,000 games, 1,000 per matchup) had three clear problems: Copy Combo at 19.5% (no favored matchup), Topdeck Tempo at 64% riding Card Game's draw cards, and Final Round (36%) and Nitro Fuel (37.5%) losing almost everything.

**Topdeck only counts extra draws.** Topdeck and "Whenever you draw" triggers used to fire on the normal draw at the start of each turn, so a 1-mana Draw Card grew +1/+1 every turn for free. They now count only cards drawn by effects. That is the whole draw nerf: Topdeck Tempo went from 64% to 55% with no card changes.

**Copy Combo** cut every good card in its archetype and doubled under-statted Copy bodies, and its copies went back into a 40-card deck where they were rarely seen again. Changes:

| Card | Before | After |
|---|---|---|
| Copy (keyword) | Shuffle a copy into your deck. | Shuffle a copy into the top 3 cards of your deck. |
| Copy Card | 2 · Copy a random card in your hand. | 2 · Copy the most expensive card in your hand. Draw a card. |
| Netdecker | 3 · 2/3 · Play: Copy a random card in your hand. | 3 · 3/3 · Play: Copy the most expensive card in your hand. |
| Token Summon | 1 · 1/1 · Play: Summon a 1/1 Proxy. | 1 · 1/2 · Play: Summon a 1/1 Proxy. |
| Reverse Card | 2 · 2/2 · Copy | 2 · 2/3 · Copy |
| Reprint Beast | 4 · 4/4 · Copy | 4 · 4/5 · Copy |
| Misprint | 2 · 3/3 · Turn start: discard a random card. | 2 · 3/3 · Play: discard a random card. |
| Proxy Swarm | 3 · Summon three 1/1 Proxies. | 2 · Summon three 1/1 Proxies. |

The list now doubles Tournament Winner and Holo Chase Dragon, the cards worth copying, plus Errata, Judge and Sleeve Guardian to survive the early turns. It cuts Misprint and Banned Card.

**Final Round** was billed as "survive the early rounds" but cut every Guard and Counter fighter. It now doubles Counter Specialist, Footsies Expert, Sparring Partner, Hidden Boss and Grand Master alongside its finishers, and cuts the cheap Combo attackers. Sudden Death now deals 2 damage to you instead of 5 (still 5 to the enemy).

**Nitro Fuel** doubled six Nitro generators and cut most of the cards that spend Nitro. It now doubles the Boost payoffs (Monster Truck, Spin Out, Photo Finish, Rocket Dragster, Podium Finish) cuts Kart Rookie, and drops Rally Navigator, Hover Champion, Hard Brake and Drafting Line to one copy each.

Result, 130,500 games (300 per matchup, all 30 variants):

| Variant | Before | After |
|---|---|---|
| Topdeck Tempo | 64.1% | 55% |
| Nitro Fuel | 37.5% | 49% |
| Final Round | 36.3% | 46% |
| Copy Combo | 19.5% | 45% |

The whole field now runs 42% to 62%, against 19.5% to 64% before. Everyone else's rate fell about a point, since Copy Combo is no longer a free win. Blitzkrieg (62%) and Overwatch (59%) are now the outliers at the top, and Warp Zone (42%) at the bottom.

## Snowball pass

The first report with the snowball check (1,087,500 games, 2,500 per matchup) showed that early leads decided too much. The side ahead at turn 8 won 76% of games, against a target of 65–72%, and 23 of the 30 variants were tagged Snowbally. The five decks over 55% were mostly the ones that convert leads best (Team Spirit, Drag Strip, Blitzkrieg), so the global fix came first.

**Starting HP is now 35 (was 30).** Each of these levers was tried at 100 games per matchup:

| Lever | Leader wins at turn 8 | Problem |
|---|---|---|
| None (baseline) | 77% | |
| Underdog: draw an extra card when the enemy has 2+ more monsters | 74% | Crushed go-wide decks (Drone Network 23%, Boomtown 35%) and lifted Racing to 70%. |
| Underdog: draw an extra card when 8+ behind on board ATK + health | 75% | Extra cards mostly fed aggro decks that empty their hand (Drag Strip 70%). |
| Rush can't hit the enemy player on its first turn | 75% | Drag Strip fell to 37%. |
| **35 starting HP** | **72%** | None. First player win rate also fell from 52% to 50%. |

More HP gives the side that's behind more turns to stabilize, and it doesn't single out any one theme.

**Targeted changes**:

| Card or list | Before | After | Why |
|---|---|---|---|
| Total War Doctrine | 6 mana | 7 mana | Blitzkrieg's and Economy's top finisher |
| Grand Strategy | 3 mana | 4 mana | Ramp plus draw 2 at 3 mana carried Economy |
| Cavalry Charger | 3 · 3/3 · Rush | 3 · 3/2 · Rush | Blitzkrieg |
| Overtime Push | 4 mana | 5 mana | Same cost as Golden Age now; Team Spirit's board-wide buff |
| Gunship Pilot | 6 · 5/5 | 6 · 4/5 | Overwatch |
| Draw Card | 1 · 1/2 · Topdeck | 1 · 1/1 · Topdeck | Topdeck Tempo |
| Foil Showcase | 3 · 2/4 · Topdeck | 3 · 2/3 · Topdeck | Topdeck Tempo |
| Overwatch list | 2× Airstrike, 2× Overwatch Sentry | 2× Demolition Expert, 2× Respawn Specialist | Overwatch won from behind 42% of the time, twice the field. HP doesn't touch that. |
| Topdeck Tempo list | 2× Topdeck | 2× Monster Card | |
| Fortress list | 2× Structure Wall | 2× Total War Engine | Fortress converted only 59% of its leads. It needed a finisher, not more walls. |
| Red Tape list | 2× Tax Hike, 2× Zoning Law | 2× Golden Age, 2× Real Estate Mogul | Discard and stalls don't win games. These turn a stalled board into a win. |
| Warp Zone list | 2× Bounce Pad, 2× Coin Trail | 2× Final Boss, 2× Mini-Boss | "Draw into the boss" now has bosses to draw |

**Card stats now compare like with like.** The card tables used to compare a card's win rate when played with its deck's overall win rate. That flattered expensive cards, because a game has to last before you can cast a 7-drop. It also punished catch-up cards like Comeback Season, which you play because you're losing. Each play is now compared with the deck's win rate in games that reached the same turn, on the same player's turn, with the same lead (ahead, even or behind). The code is in `src/engine/card-stats.js`, shared by the Balance lab and `tools/simulate.mjs`. With this change, Comeback Season (-18%) and Shuffle Deck (+19%) both dropped out of the outlier lists.

Result, 130,500 games (300 per matchup, all 30 variants):

```
Leader wins: turn 6 68% · turn 8 72% · turn 12 74% · 4.6 lead changes per game (was 4.2)
First player wins 50% · avg length 21.1 turns (was 19.5)

Variant              Before   After
Blitzkrieg           61.2%    58%
Overwatch            58.4%    58%
Topdeck Tempo        54.8%    56%
Banlist Control      48.4%    56%
Warp Zone            42.2%    55%
Economy              56.5%    55%
Team Spirit          58.0%    53%
Red Tape             43.5%    52%
Drag Strip           57.2%    51%
Fortress             47.5%    50%
Drone Network        43.7%    42%
```

The field now runs from 42% to 58%, against 42% to 61% before. The snowball check is at the top of its target band. Still open: Blitzkrieg and Overwatch at 58%, and Drone Network (42%), Defensive Line (44%) and Last Survivor (44%) at the bottom.

## House Rules pass: the Card Game deck edits the game

Errata used to mean "Silence a monster", which isn't editing anything. Six Card Game cards now rewrite cards or the rules themselves. Each keeps its slot in the pool (the same `CCG_S03`-style code), so the starters and the core set still line up; the card ids changed with the names, so copies of the old cards in a collection are dropped, and a saved deck that used one is short a card until it is rebuilt.

**New rules** (`src/engine/game.js`, `src/engine/constants.js`):
- **House Rules.** A spell can put one House Rule in play for both players, for the 3 turns after the one it's played on (the opponent plays under it twice, its caster once more). Only one is in play at a time: a new one replaces it. A banner on the mat shows it and counts it down.
- **Errata** (an effect): a monster's current Attack and Health trade places and become its new printed stats. Buffs and damage are folded in, so a 0-Attack monster dies. Silence doesn't undo it.
- **Alt Art** (an effect): every monster in your hand swaps its cost and Attack until it's played.
- **Objection** (an effect): that player's next spell is paid for, then does nothing.
- The old Errata keyword (Silence a random enemy when played) is now **Judge Call**, unchanged.

| Card | Before | After |
|---|---|---|
| **Errata** | 3 · Silence a monster. Draw a card. | 2 · Errata a monster: swap its Attack and Health. Draw a card. |
| **Alt Art** (was Search Card) | 1 · Draw a card. | 2 · Alt Art: swap the cost and Attack of each monster in your hand. Draw a card. (1 cost at first; see the starter pass below.) |
| **Limited Format** (was Shuffle Deck) | 3 · Shuffle your graveyard into your deck. Draw 2 cards. | 2 · House Rule: boards hold only 4 monsters. Draw a card. |
| **Pauper Format** (was Sideboard Swap) | 3 · Return the last card in your graveyard to your hand. Draw a card. | 3 · House Rule: cards costing 5 or more can't be played. Draw a card. |
| **Errata Week** (was Copy Card) | 2 · Copy a random card in your hand. Draw a card. | 2 · House Rule: the most common keyword on the enemy board stops working for every monster. |
| **Rules Lawyer** (was Rule Reminder) | 3 · 2/3 · Errata | 3 · 2/3 · Play: your opponent's next spell does nothing. |
| Wild Card, Judge, Mythic Rare | Errata | Judge Call (same rule, new name) |

Starters: Topdeck Tempo doubles Topdeck instead of Search Card. Copy Combo doubles Reverse Card, Deckbox Mimic and Topdeck instead of the three cards that left. Banlist Control doubles Pauper Format and Errata Week, and cuts Alt Art.

The AI values what one ply can't see: a board cap by monster counts, Pauper Format by big cards in hand, a pending Objection, and Alt Art by the Bandwidth saved and Attack gained.

**Result** (`node tools/simulate.mjs --deck CardGame --cards`, 1,000 games per pairing): the full Card Game pool wins 51% overall (it was 50.5%), with matchups from 43% (vs Racing and Sports) to 58% (vs Strategy). Its starters win 61%, 58% and 55% against the other starters. Errata Week is among the weaker cards in AI hands (−9% when played), like most cheap utility spells in this measure.

### Second batch: three more House Rules, Typo, Rotation and Alternate Printing

Six more cards edit the game, replacing cards the starters mostly cut or that only drew cards. As before, each keeps its pool code.

| Card | Before | After |
|---|---|---|
| **Draft Night** (was Mulligan) | 1 · Discard a random card. Draw 2 cards. | 2 · House Rule: both players draw an extra card at the start of their turns (an extra draw, so Topdeck counts it). Draw a card. |
| **Balance Patch** (was Proxy Swarm) | 2 · Summon three 1/1 Proxies. | 3 · House Rule: at the start of each turn, the strongest monster gets -1 Attack and the weakest +1. Draw a card. |
| **Hand Size Errata** (was Hand Reveal) | 1 · Reveal your opponent's hand this turn. Draw a card. | 2 · House Rule: hands hold up to 12 cards, and monsters have +1 Attack while their owner holds more cards than the opponent. Draw a card. |
| **Rotation** (was Reprint) | 4 · Revive your most recently destroyed monster. | 1 · Exile both graveyards. Draw a card. |
| **Typo** (was Discard Card) | 2 · Quick · Your opponent discards a random card. | 2 · Your opponent's monsters in hand cost 1 more until played. Draw a card. |
| **Alternate Printing** (was Bulk Common) | 1 · 2/2 | 4 · 2/2 · Play: summon a copy of another friendly monster with its printed Attack and Health swapped (a token). |

Balance Patch ranks monsters by Attack without this turn's bonuses, then Health, then the oldest. Starters: Topdeck Tempo doubles Combo Piece instead of Hand Reveal; Copy Combo doubles Alternate Printing instead of Sleeve Guardian.

Hand Size Errata first capped hands at 6, burning cards drawn past that. It worked against the deck's own card draw: the AI played it in 5% of games and won 11% less when it did, even at 1 cost. It now raises the limit and rewards the bigger hand instead. That suits a deck that draws a lot, and hurts the fast decks that empty their hands.

**Result** (1,000 games per pairing): the full pool wins 50% overall (51% after the first batch). It's 59% against Strategy and 40% against Racing and Sports, whose fast starts it still struggles to slow down. Its starters win 54%, 51% and 51% against the other starters (they were 61%, 58% and 55%), so a new Card Game player no longer starts with the strongest deck. Hand Size Errata is no longer among the under-performing or rarely played cards.

## Starter pass: complete decks with one play style each

Starters used to be the archetype's whole 40-card pool with 10 cards doubled and 10 cut. That left 20 single copies in every deck that no one had chosen: Blitz Squad (Aggro) still ran Titan Operator and Juggernaut, Speedrun (built to jump past Guards) ran Final Boss, Arcane Academy (Ramp) ran 1-cost XP fighters. No deck could lean on its plan, because the cards that made it showed up too rarely.

Each starter is now an explicit list (`src/data/starters.js`): **15 cards that make the plan, twice each, and 10 that support it, once**. The other 15 cards of the pool are left out. Each list follows its style:

| Style | Shape |
|---|---|
| Aggro | average cost 2.4–2.9, 27–30 monsters, at most a couple of cards above 5 |
| Midrange | average about 3.0, a steady curve and some card draw |
| Control | Guards, removal and sweepers early, one or two finishers |
| Ramp | Bandwidth cards early, the biggest cards in the deck late |
| Combo | the engine pieces twice, the payoff once or twice |

**Tuning.** Focused lists first spread the starters from 31% to 70% (each starter against every starter of the other decks, `tools/simulate.mjs --variants`): ramp and control decks with two copies of their best finishers ran away, and aggro decks without the stray big cards fell behind. Four passes swapped cards between the two lists. Strong decks keep one copy of their biggest finishers (Arcane Academy's Ancient Dragon and Raid Boss, Overwatch's Juggernaut and Airstrike, the Final Bosses), and weak ones swap their thinnest cards for removal or a real threat (Speedrun gets Secret Stage Beast, Speedrun Legend and Ground Pound; Combo Rush gets Shoto Master, Super Art and Hidden Boss).

Two cards changed along the way:
- **Alt Art** costs 2 (was 1). In a list full of monsters whose Attack is below their cost, it turned a 3-cost 1-Attack Booster Pack into a 1-cost 3-Attack one and replaced itself; Topdeck Tempo won 67% with two of them.
- **Bounce Pad** also draws a card. Returning your own monster on its own was rarely worth a card (played in 4% of games).

**Result** (300 games per pairing, 130,500 games): every starter wins between **43% and 58%** (before this pass: 42% to 60%, with unfocused lists). Top: Topdeck Tempo and Team Spirit 58%. Bottom: Adventuring Party 43%, Combo Rush, Blitz Squad, Turtle Defense and Speedrun 44–45%. Aggro and combo starters sit lowest because the greedy AI plays them worst: it doesn't race or sequence a combo turn the way a person does.

**Collections.** Each archetype's first starter is its core set, which every new player owns and which is all Common. A focused first starter holds 25 different cards instead of 30, so each archetype now has 25 Commons, 10 Rares, 3 Epics and 2 Legendaries (it was 30, 5, 3 and 2).

## AI play styles

The AI used to play every deck the same way: try each move, score the board, take the best. So an aggro deck traded its attackers into blockers like any other deck, and a control deck raced when it should have been clearing the board. Now it plays each deck by its style (`STYLE_WEIGHTS` in `src/engine/ai.js`). Every move is still scored the same way; what each style counts for more changes:

| Style | Weighs more | Weighs less |
|---|---|---|
| Aggro | the enemy hero's life | its own life, the enemy board, cards in hand |
| Control | a clear enemy board, its own life, cards in hand | the enemy hero's life |
| Combo | cards in hand | |
| Ramp | Bandwidth, its own life, the enemy board | the enemy hero's life |
| Midrange | (the weights the AI always had) | |

A side's style is set when the game is created, from its deck list (`deckStyle` in `src/data/index.js`): a starter plays by its own style, any other list by a guess from its curve, and the full archetype pools play Midrange, so pool simulations (and the meta report) play as before. The server's replay of a vs-AI match derives the same style from the same lists, so replays stay exact. A vs-AI match started before an update that changes the weights would fail its replay, as with any AI change: update between matches (`npm run maintenance`).

`tools/simulate.mjs --variants` now reports how each style played, and `--no-styles` plays every deck the old way for comparison (300 games per pairing):

| Style | Attacks at the enemy hero | Enemy monsters destroyed per game | Game length |
|---|---|---|---|
| Aggro | 61% → **69%** | 6.6 → 5.6 | 19.6 → 19.5 turns |
| Midrange | 59% → 59% | 7.3 → 7.7 | 20.7 → 21.7 |
| Combo | 58% → 55% | 6.6 → 7.6 | 19.9 → 21.1 |
| Ramp | 56% → 50% | 8.7 → 10.7 | 23.3 → 25.9 |
| Control | 55% → **44%** | 9.1 → **11.5** | 24.2 → 27.4 |

The first Aggro weights went face on 77% of attacks but won only 41%: with 35 HP heroes, ignoring the enemy board threw away games. The weights in use go face on 69% and still remove a blocker when it matters.

**Starters retuned for it.** Playing to plan shifted the starters (40%–63%), so a pass restored decks that had drifted off their plan in the starter pass and evened out the ends: Fright Night (Aggro) dropped its two 6-cost Things in the Walls and its defensive 1/3s for Plague Rats, Banshees, Cursed Relics and Night Falls; Team Spirit runs two Star Quarterbacks again; Adventuring Party is now **Midrange** (its heroes Level Up over several turns, which is a board plan rather than a race) and runs Paladins and Guardian Golems. **Tactical Breacher** (FPS) is now 3/2 Rush (was 2/2): the cheap Rush cards were the weak point of Blitz Squad's race.

**Result** (300 games per pairing): every starter wins between **42% and 61%**. Top: Team Spirit 61%, Restless Dead and Arcane Academy 57%. Bottom: Blitz Squad 42%, Defensive Line and Fright Night 43%. Aggro is still the weakest style overall (45%), because a race against 35 HP heroes is hard; it's the first thing to look at if aggro decks feel weak in real play.

## Style pass: aggro up, ramp and the top lists down

The 2026-11-24 meta report (435,000 games, 1,000 per matchup) had the play styles spread from Aggro 43% to Ramp 57%, and the starters from 40% (Blitz Squad) to 60% (Team Spirit). Every genre already had at least one starter at 49% or better, so this pass went after the style gap and the outliers. It used the variant round robin plus a new check: swap each card of one list for a weak filler card and see how far that list's win rate moves. That shows which cards carry a list and which do worse than filler.

**Aggro: cheap bodies survive a ping.** Control decks sweep with 1 damage (Frag Grenade, Demolition Expert, Overwatch Sentry, Proximity Mine), so x/1 one-drops died to every sweeper, and they topped the under-performing list. Overwatch beat Blitz Squad 87%.

| Card | Before | After |
|---|---|---|
| Sidearm Specialist (FPS) | 1 · 2/1 · Rush | 1 · 2/2 · Rush |
| Shotgun Enforcer (FPS) | 2 · 3/2 | 2 · 3/3 |
| Smoke Screen (FPS), Fog of War (Strategy) | 1 · Quick · Stealth this turn | 1 · Quick · Stealth this turn. Draw a card. |
| Possessed Vermin (Horror) | 1 · 2/1 · Fear | 1 · 2/2 · Fear |
| Infected Host (Horror) | 2 · 2/3 · Fear | 2 · 3/3 · Fear |
| Cult Devourer (Horror) | 3 · 3/3 · Devour | 3 · 3/4 · Devour |
| Street Racer (Racing) | 1 · 2/1 · Rush | 1 · 2/2 · Rush |
| Burnout Specialist (Racing) | 3 · 3/2 · Rush, Slipstream | 3 · 3/3 · Rush, Slipstream |
| Turbo Charger (Racing) | 2 mana | 1 mana |

A first try also gave Designated Marksman and Spec Ops Infiltrator +1 health; Blitz Squad jumped from 41% to 55%, so those two were put back.

**Ramp and the top lists.** Swapping out Arcane Academy's single Ancient Dragon cost the list 12 points, and Loot Drop was worth as much again. Team Spirit has no single carry card: it is a pile of solid Guards plus the go-wide package, so its list now leans further toward going wide.

| Card or list | Before | After |
|---|---|---|
| Ancient Dragon (RPG) | 8 · 7/7 | 8 · 6/6 (still deals 2 to every enemy monster) |
| Loot Drop (RPG) | 4 · Draw 3 | 5 · Draw 3 |
| Landmark (City Builder token, from Landmark Construction) | 6/8 Guard | 5/8 Guard |
| Star Quarterback (Sports) | 4 · 3/4 · +1/+1 to your other monsters | 5 mana, the same as Overtime Push and Golden Age |
| Team Spirit list | 2× Defense Coordinator, 2× Veteran Coach, 1× Draft Day Pick, 1× Team Synergy | one of each of the first two, two of each of the last two |
| Bone Collector (Horror) | 3 · 2/3 | 3 · 1/3 (Restless Dead only) |
| Necromancer (Horror) | 5 · 3/4 · Revive | 5 · 3/3 · Revive |
| Booster Pack (Card Game) | 3 · 1/3 · Guard · Death: draw 2 | 3 · 2/3 · Guard · Death: draw 1 |

Eminent Domain was also tried at 5 mana. It is Red Tape's answer to aggro as well as Skyline's ramp, and Red Tape fell to 42%, so it stayed at 4.

**Control lists that ran filler.** Each of these lists ran its own identity cards, and they did worse than a vanilla 1-drop:

| Card or list | Before | After |
|---|---|---|
| Zoning Law (City Builder), Timeout (Sports) | 1 · Quick · Suppress a monster | 1 · Quick · Suppress a monster. Draw a card. |
| City Curfew (City Builder) | 4 mana | 3 mana |
| Warp Pipe (Platformer) | 4 mana | 3 mana |
| Red Tape list | 1× Emergency Services | 1× Infrastructure Overseer |
| Turtle Defense list | 2× Frame Trap, 1× Shoto Master | 2× Shoto Master, 1× Super Meter Veteran |
| Defensive Line list | 1× Hail Mary | 1× MVP Contender |

Card draw on cheap disruption turned out to be the strongest lever in the game. Tax Hike drawing a card put Red Tape at 62%, and Comeback Season always drawing put Defensive Line at 58%, so both kept their old text.

**Result** (300 games per pairing, 130,500 games):

```
Leader wins: turn 6 69% · turn 8 70% · turn 12 73% · first player wins 49% · avg length 23.3 turns

Style      Before  After
Aggro       43%     48%
Midrange    53%     50%
Combo       53%     51%
Ramp        57%     53%
Control     48%     49%
```

Every starter now wins between **43% and 56%** (it was 40% to 60%). Top: Restless Dead 56%, Team Spirit 55%. Bottom: Fast Break 43%, Warp Zone 44%. Blitz Squad is at 48% (it was 40%). Each genre's best starter wins 51% to 56%. Matchups at 20% or worse fell from 28 to 16. Most of what's left is Fortress against the Card Game lists (12–18%): Errata turns a 0-Attack wall into a dead card, which is the counter the House Rules pass designed.

## Objectives: a second way to win for every genre

Each genre now has an objective: a win that isn't bringing the enemy to 0 HP. A card starts it (a 0–3 mana spell, plus a second card for the genres that needed the consistency), a tracker on the hero panel shows the progress, and completing it ends the match. Each genre got five new cards (codes W01–W05, pinned to Epic or Rare so no existing card's rarity moved) and a fourth starter, its Solitaire list, which unlocks at archetype level 2. The AI has a sixth style, Solitaire, that weighs its own objective 2.5 times as much as the other styles do. Every style weighs the enemy's objective, so it attacks the Bomb, kills the leveled hero, or clears a board that's about to count.

| Genre | Objective | Goal | Counts | Solitaire list |
|---|---|---|---|---|
| FPS | Search and Destroy | 2 ticks | A Bomb (0/5 Guard Structure) ticks at your turn start; with no Bomb the count resets | Bomb Squad |
| Horror | Survive the Night | 6 hours | One per turn start of yours | Until Dawn |
| Platformer | Coin Rush | 10 Coins | Each hit on the enemy player and each kill by attacking | Coin Hunt |
| RPG | Max Level | Level 4 (9 XP) | Your highest-level monster, live | Hero’s Journey |
| Racing | Final Lap | 12 Nitro | Nitro gained after the flag; spending doesn't take it back | Endurance Race |
| Fighting | Ultra Combo | 8 hits | Cards played plus attacks made in one turn | Infinite Combo |
| Sports | Championship | 6 goals | Each hit on the enemy player | Golden Boot |
| Strategy | World Conquest | 4 monsters | Your board at the start of your turn | Grand Conquest |
| City Builder | Metropolis | 15 Population | 1 per Citizen and 2 per District you summon | Population Boom |
| Card Game | Solitaire | Ace to 6 | Cards whose paid cost is the next number, in order | Patience |

**Tuning.** The first goals were set by feel and then simulated: each Solitaire list against every other genre's starters, 720 to 1,440 games each, tracking how many of its wins came through the objective.
- Patience won 67%, but only 14% of those wins through Solitaire: King of the Stack (then 7 mana, 6/7) and two Tournament Winners made it a big-body deck. King of the Stack became 6 · 4/5, and the list lost both Tournament Winners and both Card Collectors for draw and cost-fillers, which brought it to 47%.
- Infinite Combo landed a 10-hit combo in 7% of its wins, so the goal became 8.
- Hero’s Journey (27%) and Grand Conquest (22%) were too slow. The goals dropped to Level 4 and 4 monsters, Grindstone went from 3 mana to 2, Chosen One from 2/3 to 2/4, Levy to 2 mana for two Soldiers, and Imperial Legion and Hold the Line to 4 and 2 mana.
- The objective card was the bottleneck. With two copies in 40 cards, a list had started its objective in only about 65% of games by the time they ended, while Bomb Squad, with two cards that plant a Bomb, managed 93%. Chosen One, Imperial Legion, Brick Breaker and Suburb now start their objectives too, and the AI never mulligans an objective card.
- Coin Hunt (61%) and Population Boom (60%) overshot after that, so their goals went back up to 10 and 15.

Final run, each Solitaire list against every other genre's starters (1,440 games each):

| List | Win rate | Wins through the objective |
|---|---|---|
| Golden Boot | 56% | 71% |
| Until Dawn | 55% | 93% |
| Grand Conquest | 54% | 97% |
| Population Boom | 51% | 98% |
| Coin Hunt | 51% | 91% |
| Endurance Race | 49% | 94% |
| Infinite Combo | 49% | 42% |
| Patience | 47% | 51% |
| Bomb Squad | 47% | 68% |
| Hero’s Journey | 42% | 86% |

In the full round robin of all 40 starters (60 games per pairing), every list wins between **41% and 56%**, and the styles stay level: Aggro 49%, Midrange 51%, Combo 50%, Solitaire 50%, Ramp 52%, Control 49%. The old lists stayed where they were. Hero’s Journey is the weakest: its objective dies with its hero, which every removal spell answers.

## OP Card

A 10-mana Card Game legendary with every keyword in the game except Structure, which would stop it attacking. Its stats barely matter. Rush lets it attack (and leave Stealth) the turn it lands, and from then on Guard, Powered Up, Checkpoint and Fortify make any body a wall that takes about three hits. A 2/2 tested as strong as a 7/7. With no drawback, one copy in place of Holo Chase Dragon lifted a Card Game list 6–8 points, and two copies 18–25. The price is now **Play: deal 8 damage to you**, which simulated as about even for one copy in Banlist Control and Copy Combo, and +1.4 points in Topdeck Tempo. A turn-start discard was also tried and changed nothing. Its rarity is pinned to Legendary, so it didn't push Ban Hammer and Banned Card down a rarity.

## Objectives, take two: a focused AI and goals set by speed

Playing the Solitaire lists for their objective, a person could win far earlier than the AI did. Three things were wrong:
- **The objective card was luck.** With two copies in 40 cards a list often never drew it. Now a deck's cheapest objective card always starts in its opening hand, like a quest. Balance then comes down to how fast each objective can be finished, and the goals are set by that.
- **The AI scored the count, not the plan.** It now scores where each objective is heading (`goalPotential` in engine/ai.js):
  - a living Bomb is half a tick ahead;
  - a hero's XP toward its next level counts, not only whole levels;
  - Ultra Combo counts the hits reachable this turn or next, so the AI saves its hand for one big turn;
  - Solitaire counts the next numbers in hand and keeps a slot open for a monster it needs;
  - World Conquest counts a board that will be counted next turn.

  Solitaire lists weigh their objective 4× (was 2.5×). Every deck weighs the enemy's objective the same way, so it now kills the Bomb, the leveled hero and the conquering board on purpose.
- **Some rules ran away.**
  - **Championship:** five attackers scored five goals in one swing. It now scores one goal per turn in which you hit the enemy player.
  - **World Conquest:** one full board won outright. It now needs 2 turn starts with 4+ monsters.
  - **The Bomb:** two Bombs ticked twice. It now ticks once per turn while you have a working Bomb.
  - **Metropolis:** it stalled with a full board. A Citizen or District token with no room now still counts.

**Speed check ("goldfish").** Each Solitaire list played against an opponent that never acts and can't die, so only the objective can win. For comparison, an aggro starter kills such an opponent by turn 11–13 (median), a midrange one by 12–15. Before these fixes, with the objective card in hand, Championship finished at a median of turn 8, World Conquest turn 9 and the Bomb turn 9.

| Objective | Goal | Card changes |
|---|---|---|
| Search and Destroy | 3 ticks (Bomb 0/5 → 0/7) | Tick Tock: +0/+3 to a monster and draw, instead of a tick |
| Survive the Night | 12 hours (was 6) | |
| Coin Rush | 11 Coins (was 10) | |
| Max Level | Level 4 | Grindstone 2 → 3 mana, Double XP Weekend 3 → 4, Chosen One 2/4 → 2/5, Old Mentor 1/6 and 1 XP to every other friendly monster at turn end |
| Final Lap | 18 Nitro (was 15) | |
| Ultra Combo | 9 hits (was 8) | Frame Data 0 → 1 mana; Infinite Combo runs Kick Boxer instead of Jab |
| Championship | 7 goals, one a turn (was 6, one a hit) | |
| World Conquest | 2 turns held with 4+ monsters (was 4 monsters once) | |
| Metropolis | 22 Population (was 15) | |
| Solitaire | Ace to 6 | Patience 4 → 5 mana; King of the Stack 4/5 → 3/5; Patience list runs Card Collector for Mythic Rare |

Tried and dropped: Ultra Combo at 10 hits (it won through the combo in only 18% of its wins); Ultra Meter at 1 mana; Hero's Journey at Level 5 (25%) or with one Gain XP; World Conquest with a 5-monster hold (19%); Solitaire to 7 (36%); Assist Call at 2 mana. Each made its deck weaker without making it slower.

**Result** (every starter against every other, 40 games per pairing): every list wins 39% to 60%, and the play styles stay level (Solitaire 49%). The Balance lab and `npm run simulate` now report **How decks win**: each deck's share of wins by HP and by objective, and the median and fastest-10% win turn. An objective win before turn 11 in one game in ten is flagged as fast, which is faster than an aggro deck's fastest tenth of wins. Still flagged: Grand Conquest and Coin Hunt (fastest tenth by turn 10–11), and Hero's Journey and Infinite Combo (by turn 9). Those last two are also the weakest Solitaire lists (39% and 46%): they win fast when left alone, and lose when the enemy answers them.

## Leader decks

Each genre has a Leader deck (`src/data/leaders.js`): its strongest list plus its hero as a card. It unlocks at genre level 10 and costs 25,500 Dust, 2.5× the dearest starter (Pit Crew, 10,120 Dust to craft from a new account); `LEADER_DUST` is computed from the starters, so it stays at least 2.5× if they change. The hero card has the new **Leader** keyword: one copy per deck, always in the opening hand, can't be mulliganed. Leader cards never come from packs or reward rolls and can't be crafted or disenchanted.

| Leader | Card | Deck (built on) |
|---|---|---|
| Sir Aldren Vale | 5 · 4/6 Guard, Battle Training · Play: your other monsters get 2 XP. Turn end: your monsters get 1 XP. | The Lionheart’s Party (Adventuring Party) |
| Sgt. Cole Mercer | 6 · 4/5 Headshot, Checkpoint · Turn start: 1 damage to all enemy monsters. | Static’s Squad (Blitz Squad) |
| The Tenant | 6 · 5/7 Fear, Haunt · Turn end: Revive your most recently destroyed monster. | The Basement (Restless Dead) |
| Kip Lightfoot | 3 · 3/3 Rush, Double Jump · Death: return this to your hand. | The Last Jump (Speedrun) |
| Rhea Castell | 4 · 4/3 Rush, Slipstream, Overtake, Inspire · Play: gain 3 Nitro. Turn start: gain 1 Nitro. | Redline (Nitro Fuel) |
| Rook Akagi | 4 · 3/4 First Strike, Counter, Combo · Play: draw. Turn end: with 2+ cards played, 2 damage to the enemy player. | The Challenger (Final Round) |
| Marcus Hale | 5 · 5/5 Inspire, Momentum · Turn end: your other monsters get +1/+1. | Captain’s Armband (Team Spirit) |
| Marshal Ivo Kestrel | 5 · 3/7 Guard, Fortify, Inspire · Turn start: summon a 2/1 Soldier. | The Long Map (Blitzkrieg) |
| Governor Bram Hollis | 5 · 3/5 Guard, District, Tax · Play: two Citizens, opponent discards. Turn start: a Citizen. | Everyone Pays (Red Tape) |
| Vesper Ace | 3 · 2/4 Guard · Play: add an OP Card to your hand; it costs 4 less. | Up Her Sleeve (Topdeck Tempo) |

Tuned with `node tools/simulate.mjs --leaders --games 60` (each Leader deck against all 40 starters, 2,400 games each). The goal: every Leader deck at 60% or more, and Vesper's clearly the strongest.

The OP Card is no longer a collectible card: it left the Card Game pool, so no pack, craft, deck or collection holds one. It exists only when Vesper Ace makes it (`CREATED_CARDS` in `src/data/leaders.js`). Anyone who already owned copies gets their full crafting price back in Dust the next time their profile loads.

```
Up Her Sleeve (CardGame)        83%    Static’s Squad (FPS)          73%
The Lionheart’s Party (RPG)     72%    The Last Jump (Platformer)    70%
The Long Map (Strategy)         70%    The Challenger (Fighting)     69%
Everyone Pays (CityBuilder)     67%    Captain’s Armband (Sports)    66%
The Basement (Horror)           66%    Redline (Racing)              65%
```

## Drones

**Drone** used to be a tag with no rules. Now: at the end of your turn, your Drones deal 1 damage to a random enemy monster, once however many Drones you have, and only once one has been on the board since your turn began. That wounds targets for FPS's Headshot finishers. A new condition, *if you control a Drone*, ties the rest of the deck in:

| Card | Before | After |
|---|---|---|
| Sniper Operative | 3 · 2/2 First Strike, Headshot | Play: if you control a Drone, gain Rush this turn. |
| Lock On | Deal 1 damage to an enemy monster. Draw a card. | Deal 1 damage to an enemy monster. If you control a Drone, deal 1 more damage to it. Draw a card. |
| UAV Scan | All enemy monsters lose Stealth. Draw a card. | All enemy monsters lose Stealth. Summon a 1/1 Drone. |
| Recon Drone | 1 · 1/1 Drone, Stealth · Death: draw | Loses Stealth: a Drone should be something the enemy can shoot down. |
| Drone Spotter | 2 · 1/2 Drone · Play: draw | 2 · 1/1 |

First tried: one shot per Drone, from the turn it arrives. That sent Drone Network from 47% to 70% (Drone Commander alone is three shots a turn), so the Drones fire together once, and only after surviving a turn. Starters over two seeds (`--variants --games 40`): Drone Network 58–61%, Blitz Squad 57–59%, Overwatch 55%, Bomb Squad 49–50%. FPS was the weakest genre before; it's now near the top without leading the field. Every Leader deck still wins 65% or more.
