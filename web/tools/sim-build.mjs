// Builds the native simulator into one folder you can copy to any Windows PC: tools/sim-rs/dist/ with
// metadeck-sim.exe, the game data it plays (data.json, exported from the JS sources) and double-click launchers.
// Needs Rust (cargo) on this machine; the PC that runs it needs nothing installed.
//
//   node tools/sim-build.mjs            (npm run sim-build)
//
// After changing cards or decks, `node tools/sim-data.mjs tools/sim-rs/dist/data.json` is enough: the exe reads
// the data at run time. After changing the rules in src/engine, update tools/sim-rs/src to match and check it
// with `node tools/sim-parity.mjs`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const crate = path.join(here, 'sim-rs');
const dist = path.join(crate, 'dist');
const exeName = process.platform === 'win32' ? 'metadeck-sim.exe' : 'metadeck-sim';
const homeCargo = path.join(os.homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo');
const cargo = fs.existsSync(homeCargo) ? homeCargo : 'cargo';

fs.mkdirSync(dist, { recursive: true });
execFileSync(process.execPath, [path.join(here, 'sim-data.mjs'), path.join(dist, 'data.json')], { stdio: 'inherit' });
execFileSync(cargo, ['build', '--release'], { cwd: crate, stdio: 'inherit' });
fs.copyFileSync(path.join(crate, 'target', 'release', exeName), path.join(dist, exeName));

// Launchers: each runs from its own folder, shows progress, and leaves the window open at the end.
const bat = (games, scope = 'all', cmd = 'check-all') => [
  '@echo off', 'cd /d "%~dp0"', `metadeck-sim.exe ${cmd} --scope ${scope} --games ${games}`, 'echo.',
  'echo Load the results file in the Balance lab: Load results.', 'pause', '',
].join('\r\n');
const launchers = {
  'Check all - 1,000 games.bat': bat(1000),
  'Check all - 10,000 games.bat': bat(10000),
  'Leader decks - 10,000 games.bat': bat(10000, 'leaders', 'balance'),
};
for (const [name, text] of Object.entries(launchers)) fs.writeFileSync(path.join(dist, name), text);
fs.copyFileSync(path.join(crate, 'README.md'), path.join(dist, 'README.md'));
console.log(`\nReady: ${dist}\nCopy that folder to the PC that should run it, then double-click a launcher (or run metadeck-sim.exe from a terminal).`);
