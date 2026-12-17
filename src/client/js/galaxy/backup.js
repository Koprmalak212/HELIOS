import { api } from '../api.js';
import { h } from '../dom.js';
import { plural, when } from '../format.js';
import { ask, confirmButton, empty, field, form, icon, onDemand, toast } from '../ui.js';
import { aboutBackup, backupName, capital, forEditors } from './backups.js';
import { changedLines } from './changed-lines.js';

/** Stars that are there from the start. */
const AT_FIRST = 100;
const KINDS = [['changed', 'Changed'], ['renamed', 'Renamed'], ['moved', 'Moved'], ['deleted', 'Deleted since'], ['added', 'New since']];
const PARTS = { templates: 'templates', constellations: 'constellations', looks: 'the theme and CSS', plugins: 'plugins that were removed', comments: 'comments that were deleted' };
const list = new Intl.ListFormat('en-GB');
const places = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const place = (path) => (path.length ? path.join(' / ') : 'At the top');
const starts = (path, above) => above.every((name, i) => path[i] === name);

/** What is different about a star or a sector, seen from now. */
function difference({ kinds, now }) {
  if (kinds.includes('added')) return 'New since';
  if (kinds.includes('deleted')) return 'Deleted since';
  // A sector has its own name at the end of its path.
  const name = now.title ?? now.path.at(-1);
  const above = now.title ? now.path : now.path.slice(0, -1);
  return capital([
    kinds.includes('changed') && 'text changed',
    kinds.includes('renamed') && `now called “${name}”`,
    kinds.includes('moved') && (above.length ? `now in ${above.join(' / ')}` : 'now at the top'),
  ].filter(Boolean).join(', '));
}

/** The stars and sectors that differ, by the sector they were in. */
function bySector({ stars, sectors }) {
  const groups = new Map();
  const groupAt = (id, path) => {
    const key = id ?? `new ${path.join('\n')}`;
    if (!groups.has(key)) groups.set(key, { id, path, stars: [], sector: null });
    return groups.get(key);
  };
  for (const sector of sectors) groupAt(sector.id, sector.path).sector = sector;
  for (const star of stars) groupAt(star.sector, star.path).stars.push(star);
  return [...groups.values()].sort((a, b) => places.compare(a.path.join('\n'), b.path.join('\n')));
}

/** One backup: what changed since, and putting it back. */
export async function backupView(space, { params: [param], query }) {
  if (!space.mayEdit) return forEditors(space);
  const id = Number(param);
  const path = `${space.path}/backups/${id}`;
  let kind = KINDS.some(([name]) => name === query.get('show')) ? query.get('show') : null;
  const asked = () => `${path}${kind ? `?kind=${kind}` : ''}`;
  let found = await api.get(asked());
  const { backup } = found;
  const called = backupName(backup);
  let most = AT_FIRST;
  let isLeft = false;
  /** The stars whose lines are open, with what is in there. */
  const opened = new Map();

  const heading = h('h2', { id: 'since-title', tabindex: -1 }, 'What changed since');
  /** What was put back last, and the way to undo it. */
  const said = h('p', { class: 'backup-said' });
  const box = h('div', { class: 'backup-changes' });
  const actions = h('div', { class: 'form-actions' });

  /* Putting back */

  /** Puts something back, says what came of it, and shows what still differs. */
  async function putBack(what, button, words) {
    button.disabled = true;
    try {
      // What was typed a moment ago belongs to what is kept.
      await space.settled();
      const done = await api.post(`${path}/restore`, what);
      const result = done.isChanged
        ? words + (done.renamedTo ? ` It is called “${done.renamedTo}”, because the name was taken.` : '')
        : 'Everything there was like this already.';
      said.replaceChildren(result, ...done.isChanged
        ? [' ', h('a', { href: `${space.base}/backups/${done.before}` }, 'A backup from just before'), ' is kept for 30 days.']
        : []);
      // The line above the list can be far away in a long one.
      toast(result);
      if (what.star) opened.delete(what.star);
      else opened.clear();
      await space.refresh();
    } catch (error) {
      if (error.status === undefined) console.error(error);
      toast(error.message);
    }
    button.disabled = false;
    await reload({ after: what.star });
  }

  const within = ({ path: above }) => found.stars.filter((star) => star.id && starts(star.path, above)).length;

  async function putSectorBack(group, button) {
    const count = within(group);
    // Not all stars are here when there are very many, or when only one kind is shown.
    const isAll = !kind && found.total <= found.stars.length;
    const body = `${isAll && count ? `${count === 1 ? 'One star in it goes' : `${plural(count, 'star')} in it go`} back` : 'Every star that was in it goes back'} to how ${isAll && count === 1 ? 'it was' : 'they were'}. Newer stars stay where they are.`;
    if (await ask(`Put “${group.path.at(-1)}” back?`, body, 'Put it back')) await putBack({ sector: group.id }, button, `“${group.path.at(-1)}” is as it was.`);
  }

  async function putAllBack(button) {
    const { deleted, added } = found.counts;
    const changed = found.total - deleted - added;
    const body = [
      deleted && `${plural(deleted, 'deleted star comes', 'deleted stars come')} back.`,
      changed && `${plural(changed, 'star goes', 'stars go')} back to how ${changed === 1 ? 'it was' : 'they were'}.`,
      added && `${plural(added, 'newer star moves', 'newer stars move')} to Wreckage.`,
      found.parts.length && `${capital(list.format(found.parts.map((part) => PARTS[part])))} come back too.`,
      'Everybody in the crew sees this at once.',
    ].filter(Boolean).join(' ');
    if (await ask('Put the whole galaxy back?', body, 'Put everything back')) await putBack({ everything: true }, button, `${space.galaxy.name} is as it was.`);
  }

  /* The list */

  /** What putting a star back would change, under its row. */
  async function open(star, button, under) {
    const isOpen = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!isOpen));
    under.hidden = isOpen;
    if (isOpen) return opened.delete(star.id);
    if (opened.has(star.id)) return;
    opened.set(star.id, null);
    under.replaceChildren(h('p', { class: 'quiet' }, 'Loading…'));
    try {
      const { star: was, now } = await api.get(`${path}/stars/${star.id}`);
      const link = now && h('a', { href: space.starPath(now.id) }, 'Open the star as it is now');
      opened.set(star.id, now
        ? [
          h('p', { class: 'quiet' }, 'Putting it back adds the lines with + and removes the lines with −. ', link),
          changedLines(now.text, was.text) ?? h('p', { class: 'quiet' }, 'The text is the same.'),
        ]
        : was.text.trim() ? [h('div', { class: 'changes', role: 'group', 'aria-label': 'The text it had' }, was.text.split('\n').map((text) => h('span', {}, text || ' ')))]
          : [h('p', { class: 'quiet' }, 'The star was empty.')]);
      under.replaceChildren(...opened.get(star.id));
    } catch (error) {
      opened.delete(star.id);
      button.setAttribute('aria-expanded', 'false');
      under.hidden = true;
      toast(error.message);
    }
  }

  function starRow(star) {
    const text = [h('strong', {}, star.title), h('span', { class: 'quiet' }, difference(star))];
    if (star.kinds.includes('added')) return h('li', {}, h('a', { class: 'backup-star', href: space.starPath(star.now.id) }, h('span', { class: 'wreck-text' }, text)));
    const hasText = star.kinds.includes('changed') || star.kinds.includes('deleted');
    const isOpen = Boolean(opened.get(star.id));
    const under = h('div', { class: 'backup-lines', id: `lines-${star.id}`, hidden: !isOpen }, opened.get(star.id) ?? null);
    const button = hasText && h('button', { type: 'button', class: 'backup-star', 'aria-expanded': String(isOpen), 'aria-controls': under.id, onclick: () => open(star, button, under) },
      h('span', { class: 'wreck-text' }, text), icon('open', 18));
    const back = h('button', { type: 'button', class: 'button', 'data-back': star.id, 'aria-label': `Put back “${star.title}”`, onclick: () => putBack({ star: star.id }, back, `“${star.title}” is as it was.`) }, 'Put back');
    return h('li', {}, button || h('a', { class: 'backup-star', href: space.starPath(star.now.id) }, h('span', { class: 'wreck-text' }, text)), back, hasText && under);
  }

  function groupPart(group, stars) {
    // Only new stars: there is nothing to put back in it.
    const mayGoBack = group.id && (group.sector || group.stars.some((star) => star.id) || found.stars.some((star) => star.id && starts(star.path, group.path)));
    const back = mayGoBack && h('button', { type: 'button', class: 'button text', 'aria-label': `Put the sector back: “${group.path.at(-1)}”`, onclick: () => putSectorBack(group, back) }, 'Put the sector back');
    return h('section', { class: 'backup-group' },
      h('div', { class: 'backup-group-head' },
        h('h3', {}, place(group.path)),
        group.sector && h('span', { class: 'quiet' }, difference(group.sector)),
        back),
      stars.length > 0 && h('ul', { class: 'backup-stars' }, stars.map(starRow)));
  }

  function filters() {
    const there = KINDS.filter(([name]) => found.counts[name]);
    if (there.length < 2 && !kind) return null;
    const button = (name, label, count) => h('button', { type: 'button', 'aria-pressed': String(kind === name), onclick: async () => {
      kind = name;
      most = AT_FIRST;
      history.replaceState(null, '', kind ? `?show=${kind}` : location.pathname);
      await reload();
      box.querySelector('.modes [aria-pressed=true]')?.focus();
    } }, label, ' ', h('span', { class: 'quiet' }, count.toLocaleString('en')));
    return h('div', { class: 'modes', role: 'group', 'aria-label': 'Show' }, button(null, 'All', found.total), there.map(([name, label]) => button(name, label, found.counts[name])));
  }

  function draw() {
    const isSame = !found.total && !found.sectors.length && !found.parts.length;
    const all = kind ? found.counts[kind] : found.total;
    const parts = [];
    let room = most;
    for (const group of bySector({ stars: found.stars, sectors: kind ? [] : found.sectors })) {
      if (room <= 0) break;
      const stars = group.stars.slice(0, room);
      room -= Math.max(1, stars.length);
      parts.push(groupPart(group, stars));
    }
    const rest = found.stars.length - most;
    box.replaceChildren(...isSame
      ? [empty('Nothing changed since', 'The galaxy is the same as in this backup.')]
      : [
        filters(),
        ...parts,
        !found.total && !found.sectors.length && h('p', { class: 'quiet' }, 'The stars and sectors are the same.'),
        rest > 0 && h('button', { type: 'button', class: 'button text', onclick: () => {
          const seen = box.querySelectorAll('.backup-star').length;
          most = Infinity;
          draw();
          box.querySelectorAll('.backup-star')[seen]?.focus();
        } }, `Show ${rest.toLocaleString('en')} more`),
        rest <= 0 && all > found.stars.length && h('p', { class: 'quiet' }, `These are the first ${found.stars.length.toLocaleString('en')} of ${plural(all, 'star')}. Put a sector back to reach the others in it.`),
        found.parts.length > 0 && h('p', { class: 'backup-parts' }, `Also different: ${list.format(found.parts.map((part) => PARTS[part]))}. ${space.isOwner ? 'They come back when you put everything back.' : 'They come back when an owner puts everything back.'}`),
      ].filter(Boolean));
    drawActions(isSame);
  }

  /** Shows what differs now. After a star went back, the focus goes to the one that takes its place. */
  async function reload({ after } = {}) {
    const order = [...box.querySelectorAll('[data-back]')].map((one) => Number(one.dataset.back));
    const at = order.indexOf(after);
    try {
      const fresh = await api.get(asked());
      if (isLeft) return;
      found = fresh;
    } catch (error) {
      if (isLeft) return;
      toast(error.message);
      if (error.status === 404) space.app.go(`${space.base}/backups`, { replace: true });
      return;
    }
    // Whoever went on to something else meanwhile stays there.
    const wasInside = document.activeElement === document.body || box.contains(document.activeElement) || actions.contains(document.activeElement);
    draw();
    if (!wasInside || actions.contains(document.activeElement)) return;
    const next = at >= 0 && [...order.slice(at), ...order.slice(0, at).reverse()].map((star) => box.querySelector(`[data-back="${star}"]`)).find(Boolean);
    (next || heading).focus();
  }

  /* The backup as a whole */

  const copy = onDemand({ label: 'Open as a new galaxy' }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'copy-title' },
    h('h2', { id: 'copy-title' }, 'Open as a new galaxy'),
    h('p', {}, `You get a galaxy of your own with everything in this backup. Nobody else is in it, and ${space.galaxy.name} stays as it is.`),
    form({
      action: 'Open it',
      busy: 'Making the galaxy…',
      extra: h('button', { type: 'button', class: 'button text', onclick: close }, 'Cancel'),
      submit: async (values) => {
        const { galaxy } = await api.post(`${path}/galaxy`, values);
        if (isLeft) return toast(`“${galaxy.name}” is under Your galaxies.`);
        space.app.go(`/g/${galaxy.id}`);
        toast(`This is the new galaxy “${galaxy.name}”.`);
      },
    }, field('Name', h('input', { name: 'name', value: `${space.galaxy.name.slice(0, 60)} (${when(backup.madeAt).replace(/ \d\d:\d\d$/, '')})`.replace('(today)', '(backup)').slice(0, 80), maxlength: 80, autocomplete: 'off' })))));

  const everything = h('button', { type: 'button', class: 'button', onclick: () => putAllBack(everything) }, 'Put everything back');
  const remove = space.isOwner && confirmButton('Remove', 'Remove this backup for good?', async () => {
    await api.del(path);
    space.app.go(`${space.base}/backups`);
    toast('The backup is removed.');
  });
  function drawActions(isSame) {
    const wanted = [space.isOwner && !isSame && everything, copy.button, h('a', { class: 'button', href: `/api${path}/file`, download: '' }, 'Download'), remove].filter(Boolean);
    if (actions.childElementCount !== wanted.length) actions.replaceChildren(...wanted);
  }

  draw();
  return {
    title: `${called} · Backup of ${space.galaxy.name}`,
    content: h('div', { class: 'page backup-page' },
      h('div', { class: 'page-head' },
        h('a', { class: 'button text square', href: `${space.base}/backups`, 'aria-label': 'All backups', title: 'All backups' }, icon('back')),
        h('h1', {}, called)),
      h('p', { class: 'page-intro' }, aboutBackup(space, backup)),
      actions,
      copy.box,
      h('section', { class: 'card', 'aria-labelledby': 'since-title' }, heading, said, box)),
    leave() { isLeft = true; },
  };
}
