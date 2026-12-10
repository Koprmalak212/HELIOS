import { api } from '../api.js';
import { h } from '../dom.js';
import { field, form } from '../ui.js';

const page = (title, ...children) => ({
  title,
  content: h('div', { class: 'welcome' },
    h('figure', { class: 'portrait' },
      h('img', { src: '/img/sun.webp', alt: 'The Sun in extreme ultraviolet light, with bright loops over its active regions', width: 1400, height: 1400 }),
      h('figcaption', {}, 'The Sun on 10 December 2026. Image: NASA/SDO and the AIA, EVE, and HMI science teams.')),
    h('div', { class: 'welcome-side' },
      h('p', { class: 'wordmark' }, 'HELIOS'),
      h('p', { class: 'welcome-intro' }, 'Check in each morning, wrap up each evening, and see how your mood and energy follow the daylight.'),
      h('section', { class: 'card' }, h('h1', {}, title), ...children))),
});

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
  return page('Sign in',
    form({
      action: 'Sign in',
      busy: 'Signing in…',
      submit: async (values) => app.signedIn((await api.post('/login', values)).user),
    },
    field('Email', email()),
    field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true }))),
    h('p', { class: 'switch' }, 'New here? ', h('a', { href: withNext('/register', query) }, 'Create an account')));
}

export function registerView(app, { query }) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return page('Create an account',
    form({
      action: 'Create account',
      busy: 'Creating account…',
      submit: async (values) => app.signedIn((await api.post('/register', { ...values, timezone })).user),
    },
    field('Name', h('input', { name: 'displayName', autocomplete: 'name', maxlength: 60, required: true, ...movesOn })),
    field('Email', email()),
    field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true }),
      { hint: 'At least 8 characters.' })),
    h('p', { class: 'switch' }, 'Already have an account? ', h('a', { href: withNext('/login', query) }, 'Sign in')));
}
