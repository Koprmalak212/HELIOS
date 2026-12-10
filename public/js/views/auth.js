import { api } from '../api.js';
import { h, s } from '../dom.js';
import { field, form } from '../ui.js';

const horizon = () => s('svg', { class: 'horizon', viewBox: '0 0 400 130', preserveAspectRatio: 'xMinYMid meet', 'aria-hidden': 'true' },
  s('path', { class: 'arc-night', d: 'M0 124 C34 124 57 122 70 100' }),
  s('path', { class: 'arc-night', d: 'M330 100 C343 122 366 124 400 124' }),
  s('path', { class: 'arc-day', d: 'M70 100 C130 0 270 0 330 100' }),
  s('path', { class: 'arc-horizon', d: 'M0 100 H400' }),
  s('circle', { class: 'arc-sun', cx: 116, cy: 50, r: 13 }));

const page = (title, ...children) => ({
  title,
  content: h('div', { class: 'welcome' },
    h('div', { class: 'welcome-intro' },
      h('p', { class: 'wordmark' }, 'HELIOS'),
      horizon(),
      h('p', {}, 'Check in each morning, wrap up each evening, and see how your mood and energy follow the daylight.')),
    h('section', { class: 'card' }, h('h1', {}, title), ...children)),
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
