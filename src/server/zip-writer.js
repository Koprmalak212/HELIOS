import { once } from 'node:events';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

/** Packed at a time, and how long others wait at most, in milliseconds. */
const PIECE = 256 * 1024;
const TURN = 30;
/** What fits in a zip. More would need another kind of zip, which fflate does not write. */
export const MAX_ENTRIES = 65_000;

/**
 * Writes a zip to `out`, a writable stream, as it is made: one file at a time is in memory, and it waits while `out` is
 * full. Over `max` bytes it fails, as half a zip is no zip.
 */
export function zipTo(out, { max = 4_000_000_000 } = {}) {
  let failed = null;
  let bytes = 0;
  let entries = 0;
  let turn = performance.now();
  const zip = new Zip((error, chunk) => {
    if (error) failed = error;
    else {
      bytes += chunk.length;
      out.write(chunk);
    }
  });

  async function ready() {
    if (bytes > max) failed ??= new Error('This is too large for one zip.');
    if (failed) throw failed;
    // Waits while it is full, unless the one downloading went away.
    if (out.writableNeedDrain && !out.destroyed) {
      const done = new AbortController();
      try {
        await Promise.race(['drain', 'close'].map((event) => once(out, event, { signal: done.signal })));
      } finally {
        done.abort();
      }
    }
    if (out.destroyed) throw new Error('The download stopped.');
    if (performance.now() - turn < TURN) return;
    await new Promise((resolve) => { setImmediate(resolve); });
    turn = performance.now();
  }

  return {
    /** Adds a file with these bytes. `isPacked`: packing it would gain nothing, as with a picture. */
    async add(name, data, { isPacked = false } = {}) {
      entries += 1;
      if (entries > MAX_ENTRIES) throw new Error('These are too many files for one zip.');
      const file = new (isPacked ? ZipPassThrough : ZipDeflate)(name);
      zip.add(file);
      for (let at = 0; at === 0 || at < data.length; at += PIECE) {
        file.push(data.subarray(at, at + PIECE), at + PIECE >= data.length);
        await ready();
      }
    },
    end() {
      zip.end();
      if (failed) throw failed;
    },
  };
}
