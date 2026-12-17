import fs from 'node:fs';
import zlib from 'node:zlib';
import { HttpError } from './validate.js';

// Reads a zip from a file on disk, one entry at a time, so that a large one never has to be in memory. Nothing it says
// about itself is believed: sizes are checked before and after unpacking, and so is the checksum.

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
const END_SIZE = 22;
const MAX_LIST = 64 * 1024 * 1024;
export const NOT_A_ZIP = 'This is not a zip file, or it is damaged.';
const damaged = () => new HttpError(400, NOT_A_ZIP);

/** Opens a zip. Call close() when done. Over `maxTotal` unpacked bytes in all it stops. */
export function openZip(file, { maxTotal = Infinity } = {}) {
  const fd = fs.openSync(file, 'r');
  let total = 0;

  function bytesAt(position, length) {
    const bytes = Buffer.alloc(length);
    for (let read = 0; read < length;) {
      const count = fs.readSync(fd, bytes, read, length - read, position + read);
      if (!count) throw damaged();
      read += count;
    }
    return bytes;
  }

  function list() {
    const { size } = fs.fstatSync(fd);
    if (size < END_SIZE) throw damaged();
    const tail = bytesAt(Math.max(0, size - END_SIZE - 0xffff), Math.min(size, END_SIZE + 0xffff));
    let at = tail.length - END_SIZE;
    while (at >= 0 && tail.readUInt32LE(at) !== END) at -= 1;
    if (at < 0) throw damaged();
    const count = tail.readUInt16LE(at + 10);
    const length = tail.readUInt32LE(at + 12);
    const start = tail.readUInt32LE(at + 16);
    if (start + length > size || length > MAX_LIST) throw damaged();
    const bytes = bytesAt(start, length);
    const entries = new Map();
    for (let n = 0, here = 0; n < count; n += 1) {
      if (here + 46 > length || bytes.readUInt32LE(here) !== ENTRY) throw damaged();
      const [nameLength, extraLength, noteLength] = [28, 30, 32].map((offset) => bytes.readUInt16LE(here + offset));
      const next = here + 46 + nameLength + extraLength + noteLength;
      if (next > length) throw damaged();
      const name = bytes.toString('utf8', here + 46, here + 46 + nameLength).replaceAll('\\', '/');
      // Two files with one name: which one was checked, and which one was used?
      if (entries.has(name)) throw damaged();
      entries.set(name, {
        isLocked: Boolean(bytes.readUInt16LE(here + 8) & 1),
        method: bytes.readUInt16LE(here + 10),
        crc: bytes.readUInt32LE(here + 16),
        packed: bytes.readUInt32LE(here + 20),
        size: bytes.readUInt32LE(here + 24),
        at: bytes.readUInt32LE(here + 42),
      });
      here = next;
    }
    return entries;
  }

  try {
    const entries = list();
    return {
      names: [...entries.keys()],
      has: (name) => entries.has(name),
      /** The bytes of one file in it, at most `max`. */
      read(name, max) {
        const entry = entries.get(name);
        if (!entry || entry.isLocked || ![0, 8].includes(entry.method) || entry.size > max) throw damaged();
        total += entry.size;
        if (total > maxTotal) throw new HttpError(400, 'What is in this zip is too large.');
        const local = bytesAt(entry.at, 30);
        if (local.readUInt32LE(0) !== LOCAL) throw damaged();
        const start = entry.at + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
        // Packing can make a small file a little larger, never much.
        if (entry.packed > entry.size * 1.1 + 1024) throw damaged();
        let bytes = bytesAt(start, entry.packed);
        if (entry.method === 8) {
          try {
            bytes = zlib.inflateRawSync(bytes, { maxOutputLength: Math.max(entry.size, 1) });
          } catch {
            throw damaged();
          }
        }
        if (bytes.length !== entry.size || zlib.crc32(bytes) !== entry.crc) throw damaged();
        return bytes;
      },
      close: () => fs.closeSync(fd),
    };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}
