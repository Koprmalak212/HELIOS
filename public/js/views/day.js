import { api } from '../api.js';
import { sunArc } from '../arc.js';
import { h } from '../dom.js';
import { addDays, ENERGY, fullDate, KIND, longDate, MOOD, RATING, shortDate } from '../format.js';
import { findLocation } from '../location.js';
import { choices, confirmButton, empty, field, form, icon, scale, sun, toast } from '../ui.js';

const DONE = [['yes', 'Yes'], ['partly', 'Partly'], ['no', 'No']];

const scored = (name, value, words) => h('div', { class: 'scored' },
  sun(value, 34), h('div', {}, h('dt', {}, name), h('dd', {}, words[value - 1], ' ', h('small', {}, `${value} of 5`))));

function morningForm(entry) {
  return [
    h('div', { class: 'pair' },
      scale('mood', 'Mood', MOOD, entry?.mood),
      scale('energy', 'Energy', ENERGY, entry?.energy)),
    field('Hours slept', h('input', {
      name: 'sleepHours', class: 'short', inputmode: 'decimal', value: entry?.sleepHours ?? '', placeholder: '7.5',
    }), { optional: true }),
    field('Today I want to…', h('input', { name: 'intention', maxlength: 280, value: entry?.intention ?? '' }), { optional: true }),
  ];
}

function morningRead(entry) {
  return [
    h('dl', { class: 'scores' },
      scored('Mood', entry.mood, MOOD),
      scored('Energy', entry.energy, ENERGY),
      entry.sleepHours !== null && h('div', { class: 'scored' }, h('div', {}, h('dt', {}, 'Slept'), h('dd', {}, `${entry.sleepHours} h`)))),
    entry.intention && h('div', { class: 'said' }, h('h3', {}, 'Today I want to…'), h('p', { class: 'lead' }, entry.intention)),
  ];
}

function eveningForm(entry, day) {
  return [
    scale('rating', 'How was the day?', RATING, entry?.rating),
    day.morning?.intention && choices('intentionDone', `You wanted to: ${day.morning.intention}. Did you?`, DONE, entry?.intentionDone),
    field('One win', h('input', { name: 'win', maxlength: 280, value: entry?.win ?? '' }), { optional: true }),
    field('Note', h('textarea', { name: 'note', rows: 6, maxlength: 10_000, value: entry?.note ?? '' }), { optional: true }),
  ];
}

function eveningRead(entry, day) {
  const done = DONE.find(([key]) => key === entry.intentionDone)?.[1];
  return [
    h('dl', { class: 'scores' },
      scored('Day', entry.rating, RATING),
      done && h('div', { class: 'scored' }, h('div', {},
        h('dt', {}, 'Intention done'), h('dd', {}, done)))),
    entry.win && h('div', { class: 'said' }, h('h3', {}, 'One win'), h('p', { class: 'lead' }, entry.win)),
    entry.note && h('div', { class: 'said' }, h('h3', {}, 'Note'), h('p', { class: 'note' }, entry.note)),
  ];
}

const PARTS = {
  morning: { edit: morningForm, read: morningRead },
  evening: { edit: eveningForm, read: eveningRead },
};

function entryCard(app, day, kind) {
  const entry = day[kind];
  const card = h('section', { class: 'card entry', id: kind, tabindex: '-1', 'aria-labelledby': `${kind}-title` });
  const title = h('h2', { id: `${kind}-title` }, KIND[kind]);

  const read = () => card.replaceChildren(
    h('header', {}, title, h('span', { class: 'quiet' }, entry.written.date === day.date
      ? entry.written.time : `${shortDate(entry.written.date)}, ${entry.written.time}`)),
    ...PARTS[kind].read(entry, day).filter(Boolean),
    h('footer', {},
      h('button', { type: 'button', class: 'button text', onclick: () => { edit(); card.querySelector('input:checked').focus(); } }, 'Edit'),
      confirmButton('Delete', `Delete this ${kind === 'morning' ? 'check-in' : 'wrap-up'}?`, async () => {
        await api.del(`/entries/${day.date}/${kind}`);
        toast(`${KIND[kind]} deleted.`);
        await app.reload();
      })));

  const edit = () => card.replaceChildren(h('header', {}, title), form({
    action: entry ? 'Save changes' : kind === 'morning' ? 'Save check-in' : 'Save wrap-up',
    guard: true,
    extra: entry && h('button', { type: 'button', class: 'button text', onclick: () => { read(); card.focus(); } }, 'Cancel'),
    submit: async (values) => {
      if (values.sleepHours) values.sleepHours = values.sleepHours.trim().replace(',', '.');
      const updated = await api.put(`/entries/${day.date}/${kind}`, values);
      toast(`${KIND[kind]} saved.`);
      refresh(app, updated, kind);
    },
  }, ...PARTS[kind].edit(entry, day).filter(Boolean)));

  if (entry) read();
  else edit();
  return card;
}

/** Shows saved data without touching the other card, which may hold a half-written entry. */
function refresh(app, day, savedKind) {
  document.querySelector('.sky, .no-sky')?.replaceWith(skyPanel(app, day));
  const card = entryCard(app, day, savedKind);
  document.getElementById(savedKind).replaceWith(card);
  card.focus({ preventScroll: true });
}

function skyPanel(app, day) {
  if (day.sun) return sunArc(day);
  const problem = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const locate = h('button', { type: 'button', class: 'button primary', onclick: async () => {
    locate.disabled = true;
    try {
      const { displayName } = app.user;
      const { timeZone: timezone } = Intl.DateTimeFormat().resolvedOptions();
      app.user = (await api.put('/settings', { displayName, timezone, ...await findLocation() })).user;
      refreshSky(app, await api.get(`/day/${day.date}`));
    } catch (error) {
      problem.textContent = error.message;
      problem.hidden = false;
      locate.disabled = false;
    }
  } }, 'Use my location');
  return h('section', { class: 'card no-sky' },
    empty('Where is your sun?', 'Add your location to see sunrise, sunset and your entries along the day.',
      locate, h('a', { class: 'button', href: '/settings' }, 'Enter it in settings')),
    problem);
}

function refreshSky(app, day) {
  document.querySelector('.no-sky').replaceWith(skyPanel(app, day));
}

export async function dayView(app, { params: [date] }) {
  const day = await api.get(`/day/${date ?? 'today'}`);
  const isToday = day.date === day.today;
  const isFuture = day.date > day.today;

  return {
    title: isToday ? 'Today' : longDate(day.date),
    content: h('div', { class: 'day' },
      h('div', { class: 'page-head' },
        h('h1', {}, day.date.slice(0, 4) === day.today.slice(0, 4) ? longDate(day.date) : fullDate(day.date)),
        h('div', { class: 'stepper' },
          !isToday && h('a', { class: 'button', href: '/' }, 'Today'),
          h('a', { class: 'button square', href: `/day/${addDays(day.date, -1)}`, 'aria-label': 'Previous day' }, icon('previous')),
          h('a', { class: 'button square', href: `/day/${addDays(day.date, 1)}`, 'aria-label': 'Next day' }, icon('next')))),
      skyPanel(app, day),
      h('div', { class: 'columns' },
        isFuture
          ? h('section', { class: 'card' }, empty('This day has not started yet', 'You can write its check-in and wrap-up once it does.'))
          : [h('div', { class: 'stack' }, entryCard(app, day, 'morning')), entryCard(app, day, 'evening')])),
  };
}
