const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** How well the words fit a text: 0 is not at all. Letters may be skipped, as in "ttn" for "Titan". */
function fit(words, text) {
  const at = text.indexOf(words);
  if (at === 0) return words.length === text.length ? 6 : 5;
  if (at > 0) return /[\p{L}\p{N}]/u.test(text[at - 1]) ? 3 : 4;
  let from = 0;
  for (const letter of words.replace(/\s/g, '')) {
    from = text.indexOf(letter, from) + 1;
    if (!from) return 0;
  }
  return 1;
}

/** The items that fit what was typed, best first. textsOf(item) gives its name, then what else may match. */
export function search(items, typed, textsOf) {
  const words = fold(typed.trim());
  if (!words) return items;
  return items
    .map((item) => {
      const [name, ...others] = textsOf(item).map(fold);
      const score = fit(words, name);
      return { item, name, score: score > 1 ? score : Math.max(score, ...others.map((other) => (other.includes(words) ? 2 : 0))) };
    })
    .filter(({ score }) => score)
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length)
    .map(({ item }) => item);
}
