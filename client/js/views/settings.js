import { CREW_COLOR_NAMES, CREW_COLORS } from '../../../shared/colors.js';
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

function colorPicker(current) {
  return h('fieldset', { class: 'swatches' },
    h('legend', {}, 'Colour'),
    h('div', {}, CREW_COLORS.map((color, i) => {
      const dot = h('span');
      dot.style.backgroundColor = color;
      return h('label', { title: CREW_COLOR_NAMES[i] },
        h('input', { type: 'radio', name: 'color', value: color, checked: color === current, 'aria-label': CREW_COLOR_NAMES[i] }), dot);
    })),
    h('p', { class: 'hint' }, 'Others see your cursor and your name in this colour.'));
}

export function settingsView(app) {
  const { user } = app;
  const lat = h('input', { name: 'lat', inputmode: 'decimal', value: user.lat ?? '', placeholder: '52.37' });
  const lon = h('input', { name: 'lon', inputmode: 'decimal', value: user.lon ?? '', placeholder: '4.90' });
  const timezone = timezoneSelect(user.timezone);
  const locationNote = h('p', { class: 'hint', role: 'status' },
    'Used only for the stars at the top of your pages. It stays in your HELIOS account.');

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
      colorPicker(user.color),
      h('fieldset', { class: 'group' },
        h('legend', {}, 'Location'),
        h('div', { class: 'pair' }, field('Latitude', lat), field('Longitude', lon)),
        locate,
        locationNote),
      field('Timezone', timezone, { hint: 'Decides when a new daily star starts, and which sky is on the sign-in page.' }))),
      h('section', { class: 'card', 'aria-labelledby': 'account-title' },
        h('h2', { id: 'account-title' }, 'Account'),
        h('p', {}, `You are signed in as ${user.email}.`),
        h('button', { type: 'button', class: 'button', onclick: app.signOut }, 'Sign out'))),
  };
}
