import { api } from '../api.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { copy, field, form, openDialog, toast } from '../ui.js';

const ACCESS = { read: 'reads', write: 'reads and writes' };
const dateOf = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** What a token can do and when it was used, in one line. */
function describe(token, now = Date.now()) {
  const ends = token.expiresAt === null ? 'never stops'
    : Date.parse(token.expiresAt) <= now ? `stopped on ${dateOf(token.expiresAt)}` : `stops on ${dateOf(token.expiresAt)}`;
  return [`${token.galaxy.name} · ${ACCESS[token.access]}`, `made ${moment(token.createdAt)}`,
    token.lastUsedAt ? `last used ${moment(token.lastUsedAt)}` : 'not used yet', ends].join(', ');
}

/** The token, once, with how a script uses it. */
function shownOnce(dialog, { token, secret }) {
  const box = h('input', { class: 'token-secret', readonly: true, value: secret, 'aria-label': 'Your new token', onfocus: (event) => event.target.select() });
  const example = `curl -H "Authorization: Bearer ${secret}" ${location.origin}/api/galaxies/${token.galaxy.id}/`;
  dialog.replaceChildren(
    h('h2', { id: 'token-title', tabindex: -1 }, `Copy “${token.name}” now`),
    h('p', {}, 'HELIOS shows a token only this once, and keeps nothing it could show again. Put it where your script can read it, not in a note.'),
    h('div', { class: 'token-row' }, box, h('button', { type: 'button', class: 'button', onclick: () => copy(secret, 'The token is copied.') }, 'Copy')),
    h('p', { class: 'hint' }, 'A script sends it with each request, for example:'),
    h('pre', { class: 'token-example' }, example),
    h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button primary', onclick: () => dialog.close() }, 'Done')));
  dialog.querySelector('h2').focus();
}

async function makeToken(load) {
  let galaxies = [];
  try {
    ({ galaxies } = await api.get('/galaxies'));
  } catch (error) {
    toast(error.message);
    return;
  }
  if (!galaxies.length) {
    toast('A token is for one galaxy. Make or join a galaxy first.');
    return;
  }
  const access = h('select', { name: 'access' }, h('option', { value: 'read' }, 'Read only'), h('option', { value: 'write' }, 'Read and write'));
  const galaxy = h('select', { name: 'galaxyId' }, galaxies.map((one) => h('option', { value: one.id }, one.name)));
  // A viewer's token can only read.
  const fitAccess = () => {
    const canWrite = galaxies.find((one) => String(one.id) === galaxy.value)?.role !== 'viewer';
    access.options[1].disabled = !canWrite;
    if (!canWrite) access.value = 'read';
  };
  galaxy.addEventListener('change', fitAccess);
  fitAccess();
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'token-title' },
    h('h2', { id: 'token-title' }, 'Make a token for a script'),
    form({
      action: 'Make token',
      busy: 'Making…',
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
      submit: async (values) => {
        const made = await api.post('/tokens', { ...values, expiresInDays: values.expiresInDays === 'never' ? null : Number(values.expiresInDays) });
        load();
        shownOnce(dialog, made);
      },
    },
    field('Name', h('input', { name: 'name', maxlength: 60, required: true, autofocus: true, placeholder: 'Nightly backup' }), { hint: 'So you know later what uses it.' }),
    field('Galaxy', galaxy, { hint: 'The token works in this galaxy only, never for your account.' }),
    field('What it may do', access, { hint: 'It never does more than you can do yourself, and never what only owners do.' }),
    field('Stops working', h('select', { name: 'expiresInDays' },
      h('option', { value: '30' }, 'In 30 days'), h('option', { value: '90', selected: true }, 'In 90 days'),
      h('option', { value: '365' }, 'In a year'), h('option', { value: 'never' }, 'Never'))),
    field('Your password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true }))));
}

/** Tokens for scripts: each for one galaxy, shown once, revoked at any time. */
export function tokensCard() {
  const list = h('ul', { class: 'sessions' });
  const heading = h('h2', { id: 'tokens-title', tabindex: -1 }, 'Tokens for scripts');

  async function load() {
    try {
      const { tokens } = await api.get('/tokens');
      list.replaceChildren(...(tokens.length ? tokens.map((token) => h('li', {},
        h('span', { class: 'session-text' }, h('strong', {}, token.name), h('span', { class: 'quiet' }, describe(token))),
        h('button', { type: 'button', class: 'button text', 'aria-label': `Revoke ${token.name}`, onclick: async (event) => {
          event.currentTarget.disabled = true;
          try {
            await api.del(`/tokens/${token.id}`);
            toast(`“${token.name}” is revoked. Scripts that use it get no answer any more.`);
          } catch (error) {
            toast(error.message);
          }
          await load();
          (list.querySelector('button') ?? heading).focus();
        } }, 'Revoke'))) : [h('li', { class: 'quiet' }, 'No tokens yet.')]));
    } catch (error) {
      list.replaceChildren(h('li', { class: 'quiet' }, error.message));
    }
  }
  load();
  return h('section', { class: 'card', 'aria-labelledby': 'tokens-title' },
    heading,
    h('p', {}, 'A script reads, and if you allow it changes, one galaxy as you, with a token instead of your password. Revoke a token you no longer use.'),
    list,
    h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button', onclick: () => makeToken(load) }, 'Make a token…')));
}
