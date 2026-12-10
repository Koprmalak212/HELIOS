import { api } from '../api.js';
import { h } from '../dom.js';
import { findLocation } from '../location.js';
import { rememberTimezone } from '../places.js';
import { field, form, toast } from '../ui.js';

function timezoneSelect(current) {
  const zones = new Set(['UTC', ...Intl.supportedValuesOf('timeZone'), current]);
  return h('select', { name: 'timezone', value: current },
    [...zones].sort().map((zone) => h('option', { value: zone }, zone.replaceAll('_', ' '))));
}

export function settingsView(app) {
  const { user } = app;
  const lat = h('input', { name: 'lat', inputmode: 'decimal', value: user.lat ?? '', placeholder: '52.37' });
  const lon = h('input', { name: 'lon', inputmode: 'decimal', value: user.lon ?? '', placeholder: '4.90' });
  const timezone = timezoneSelect(user.timezone);
  const locationNote = h('p', { class: 'hint', role: 'status' },
    'Used only to work out sunrise, sunset and the stars above you. It stays in your HELIOS account.');

  const locate = h('button', { type: 'button', class: 'button', onclick: async () => {
    locate.disabled = true;
    locationNote.textContent = 'Finding your location…';
    try {
      const found = await findLocation();
      lat.value = found.lat;
      lon.value = found.lon;
      timezone.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
      locationNote.textContent = 'Location and timezone filled in. Save to keep them.';
      lat.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (error) {
      locationNote.textContent = error.message;
    } finally {
      locate.disabled = false;
    }
  } }, 'Use my location');

  return {
    title: 'Settings',
    content: h('div', { class: 'narrow' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Settings')),
      h('section', { class: 'card' }, form({
        action: 'Save settings',
        guard: true,
        submit: async (values) => {
          // Dutch and many other keyboards type a comma as the decimal sign.
          const decimal = (text) => text.trim().replace(',', '.');
          app.user = (await api.put('/settings', { ...values, lat: decimal(values.lat), lon: decimal(values.lon) })).user;
          rememberTimezone(app.user.timezone);
          toast('Settings saved.');
          document.querySelector('.account span').textContent = app.user.displayName;
        },
      },
      field('Display name', h('input', { name: 'displayName', value: user.displayName, maxlength: 60, autocomplete: 'name' })),
      h('fieldset', { class: 'group' },
        h('legend', {}, 'Location'),
        h('div', { class: 'pair' }, field('Latitude', lat), field('Longitude', lon)),
        locate,
        locationNote),
      field('Timezone', timezone, { hint: 'Decides when your day starts and ends, and which sky is on the sign-in page.' }))),
      h('section', { class: 'card', 'aria-labelledby': 'export-title' },
        h('h2', { id: 'export-title' }, 'Your data'),
        h('p', {}, 'Download every entry, event, tag and link. JSON is for other programs, Markdown is for reading or for note apps.'),
        h('div', { class: 'form-actions' },
          h('a', { class: 'button', href: '/api/export.json', download: true }, 'Download JSON'),
          h('a', { class: 'button', href: '/api/export.md', download: true }, 'Download Markdown'))),
      h('section', { class: 'card', 'aria-labelledby': 'account-title' },
        h('h2', { id: 'account-title' }, 'Account'),
        h('p', {}, `You are signed in as ${user.email}.`),
        h('button', { type: 'button', class: 'button', onclick: app.signOut }, 'Sign out'))),
  };
}
