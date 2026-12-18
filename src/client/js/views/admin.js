import { api } from '../api.js';
import { avatarButton } from '../avatar.js';
import { h } from '../dom.js';
import { ACCOUNT_TYPE, plainDate, plural } from '../format.js';
import { actionSelect, confirmButton, icon, toast } from '../ui.js';

/** What each type may do, said once below the list. */
const MEANS = {
  superadmin: 'Does what an admin does, to admins as well, and chooses who is admin. Made on the server with “npm run account-type”.',
  admin: 'Sees every account here, signs people out, and locks and unlocks their accounts.',
  user: 'Has their own galaxies and clusters, as everybody does.',
};

/** What can be said of an account in one line: where it is, and whether it is locked. */
function facts(account) {
  if (account.lockedAt) return [icon('lock', 15), `Locked since ${plainDate(account.lockedAt.slice(0, 10))}`];
  return [
    account.galaxies ? `In ${plural(account.galaxies, 'galaxy', 'galaxies')}` : 'In no galaxies',
    account.sessions ? `signed in on ${plural(account.sessions, 'browser')}` : 'not signed in',
  ].join(', ');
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
    ? actionSelect({ 'aria-label': `Type of ${name}`, value: account.accountType },
      ['user', 'admin'].map((value) => h('option', { value, selected: value === account.accountType }, ACCOUNT_TYPE[value])),
      (value) => change(() => api.put(`/admin/accounts/${account.id}/type`, { accountType: value }),
        value === 'admin' ? `${name} is an admin now.` : `${name} is no longer an admin.`))
    : h('span', { class: account.accountType === 'user' ? 'quiet' : 'account-type' }, ACCOUNT_TYPE[account.accountType]);
  const lock = (isLocked) => () => change(() => api.put(`/admin/accounts/${account.id}/lock`, { isLocked }),
    isLocked ? `${name} is locked out, and signed out everywhere.` : `${name} can sign in again.`);
  const actions = account.mayGovern && h('span', { class: 'account-actions' },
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

/** Every account, for admins and super admins. Nothing here opens a galaxy. */
export async function adminView(app) {
  const { accounts } = await api.get('/admin/accounts');
  const isSuper = app.user.accountType === 'superadmin';
  return {
    title: 'Admin',
    content: h('div', { class: 'column admin' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Admin')),
      h('p', { class: 'page-intro' }, isSuper
        ? 'Everybody with an account here. You choose who is admin. Locking an account signs it out everywhere until it is unlocked.'
        : 'Everybody with an account here. Locking an account signs it out everywhere until it is unlocked. A super admin chooses who is admin.'),
      h('section', { class: 'card', 'aria-labelledby': 'accounts-title' },
        h('h2', { id: 'accounts-title' }, plural(accounts.length, 'account')),
        h('ul', { class: 'crew accounts' }, accounts.map((account) => accountRow(app, account))),
        h('dl', { class: 'ranks' }, Object.entries(ACCOUNT_TYPE).map(([value, label]) => [h('dt', {}, label), h('dd', {}, MEANS[value])])),
        h('p', { class: 'hint admin-note' }, 'Nobody opens a galaxy from here. You see how many galaxies somebody is in, never which.'))),
  };
}
