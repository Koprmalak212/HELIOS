import { api } from '../api.js';
import { h } from '../dom.js';
import { moment, plural } from '../format.js';
import { empty, icon, toast } from '../ui.js';
import { lineDiff } from './diff.js';
import { showMarkdown } from './markdown-view.js';

const REASON = { manual: 'Kept on purpose', restore: 'Before a restore' };
const names = new Intl.ListFormat('en-GB');
/** Unchanged lines that stay around a change. */
const AROUND = 2;

/** Earlier versions of a star: a list, the text of one, and what would change if you restore it. */
export async function historyView(space, { params: [param], query }) {
  const id = Number(param);
  const path = `${space.path}/stars/${id}/versions`;
  let [{ versions }, { star: now }] = await Promise.all([api.get(path), api.get(`${space.path}/stars/${id}`)]);
  // From "Since you were last here": what changed since this version, the other way round from a restore.
  const isSince = query.get('view') === 'since';
  let mode = isSince ? 'since' : 'text';
  let shown = null;
  let asked = 0;
  let isLeft = false;

  const list = h('ul', { class: 'versions', 'aria-label': 'Versions' });
  const body = h('div', { class: 'version', tabindex: -1 });

  function drawList() {
    list.replaceChildren(...versions.map((version) => h('li', {}, h('button', {
      type: 'button', 'aria-current': shown?.id === version.id && 'true', onclick: () => choose(version.id),
    },
    h('strong', {}, moment(version.savedAt)),
    h('span', {}, version.people.length ? names.format(version.people) : 'Unknown'),
    REASON[version.reason] && h('span', { class: 'reason' }, REASON[version.reason])))));
  }

  function textPage() {
    const nodes = showMarkdown(space, now, shown.body).flat();
    return h('article', { class: 'note', 'aria-label': 'Text of this version' }, nodes.length ? nodes : h('p', { class: 'quiet' }, 'The star was empty.'));
  }

  function changesPage({ isForward = false } = {}) {
    const lines = isForward ? lineDiff(shown.body, now.body) : lineDiff(now.body, shown.body);
    if (lines.every((line) => line.type === 'same')) return h('p', { class: 'version-note' }, 'This is the same as the star is now.');
    const isNear = lines.map((_, i) => lines.slice(Math.max(0, i - AROUND), i + AROUND + 1).some((line) => line.type !== 'same'));
    const rows = [];
    for (let i = 0; i < lines.length; i += 1) {
      const { type, text } = lines[i];
      if (isNear[i]) rows.push(h(type === 'in' ? 'ins' : type === 'out' ? 'del' : 'span', {}, text || ' '));
      else {
        let end = i;
        while (end < lines.length && !isNear[end]) end += 1;
        rows.push(h('span', { class: 'skipped' }, `${plural(end - i, 'line')} the same`));
        i = end - 1;
      }
    }
    return [
      h('p', { class: 'version-note' }, isForward
        ? 'Since this version, the lines with + were added and the lines with − were taken out.'
        : 'Restoring brings back the lines with + and removes the lines with −.'),
      h('div', { class: 'changes', role: 'group', 'aria-label': 'Changes' }, rows),
    ];
  }

  function drawVersion() {
    if (!shown) return;
    const modes = h('div', { class: 'modes', role: 'group', 'aria-label': 'View' }, [['text', 'Text'], isSince && ['since', 'What changed since'], ['changes', 'Compare with now']].filter(Boolean).map(([name, label]) => h('button', {
      type: 'button', 'aria-pressed': String(mode === name), onclick: async () => {
        mode = name;
        await choose(shown.id, { isQuiet: true });
        body.querySelector('[aria-pressed=true]').focus();
      },
    }, label)));
    const restore = space.mayEdit && shown.body !== now.body && h('button', { type: 'button', class: 'button primary', onclick: async () => {
      restore.disabled = true;
      // What you typed just before has to be in the version that is kept.
      await space.settled();
      if (await space.attempt(() => api.post(`${path}/${shown.id}/restore`))) {
        space.app.go(space.starPath(id));
        toast('Restored. The text from before is in the history too.');
      } else restore.disabled = false;
    } }, 'Restore');
    body.replaceChildren(h('div', { class: 'version-head' }, modes, restore || null), ...[mode === 'text' ? textPage() : changesPage({ isForward: mode === 'since' })].flat());
  }

  async function choose(version, { isQuiet = false } = {}) {
    const thisOne = asked += 1;
    try {
      const [found, star] = await Promise.all([api.get(`${path}/${version}`), api.get(`${space.path}/stars/${id}`)]);
      if (thisOne !== asked) return;
      shown = found.version;
      now = star.star;
      history.replaceState(null, '', `?version=${version}${isSince ? '&view=since' : ''}`);
      drawList();
      drawVersion();
      body.scrollTop = 0;
      if (!isQuiet) list.querySelector('[aria-current]')?.focus();
    } catch (error) {
      if (thisOne === asked) toast(error.message);
    }
  }

  async function reload() {
    try {
      const fresh = await api.get(path);
      if (isLeft) return;
      const isFirst = !versions.length && fresh.versions.length;
      ({ versions } = fresh);
      if (isFirst) return space.app.reload();
      const hadFocus = list.contains(document.activeElement);
      drawList();
      if (hadFocus) list.querySelector('[aria-current]')?.focus();
    } catch {
      // The frame says when there is no connection, and the tree when the star is gone.
    }
  }

  const offs = [
    space.live.on('versions', ({ star }) => { if (star === id) reload(); }),
    space.on('tree', () => {
      if (space.star(id)) return;
      toast(`“${now.title}” was moved to Wreckage.`);
      space.app.go(space.base, { replace: true });
    }),
  ];
  drawList();
  if (versions.length) {
    const wanted = Number(query.get('version'));
    await choose(versions.some((version) => version.id === wanted) ? wanted : versions[0].id, { isQuiet: true });
  }

  return {
    title: `History of ${now.title}`,
    content: h('div', { class: 'history' },
      h('header', { class: 'history-head' },
        h('a', { class: 'button text square', href: space.starPath(id), 'aria-label': 'Back to the star', title: 'Back to the star' }, icon('back')),
        h('h1', {}, `History of ${now.title}`),
        space.mayEdit && h('button', { type: 'button', class: 'button', onclick: () => space.keepVersion(id) }, 'Keep a version now')),
      versions.length
        ? h('div', { class: 'history-body' }, list, body)
        : h('div', { class: 'narrow' }, empty('No versions yet', 'HELIOS keeps one every few minutes while somebody writes, and when they are done.'))),
    leave() {
      isLeft = true;
      asked += 1;
      offs.forEach((off) => off());
    },
  };
}
