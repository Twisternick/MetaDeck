# MetaDeck native simulator

The Balance lab's checks (game balance, new player check, mulligan check, card guide) as a Windows program
that uses every core. It plays exactly the same games as the JavaScript engine: the same seed gives the same
moves, winner, turn count and stats, checked game for game by `tools/sim-parity.mjs`.

| | Games per second |
|---|---|
| Balance lab in the browser (8 workers) | ~700 |
| `metadeck-sim` on a Ryzen 5 9600X, 1 thread | ~2,400 |
| `metadeck-sim` on a Ryzen 5 9600X, 12 threads | ~13,000 |

A full Check all at 10,000 games per matchup is about 50 million games: about an hour on a 9600X, and less on a CPU
with more cores. It scales with cores because the game state the AI copies for every move it weighs lives in
fixed-size lists and scratch states that are reused, so the threads never queue on Windows' shared heap lock
(an earlier build allocated for every copy, and on a 32-thread 9950X3D ran at about 8% CPU).

## Running it

1. On the server, build the folder (needs Rust; see below): `npm run sim-build`. It ends up in `tools/sim-rs/dist/`.
2. Get it onto the PC that should run it. Easiest: open the game on that PC, go to the **Balance lab** and press
   **Download simulator**, then unzip it. The button only shows on the server's own machine and its home network
   (a private address, not through a proxy or tunnel), so players never see it; the zip's `data.json` is made fresh
   from the server's cards at download time. Or copy `dist` by hand (the repo lives in OneDrive, so it may already
   be there). Windows may warn that the exe is unrecognised the first time (it isn't code-signed): More info, then
   Run anyway.
3. Double-click a launcher:
   - **Check all - 1,000 games.bat**: everything, in a few minutes. Good for a quick look.
   - **Check all - 10,000 games.bat**: everything, about an hour. ±1% per matchup.
   - **Leader decks - 10,000 games.bat**: just the Leader decks against every deck.
4. It writes `metadeck-check-all-all-<date>.json` next to the exe. Open the game, go to the **Balance lab**,
   press **Load results** and pick that file. Every table fills in as if the lab had run it, and **Send stats to
   Claude** works as usual.

From a terminal you can pick anything:

```
metadeck-sim check-all [--games 1000] [--scope all|variants|leaders|archetypes] [--threads N] [--seed N] [--out file.json]
metadeck-sim balance --scope leaders --games 10000
```

`--threads` defaults to every logical core. Results don't depend on the thread count: the same `--seed` gives
the same file.

## Keeping it in step with the game

- **Cards or decks changed** (new card, new stats, a different starter list): the exe reads `data.json` at run
  time, so just export it again: `npm run sim-data` (or `npm run sim-build` to refresh `dist`).
- **Rules changed** (`src/engine/game.js` or `src/engine/ai.js`: a new keyword, effect, trigger or AI weight
  formula): make the same change in `src/engine.rs` or `src/ai.rs`, rebuild, and run `npm run sim-parity`. It
  plays a few thousand seeded games in both engines and must report every one identical. A new effect type or
  condition the Rust engine doesn't know stops it with a message naming the file to update.
- AI style weights and keyword values come from `data.json` too, so retuning those needs no Rust change.

## Building

Rust's GNU toolchain is installed per user (no Visual Studio needed): `rustup` with
`stable-x86_64-pc-windows-gnu`. `npm run sim-build` finds `~/.cargo/bin/cargo` itself. The exe has no
dependencies beyond Windows itself, and the crate has no third-party crates.

Files: `src/engine.rs` (rules, from game.js), `src/ai.rs` (the AI, from ai.js), `src/stats.rs` (one game as the
lab's worker plays it, and the lab's tallies), `src/data.rs` (loads data.json), `src/json.rs`, `src/main.rs`.
