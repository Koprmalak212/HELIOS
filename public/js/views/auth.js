import { api } from '../api.js';
import { h } from '../dom.js';
import { plainDate } from '../format.js';
import { rememberedPlace } from '../places.js';
import { sunShow } from '../sun-show.js';
import { field, form } from '../ui.js';

/** When the photograph was taken. There is a new one every day. */
async function taken() {
  try {
    return (await (await fetch('/img/sun.json')).json()).taken;
  } catch {
    return null;
  }
}

/** A page next to the sun. `send` gives the new session's user, who then enters on the sun's wave. */
async function page(app, title, { send, action, busy }, fields, other) {
  const date = await taken();
  const photo = h('img', {
    // With the time in the address, the picture always belongs to the date below it.
    src: date ? `/img/sun.webp?taken=${encodeURIComponent(date)}` : '/img/sun.webp',
    alt: 'The Sun in extreme ultraviolet light, with bright loops over its active regions',
    width: 1400,
    height: 1400,
  });
  const pause = h('button', { type: 'button', class: 'button text' });
  const sun = sunShow(photo, pause);
  const submit = async (values) => {
    sun.gather(true);
    try {
      await app.signedIn((await send(values)).user, sun.burst);
    } catch (error) {
      sun.gather(false);
      throw error;
    }
  };
  return {
    title,
    content: h('div', { class: 'welcome' },
      h('figure', { class: 'portrait' }, h('div', { class: 'disc' }, photo),
        h('figcaption', {}, `The Sun${date ? ` on ${plainDate(date.slice(0, 10))}` : ''}, in front of the stars over ${rememberedPlace().name}. Sun image: NASA/SDO and the AIA, EVE, and HMI science teams.`, pause)),
      h('div', { class: 'welcome-side' },
        h('p', { class: 'wordmark' }, 'HELIOS'),
        h('p', { class: 'welcome-intro' }, 'Check in each morning, wrap up each evening, and see how your mood and energy follow the daylight.'),
        h('section', { class: 'card' }, h('h1', {}, title), form({ action, busy, submit }, fields), other))),
  };
}

/** Enter moves on to the next field. Only in the last one, the password, does it send the form. */
const movesOn = {
  enterkeyhint: 'next',
  onkeydown: (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const inputs = [...event.target.form.querySelectorAll('input')];
    inputs[inputs.indexOf(event.target) + 1].focus();
  },
};
const email = () => h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, ...movesOn });
const withNext = (path, query) => (query.get('next') ? `${path}?next=${encodeURIComponent(query.get('next'))}` : path);

export function loginView(app, { query }) {
  return page(app, 'Sign in', { send: (values) => api.post('/login', values), action: 'Sign in', busy: 'Signing in…' }, [
    field('Email', email()),
    field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  ], h('p', { class: 'switch' }, 'New here? ', h('a', { href: withNext('/register', query) }, 'Create an account')));
}

export function registerView(app, { query }) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return page(app, 'Create an account', {
    send: (values) => api.post('/register', { ...values, timezone }), action: 'Create account', busy: 'Creating account…',
  }, [
    field('Name', h('input', { name: 'displayName', autocomplete: 'name', maxlength: 60, required: true, ...movesOn })),
    field('Email', email()),
    field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true }),
      { hint: 'At least 8 characters.' }),
  ], h('p', { class: 'switch' }, 'Already have an account? ', h('a', { href: withNext('/login', query) }, 'Sign in')));
}
