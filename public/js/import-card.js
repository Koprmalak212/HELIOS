import { api, ApiError } from './api.js';
import { h } from './dom.js';
import { plural } from './format.js';
import { confirmButton, field, form, toast } from './ui.js';

const MAX_BYTES = 5 * 1024 * 1024;

function summary({ added, updated, removed, unchanged, skipped, shortened }) {
  const done = [
    added && `${plural(added, 'event')} added`,
    updated && `${updated} updated`,
    removed && `${removed} removed`,
  ].filter(Boolean).join(', ');
  return [
    done ? `${done}.` : unchanged ? `Already up to date, with ${plural(unchanged, 'event')}.` : 'This calendar has no events to import.',
    skipped && `${plural(skipped, 'event')} could not be read and ${skipped === 1 ? 'was' : 'were'} left out.`,
    shortened && 'This calendar is very large, so only the events closest to today were kept.',
  ].filter(Boolean).join(' ');
}

/** Upload an .ics file or read a feed once. */
export function importCard(app, importedCount) {
  const result = h('p', { class: 'import-result', role: 'status' });
  const finish = async (counts) => {
    await app.reload();
    // Reloading the calendar drew this card again.
    const box = document.querySelector('.import-result');
    if (box) box.textContent = summary(counts);
  };

  return h('section', { class: 'card import', 'aria-labelledby': 'import-title' },
    h('h2', { id: 'import-title' }, 'Import a calendar'),
    result,
    form({
      action: 'Import file',
      primary: false,
      busy: 'Importing…',
      submit: async ({ file }) => {
        result.textContent = '';
        if (!file?.size) throw new ApiError(400, 'Choose a calendar file that ends in .ics.', { file: 'No file chosen yet.' });
        if (file.size > MAX_BYTES) throw new ApiError(413, 'This file is larger than 5 MB. Export a shorter period and try again.');
        await finish(await api.post('/import/file', await file.text(), 'text/calendar'));
      },
    }, field('Calendar file', h('input', { name: 'file', type: 'file', accept: '.ics,text/calendar' }),
      { hint: 'An .ics export from Google, Outlook, Apple or another calendar.' })),
    form({
      action: 'Import from address',
      primary: false,
      busy: 'Importing…',
      submit: async (values) => {
        result.textContent = '';
        await finish(await api.post('/import/url', values));
      },
    }, field('Or a feed address', h('input', { name: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'https://…/calendar.ics' }),
      { hint: 'Read once. HELIOS does not keep the address or follow later changes.' })),
    importedCount > 0 && h('div', { class: 'import-remove' },
      h('p', { class: 'quiet' }, `${plural(importedCount, 'imported event')} in your calendar.`),
      confirmButton('Remove', 'Remove them all?', async () => {
        const { removed } = await api.del('/imported-events');
        toast(`${plural(removed, 'imported event')} removed.`);
        await app.reload();
      })));
}
