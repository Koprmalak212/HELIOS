import { api } from './api.js';
import { h } from './dom.js';
import { field, form } from './ui.js';

/** Adds an event, or edits the one it is given. */
export function eventForm({ event, date, extra, saved }) {
  return form({
    action: event ? 'Save event' : 'Add event',
    class: 'event-form',
    extra,
    submit: async (values) => {
      const result = event ? await api.put(`/events/${event.id}`, values) : await api.post('/events', values);
      await saved(result.event);
    },
  },
  field('Event', h('input', { name: 'title', maxlength: 200, value: event?.title ?? '', placeholder: 'Dentist', autocomplete: 'off' })),
  h('div', { class: 'pair' },
    field('Date', h('input', { name: 'date', type: 'date', value: event?.date ?? date })),
    field('Time', h('input', { name: 'time', type: 'time', value: event?.time ?? '' }), { optional: true })));
}
