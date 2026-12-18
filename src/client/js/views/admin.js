import { api } from '../api.js';
import { avatarButton } from '../avatar.js';
import { h } from '../dom.js';
import { ACCOUNT_TYPE, fullMoment, moment, plainDate, plural } from '../format.js';
import { actionSelect, confirmButton, copy, field, form, icon, onDemand, openDialog, toast } from '../ui.js';
import { serverBackupsCard, signupsCard } from './bridge-server.js';

/** What each type may do, said once below the list. */
const MEANS = {
  superadmin: 'Does what a captain does, to captains as well. Chooses who is captain, adds and deletes accounts, and changes their names, usernames and passwords. Made on the server with “npm run account-type”.',
  admin: 'Sees every account here, signs people out, and locks and unlocks their accounts.',
  user: 'Has their own galaxies and clusters, as everybody does.',
};

/** What can be said of an account in one line: where it is, and whether it is locked. */
function facts(account) {
  if (account.lockedAt) return [icon('lock', 15), `Locked since ${plainDate(account.lockedAt.slice(0, 10))}`];
  return [
    account.galaxies ? `In ${plural(account.galaxies, 'galaxy', 'galaxies')}` : 'In no galaxies',
    account.sessions ? `signed in on ${plural(account.sessions, 'browser')}` : 'not signed in',
    account.twoStep && 'with two-step sign-in',
  ].filter(Boolean).join(', ');
}

/** What somebody signs in with, as a super admin gives it: an email address or a username. */
const SIGN_IN_HINT = 'An email address, or a username such as sam. HELIOS sends no email, so you hand it on yourself.';
const secret = (name, autocomplete, props = {}) => h('input', { name, type: 'password', autocomplete, ...props });
const signInField = (value) => field('Email or username',
  h('input', { name: 'email', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: 254, required: true, value }),
  { hint: SIGN_IN_HINT });

/** Deleting somebody else's account, in a window that says what goes with it. */
function deleteAccount(app, account) {
  const { name, galaxiesAlone: alone } = account;
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'delete-account-title' },
    h('h2', { id: 'delete-account-title' }, `Delete the account of ${name}?`),
    h('p', {}, `${name} is signed out everywhere and leaves every galaxy and cluster. `,
      alone > 0 && `${plural(alone, 'galaxy', 'galaxies')} that nobody else is in ${alone === 1 ? 'is' : 'are'} deleted with everything in ${alone === 1 ? 'it' : 'them'}. `,
      `What ${name} wrote in other galaxies stays there. This cannot be undone.`),
    form({
      action: 'Delete account',
      busy: 'Deleting…',
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
      submit: async (values) => {
        await api.post(`/admin/accounts/${account.id}/delete`, values);
        dialog.close();
        toast(`The account of ${name} is deleted.`);
        app.reload();
      },
    },
    field('Your password', secret('password', 'current-password', { required: true, autofocus: true }), { hint: 'Your own, to be sure it is you.' })));
}

/** A link for somebody to choose a new password themselves, shown once. HELIOS sends no email, so it is handed on. */
function resetLink(account) {
  const { name } = account;
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'reset-title' },
    h('h2', { id: 'reset-title', tabindex: -1 }, `A new password for ${name}`),
    h('p', {}, `HELIOS makes a link for ${name} to choose a new password. It works once, for an hour, and a new link ends the one before. HELIOS sends no email, so you hand it on.`),
    form({
      action: 'Make the link',
      busy: 'Making the link…',
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
      submit: async (values) => {
        const { token } = await api.post(`/admin/accounts/${account.id}/reset-link`, values);
        const link = `${location.origin}/reset/${token}`;
        dialog.replaceChildren(
          h('h2', { id: 'reset-title', tabindex: -1 }, `Copy the link for ${name} now`),
          h('p', {}, 'It is shown only this once. Whoever opens it can choose the password of this account, so send it only to them.'),
          h('div', { class: 'token-row' },
            h('input', { class: 'token-secret', readonly: true, value: link, 'aria-label': `Link for ${name}`, onfocus: (event) => event.target.select() }),
            h('button', { type: 'button', class: 'button', onclick: () => copy(link, 'The link is copied.') }, 'Copy')),
          h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button primary', onclick: () => dialog.close() }, 'Done')));
        dialog.querySelector('h2').focus();
      },
    },
    field('Your password', secret('password', 'current-password', { required: true, autofocus: true }), { hint: 'Your own, to be sure it is you.' })));
}

/** For somebody who lost their phone and their recovery codes: their password is enough again. */
function twoStepOff(app, account) {
  const { name } = account;
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'two-step-off-title' },
    h('h2', { id: 'two-step-off-title' }, `Turn off two-step sign-in for ${name}?`),
    h('p', {}, `${name} then signs in with only their password, and can turn two-step sign-in on again in Settings. Do this only when you know it is ${name} who asks, for example because they lost their phone and their recovery codes.`),
    form({
      action: 'Turn off',
      busy: 'Turning off…',
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
      submit: async (values) => {
        await api.post(`/admin/accounts/${account.id}/two-step-off`, values);
        dialog.close();
        toast(`${name} signs in with only their password now.`);
        app.reload();
      },
    },
    field('Your password', secret('password', 'current-password', { required: true, autofocus: true }), { hint: 'Your own, to be sure it is you.' })));
}

/** The name, the email address or username, and the password of somebody else, in a window. Deleting starts here too. */
function editAccount(app, account) {
  const remove = h('button', { type: 'button', class: 'button text danger account-delete', onclick: () => {
    dialog.close();
    deleteAccount(app, account);
  } }, 'Delete account…');
  const { dialog } = openDialog({ class: 'ask account-edit', 'aria-labelledby': 'edit-account-title' },
    h('h2', { id: 'edit-account-title' }, `Edit ${account.name}`),
    form({
      action: 'Save',
      extra: [h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'), remove],
      submit: async (values) => {
        const { account: saved } = await api.put(`/admin/accounts/${account.id}`, values);
        dialog.close();
        toast(values.newPassword
          ? `${saved.name} has a new password, and is signed out everywhere.`
          : `${saved.name} is saved.`);
        app.reload();
      },
    },
    field('Name', h('input', { name: 'displayName', autocomplete: 'off', maxlength: 60, required: true, value: account.name, autofocus: true })),
    signInField(account.email),
    field('New password', secret('newPassword', 'new-password'), {
      optional: true, hint: 'At least 8 characters. Leave it empty to keep the password. A new one signs them out everywhere.',
    }),
    (!account.lockedAt || account.twoStep) && h('div', { class: 'hint account-reset' },
      !account.lockedAt && h('p', {}, 'Or ', h('button', { type: 'button', class: 'text-link', onclick: () => {
        dialog.close();
        resetLink(account);
      } }, 'make a link'), ' for them to choose one themselves.'),
      account.twoStep && h('p', {}, 'Signing in takes a code from an app too. ', h('button', { type: 'button', class: 'text-link', onclick: () => {
        dialog.close();
        twoStepOff(app, account);
      } }, 'Turn it off'), ' if they lost it.')),
    field('Your password', secret('password', 'current-password'), { hint: 'Needed for a new email address, username or password.' })));
}

/** A new account, for a super admin: it signs in with what is given here. */
function newAccount(app) {
  return onDemand({ label: 'New account', isPrimary: true }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'new-account' },
    h('h2', { id: 'new-account' }, 'New account'),
    form({
      action: 'Add account',
      busy: 'Adding…',
      extra: h('button', { type: 'button', class: 'button text', onclick: close }, 'Cancel'),
      submit: async (values) => {
        const { account } = await api.post('/admin/accounts', values);
        toast(`${account.name} can sign in now, as ${account.email}.`);
        app.reload();
      },
    },
    field('Name', h('input', { name: 'displayName', autocomplete: 'off', maxlength: 60, required: true })),
    signInField(''),
    field('Password', secret('newPassword', 'new-password', { required: true }), { hint: 'At least 8 characters. They can change it in Settings.' }),
    field('Rank', h('select', { name: 'accountType' }, ['user', 'admin'].map((value) => h('option', { value }, ACCOUNT_TYPE[value])))),
    field('Your password', secret('password', 'current-password', { required: true }), { hint: 'Your own, to be sure it is you.' }))));
}

function accountRow(app, account) {
  const { name } = account;
  const change = async (doing, done) => {
    try {
      await doing();
      toast(done);
    } catch (error) {
      toast(error.message);
    }
    app.reload();
  };
  const type = account.mayChooseType
    ? actionSelect({ 'aria-label': `Rank of ${name}`, value: account.accountType },
      ['user', 'admin'].map((value) => h('option', { value, selected: value === account.accountType }, ACCOUNT_TYPE[value])),
      (value) => change(() => api.put(`/admin/accounts/${account.id}/type`, { accountType: value }),
        value === 'admin' ? `${name} is a captain now.` : `${name} is no longer a captain.`))
    : h('span', { class: account.accountType === 'user' ? 'quiet' : 'account-type' }, ACCOUNT_TYPE[account.accountType]);
  const lock = (isLocked) => () => change(() => api.put(`/admin/accounts/${account.id}/lock`, { isLocked }),
    isLocked ? `${name} is locked out, and signed out everywhere.` : `${name} can sign in again.`);
  const actions = account.mayGovern && h('span', { class: 'account-actions' },
    account.mayEdit && h('button', { type: 'button', class: 'button text', onclick: () => editAccount(app, account) }, 'Edit…'),
    account.sessions > 0 && !account.lockedAt && confirmButton('Sign out', `Sign ${name} out everywhere?`,
      async () => change(() => api.post(`/admin/accounts/${account.id}/sign-out`), `${name} is signed out everywhere.`)),
    account.lockedAt
      ? h('button', { type: 'button', class: 'button text', onclick: lock(false) }, 'Unlock')
      : confirmButton('Lock', `Lock ${name} out of HELIOS?`, lock(true)));
  return h('li', { class: account.lockedAt ? 'is-locked' : null },
    avatarButton(account),
    h('span', { class: 'crew-name' },
      h('strong', {}, name, account.isYou && h('span', { class: 'quiet' }, ' (you)')),
      h('span', { class: 'quiet' }, account.email),
      h('span', { class: 'quiet account-facts' }, facts(account))),
    type,
    actions);
}

/* What was done here: see src/server/admin-log.js. */

const RANK_OF = { superadmin: 'an admiral', admin: 'a captain', user: 'an ensign' };
const CHANGED = { name: 'the name', 'sign-in': 'the email address or username', password: 'the password' };
const SIGNUPS_SAID = { open: 'let anybody create an account', invited: 'let only invited people create an account', closed: 'stopped new accounts' };

const listed = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);

/** One entry as a sentence, with "you" for whoever reads it. */
function said({ actor, action, target, detail }, me) {
  const subject = !actor ? 'The server' : actor.id === me ? 'You' : actor.name;
  const object = !target ? 'somebody' : target.id === me ? 'you' : target.name;
  switch (action) {
    case 'type': return `${subject} made ${object} ${RANK_OF[detail] ?? 'something else'}.`;
    case 'lock': return `${subject} locked ${object} out.`;
    case 'unlock': return `${subject} unlocked ${object}.`;
    case 'sign-out': return `${subject} signed ${object} out everywhere.`;
    case 'create': return `${subject} added ${object} as ${RANK_OF[detail] ?? 'an ensign'}.`;
    case 'edit': return `${subject} changed ${listed(String(detail).split(',').map((part) => CHANGED[part] ?? part))} of ${object}.`;
    case 'delete': return `${subject} deleted the account of ${object}.`;
    case 'two-step-off': return `${subject} turned off two-step sign-in for ${object}.`;
    case 'reset-link': return `${subject} made a link for ${object} to choose a new password.`;
    case 'backup': return `${subject} made a backup of the server.`;
    case 'backup-delete': return `${subject} deleted the backup of the server from ${fullMoment(detail)}.`;
    case 'signups': return `${subject} ${SIGNUPS_SAID[detail] ?? 'changed who can create an account'}.`;
    default: return `${subject} did something to ${object}.`;
  }
}

/** The log, newest first, with older entries on request. */
function activity(app, first) {
  const list = h('ul', { class: 'activity' });
  const more = h('button', { type: 'button', class: 'button text', hidden: true, onclick: async () => {
    more.disabled = true;
    try {
      add(await api.get(`/admin/log?before=${list.lastChild.dataset.id}`));
    } catch (error) {
      toast(error.message);
    }
    more.disabled = false;
  } }, 'Show older');
  function add({ entries, hasMore }) {
    list.append(...entries.map((entry) => h('li', { 'data-id': entry.id },
      h('time', { datetime: entry.at, class: 'quiet' }, moment(entry.at)),
      h('span', {}, said(entry, app.user.id)))));
    more.hidden = !hasMore;
  }
  add(first);
  return h('section', { class: 'card', 'aria-labelledby': 'activity-title' },
    h('h2', { id: 'activity-title' }, 'Activity'),
    first.entries.length ? list : h('p', { class: 'quiet' }, 'Nothing yet. What captains and admirals do here is listed for a year.'),
    more);
}

/** Every account, for admins and super admins. Nothing here opens a galaxy. */
export async function adminView(app) {
  const isSuper = app.user.accountType === 'superadmin';
  const [{ accounts }, log, { signups }, backups] = await Promise.all([api.get('/admin/accounts'), api.get('/admin/log'),
    isSuper ? api.get('/signups') : {}, isSuper ? api.get('/admin/server-backups') : null]);
  const made = isSuper && newAccount(app);
  return {
    title: 'Bridge',
    content: h('div', { class: 'column admin' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Bridge'), made && made.button),
      h('p', { class: 'page-intro' }, isSuper
        ? 'Everybody with an account here. You choose who is captain, add and delete accounts, and change names, usernames and passwords. Locking an account signs it out everywhere until it is unlocked.'
        : 'Everybody with an account here. Locking an account signs it out everywhere until it is unlocked. An admiral chooses who is captain.'),
      made && made.box,
      h('section', { class: 'card', 'aria-labelledby': 'accounts-title' },
        h('h2', { id: 'accounts-title' }, plural(accounts.length, 'account')),
        h('ul', { class: 'crew accounts' }, accounts.map((account) => accountRow(app, account))),
        h('dl', { class: 'ranks' }, Object.entries(ACCOUNT_TYPE).map(([value, label]) => [h('dt', {}, label), h('dd', {}, MEANS[value])])),
        h('p', { class: 'hint admin-note' }, 'Nobody opens a galaxy from here. You see how many galaxies somebody is in, never which.')),
      isSuper && signupsCard(signups),
      isSuper && serverBackupsCard(backups),
      activity(app, log)),
  };
}
