import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { simData, zip } from '../server/simulator.mjs';
import { SCOPES, matchupsOf } from '../src/engine/balance-scopes.js';
import { CARDS } from '../src/data/index.js';

test('the simulator data covers every card, every scope and every deck a matchup names', () => {
  const d = simData();
  assert.equal(d.cards.length, Object.keys(CARDS).length);
  for (const [k, s] of Object.entries(SCOPES)) {
    assert.equal(d.scopes[k].matchups.length, matchupsOf(k).length, k);
    for (const [a, b] of d.scopes[k].matchups) assert.ok(d.decks[a] && d.decks[b], `${k}: ${a} vs ${b}`);
    assert.deepEqual(d.scopes[k].rows, s.rows, k);
  }
  for (const [a, b] of d.starterCheck) assert.ok(d.decks[`${a}:starter:0`] && d.decks[b], `${a} vs ${b}`);
  assert.ok(d.ai.styleWeights.Midrange && d.ai.keywordValue.Guard);
});

test('zip() writes an archive whose entries read back byte for byte', () => {
  const files = [{ name: 'MetaDeck Simulator/a.txt', data: Buffer.from('hello '.repeat(100)) }, { name: 'MetaDeck Simulator/b.bin', data: Buffer.from([0, 1, 2, 255]) }];
  const z = zip(files);
  const end = z.length - 22;
  assert.equal(z.readUInt32LE(end), 0x06054b50);
  assert.equal(z.readUInt16LE(end + 10), files.length);
  let at = z.readUInt32LE(end + 16);
  for (const f of files) {
    assert.equal(z.readUInt32LE(at), 0x02014b50);
    const [size, nameLen, local] = [z.readUInt32LE(at + 20), z.readUInt16LE(at + 28), z.readUInt32LE(at + 42)];
    assert.equal(z.subarray(at + 46, at + 46 + nameLen).toString(), f.name);
    const start = local + 30 + z.readUInt16LE(local + 26);
    const data = zlib.inflateRawSync(z.subarray(start, start + size));
    assert.deepEqual(data, f.data);
    assert.equal(z.readUInt32LE(at + 16), zlib.crc32(f.data));
    at += 46 + nameLen;
  }
});
