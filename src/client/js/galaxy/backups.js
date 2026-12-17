import { api } from '../api.js';
import { h } from '../dom.js';
import { fileSize, plural, when } from '../format.js';
import { empty, emptyPage, field, form, icon, onDemand, toast } from '../ui.js';

/** Rows that are there from the start. A year of backups is about eighty. */
const AT_FIRST = 15;

export const capital = (words) => words.replace(/^./, (letter) => letter.toUpperCase());

/** What a backup is called: what was put back right after it, the name somebody gave it, or its moment. */
export function backupName({ kind, name, madeAt }) {
  if (kind === 'before') return `Before ${name ? `“${name}”` : 'everything'} was put back`;
  return name || capital(when(madeAt));
}

/** When a backup was made, how much is in it, and where it came from. */
export function aboutBackup(space, backup) {
  const isTitledByMoment = backupName(backup) === capital(when(backup.madeAt));
  return capital([!isTitledByMoment && when(backup.madeAt), plural(backup.stars, 'star'), origin(space, backup)].filter(Boolean).join(' · '));
}

function origin(space, { kind, madeBy, madeAt, seenAt }) {
  const by = madeBy && `by ${madeBy === space.app.user.displayName ? 'you' : madeBy}`;
  if (kind === 'manual') return ['made', by].filter(Boolean).join(' ');
  if (kind === 'before') return by && `put back ${by}`;
  return seenAt.slice(0, 10) === madeAt.slice(0, 10) ? 'automatic' : `automatic, the same until ${when(seenAt)}`;
}

/** What the pages about backups say to somebody who can only read. */
export const forEditors = (space) => ({
  title: `Backups of ${space.galaxy.name}`,
  content: h('div', { class: 'narrow' }, emptyPage('Backups are for editors',
    'Only editors and owners can see the backups of a galaxy, and put something back.',
    h('a', { class: 'button', href: space.base }, 'Go to the Star Map'))),
});

/** The backups of a galaxy, for editors and owners. */
export async function backupsView(space) {
  if (!space.mayEdit) return forEditors(space);
  const path = `${space.path}/backups`;
  let { backups, bytes } = await api.get(path);
  let isLong = false;
  let isLeft = false;
  const box = h('section', { class: 'card', 'aria-label': 'Backups' });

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
        : empty('No backups yet', 'HELIOS makes the first one within an hour after somebody lights a star. You can also make one now.'),
      rest > 0 && h('button', { type: 'button', class: 'button text backups-more', onclick: () => {
        isLong = true;
        draw();
        box.querySelectorAll('.backup-row')[shown.length].focus();
      } }, `Show ${rest} more`),
      backups.length > 0 && h('p', { class: 'quiet backups-size' }, `Together they take ${fileSize(bytes)}. What did not change is stored once.`),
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

  const made = onDemand({ label: 'Make a backup', isPrimary: true }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'new-backup' },
    h('h2', { id: 'new-backup' }, 'Make a backup'),
    form({
      action: 'Make it now',
      busy: 'Making it…',
      extra: h('button', { type: 'button', class: 'button text', onclick: close }, 'Cancel'),
      submit: async (values, node) => {
        // What was typed a moment ago has to be in it.
        await space.settled();
        await api.post(path, values);
        node.reset();
        close();
        toast('The backup is made.');
        await reload();
      },
    }, field('Name', h('input', { name: 'name', maxlength: 80, autocomplete: 'off' }), { optional: true, hint: 'So that you recognise it later, like “Before the new structure”.' }))));

  draw();
  const off = space.live.on('backups', reload);
  return {
    title: `Backups of ${space.galaxy.name}`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Backups'), made.button),
      h('p', { class: 'page-intro' }, 'HELIOS makes a backup every day that something changed. It keeps those of the last 30 days, and then one a week for a year. The ones you make stay until an owner removes them. Open a backup to see what changed since, and to put something back.'),
      made.box,
      box,
      h('section', { class: 'card', 'aria-labelledby': 'backup-device' },
        h('h2', { id: 'backup-device' }, 'On this device'),
        h('p', {}, 'These backups are on the same disk as HELIOS. Download one, and you still have your galaxy when that disk breaks. You can open the file on any HELIOS server, and read the notes in it without one.'),
        h('div', { class: 'form-actions' }, h('a', { class: 'button', href: `/api${path}/now/file`, download: '' }, 'Download a backup')))),
    leave() {
      isLeft = true;
      off();
    },
  };
}
