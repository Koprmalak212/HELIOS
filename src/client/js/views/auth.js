import { api } from '../api.js';
import { h } from '../dom.js';
import { sunPortrait } from '../sun-portrait.js';
import { burst, gather } from '../sun-show.js';
import { field, form } from '../ui.js';

/** How somebody comes in. A super admin comes through a black hole, which nobody else downloads, and sees the admin page first. */
async function wayIn(user) {
  if (user.accountType !== 'superadmin') return { through: burst, home: '/' };
  const through = await import('../black-hole.js').then(({ consume }) => consume, () => burst);
  return { through, home: '/admin' };
}

/** A page next to the sun. `send` gives the new session's user, who then enters on the sun's wave. */
export async function page(app, title, { send, action, busy }, fields, other) {
  const submit = async (values) => {
    gather(true);
    try {
      const { user } = await send(values);
      const { through, home } = await wayIn(user);
      await app.signedIn(user, through, home);
    } catch (error) {
      gather(false);
      throw error;
    }
  };
  return {
    title,
    content: h('div', { class: 'welcome' },
      await sunPortrait(),
      h('div', { class: 'welcome-side' },
        h('p', { class: 'wordmark' }, 'HELIOS'),
        h('p', { class: 'welcome-intro' }, 'Write notes as stars, link them into constellations, and explore the map together with your crew.'),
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
const email = (props) => h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, ...movesOn, ...props });
const withNext = (path, query) => (query.get('next') ? `${path}?next=${encodeURIComponent(query.get('next'))}` : path);

export function loginView(app, { query }) {
  return page(app, 'Sign in', { send: (values) => api.post('/login', values), action: 'Sign in', busy: 'Signing in…' }, [
    // A super admin can give somebody a username instead of an email address.
    field('Email or username', email({ type: 'text', inputmode: 'email', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', autofocus: true })),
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
