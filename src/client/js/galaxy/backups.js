import { api } from '../api.js';
import { folderCard } from '../device/folder-card.js';
import { h } from '../dom.js';
import { fileSize, plural, when } from '../format.js';
import { empty, emptyPage, field, form, icon, onDemand, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

/** Rows that are there from the start. A year of backups is about eighty. */
const AT_FIRST = 15;

export const capital = (words) => words.replace(/^./, (letter) => letter.toUpperCase());

/** What a backup is called: what was put back right after it, the name somebody gave it, or its moment. */
export function backupName({ kind, name, reason, madeAt }) {
  if (kind === 'before' && reason === 'replace') return tr`Before “${name}” was replaced`;
  if (kind === 'before') return tr`Before ${name ? `“${name}”` : 'everything'} was put back`;
  return name || capital(when(madeAt));
}

/** When a backup was made, how much is in it, and where it came from. */
export function aboutBackup(space, backup) {
  const isTitledByMoment = backupName(backup) === capital(when(backup.madeAt));
  return capital([!isTitledByMoment && when(backup.madeAt), plural(backup.stars, 'star', 'stars'), origin(space, backup)].filter(Boolean).join(' · '));
}

function origin(space, { kind, reason, madeBy, madeAt, seenAt }) {
  const isMine = madeBy === space.app.user.displayName;
  if (kind === 'manual') return !madeBy ? tr`made` : isMine ? tr`made by you` : tr`made by ${madeBy}`;
  if (kind === 'before') {
    if (!madeBy) return null;
    if (reason === 'replace') return isMine ? tr`replaced by you` : tr`replaced by ${madeBy}`;
    return isMine ? tr`put back by you` : tr`put back by ${madeBy}`;
  }
  return seenAt.slice(0, 10) === madeAt.slice(0, 10) ? tr`automatic` : tr`automatic, the same until ${when(seenAt)}`;
}

/** What the pages about backups say to somebody who can only read. */
export const forEditors = (space) => ({
  title: tr`Backups of ${space.galaxy.name}`,
  content: h('div', { class: 'narrow' }, emptyPage(tr`Backups are for editors`,
    tr`Only editors and owners can see the backups of a galaxy, and put something back.`,
    h('a', { class: 'button', href: space.base }, tr`Go to the Star Map`))),
});

/** The backups of a galaxy, for editors and owners. */
export async function backupsView(space) {
  if (!space.mayEdit) return forEditors(space);
  const path = `${space.path}/backups`;
  let { backups, bytes } = await api.get(path);
  let isLong = false;
  let isLeft = false;
  const box = h('section', { class: 'card', 'aria-label': tr`Backups` });

  const row = (backup) => h('li', {}, h('a', { class: 'backup-row', href: `${space.base}/backups/${backup.id}` },
    icon(backup.kind === 'manual' ? 'backup' : 'history', 20),
    h('span', { class: 'wreck-text' },
      h('strong', {}, backupName(backup)),
      h('span', { class: 'quiet' }, aboutBackup(space, backup))),
    icon('open', 18)));

  function draw() {
    const shown = isLong ? backups : backups.slice(0, AT_FIRST);
    const rest = backups.length - shown.length;
    box.replaceChildren(...[
      backups.length
        ? h('ul', { class: 'backups' }, shown.map(row))
        : empty(tr`No backups yet`, tr`HELIOS makes the first one within an hour after somebody lights a star. You can also make one now.`),
      rest > 0 && h('button', { type: 'button', class: 'button text backups-more', onclick: () => {
        isLong = true;
        draw();
        box.querySelectorAll('.backup-row')[shown.length].focus();
      } }, tr`Show ${rest} more`),
      backups.length > 0 && h('p', { class: 'quiet backups-size' }, tr`Together they take ${fileSize(bytes)}. What did not change is stored once.`),
    ].filter(Boolean));
  }

  async function reload() {
    try {
      const fresh = await api.get(path);
      if (isLeft) return;
      const at = [...box.querySelectorAll('.backup-row')].indexOf(document.activeElement);
      const held = at >= 0 && document.activeElement.getAttribute('href');
      ({ backups, bytes } = fresh);
      draw();
      if (held) (box.querySelector(`[href="${held}"]`) ?? box.querySelector('a'))?.focus();
    } catch (error) {
      // A role that changed reloads the page by itself.
      if (error.status !== 403) toast(error.message);
    }
  }

  const made = onDemand({ label: tr`Make a backup`, isPrimary: true }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'new-backup' },
    h('h2', { id: 'new-backup' }, tr`Make a backup`),
    form({
      action: tr`Make it now`,
      busy: tr`Making it…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: close }, tr`Cancel`),
      submit: async (values, node) => {
        // What was typed a moment ago has to be in it.
        await space.settled();
        await api.post(path, values);
        node.reset();
        close();
        toast(tr`The backup is made.`);
        await reload();
      },
    }, field(tr`Name`, h('input', { name: 'name', maxlength: 80, autocomplete: 'off' }), { optional: true, hint: tr`So that you recognise it later, like “Before the new structure”.` }))));

  draw();
  const off = space.live.on('backups', reload);
  const device = folderCard(space);
  return {
    title: tr`Backups of ${space.galaxy.name}`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Backups`), made.button),
      h('p', { class: 'page-intro' }, tr`HELIOS makes a backup every day that something changed. It keeps those of the last 30 days, and then one a week for a year. The ones you make stay until an owner removes them. Open a backup to see what changed since, and to put something back. `,
        tr`You can also `, h('a', { href: '#folder-title' }, tr`keep one on this device`), '.'),
      made.box,
      box,
      device.element),
    leave() {
      isLeft = true;
      off();
      device.leave();
    },
  };
}
