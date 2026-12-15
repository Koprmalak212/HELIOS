import { plainWords } from '../../../shared/markdown.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { plainDate, plural } from '../format.js';
import { empty, toast, uniqueId } from '../ui.js';
import { showWords } from './markdown-view.js';

const PAGE = 200; // tasks shown at a time
const GROUP_BY = 'helios.tasks-by';
const WAYS = { day: 'By day', star: 'By star' };
const DAILY = /^\d{4}-\d{2}-\d{2}$/;

const dayAfter = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The heading a task goes under when the list is by day. */
export function dayGroup(due, today) {
  if (!due) return 'No day';
  if (due < today) return 'Overdue';
  if (due === today) return 'Today';
  if (due === dayAfter(today, 1)) return 'Tomorrow';
  return due <= dayAfter(today, 7) ? 'In the next 7 days' : 'Later';
}
const DAYS = ['Overdue', 'Today', 'Tomorrow', 'In the next 7 days', 'Later', 'No day'];

/** Every open task in the galaxy, to tick off without opening its star. */
export async function tasksView(space) {
  let isShowingDone = false;
  let { today, tasks, hasMore } = await api.get(`${space.path}/tasks`);
  let way = localStorage.getItem(GROUP_BY) === 'star' ? 'star' : 'day';
  let limit = PAGE;
  let isLeft = false;
  const filter = { text: '', sector: '' };
  // What you ticked here stays in the list until you leave it, so that a slip can be undone.
  const ticked = new Map(); // key → { task, twins: open tasks in the same star with the same words }
  const keyOf = (task) => `${task.star} ${task.line} ${task.text}`;
  // While you are on this page the stars keep their order, so that no task moves away from under the pointer. New ones come on top.
  const places = new Map();
  const openTwins = (task) => tasks.filter((one) => one !== task && !one.isDone && one.star === task.star && one.text === task.text).length;

  const search = h('input', { type: 'search', placeholder: 'Filter tasks', 'aria-label': 'Filter tasks', oninput: () => { filter.text = search.value.trim().toLowerCase(); limit = PAGE; draw(); } });
  const sectorSelect = h('select', { 'aria-label': 'Sector', onchange: () => { filter.sector = sectorSelect.value; limit = PAGE; draw(); } });
  const doneBox = h('input', { type: 'checkbox', onchange: () => { isShowingDone = doneBox.checked; reload(); } });
  const ways = h('div', { class: 'modes', role: 'group', 'aria-label': 'Group tasks' }, Object.entries(WAYS).map(([name, label]) => h('button', {
    type: 'button', 'data-way': name, onclick: () => {
      way = name;
      localStorage.setItem(GROUP_BY, name);
      draw();
    },
  }, label)));
  const count = h('p', { class: 'quiet tasks-count', role: 'status' });
  const list = h('div', { class: 'tasks-list' });

  /* A new task goes into today's star, where the daily list is. */
  const words = h('input', { name: 'task', 'aria-label': 'New task', placeholder: 'Add a task to today’s star', autocomplete: 'off', maxlength: 500, enterkeyhint: 'done' });
  const add = h('form', {
    class: 'task-add',
    onsubmit: async (event) => {
      event.preventDefault();
      const text = words.value.trim();
      if (!text) return words.focus();
      words.disabled = true;
      try {
        const { id, isNew } = await api.post(`${space.path}/today`);
        if (isNew) await space.refresh();
        await api.post(`${space.path}/stars/${id}/text`, `- [ ] ${text}`, 'text/plain');
        words.value = '';
        await reload();
      } catch (error) {
        toast(error.message);
      }
      words.disabled = false;
      words.focus();
    },
  }, words, h('button', { class: 'button primary' }, 'Add task'));

  function drawSectors() {
    const sectors = space.sectors.map((sector) => [sector.id, space.names.pathOf(sector.id).join(' / ')]).sort((a, b) => a[1].localeCompare(b[1]));
    sectorSelect.replaceChildren(h('option', { value: '' }, 'All sectors'), ...sectors.map(([id, name]) => h('option', { value: String(id) }, name)));
    if (!sectors.some(([id]) => String(id) === filter.sector)) filter.sector = '';
    sectorSelect.value = filter.sector;
    sectorSelect.hidden = !sectors.length;
  }

  async function tick(task, box) {
    const isDone = box.checked;
    box.disabled = true;
    try {
      await api.put(`${space.path}/stars/${task.star}/tasks`, { line: task.line, text: task.text, isDone });
      task.isDone = isDone;
      ticked.set(keyOf(task), { task, twins: openTwins(task) });
    } catch (error) {
      toast(error.message);
      if (error.status === 409 || error.status === 404) return reload();
    }
    box.disabled = false;
    box.checked = task.isDone;
    box.closest('li').classList.toggle('done', task.isDone);
    box.focus();
    drawCount();
  }

  function dueChip(due) {
    const name = { [today]: 'Today', [dayAfter(today, 1)]: 'Tomorrow', [dayAfter(today, -1)]: 'Yesterday' }[due] ?? plainDate(due);
    return h('time', { class: due < today ? 'task-due late' : 'task-due', datetime: due }, due < today ? `Due ${name.toLowerCase() === 'yesterday' ? 'yesterday' : name}` : name);
  }

  function row(task, withStar) {
    const star = space.star(task.star);
    const id = uniqueId('task');
    const box = h('input', { type: 'checkbox', checked: task.isDone, disabled: !space.mayEdit, 'aria-labelledby': id, onchange: () => tick(task, box) });
    return h('li', { class: task.isDone ? 'done' : undefined },
      box,
      h('div', { class: 'task-words' },
        h('span', { id }, showWords(space, star, task.words)),
        withStar && h('a', { class: 'task-place', href: `${space.starPath(task.star)}?line=${task.line}` }, [star.title, plainWords(task.heading ?? '')].filter((name, i) => name && (!i || name !== star.title)).join(' › '))),
      task.due && way === 'star' && dueChip(task.due),
      task.due && way === 'day' && ['Overdue', 'In the next 7 days', 'Later'].includes(dayGroup(task.due, today)) && dueChip(task.due));
  }

  const isShown = (task) => {
    const star = space.star(task.star);
    return star && (!filter.sector || space.above(star.sectorId).includes(Number(filter.sector)))
      && (!filter.text || `${task.words} ${star.title}`.toLowerCase().includes(filter.text));
  };
  let shown = [];
  const drawCount = () => {
    const open = shown.filter((task) => !task.isDone).length;
    count.textContent = `${open ? plural(open, 'open task') : 'No open tasks'}${shown.length > open ? `, ${(shown.length - open).toLocaleString('en')} done` : ''}${hasMore ? '. Only the stars that changed last are in this list' : ''}`;
  };

  /** [[heading, tasks, star]], in the order of the page. */
  function groups() {
    if (way === 'day') {
      const byDay = Map.groupBy(shown.toSorted((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9')), (task) => dayGroup(task.due, today));
      return DAYS.filter((day) => byDay.has(day)).map((day) => [day, byDay.get(day)]);
    }
    const byStar = [...Map.groupBy(shown, (task) => task.star)].map(([id, of]) => [space.star(id).title, of, id]);
    // Daily stars first, the newest on top; then the stars that changed last, as they came.
    const isDaily = ([title]) => DAILY.test(title);
    return [...byStar.filter(isDaily).sort((a, b) => b[0].localeCompare(a[0])), ...byStar.filter((group) => !isDaily(group))];
  }

  function draw() {
    for (const button of ways.children) button.setAttribute('aria-pressed', String(button.dataset.way === way));
    const all = [...tasks, ...[...ticked.values()].map(({ task }) => task).filter((task) => !tasks.some((one) => keyOf(one) === keyOf(task)))];
    for (const { star } of all.toReversed()) if (!places.has(star)) places.set(star, -places.size);
    all.sort((a, b) => places.get(a.star) - places.get(b.star) || a.line - b.line);
    shown = all.filter(isShown);
    drawCount();
    if (!all.length) {
      list.replaceChildren(empty('No open tasks', space.mayEdit ? 'Type - [ ] in a star to make a task. Every task in this galaxy comes together here.' : 'Tasks in the stars of this galaxy come together here.'));
      return;
    }
    if (!shown.length) {
      list.replaceChildren(h('p', { class: 'quiet' }, 'No task matches these filters.'), h('button', { type: 'button', class: 'button', onclick: () => {
        Object.assign(filter, { text: '', sector: '' });
        search.value = '';
        sectorSelect.value = '';
        draw();
        search.focus();
      } }, 'Clear filters'));
      return;
    }
    let left = limit;
    list.replaceChildren(...groups().map(([title, of, star]) => {
      const rows = of.slice(0, left);
      left -= rows.length;
      const open = of.filter((task) => !task.isDone).length;
      return rows.length > 0 && h('section', { class: title === 'Overdue' ? 'late' : undefined },
        h('h2', {}, star ? h('a', { href: space.starPath(star) }, title) : title, h('span', { class: 'quiet', 'aria-label': plural(open, 'open task') }, String(open))),
        h('ul', {}, rows.map((task) => row(task, !star))));
    }).filter(Boolean));
    if (shown.length > limit) list.append(h('button', { type: 'button', class: 'button', onclick: () => { limit += PAGE; draw(); } }, `Show ${Math.min(PAGE, shown.length - limit)} more`));
  }

  let timer;
  async function reload() {
    clearTimeout(timer);
    try {
      const found = await api.get(`${space.path}/tasks${isShowingDone ? '?done=1' : ''}`);
      if (isLeft) return;
      ({ today, tasks, hasMore } = found);
      // A ticked task that is open again in its star, or whose star is gone, is not kept. With "Show done" the list has them all.
      for (const [key, { task, twins }] of ticked) if (isShowingDone || !space.star(task.star) || openTwins(task) > twins) ticked.delete(key);
      const focused = list.contains(document.activeElement) ? document.activeElement.getAttribute('aria-labelledby') && document.activeElement.closest('li')?.textContent : null;
      drawSectors();
      draw();
      if (focused) [...list.querySelectorAll('li')].find((one) => one.textContent === focused)?.querySelector('input')?.focus();
    } catch {
      // The page stays as it was.
    }
  }
  const reloadSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(reload, 1200);
  };
  const offs = [space.on('tree', reloadSoon), space.live.on('text', reloadSoon)];

  drawSectors();
  draw();
  return {
    title: `Tasks · ${space.galaxy.name}`,
    content: h('div', { class: 'page tasks-page' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Tasks'), ways),
      space.mayEdit && add,
      h('div', { class: 'properties-filters' }, search, sectorSelect, h('label', { class: 'check' }, doneBox, 'Show done')),
      count,
      list),
    leave() {
      isLeft = true;
      clearTimeout(timer);
      offs.forEach((off) => off());
    },
  };
}
