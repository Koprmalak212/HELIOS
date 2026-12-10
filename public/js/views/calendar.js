import { api } from '../api.js';
import { h } from '../dom.js';
import { eventForm } from '../event-form.js';
import { addDays, addMonths, longDate, monthName, plural, RATING, shortDate } from '../format.js';
import { importCard } from '../import-card.js';
import { icon, sun, toast } from '../ui.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SHOWN = 2;

function dayCell(date, { rating, written, events, today }) {
  const level = rating ?? 0;
  const label = [
    longDate(date),
    date === today && 'today',
    rating ? `rated ${rating} of 5, ${RATING[rating - 1].toLowerCase()}` : written && 'written, not rated',
    events.length > 0 && `${plural(events.length, 'event')}: ${events.map((event) => event.title).join(', ')}`,
  ].filter(Boolean).join('. ');
  const classes = ['cell', date === today && 'today', date > today && 'future', written && !rating && 'written'];

  return h('li', {}, h('a', { class: classes.filter(Boolean).join(' '), href: `/day/${date}`, 'aria-label': label },
    h('span', { class: `day-sun level-${level}` }, sun(level, 44), h('span', {}, String(Number(date.slice(8))))),
    events.length > 0 && h('span', { class: 'chips' },
      events.slice(0, SHOWN).map((event) => h('span', { class: `chip ${event.source}` },
        event.time && h('span', { class: 'chip-time' }, `${event.time} `), event.title)),
      events.length > SHOWN && h('span', { class: 'more' },
        `+${events.length - SHOWN}`, h('span', { class: 'more-word' }, ' more')))));
}

const legend = () => h('div', { class: 'legend' },
  h('span', {}, 'Rough', [1, 2, 3, 4, 5].map((level) => sun(level, 22)), 'Great'),
  h('span', { class: 'legend-written' }, sun(0, 22), 'Written, not rated'),
  h('span', {}, h('i', { class: 'key manual' }), 'Your events'),
  h('span', {}, h('i', { class: 'key ics' }), 'Imported events'));

export async function calendarView(app, { params: [wanted] }) {
  const month = wanted ?? (await api.get('/day/today')).today.slice(0, 7);
  const data = await api.get(`/calendar/${month}`);
  const { today } = data;
  const isThisMonth = month === today.slice(0, 7);
  const entries = new Map(data.days.map((day) => [day.date, day]));
  const events = Map.groupBy(data.events, (event) => event.date);

  const dates = [];
  for (let date = `${month}-01`; date.startsWith(month); date = addDays(date, 1)) dates.push(date);
  const firstColumn = ((new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

  const grid = h('ol', { class: 'month' }, dates.map((date) => dayCell(date, {
    today, rating: entries.get(date)?.rating, written: entries.has(date), events: events.get(date) ?? [],
  })));
  grid.firstElementChild.style.gridColumnStart = firstColumn;

  return {
    title: monthName(month),
    content: h('div', {},
      h('div', { class: 'page-head' },
        h('h1', {}, monthName(month)),
        h('div', { class: 'stepper' },
          !isThisMonth && h('a', { class: 'button', href: '/calendar' }, 'This month'),
          h('a', { class: 'button square', href: `/calendar/${addMonths(month, -1)}`, 'aria-label': 'Previous month' }, icon('previous')),
          h('a', { class: 'button square', href: `/calendar/${addMonths(month, 1)}`, 'aria-label': 'Next month' }, icon('next')))),
      h('div', { class: 'with-aside' },
        h('section', { class: 'card calendar', 'aria-label': 'Days' },
          h('div', { class: 'weekdays', 'aria-hidden': 'true' }, WEEKDAYS.map((name) => h('span', {}, name))),
          grid,
          legend()),
        h('div', { class: 'stack' },
          h('section', { class: 'card', 'aria-labelledby': 'add-title' },
            h('h2', { id: 'add-title' }, 'Add an event'),
            eventForm({
              date: isThisMonth ? today : `${month}-01`,
              saved: async (event) => {
                toast(`${event.title} added on ${shortDate(event.date)}.`);
                await app.go(`/calendar/${event.date.slice(0, 7)}`, { replace: event.date.startsWith(month) });
              },
            })),
          importCard(app, data.importedCount)))),
  };
}
