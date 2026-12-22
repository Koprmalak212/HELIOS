import { monthAfter, monthOf, weeksOfMonth } from '../../../shared/periods.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { todayIn } from '../format.js';
import { icon, toast } from '../ui.js';
import { locale, tr } from '../../../shared/i18n.js';

const WEEK = [tr`Mon`, tr`Tue`, tr`Wed`, tr`Thu`, tr`Fri`, tr`Sat`, tr`Sun`];
const WEEK_LONG = [tr`Monday`, tr`Tuesday`, tr`Wednesday`, tr`Thursday`, tr`Friday`, tr`Saturday`, tr`Sunday`];
const monthName = new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayName = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

const utc = (date) => new Date(`${date}T00:00:00Z`);
/** The daily stars of a month as a calendar, with the stars of its weeks and of the month itself. Editors light any of them from it. */
export async function dailyView(space, { query }) {
  const asked = query.get('month');
  const month = /^\d{4}-\d{2}$/.test(asked ?? '') ? asked : monthOf(todayIn(space.app.user.timezone));
  const { days, today, weeks: weekStars = [], star: monthStar = null } = await api.get(`${space.path}/daily?month=${month}`);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const go = (to) => space.app.go(`${space.base}/daily?month=${to}`);

  async function light(route, body, button) {
    button.disabled = true;
    try {
      const found = await api.post(`${space.path}/${route}`, body);
      if (found.carried) toast(tr`${found.carried === 1 ? tr`One open task is` : tr`${found.carried} open tasks are`} carried over.`);
      space.app.go(`${space.starPath(found.id)}${found.isNew ? '?write' : ''}`);
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  }

  function cell(date) {
    const day = byDate.get(date);
    const number = String(Number(date.slice(8)));
    const label = dayName.format(utc(date));
    const isToday = date === today;
    const props = isToday ? { 'aria-current': 'date' } : {};
    if (day) {
      const tasks = day.open ? tr`${day.open} open` : day.done ? tr`all done` : '';
      const said = day.open ? (day.open === 1 ? tr`${label}, 1 open task` : tr`${label}, ${day.open} open tasks`) : day.done ? tr`${label}, all tasks done` : label;
      return h('td', { class: isToday ? 'has-star today' : 'has-star' },
        h('a', { href: space.starPath(day.id), ...props, 'aria-label': said },
          h('span', { class: 'day-number' }, number),
          h('span', { class: 'day-star', 'aria-hidden': 'true' }, icon('star', 14)),
          tasks && h('span', { class: day.open ? 'day-tasks open' : 'day-tasks', 'aria-hidden': 'true' }, tasks)));
    }
    if (!space.mayEdit) return h('td', { class: isToday ? 'today' : undefined }, h('span', { class: 'day-number', ...props }, number));
    const button = h('button', { type: 'button', ...props, 'aria-label': tr`Light the star of ${label}`, title: tr`Light the star of this day`, onclick: () => light('daily', { date }, button) },
      h('span', { class: 'day-number' }, number), h('span', { class: 'day-light', 'aria-hidden': 'true' }, icon('plus', 14)));
    return h('td', { class: isToday ? 'today' : undefined }, button);
  }

  const tasksText = ({ open, done }) => (open ? tr`${open} open` : done ? tr`all done` : '');
  /** The star of a week, at the start of its row. */
  function weekCell(week) {
    const star = weekStars.find((one) => one.week === week);
    const short = week.slice(5);
    const label = tr`Week ${Number(short.slice(1))}`;
    if (star) {
      const tasks = tasksText(star);
      return h('th', { scope: 'row', class: 'week has-star' }, h('a', { href: space.starPath(star.id), 'aria-label': `${label}${tasks ? `, ${tasks}` : ''}` },
        h('span', { class: 'day-number' }, short), tasks && h('span', { class: star.open ? 'day-tasks open' : 'day-tasks', 'aria-hidden': 'true' }, tasks)));
    }
    if (!space.mayEdit) return h('th', { scope: 'row', class: 'week' }, h('span', { class: 'day-number', 'aria-label': label }, short));
    const button = h('button', { type: 'button', 'aria-label': tr`Light the star of ${label.toLowerCase()}`, title: tr`Light the star of this week`, onclick: () => light('weekly', { week }, button) },
      h('span', { class: 'day-number' }, short));
    return h('th', { scope: 'row', class: 'week' }, button);
  }
  function monthLink() {
    if (monthStar) return h('a', { class: 'button', href: space.starPath(monthStar.id) }, icon('star', 16), tr`Monthly star`);
    if (!space.mayEdit) return null;
    const button = h('button', { type: 'button', class: 'button', title: tr`Light the star of ${title}`, onclick: () => light('monthly', { month }, button) }, icon('plus', 16), tr`Monthly star`);
    return button;
  }

  // Weeks start on Monday. Days of the months around it are empty.
  const first = utc(`${month}-01`);
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const before = (first.getUTCDay() + 6) % 7;
  const slots = [...Array(before).fill(null), ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (slots.length % 7) slots.push(null);
  const weeks = Array.from({ length: slots.length / 7 }, (_, i) => slots.slice(i * 7, i * 7 + 7));

  const names = weeksOfMonth(month);

  const title = monthName.format(first);
  const heading = h('h1', { tabindex: -1 }, tr`Daily stars`);
  const count = days.length;
  const open = days.reduce((total, day) => total + day.open, 0);
  return {
    title: tr`${title} · Daily stars`,
    content: h('div', { class: 'page daily-page' },
      h('div', { class: 'page-head' }, heading,
        h('nav', { class: 'month-nav', 'aria-label': tr`Months` },
          h('button', { type: 'button', class: 'button text square', 'aria-label': tr`Previous month`, title: tr`Previous month`, onclick: () => go(monthAfter(month, -1)) }, icon('back')),
          h('p', { class: 'month-name', 'aria-live': 'polite' }, title),
          h('button', { type: 'button', class: 'button text square next', 'aria-label': tr`Next month`, title: tr`Next month`, onclick: () => go(monthAfter(month, 1)) }, icon('back')),
          monthOf(today) !== month && h('button', { type: 'button', class: 'button', onclick: () => go(monthOf(today)) }, tr`This month`))),
      h('div', { class: 'daily-summary' }, h('p', { class: 'quiet' }, count
        ? tr`${count === 1 ? tr`One daily star` : tr`${count} daily stars`} this month${!open ? '' : open === 1 ? tr`, with 1 open task` : tr`, with ${open} open tasks`}.`
        : tr`No daily stars this month.${space.mayEdit ? tr` Choose a day to light its star.` : ''}`), monthLink()),
      h('section', { class: 'card daily-month' },
        h('table', { class: 'month' },
          h('caption', { class: 'visually-hidden' }, title),
          h('thead', {}, h('tr', {}, h('th', { scope: 'col', class: 'week' }, tr`Week`), WEEK.map((name, i) => h('th', { scope: 'col', abbr: WEEK_LONG[i] }, name)))),
          h('tbody', {}, weeks.map((week, i) => h('tr', {}, weekCell(names[i]), week.map((date) => (date ? cell(date) : h('td', { class: 'outside' })))))))),
    ),
  };
}
