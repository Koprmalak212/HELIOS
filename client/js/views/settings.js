import { CREW_COLOR_NAMES, CREW_COLORS } from '../../../shared/colors.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { findLocation } from '../location.js';
import { rememberTimezone } from '../places.js';
import { field, form, openDialog, toast } from '../ui.js';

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

const secret = (name, autocomplete, props = {}) => h('input', { name, type: 'password', autocomplete, required: true, ...props });

/** The password, the email address and deleting the account. Each asks for the password again. */
function accountCards(app) {
  const passwordCard = h('section', { class: 'card', 'aria-labelledby': 'password-title' },
    h('h2', { id: 'password-title' }, 'Password'),
    form({
      action: 'Change password',
      busy: 'Changing…',
      primary: false,
      submit: async (values, node) => {
        await api.put('/account/password', values);
        node.reset();
        toast('Password changed. Everywhere else you were signed in, you are signed out now.');
      },
    },
    field('Current password', secret('current', 'current-password')),
    field('New password', secret('password', 'new-password'), { hint: 'At least 8 characters. Every other browser where you are signed in is signed out.' })));

  const emailCard = h('section', { class: 'card', 'aria-labelledby': 'email-title' },
    h('h2', { id: 'email-title' }, 'Email address'),
    form({
      action: 'Change email address',
      busy: 'Changing…',
      primary: false,
      submit: async (values, node) => {
        app.user = (await api.put('/account/email', values)).user;
        node.reset();
        node.elements.email.value = app.user.email;
        signedInAs.textContent = `You are signed in as ${app.user.email}.`;
        toast('Email address changed.');
      },
    },
    field('Email address', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, value: app.user.email }),
      { hint: 'You sign in with it. HELIOS sends no email, so the address is not checked.' }),
    field('Password', secret('password', 'current-password'))));

  const remove = h('button', { type: 'button', class: 'button danger', onclick: () => {
    const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'delete-account-title' },
      h('h2', { id: 'delete-account-title' }, 'Delete your account?'),
      h('p', {}, 'You leave every galaxy. Galaxies that nobody else is in are deleted with everything in them. What you wrote in other galaxies stays there. This cannot be undone.'),
      form({
        action: 'Delete account',
        busy: 'Deleting…',
        extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
        submit: async (values) => {
          await api.post('/account/delete', values);
          dialog.close();
          toast('Your account is deleted.');
          app.sessionEnded();
        },
      },
      field('Password', secret('password', 'current-password', { autofocus: true }))));
  } }, 'Delete account…');

  const signedInAs = h('p', {}, `You are signed in as ${app.user.email}.`);
  const accountCard = h('section', { class: 'card', 'aria-labelledby': 'account-title' },
    h('h2', { id: 'account-title' }, 'Account'),
    signedInAs,
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'button', onclick: app.signOut }, 'Sign out'),
      remove));
  return [passwordCard, emailCard, accountCard];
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
      accountCards(app)),
  };
}
