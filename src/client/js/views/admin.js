import { api } from '../api.js';
import { avatarButton } from '../avatar.js';
import { h } from '../dom.js';
import { ACCOUNT_TYPE, fullMoment, moment, plainDate, plural } from '../format.js';
import { actionSelect, confirmButton, copy, field, form, icon, onDemand, openDialog, toast } from '../ui.js';
import { serverBackupsCard, signupsCard } from './bridge-server.js';
import { tr } from '../../../shared/i18n.js';

/** What each type may do, said once below the list. */
const MEANS = {
  superadmin: tr`Does what a captain does, to captains as well. Chooses who is captain, adds and deletes accounts, and changes their names, usernames and passwords. Made on the server with “npm run account-type”.`,
  admin: tr`Sees every account here, signs people out, and locks and unlocks their accounts.`,
  user: tr`Has their own galaxies and clusters, as everybody does.`,
};

/** What can be said of an account in one line: where it is, and whether it is locked. */
function facts(account) {
  if (account.lockedAt) return [icon('lock', 15), tr`Locked since ${plainDate(account.lockedAt.slice(0, 10))}`];
  return [
    account.galaxies ? tr`In ${plural(account.galaxies, 'galaxy', 'galaxies')}` : tr`In no galaxies`,
    account.sessions ? tr`signed in on ${plural(account.sessions, 'browser', 'browsers')}` : tr`not signed in`,
    account.twoStep && tr`with two-step sign-in`,
  ].filter(Boolean).join(', ');
}

/** What somebody signs in with, as a super admin gives it: an email address or a username. */
const SIGN_IN_HINT = tr`An email address, or a username such as sam. HELIOS sends no email, so you hand it on yourself.`;
const secret = (name, autocomplete, props = {}) => h('input', { name, type: 'password', autocomplete, ...props });
const signInField = (value) => field(tr`Email or username`,
  h('input', { name: 'email', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: 254, required: true, value }),
  { hint: SIGN_IN_HINT });

/** Deleting somebody else's account, in a window that says what goes with it. */
function deleteAccount(app, account) {
  const { name, galaxiesAlone: alone } = account;
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'delete-account-title' },
    h('h2', { id: 'delete-account-title' }, tr`Delete the account of ${name}?`),
    h('p', {}, tr`${name} is signed out everywhere and leaves every galaxy and cluster. `,
      alone === 1 && tr`1 galaxy that nobody else is in is deleted with everything in it. `,
      alone > 1 && tr`${alone} galaxies that nobody else is in are deleted with everything in them. `,
      tr`What ${name} wrote in other galaxies stays there. This cannot be undone.`),
    form({
      action: tr`Delete account`,
      busy: tr`Deleting…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
      submit: async (values) => {
        await api.post(`/admin/accounts/${account.id}/delete`, values);
        dialog.close();
        toast(tr`The account of ${name} is deleted.`);
        app.reload();
      },
    },
    field(tr`Your password`, secret('password', 'current-password', { required: true, autofocus: true }), { hint: tr`Your own, to be sure it is you.` })));
}

/** A link for somebody to choose a new password themselves, shown once. HELIOS sends no email, so it is handed on. */
function resetLink(account) {
  const { name } = account;
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'reset-title' },
    h('h2', { id: 'reset-title', tabindex: -1 }, tr`A new password for ${name}`),
    h('p', {}, tr`HELIOS makes a link for ${name} to choose a new password. It works once, for an hour, and a new link ends the one before. HELIOS sends no email, so you hand it on.`),
    form({
      action: tr`Make the link`,
      busy: tr`Making the link…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
      submit: async (values) => {
        const { token } = await api.post(`/admin/accounts/${account.id}/reset-link`, values);
        const link = `${location.origin}/reset/${token}`;
        dialog.replaceChildren(
          h('h2', { id: 'reset-title', tabindex: -1 }, tr`Copy the link for ${name} now`),
          h('p', {}, tr`It is shown only this once. Whoever opens it can choose the password of this account, so send it only to them.`),
          h('div', { class: 'token-row' },
            h('input', { class: 'token-secret', readonly: true, value: link, 'aria-label': tr`Link for ${name}`, onfocus: (event) => event.target.select() }),
            h('button', { type: 'button', class: 'button', onclick: () => copy(link, tr`The link is copied.`) }, tr`Copy`)),
          h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button primary', onclick: () => dialog.close() }, tr`Done`)));
        dialog.querySelector('h2').focus();
      },
    },
    field(tr`Your password`, secret('password', 'current-password', { required: true, autofocus: true }), { hint: tr`Your own, to be sure it is you.` })));
}

/** For somebody who lost their phone and their recovery codes: their password is enough again. */
function twoStepOff(app, account) {
  const { name } = account;
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'two-step-off-title' },
    h('h2', { id: 'two-step-off-title' }, tr`Turn off two-step sign-in for ${name}?`),
    h('p', {}, tr`${name} then signs in with only their password, and can turn two-step sign-in on again in Settings. Do this only when you know it is ${name} who asks, for example because they lost their phone and their recovery codes.`),
    form({
      action: tr`Turn off`,
      busy: tr`Turning off…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
      submit: async (values) => {
        await api.post(`/admin/accounts/${account.id}/two-step-off`, values);
        dialog.close();
        toast(tr`${name} signs in with only their password now.`);
        app.reload();
      },
    },
    field(tr`Your password`, secret('password', 'current-password', { required: true, autofocus: true }), { hint: tr`Your own, to be sure it is you.` })));
}

/** The name, the email address or username, and the password of somebody else, in a window. Deleting starts here too. */
function editAccount(app, account) {
  const remove = h('button', { type: 'button', class: 'button text danger account-delete', onclick: () => {
    dialog.close();
    deleteAccount(app, account);
  } }, tr`Delete account…`);
  const { dialog } = openDialog({ class: 'ask account-edit', 'aria-labelledby': 'edit-account-title' },
    h('h2', { id: 'edit-account-title' }, tr`Edit ${account.name}`),
    form({
      action: tr`Save`,
      extra: [h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`), remove],
      submit: async (values) => {
        const { account: saved } = await api.put(`/admin/accounts/${account.id}`, values);
        dialog.close();
        toast(values.newPassword
          ? tr`${saved.name} has a new password, and is signed out everywhere.`
          : tr`${saved.name} is saved.`);
        app.reload();
      },
    },
    field(tr`Name`, h('input', { name: 'displayName', autocomplete: 'off', maxlength: 60, required: true, value: account.name, autofocus: true })),
    signInField(account.email),
    field(tr`New password`, secret('newPassword', 'new-password'), {
      optional: true, hint: tr`At least 8 characters. Leave it empty to keep the password. A new one signs them out everywhere.`,
    }),
    (!account.lockedAt || account.twoStep) && h('div', { class: 'hint account-reset' },
      !account.lockedAt && h('p', {}, tr`Or `, h('button', { type: 'button', class: 'text-link', onclick: () => {
        dialog.close();
        resetLink(account);
      } }, tr`make a link`), tr` for them to choose one themselves.`),
      account.twoStep && h('p', {}, tr`Signing in takes a code from an app too. `, h('button', { type: 'button', class: 'text-link', onclick: () => {
        dialog.close();
        twoStepOff(app, account);
      } }, tr`Turn it off`), tr` if they lost it.`)),
    field(tr`Your password`, secret('password', 'current-password'), { hint: tr`Needed for a new email address, username or password.` })));
}

/** A new account, for a super admin: it signs in with what is given here. */
function newAccount(app) {
  return onDemand({ label: tr`New account`, isPrimary: true }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'new-account' },
    h('h2', { id: 'new-account' }, tr`New account`),
    form({
      action: tr`Add account`,
      busy: tr`Adding…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: close }, tr`Cancel`),
      submit: async (values) => {
        const { account } = await api.post('/admin/accounts', values);
        toast(tr`${account.name} can sign in now, as ${account.email}.`);
        app.reload();
      },
    },
    field(tr`Name`, h('input', { name: 'displayName', autocomplete: 'off', maxlength: 60, required: true })),
    signInField(''),
    field(tr`Password`, secret('newPassword', 'new-password', { required: true }), { hint: tr`At least 8 characters. They can change it in Settings.` }),
    field(tr`Rank`, h('select', { name: 'accountType' }, ['user', 'admin'].map((value) => h('option', { value }, ACCOUNT_TYPE[value])))),
    field(tr`Your password`, secret('password', 'current-password', { required: true }), { hint: tr`Your own, to be sure it is you.` }))));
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
    ? actionSelect({ 'aria-label': tr`Rank of ${name}`, value: account.accountType },
      ['user', 'admin'].map((value) => h('option', { value, selected: value === account.accountType }, ACCOUNT_TYPE[value])),
      (value) => change(() => api.put(`/admin/accounts/${account.id}/type`, { accountType: value }),
        value === 'admin' ? tr`${name} is a captain now.` : tr`${name} is no longer a captain.`))
    : h('span', { class: account.accountType === 'user' ? 'quiet' : 'account-type' }, ACCOUNT_TYPE[account.accountType]);
  const lock = (isLocked) => () => change(() => api.put(`/admin/accounts/${account.id}/lock`, { isLocked }),
    isLocked ? tr`${name} is locked out, and signed out everywhere.` : tr`${name} can sign in again.`);
  const actions = account.mayGovern && h('span', { class: 'account-actions' },
    account.mayEdit && h('button', { type: 'button', class: 'button text', onclick: () => editAccount(app, account) }, tr`Edit…`),
    account.sessions > 0 && !account.lockedAt && confirmButton(tr`Sign out`, tr`Sign ${name} out everywhere?`,
      async () => change(() => api.post(`/admin/accounts/${account.id}/sign-out`), tr`${name} is signed out everywhere.`)),
    account.lockedAt
      ? h('button', { type: 'button', class: 'button text', onclick: lock(false) }, tr`Unlock`)
      : confirmButton(tr`Lock`, tr`Lock ${name} out of HELIOS?`, lock(true)));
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

const RANK_OF = { superadmin: tr`an admiral`, admin: tr`a captain`, user: tr`an ensign` };
const CHANGED = { name: tr`the name`, 'sign-in': tr`the email address or username`, password: tr`the password` };
const SIGNUPS_SAID = { open: tr`let anybody create an account`, invited: tr`let only invited people create an account`, closed: tr`stopped new accounts` };

const listed = (parts) => (parts.length > 1 ? tr`${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);

/** One entry as a sentence, with "you" for whoever reads it. */
function said({ actor, action, target, detail }, me) {
  const subject = !actor ? tr`The server` : actor.id === me ? tr`You` : actor.name;
  const object = !target ? tr`somebody` : target.id === me ? tr`you` : target.name;
  switch (action) {
    case 'type': return tr`${subject} made ${object} ${RANK_OF[detail] ?? tr`something else`}.`;
    case 'lock': return tr`${subject} locked ${object} out.`;
    case 'unlock': return tr`${subject} unlocked ${object}.`;
    case 'sign-out': return tr`${subject} signed ${object} out everywhere.`;
    case 'create': return tr`${subject} added ${object} as ${RANK_OF[detail] ?? tr`an ensign`}.`;
    case 'edit': return tr`${subject} changed ${listed(String(detail).split(',').map((part) => CHANGED[part] ?? part))} of ${object}.`;
    case 'delete': return tr`${subject} deleted the account of ${object}.`;
    case 'two-step-off': return tr`${subject} turned off two-step sign-in for ${object}.`;
    case 'reset-link': return tr`${subject} made a link for ${object} to choose a new password.`;
    case 'backup': return tr`${subject} made a backup of the server.`;
    case 'backup-delete': return tr`${subject} deleted the backup of the server from ${fullMoment(detail)}.`;
    case 'signups': return `${subject} ${SIGNUPS_SAID[detail] ?? tr`changed who can create an account`}.`;
    default: return tr`${subject} did something to ${object}.`;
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
  } }, tr`Show older`);
  function add({ entries, hasMore }) {
    list.append(...entries.map((entry) => h('li', { 'data-id': entry.id },
      h('time', { datetime: entry.at, class: 'quiet' }, moment(entry.at)),
      h('span', {}, said(entry, app.user.id)))));
    more.hidden = !hasMore;
  }
  add(first);
  return h('section', { class: 'card', 'aria-labelledby': 'activity-title' },
    h('h2', { id: 'activity-title' }, tr`Activity`),
    first.entries.length ? list : h('p', { class: 'quiet' }, tr`Nothing yet. What captains and admirals do here is listed for a year.`),
    more);
}

/** Every account, for admins and super admins. Nothing here opens a galaxy. */
export async function adminView(app) {
  const isSuper = app.user.accountType === 'superadmin';
  const [{ accounts }, log, { signups }, backups] = await Promise.all([api.get('/admin/accounts'), api.get('/admin/log'),
    isSuper ? api.get('/signups') : {}, isSuper ? api.get('/admin/server-backups') : null]);
  const made = isSuper && newAccount(app);
  return {
    title: tr`Bridge`,
    content: h('div', { class: 'column admin' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Bridge`), made && made.button),
      h('p', { class: 'page-intro' }, isSuper
        ? tr`Everybody with an account here. You choose who is captain, add and delete accounts, and change names, usernames and passwords. Locking an account signs it out everywhere until it is unlocked.`
        : tr`Everybody with an account here. Locking an account signs it out everywhere until it is unlocked. An admiral chooses who is captain.`),
      made && made.box,
      h('section', { class: 'card', 'aria-labelledby': 'accounts-title' },
        h('h2', { id: 'accounts-title' }, plural(accounts.length, 'account', 'accounts')),
        h('ul', { class: 'crew accounts' }, accounts.map((account) => accountRow(app, account))),
        h('dl', { class: 'ranks' }, Object.entries(ACCOUNT_TYPE).map(([value, label]) => [h('dt', {}, label), h('dd', {}, MEANS[value])])),
        h('p', { class: 'hint admin-note' }, tr`Nobody opens a galaxy from here. You see how many galaxies somebody is in, never which.`)),
      isSuper && signupsCard(signups),
      isSuper && serverBackupsCard(backups),
      activity(app, log)),
  };
}
