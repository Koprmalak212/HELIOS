import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { openZip } from '../src/server/zip-reader.js';
import { zipTo } from '../src/server/zip-writer.js';

function opened(t, bytes, options) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'helios-zip-')), 'a.zip');
  fs.writeFileSync(file, bytes);
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  const zip = openZip(file, options);
  t.after(zip.close);
  return zip;
}
const note = strToU8('Titan has lakes. '.repeat(50));
const good = () => zipSync({ 'a.md': note, 'b.png': [strToU8('stored'), { level: 0 }], 'mars — 火星.md': strToU8('') });
/** The zip with other bytes at this place in the list at its end, for its first file. */
function tampered(bytes, offset, write) {
  const copy = Buffer.from(bytes);
  write(copy, copy.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + offset);
  return copy;
}

test('it reads what is in a zip, one file at a time', (t) => {
  const zip = opened(t, good());
  assert.deepEqual(zip.names, ['a.md', 'b.png', 'mars — 火星.md']);
  assert.deepEqual(new Uint8Array(zip.read('a.md', 10_000)), note);
  assert.equal(zip.read('b.png', 100).toString(), 'stored');
  assert.equal(zip.read('mars — 火星.md', 100).length, 0);
  assert.ok(zip.has('a.md') && !zip.has('c.md'));
  assert.throws(() => zip.read('c.md', 100), /damaged/);
  assert.throws(() => zip.read('a.md', 100), /damaged/, 'larger than it may be');
});

test('it believes nothing the zip says about itself', (t) => {
  const bytes = good();
  const wrong = {
    'a smaller size': [24, (copy, at) => copy.writeUInt32LE(10, at)],
    'a larger size': [24, (copy, at) => copy.writeUInt32LE(5000, at)],
    'another checksum': [16, (copy, at) => copy.writeUInt32LE(1, at)],
    'another place': [42, (copy, at) => copy.writeUInt32LE(7, at)],
    'a place past the end': [42, (copy, at) => copy.writeUInt32LE(4_000_000_000, at)],
    'a kind of packing that is not there': [10, (copy, at) => copy.writeUInt16LE(12, at)],
    'a password': [8, (copy, at) => copy.writeUInt16LE(1, at)],
    'a packed size past the end': [20, (copy, at) => copy.writeUInt32LE(4_000_000_000, at)],
  };
  for (const [what, [offset, write]] of Object.entries(wrong)) {
    assert.throws(() => opened(t, tampered(bytes, offset, write)).read('a.md', 10_000), /damaged/, what);
  }
  for (const broken of [new Uint8Array(), strToU8('PK'), bytes.slice(0, -30), strToU8('x'.repeat(5000))]) assert.throws(() => opened(t, broken), /damaged/);
  // One name twice.
  const twice = Buffer.from(zipSync({ 'a.md': note, 'b.md': note }));
  for (let at = twice.indexOf('b.md'); at !== -1; at = twice.indexOf('b.md')) twice.write('a.md', at);
  assert.throws(() => opened(t, twice), /damaged/);
});

test('it stops when everything together is too large', (t) => {
  const zip = opened(t, good(), { maxTotal: note.length + 3 });
  zip.read('a.md', 10_000);
  assert.throws(() => zip.read('b.png', 100), /too large/);
});

test('writing waits for who reads, and stops when they go away or it gets too large', async () => {
  const taken = [];
  let most = 0;
  const slow = new Writable({
    highWaterMark: 1000,
    write(chunk, encoding, done) { most = Math.max(most, this.writableLength); taken.push(chunk); setTimeout(done, 1); },
  });
  const noise = (length) => Uint8Array.from({ length }, (_, i) => (i * 7919) % 251);
  const zip = zipTo(slow);
  for (let i = 0; i < 30; i += 1) await zip.add(`${i}.bin`, noise(5000), { isPacked: true });
  await zip.add('large.bin', noise(1_000_000));
  await zip.add('empty', new Uint8Array());
  zip.end();
  await new Promise((resolve) => { slow.end(resolve); });
  assert.ok(most < 600_000, `at most ${most} bytes waited`);
  assert.equal(slow.listenerCount('close'), 0);
  const files = unzipSync(Buffer.concat(taken));
  assert.equal(Object.keys(files).length, 32);
  assert.deepEqual(files['large.bin'], noise(1_000_000));

  const gone = new Writable({ highWaterMark: 10, write() { /* never done */ } });
  setTimeout(() => gone.destroy(), 20);
  await assert.rejects(zipTo(gone).add('a', noise(5000), { isPacked: true }), /stopped|closed|aborted/i);

  const any = new Writable({ write(chunk, encoding, done) { done(); } });
  await assert.rejects(zipTo(any, { max: 1000 }).add('a', noise(5000), { isPacked: true }), /too large/);
});
