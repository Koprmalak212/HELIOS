import { api } from '../api.js';
import { h } from '../dom.js';
import { sunPortrait } from '../sun-portrait.js';
import { burst, gather } from '../sun-show.js';
import { field, form } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

/** How somebody comes in. A super admin comes through a black hole, which nobody else downloads, and sees the admin page first. */
async function wayIn(user) {
  if (user.accountType !== 'superadmin') return { through: burst, home: '/' };
  const through = await import('../black-hole.js').then(({ consume }) => consume, () => burst);
  return { through, home: '/admin' };
}

/**
 * A page next to the sun. `send` gives the new session's user, who then enters on the sun's wave, or says that a code is
 * needed first: then the page asks for it (two-step sign-in, see src/server/two-step.js), and the wave comes after.
 * Without `send` there is nothing to fill in, and `fields` only says something.
 */
export async function page(app, title, { send, action, busy }, fields, other) {
  const card = h('section', { class: 'card' });
  /** Gathers the sun while `doing` runs, and lets it go again when that does not sign in. */
  const entering = async (doing) => {
    gather(true);
    try {
      const answer = await doing();
      if (answer.needsCode) {
        gather(false);
        askForCode();
        return;
      }
      const { through, home } = await wayIn(answer.user);
      await app.signedIn(answer.user, through, home);
    } catch (error) {
      gather(false);
      throw error;
    }
  };
  function askForCode() {
    const heading = h('h1', { tabindex: -1 }, tr`Enter your code`);
    card.replaceChildren(heading,
      h('p', { class: 'welcome-note' }, tr`This account has two-step sign-in. Enter the six digits your authenticator app shows for HELIOS now, or one of your recovery codes.`),
      form({ action: tr`Sign in`, busy: tr`Checking…`, submit: ({ code }) => entering(() => api.post('/login/code', { code })) },
        field(tr`Code`, h('input', {
          name: 'code', autocomplete: 'one-time-code', autocapitalize: 'none', spellcheck: 'false', maxlength: 40, required: true,
        }))),
      h('p', { class: 'switch' }, tr`Not you, or no code? `, h('a', { href: '/login' }, tr`Start again`)));
    card.querySelector('input').focus();
  }
  card.append(h('h1', {}, title), send ? form({ action, busy, submit: (values) => entering(() => send(values)) }, fields) : fields, ...[other ?? []].flat());
  return {
    title,
    content: h('div', { class: 'welcome' },
      await sunPortrait(),
      h('div', { class: 'welcome-side' },
        h('p', { class: 'wordmark' }, 'HELIOS'),
        h('p', { class: 'welcome-intro' }, tr`Write notes as stars, link them into constellations, and explore the map together with your crew.`),
        card)),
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

/** The code of an invite link that somebody came with, to a galaxy or a cluster, or ''. */
const inviteIn = (query) => /^\/join(?:-cluster)?\/([\w-]+)$/.exec(query.get('next') ?? '')?.[1] ?? '';

/** Who can create an account: see src/server/server-settings.js. Without a connection the page says nothing of it. */
const signupsNow = () => api.get('/signups').then(({ signups }) => signups, () => 'open');

/** Why somebody cannot create an account here, or null when they can. */
function noAccount(signups, query) {
  if (signups === 'closed') return tr`HELIOS takes no new accounts. Ask an admiral of HELIOS to add one for you.`;
  if (signups === 'invited' && !inviteIn(query)) return tr`New accounts come with an invite link. Ask somebody in a galaxy or a cluster to invite you.`;
  return null;
}

export async function loginView(app, { query }) {
  const why = noAccount(await signupsNow(), query);
  return page(app, tr`Sign in`, { send: (values) => api.post('/login', values), action: tr`Sign in`, busy: tr`Signing in…` }, [
    // A super admin can give somebody a username instead of an email address.
    field(tr`Email or username`, email({ type: 'text', inputmode: 'email', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', autofocus: true })),
    field(tr`Password`, h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  ], [forgotten(), h('p', { class: 'switch' }, tr`New here? `, why ?? h('a', { href: withNext('/register', query) }, tr`Create an account`))]);
}

/** HELIOS sends no email, so a forgotten password goes through somebody who can make a link. */
function forgotten() {
  const answer = h('p', { id: 'forgotten', class: 'hint', hidden: true },
    tr`Ask an admiral of HELIOS for a link to choose a new one. Whoever runs the server can make one too, with “npm run reset-link”.`);
  const toggle = h('button', { type: 'button', class: 'text-link', 'aria-expanded': 'false', 'aria-controls': 'forgotten', onclick: () => {
    answer.hidden = !answer.hidden;
    toggle.setAttribute('aria-expanded', String(!answer.hidden));
  } }, tr`Forgot your password?`);
  return h('div', { class: 'forgotten' }, h('p', {}, toggle), answer);
}

export async function registerView(app, { query }) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const invite = inviteIn(query);
  const signIn = h('p', { class: 'switch' }, tr`Already have an account? `, h('a', { href: withNext('/login', query) }, tr`Sign in`));
  const why = noAccount(await signupsNow(), query);
  if (why) return page(app, tr`Create an account`, {}, h('p', {}, why), signIn);
  return page(app, tr`Create an account`, {
    send: (values) => api.post('/register', { ...values, timezone, invite }), action: tr`Create account`, busy: tr`Creating account…`,
  }, [
    field(tr`Name`, h('input', { name: 'displayName', autocomplete: 'name', maxlength: 60, required: true, ...movesOn })),
    field(tr`Email`, email()),
    field(tr`Password`, h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true }),
      { hint: tr`At least 8 characters.` }),
  ], signIn);
}
