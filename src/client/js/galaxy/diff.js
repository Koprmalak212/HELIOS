// Beyond this many comparisons the changed part is shown as a whole.
const MOST = 4_000_000;

/** What changes when one text becomes another, per line: [{ type: 'same' | 'out' | 'in', text }]. */
export function lineDiff(from, to) {
  const [a, b] = [from.split('\n'), to.split('\n')];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const all = (lines, type) => lines.map((text) => ({ type, text }));
  const [old, fresh] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  return [...all(a.slice(0, start), 'same'), ...middle(old, fresh, all), ...all(a.slice(a.length - end), 'same')];
}

/** The longest common lines, by dynamic programming. */
function middle(old, fresh, all) {
  const [n, m] = [old.length, fresh.length];
  if (!n || !m || n * m > MOST) return [...all(old, 'out'), ...all(fresh, 'in')];
  const width = m + 1;
  const common = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      common[i * width + j] = old[i] === fresh[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  const result = [];
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && old[i] === fresh[j]) {
      result.push({ type: 'same', text: old[i] });
      i += 1;
      j += 1;
    } else if (i < n && (j === m || common[(i + 1) * width + j] >= common[i * width + j + 1])) result.push({ type: 'out', text: old[i++] });
    else result.push({ type: 'in', text: fresh[j++] });
  }
  return result;
}
