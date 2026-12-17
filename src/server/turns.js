/** How long the server works on something large before others get a turn, in milliseconds. */
const TURN = 40;

/** Does work(one) for each of `all`, in turns: others go in between. Each turn is one transaction. */
export async function inTurns(db, all, work) {
  const each = all[Symbol.iterator]();
  const some = db.transaction(() => {
    for (const until = performance.now() + TURN; performance.now() < until;) {
      const step = each.next();
      if (step.done) return true;
      work(step.value);
    }
    return false;
  });
  while (!some()) {
    await new Promise((resolve) => { setImmediate(resolve); });
    if (!db.open) throw new Error('HELIOS stopped.');
  }
}
