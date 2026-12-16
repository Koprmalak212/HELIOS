const KNOWN_GALAXIES = 20;

/**
 * Reads something from the text of every star in a galaxy, and remembers it. Reading every text of a large galaxy takes a
 * third of a second, so only the stars that changed since are read again. `isWorth` is SQL that says which bodies can have
 * it at all, and read(body) gives what is kept. The function it gives returns star → { at, found }, the star that changed
 * last first.
 */
export function starReader({ db }, { isWorth, read }) {
  // The index has all of this. A title is in the row itself, and reading those takes ten times as long.
  const when = db.prepare('SELECT id, updated_at FROM stars WHERE galaxy_id = ? ORDER BY updated_at DESC, id DESC').raw();
  const bodyOf = db.prepare(`SELECT CASE WHEN ${isWorth} THEN body ELSE '' END FROM stars WHERE id = ?`).pluck();
  const known = new Map();

  return (galaxyId) => {
    const before = known.get(galaxyId) ?? new Map();
    const fresh = new Map();
    for (const [starId, at] of when.iterate(galaxyId)) {
      const had = before.get(starId);
      fresh.set(starId, { at, found: had?.at === at ? had.found : null });
    }
    // Not inside iterate(): the connection is busy until that is done.
    for (const [starId, entry] of fresh) entry.found ??= read(bodyOf.get(starId));
    known.delete(galaxyId);
    known.set(galaxyId, fresh);
    if (known.size > KNOWN_GALAXIES) known.delete(known.keys().next().value);
    return fresh;
  };
}
