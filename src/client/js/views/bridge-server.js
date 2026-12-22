import { api } from '../api.js';
import { h } from '../dom.js';
import { fileSize, fullMoment, plural } from '../format.js';
import { confirmButton, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

// What admirals choose for all of HELIOS, on the Bridge.

/* Who can create an account on the sign-in page: see src/server/server-settings.js. */

const SIGNUPS = [
  ['open', tr`Anybody`, tr`Whoever can open HELIOS creates an account on the sign-in page.`],
  ['invited', tr`Only with an invite link`, tr`Somebody with an invite link to a galaxy or a cluster that still works creates an account to accept it.`],
  ['closed', tr`Nobody`, tr`Only admirals add accounts, here.`],
];

export function signupsCard(current) {
  let saved = current;
  const choose = async (input) => {
    try {
      ({ signups: saved } = await api.put('/admin/signups', { signups: input.value }));
      toast({ open: tr`Anybody can create an account now.`, invited: tr`Only invited people can create an account now.`, closed: tr`Nobody can create an account now.` }[saved]);
    } catch (error) {
      toast(error.message);
      for (const one of choices.querySelectorAll('input')) one.checked = one.value === saved;
    }
  };
  const choices = h('fieldset', { class: 'choice' },
    h('legend', {}, tr`Who can create an account on the sign-in page`),
    SIGNUPS.map(([value, label, about]) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: 'signups', value, checked: value === current, onchange: (event) => choose(event.target) }),
      h('span', {}, label, h('span', { class: 'quiet' }, ` ${about}`)))));
  return h('section', { class: 'card', 'aria-labelledby': 'signups-title' }, h('h2', { id: 'signups-title' }, tr`New accounts`), choices);
}

/* Copies of all of HELIOS on the server: see src/server/server-backups.js. They are never downloaded. */

const describe = ({ size, accounts, galaxies }) => `${fileSize(size)}, ${plural(accounts, 'account', 'accounts')}, ${plural(galaxies, 'galaxy', 'galaxies')}`;

export function serverBackupsCard(first) {
  const list = h('ul', { class: 'sessions' });
  const heading = h('h2', { id: 'server-backups-title', tabindex: -1 }, tr`Server backups`);
  const make = h('button', { type: 'button', class: 'button', onclick: async () => {
    make.disabled = true;
    make.textContent = tr`Making a backup…`;
    try {
      const { backup } = await api.post('/admin/server-backups');
      toast(tr`The backup is made: ${describe(backup)}.`);
      await load();
    } catch (error) {
      toast(error.message);
    }
    make.disabled = false;
    make.textContent = tr`Make a backup now`;
  } }, tr`Make a backup now`);

  function draw({ backups, isRunning }) {
    list.replaceChildren(...(backups.length ? backups.map((backup) => h('li', {},
      h('span', { class: 'session-text' }, h('strong', {}, fullMoment(backup.at)), h('span', { class: 'quiet' }, describe(backup))),
      confirmButton(tr`Delete`, tr`Delete this backup?`, async () => {
        await api.del(`/admin/server-backups/${backup.name}`);
        toast(tr`The backup is deleted.`);
        await load();
        (list.querySelector('button') ?? heading).focus();
      }))) : [h('li', { class: 'quiet' }, tr`No backups yet.`)]));
    if (isRunning) {
      make.disabled = true;
      make.textContent = tr`Making a backup…`;
    }
  }
  async function load() {
    try {
      draw(await api.get('/admin/server-backups'));
    } catch (error) {
      list.replaceChildren(h('li', { class: 'quiet' }, error.message));
    }
  }
  draw(first);
  return h('section', { class: 'card', 'aria-labelledby': 'server-backups-title' },
    heading,
    h('p', {}, tr`A copy of all of HELIOS: every account, galaxy, picture and setting. It stays on the server, in the folder “server-backups” next to the database, and is never downloaded here. HELIOS keeps the last ${first.keep}. README.md says how to put one back.`),
    list,
    h('div', { class: 'form-actions' }, make));
}
