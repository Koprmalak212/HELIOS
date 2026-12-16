import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cursorToShow } from '../src/client/js/galaxy/editor-cursors.js';

test('the cursor of the person you follow is brought into sight, also far down, but not while you type', () => {
  const cursors = new Map([[7, { anchor: 'a7', head: 'h7' }], [8, { anchor: 'a8', head: 'h8' }]]);
  const decode = (position) => ({ h7: 5000, h8: 12 })[position] ?? null;
  const base = { cursors, followed: 7, decode, hasFocus: false, typedAt: 0, now: 10_000 };
  // There is no element for a cursor outside the part of the note on screen; the place in the text is enough.
  assert.equal(cursorToShow(base), 5000);
  assert.equal(cursorToShow({ ...base, followed: null }), null);
  assert.equal(cursorToShow({ ...base, followed: 9 }), null);
  // You are typing in the same note: your own place stays.
  assert.equal(cursorToShow({ ...base, hasFocus: true, typedAt: 9_000 }), null);
  assert.equal(cursorToShow({ ...base, hasFocus: true, typedAt: 5_000 }), 5000);
  assert.equal(cursorToShow({ ...base, decode: () => null }), null);
});
