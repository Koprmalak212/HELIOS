import { api } from '../api.js';
import { sunArc } from '../arc.js';
import { h } from '../dom.js';
import { eventForm } from '../event-form.js';
import { addDays, clock, ENERGY, fullDate, KIND, longDate, MOOD, RATING, shortDate } from '../format.js';
import { findLocation } from '../location.js';
import { noteText, suggestLinks } from '../note-text.js';
import { pauseButton } from '../sun-show.js';
import { choices, confirmButton, empty, field, form, icon, scale, star, toast } from '../ui.js';

const DONE = [['yes', 'Yes'], ['partly', 'Partly'], ['no', 'No']];

const fact = (name, value) => h('div', { class: 'scored' }, h('div', {}, h('dt', {}, name), h('dd', {}, value)));
const scored = (name, value, words) => h('div', { class: 'scored' },
  star(value, 34), h('div', {}, h('dt', {}, name), h('dd', {}, words[value - 1], ' ', h('small', {}, `${value} of 5`))));
const said = (name, content, titled = false) => content && h('div', { class: 'said' },
  h('h3', { class: titled && 'titled' }, name), h('p', { class: 'journal' }, content));

export async function dayView(app, { params: [date] }) {
  let day = await api.get(`/day/${date ?? 'today'}`);
  const isToday = day.date === day.today;
  const isFuture = day.date > day.today;

  // Each part of the page can be redrawn on its own, so saving one form never
  // clears what is half-written in another.
  const parts = {};
  const redraw = (name, draw) => {
    const node = draw();
    parts[name]?.replaceWith(node);
    parts[name] = node;
    return node;
  };

  /* Daylight */

  /** Today shows the sky as it is now, another day the sky at its last entry, or at noon without one. */
  const skyMoment = () => day.now ?? day.evening?.written.minutes ?? day.morning?.written.minutes ?? day.sun.noon.minutes;
  const drawSkyNote = () => redraw('skyNote', () => {
    const pause = pauseButton();
    return h('div', { class: 'sky-note', hidden: !day.sun },
      day.sun && h('p', {}, pause.hidden ? `The stars over you at ${clock(skyMoment())}` : `The stars over you from ${clock(skyMoment())} on`), pause);
  });
  const drawSky = () => {
    if (parts.skyNote) drawSkyNote();
    return redraw('sky', () => (day.sun ? sunArc(day, skyMoment(), app.user.lat) : askLocation()));
  };

  function askLocation() {
    const problem = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const locate = h('button', { type: 'button', class: 'button primary', onclick: async () => {
      locate.disabled = true;
      try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const settings = { displayName: app.user.displayName, timezone, ...await findLocation() };
        app.user = (await api.put('/settings', settings)).user;
        day = await api.get(`/day/${day.date}`);
        drawSky();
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

  /* Check-in and wrap-up */

  const drawIntentionQuestion = (value) => redraw('intentionQuestion', () => {
    const intention = day.morning?.intention;
    return intention
      ? choices('intentionDone', ['This morning you wanted to: ', h('q', { class: 'journal' }, intention), '. Did you?'], DONE, value)
      : h('div', { hidden: true });
  });

  const drawEventChoice = (chosen) => redraw('eventChoice', () => {
    // The attached event may have moved to another day since.
    const options = chosen && !day.events.some((event) => event.id === chosen.id) ? [...day.events, chosen] : day.events;
    if (!options.length) return h('div', { hidden: true });
    return field('Attach to an event', h('select', { name: 'eventId', value: chosen?.id ?? '' },
      h('option', { value: '' }, 'No event'),
      options.map((event) => h('option', { value: event.id },
        event.date === day.date ? event.title : `${event.title}, ${shortDate(event.date)}`))), { optional: true });
  });

  const fields = {
    morning: (entry) => [
      h('div', { class: 'pair' },
        scale('mood', 'Mood', MOOD, entry?.mood),
        scale('energy', 'Energy', ENERGY, entry?.energy)),
      field('Hours slept', h('input', {
        name: 'sleepHours', class: 'short', inputmode: 'decimal', value: entry?.sleepHours ?? '', placeholder: '7.5',
      }), { optional: true }),
      field('Today I want to…', h('input', { name: 'intention', class: 'journal', maxlength: 280, value: entry?.intention ?? '' }), { optional: true }),
    ],
    evening: (entry) => [
      scale('rating', 'How was the day?', RATING, entry?.rating),
      drawIntentionQuestion(entry?.intentionDone),
      field('One win', h('input', { name: 'win', class: 'journal', maxlength: 280, value: entry?.win ?? '' }), { optional: true }),
      noteField(entry?.note),
      field('Note title', h('input', { name: 'title', maxlength: 120, value: entry?.title ?? '' }),
        { optional: true, hint: 'Lets you link to this note by name.' }),
      drawEventChoice(entry?.event),
    ],
  };

  function noteField(value) {
    const textarea = h('textarea', { name: 'note', rows: 6, maxlength: 10_000, value: value ?? '' });
    const node = field('Note', textarea, { optional: true, hint: 'Type [[ to link to another note, or [[2026-12-01]] for a date. Add a #tag anywhere.' });
    textarea.after(suggestLinks(textarea));
    return node;
  }

  const backlinks = (entry) => entry.backlinks.length > 0 && h('div', { class: 'said backlinks' },
    h('h3', {}, 'Linked from'),
    h('ul', {}, entry.backlinks.map((link) => h('li', {}, icon('link', 18),
      h('a', { href: `/day/${link.date}#${link.kind}` }, `${link.title ?? KIND[link.kind]}, ${shortDate(link.date)}`)))));

  const contents = {
    morning: (entry) => [
      h('dl', { class: 'scores' },
        scored('Mood', entry.mood, MOOD),
        scored('Energy', entry.energy, ENERGY),
        entry.sleepHours !== null && fact('Slept', `${entry.sleepHours} h`)),
      said('Today I want to…', noteText(entry.intention, entry.links)),
      backlinks(entry),
    ],
    evening: (entry) => [
      h('dl', { class: 'scores' },
        scored('Day', entry.rating, RATING),
        entry.intentionDone && fact('Intention done', DONE.find(([key]) => key === entry.intentionDone)[1])),
      said('One win', noteText(entry.win, entry.links)),
      said(entry.title ?? 'Note', noteText(entry.note, entry.links) ?? (entry.title && 'No text yet.'), Boolean(entry.title)),
      entry.event && h('p', { class: 'attached' }, icon('calendar', 18), 'About ',
        h('a', { href: `/day/${entry.event.date}#events` }, entry.event.title)),
      backlinks(entry),
    ],
  };

  /** After an entry is saved or deleted. The other card stays as it is, apart from the intention question. */
  function entryChanged(kind, message) {
    toast(message);
    drawSky();
    drawEvents();
    if (kind === 'morning' && parts.evening.querySelector('form')) {
      drawIntentionQuestion(parts.evening.querySelector('[name=intentionDone]:checked')?.value);
    }
    drawEntry(kind).focus({ preventScroll: true });
  }

  const drawEntry = (kind, editing = !day[kind]) => redraw(kind, () => {
    const entry = day[kind];
    const title = h('h2', { id: `${kind}-title` }, KIND[kind]);
    const card = (...children) => h('section', {
      class: `card entry ${kind}-card`, id: kind, tabindex: '-1', 'aria-labelledby': title.id,
    }, ...children);

    if (editing) {
      return card(h('header', {}, title), form({
        action: entry ? 'Save changes' : kind === 'morning' ? 'Save check-in' : 'Save wrap-up',
        guard: true,
        extra: entry && h('button', { type: 'button', class: 'button text', onclick: () => drawEntry(kind).focus() }, 'Cancel'),
        submit: async (values) => {
          if (values.sleepHours) values.sleepHours = values.sleepHours.trim().replace(',', '.');
          day = await api.put(`/entries/${day.date}/${kind}`, values);
          entryChanged(kind, `${KIND[kind]} saved.`);
        },
      }, fields[kind](entry)));
    }

    return card(
      h('header', {}, title, h('span', { class: 'quiet' }, entry.written.date === day.date
        ? entry.written.time : `${shortDate(entry.written.date)}, ${entry.written.time}`)),
      contents[kind](entry),
      h('footer', {},
        h('button', { type: 'button', class: 'button text', onclick: () => {
          drawEntry(kind, true).querySelector('input:checked').focus();
        } }, 'Edit'),
        confirmButton('Delete', `Delete this ${kind === 'morning' ? 'check-in' : 'wrap-up'}?`, async () => {
          await api.del(`/entries/${day.date}/${kind}`);
          day = await api.get(`/day/${day.date}`);
          entryChanged(kind, `${KIND[kind]} deleted.`);
        })));
  });

  /* Events */

  async function eventsChanged(message) {
    day = await api.get(`/day/${day.date}`);
    toast(message);
    drawEvents().focus({ preventScroll: true });
    if (isFuture) return;
    const openForm = parts.evening.querySelector('form');
    if (openForm) drawEventChoice(day.events.find((event) => String(event.id) === openForm.elements.eventId?.value));
    else drawEntry('evening');
  }

  function writeNoteAbout(event) {
    if (!parts.evening.querySelector('form')) drawEntry('evening', true);
    const { eventId, note } = parts.evening.querySelector('form').elements;
    eventId.value = event.id;
    eventId.dispatchEvent(new Event('input', { bubbles: true }));
    note.focus();
  }

  function eventRow(event) {
    const row = h('li', {});
    const read = () => row.replaceChildren(
      h('span', { class: `event-time ${event.source}` }, event.time ?? 'All day'),
      h('div', { class: 'event-body' },
        h('p', {}, event.title, event.source === 'ics' && h('span', { class: 'badge' }, 'Imported')),
        ...event.notes.map((note) => h('p', {}, h('a', { href: `/day/${note.date}#${note.kind}` },
          note.date === day.date ? KIND[note.kind] : `${KIND[note.kind]}, ${shortDate(note.date)}`))),
        h('div', { class: 'event-actions' },
          // A wrap-up belongs to one event, so a second button would quietly take it from the first.
          !isFuture && !event.notes.length && !day.evening?.event
            && h('button', { type: 'button', class: 'button text', onclick: () => writeNoteAbout(event) }, 'Write a note'),
          event.source === 'manual' && h('button', { type: 'button', class: 'button text', onclick: edit }, 'Edit'),
          confirmButton('Delete', 'Delete this event?', async () => {
            await api.del(`/events/${event.id}`);
            await eventsChanged('Event deleted.');
          }))));
    function edit() {
      row.replaceChildren(eventForm({
        event,
        extra: h('button', { type: 'button', class: 'button text', onclick: read }, 'Cancel'),
        saved: (changed) => eventsChanged(changed.date === day.date
          ? 'Event saved.' : `${changed.title} moved to ${shortDate(changed.date)}.`),
      }));
      row.querySelector('input').focus();
    }
    read();
    return row;
  }

  function addEvent() {
    const box = h('div', {});
    const close = () => box.replaceChildren(h('button', { type: 'button', class: 'button', onclick: open }, 'Add event'));
    function open() {
      box.replaceChildren(eventForm({
        date: day.date,
        extra: h('button', { type: 'button', class: 'button text', onclick: close }, 'Cancel'),
        saved: (event) => eventsChanged(event.date === day.date
          ? 'Event added.' : `${event.title} added on ${shortDate(event.date)}.`),
      }));
      box.querySelector('input').focus();
    }
    close();
    return box;
  }

  const drawEvents = () => redraw('events', () => h('section', {
    class: 'card events', id: 'events', tabindex: '-1', 'aria-labelledby': 'events-title',
  },
  h('h2', { id: 'events-title' }, 'Events'),
  day.events.length ? h('ul', { class: 'event-list' }, day.events.map(eventRow))
    : h('p', { class: 'quiet' }, isFuture ? 'Nothing planned yet.' : 'Nothing planned. Add an event and you can attach your wrap-up to it.'),
  addEvent()));

  return {
    title: isToday ? 'Today' : longDate(day.date),
    content: h('div', {},
      h('div', { class: 'day-top' },
        h('div', { class: 'page-head' },
          h('div', {},
            h('h1', {}, day.date.slice(0, 4) === day.today.slice(0, 4) ? longDate(day.date) : fullDate(day.date)),
            drawSkyNote()),
          h('div', { class: 'stepper' },
            !isToday && h('a', { class: 'button', href: '/' }, 'Today'),
            h('a', { class: 'button square', href: `/day/${addDays(day.date, -1)}`, 'aria-label': 'Previous day' }, icon('previous')),
            h('a', { class: 'button square', href: `/day/${addDays(day.date, 1)}`, 'aria-label': 'Next day' }, icon('next')))),
        drawSky()),
      isFuture
        ? h('div', { class: 'columns' },
          h('section', { class: 'card' }, empty('This day has not started yet', 'You can write its check-in and wrap-up once it does.')),
          drawEvents())
        : h('div', { class: 'columns day' }, drawEntry('morning'), drawEntry('evening'), drawEvents())),
  };
}
