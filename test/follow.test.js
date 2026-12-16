import assert from 'node:assert/strict';
import { test } from 'node:test';
import { follower } from '../src/client/js/galaxy/follow.js';

/** A follower with fake people, pages and timers, and what it did. */
function setUp(options = {}) {
  const done = { went: [], stopped: [] };
  const unknown = new Set(); // stars this browser does not know yet
  let people = [];
  let timers = [];
  const follow = follower({
    ...options,
    others: () => people,
    go: (star) => {
      done.went.push(star);
      return !unknown.has(star);
    },
    stopped: (why, person) => done.stopped.push([why, person?.name]),
    wait: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clear: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
  });
  return {
    follow,
    done,
    unknown,
    set: (list) => { people = list; follow.peopleChanged(); },
    runTimers: () => { const now = timers; timers = []; now.forEach(({ fn }) => fn?.()); },
  };
}
const sam = (star, id = 7) => ({ id, userId: 2, name: 'Sam', star });

test('following goes where the other goes, from star to star', () => {
  const { follow, done, set } = setUp();
  set([sam(10)]);
  follow.start(2, 5);
  assert.equal(follow.userId, 2);
  assert.deepEqual(done.went, [10], 'to where they are now');
  follow.pageShown(10);
  set([sam(11)]);
  assert.deepEqual(done.went, [10, 11]);
  follow.pageShown(11);
  // Moving the cursor or writing in the same star is not a new place.
  set([sam(11)]);
  assert.deepEqual(done.went, [10, 11]);
  assert.deepEqual(done.stopped, []);
  // Where they are not in a star, you stay where you are and keep following.
  set([sam(null)]);
  assert.deepEqual(done.went, [10, 11]);
  assert.equal(follow.userId, 2);
  set([sam(12)]);
  assert.deepEqual(done.went, [10, 11, 12]);
});

test('going somewhere yourself stops following', () => {
  const { follow, done, set } = setUp();
  set([sam(10)]);
  follow.start(2, null);
  follow.pageShown(10);
  follow.pageShown(30);
  assert.equal(follow.userId, null);
  assert.deepEqual(done.stopped, [['yourself', 'Sam']]);
  set([sam(11)]);
  assert.deepEqual(done.went, [10], 'nothing after it stopped');
});

test('a page that was on its way when they moved on does not count as going yourself', () => {
  const { follow, done, set } = setUp();
  set([sam(10)]);
  follow.start(2, null);
  set([sam(11)]);
  follow.pageShown(10);
  follow.pageShown(11);
  assert.equal(follow.userId, 2);
  assert.deepEqual(done.stopped, []);
  // Already there: nothing to do.
  const other = setUp();
  other.set([sam(10)]);
  other.follow.start(2, 10);
  assert.deepEqual(other.done.went, []);
});

test('when they leave the galaxy, following stops after a moment, unless they come back', () => {
  const { follow, done, set, runTimers } = setUp();
  set([sam(10)]);
  follow.start(2, 10);
  set([]);
  // A reload is a short absence.
  set([sam(10, 8)]);
  runTimers();
  assert.equal(follow.userId, 2);
  set([]);
  runTimers();
  assert.equal(follow.userId, null);
  assert.deepEqual(done.stopped, [['left', 'Sam']]);
});

test('following yourself, or somebody who is not there, does not start', () => {
  const { follow, done, set } = setUp();
  set([sam(10)]);
  assert.equal(follow.start(3, null), false);
  assert.equal(follow.userId, null);
  assert.deepEqual(done.went, []);
  assert.equal(follow.start(2, null), true);
  follow.stop();
  assert.equal(follow.userId, null);
  assert.deepEqual(done.stopped, [['asked', 'Sam']]);
});

test('the same page drawn again is not going somewhere, but another page without a star is', () => {
  const { follow, done, set } = setUp();
  set([sam(null)]);
  follow.start(2, 10, '/star/10');
  follow.pageShown(10, '/star/10');
  assert.equal(follow.userId, 2, 'switching to Edit draws the page again');
  follow.pageShown(null, '/tags');
  assert.deepEqual(done.stopped, [['yourself', 'Sam']]);
  const other = setUp();
  other.set([sam(null)]);
  other.follow.start(2, null, '/tags');
  other.follow.pageShown(null, '/search');
  assert.equal(other.follow.userId, null);
});

test('a star that is new to the follower is gone to as soon as the follower knows it', () => {
  const { follow, done, set, unknown } = setUp();
  set([sam(10)]);
  follow.start(2, 10);
  unknown.add(20);
  set([sam(20)]);
  assert.deepEqual(done.went, [20], 'tried, but the tree has not arrived yet');
  unknown.delete(20);
  follow.retry();
  assert.deepEqual(done.went, [20, 20]);
  follow.pageShown(20);
  assert.deepEqual(done.stopped, []);
});

test('a page that was left behind on the way does not keep you from going back to it', () => {
  const { follow, done, set } = setUp();
  set([sam(10)]);
  follow.start(2, 5);
  // They move on before page 10 is drawn, so the page for 10 is never shown.
  set([sam(11)]);
  follow.pageShown(11);
  set([sam(10)]);
  assert.deepEqual(done.went, [10, 11, 10]);
});

test('while you type something that is not saved, following waits, and says so once', () => {
  let isBusy = true;
  const held = [];
  const { follow, done, set } = setUp({ isBusy: () => isBusy, held: (star, person) => held.push([star, person.name]) });
  set([sam(10)]);
  follow.start(2, 5);
  set([sam(10)]);
  assert.deepEqual(done.went, []);
  assert.deepEqual(held, [[10, 'Sam']]);
  isBusy = false;
  follow.retry();
  assert.deepEqual(done.went, [10]);
  assert.equal(follow.userId, 2);
});
