import { h } from '../dom.js';
import { fileSize, when } from '../format.js';
import { progressBar } from '../progress.js';
import { confirmButton, toast } from '../ui.js';
import { canWrite } from './folder-backups.js';

const list = new Intl.ListFormat('en-GB');

/** What is wrong with a folder, and what to do about it. */
const TROUBLE = {
  permission: () => 'The browser has to ask you again before HELIOS may write in this folder.',
  folder: (folder) => `The folder “${folder}” cannot be found. Connect the disk it is on, or choose another folder.`,
  full: (folder) => `There is no room left for a backup on the disk with the folder “${folder}”.`,
};
const FAILED = {
  ...TROUBLE,
  connection: () => 'HELIOS could not be reached. It tries again by itself.',
  closed: () => 'You can no longer make backups of this galaxy.',
  other: () => 'The file could not be written. HELIOS tries again by itself.',
};

const why = () => (window.isSecureContext
  ? 'Chrome and Edge on a computer can also keep a file in a folder up to date by themselves. This browser cannot.'
  : 'Chrome and Edge can also keep a file in a folder up to date by themselves, but only on an address that starts with https, or on the computer that HELIOS runs on.');

/** On the Backups page: a file on this device, by hand or by itself. The second is off until somebody asks for it. */
export function folderCard(space) {
  const { app } = space;
  const card = h('section', { class: 'card device-card', 'aria-labelledby': 'folder-title' });
  const heading = h('h2', { id: 'folder-title', tabindex: -1 }, 'On this device');
  const status = h('p', { class: 'vault-status', id: 'folder-step', role: 'status' });
  const progress = progressBar(status);
  let folders = null;
  let isBusy = false;
  let isLeft = false;

  /** Does something that ends with a file in the folder, and says what came of it. */
  async function work(button, doing) {
    button.disabled = true;
    isBusy = true;
    status.classList.remove('form-error');
    status.textContent = '';
    // The browser is asking something until there is a folder, so the bar waits for that.
    const off = folders.on('changed', () => progress.show('Saving the backup…', 0, '', true));
    let result;
    try {
      result = await doing();
    } catch (error) {
      console.error(error);
      result = { isSaved: false, problem: 'other' };
    }
    off();
    isBusy = false;
    progress.hide();
    button.disabled = false;
    if (isLeft) return;
    // Null: somebody closed the question of the browser.
    status.textContent = '';
    const about = await draw();
    if (result?.problem) {
      status.classList.add('form-error');
      // What lasts is in the card already.
      if (!TROUBLE[result.problem]) status.textContent = FAILED[result.problem](about?.folder);
    } else if (result) toast(result.isSaved ? `The backup is in “${about.folder}”.` : 'Nothing changed since the last file.');
    if (result) heading.focus();
  }

  const press = (label, doing) => {
    const button = h('button', { type: 'button', class: 'button', onclick: () => work(button, doing) }, label);
    return button;
  };
  const save = () => {
    progress.show('Saving the backup…', 0, '', true);
    return folders.run(space.id, { isAsked: true });
  };
  const choose = (label) => press(label, () => folders.choose(space.id));
  const download = () => h('a', { class: 'button', href: `/api${space.path}/backups/now/file`, download: '' }, 'Download a backup');

  async function draw() {
    const about = folders && await folders.of(space.id);
    if (isLeft) return about;
    const trouble = TROUBLE[about?.problem]?.(about.folder);
    card.replaceChildren(...[
      heading,
      trouble && h('p', { class: about.problem !== 'permission' && 'form-error' }, h('strong', {}, trouble)),
      about
        ? h('p', {}, `HELIOS keeps a backup in the folder “${about.folder}”, while it is open in this browser: one file for each day that something changed, and the last five of them. They stay there when you sign out.`)
        : h('p', {}, 'The backups above are on the same disk as HELIOS. With a file on this device you still have your galaxy when that disk breaks. You can open it on any HELIOS server, and read the notes in it without one.'),
      !about && folders && h('p', {}, 'Choose a folder, and HELIOS keeps a backup in it while it is open in this browser. Make a folder for it inside Documents, for example: the browser does not allow Documents itself.'),
      !folders && h('p', { class: 'quiet' }, why()),
      h('p', {}, about || folders ? 'Whoever can open the folder can read what is in it.' : 'Whoever can open the file can read what is in it.'),
      about && h('p', { class: 'quiet' }, about.savedAt ? `Last file ${when(about.savedAt)}, ${fileSize(about.bytes)}. Last looked for changes ${when(about.checkedAt)}.` : 'There is no file in it yet.'),
      h('div', { class: 'form-actions' },
        folders && !about && choose('Choose a folder…'),
        about?.problem === 'permission' && press('Allow it again', async () => {
          await folders.allow();
          return save();
        }),
        about?.problem === 'folder' && choose('Choose another folder…'),
        about && about.problem !== 'permission' && press(about.problem ? 'Try again' : 'Save now', save),
        about && confirmButton('Stop', 'Stop saving in this folder? The files stay in it.', async () => {
          await folders.stop(space.id);
          toast('HELIOS no longer saves in the folder.');
          await draw();
          heading.focus();
        }),
        download()),
      progress.element,
    ].filter(Boolean));
    return about;
  }

  let off = () => {};
  async function start() {
    await draw();
    if (!canWrite()) return;
    folders = await app.openFolders();
    if (isLeft) return;
    off = folders.on('changed', (galaxy) => { if (galaxy === space.id && !isBusy) draw(); });
    await draw();
  }
  start().catch((error) => console.warn(error));
  return {
    element: card,
    leave() {
      isLeft = true;
      off();
    },
  };
}

/** On "Your galaxies": folders that wait for somebody. Null when there are none. */
export async function waitingCard(app, galaxies) {
  const folders = await app.openFolders();
  const nameOf = new Map(galaxies.map(({ id, name }) => [id, name]));
  const waiting = (await folders.waiting()).filter(({ galaxy }) => nameOf.has(galaxy));
  if (!waiting.length) return null;
  const unasked = waiting.filter(({ problem }) => problem === 'permission');
  const others = waiting.filter(({ problem }) => problem !== 'permission');
  const allow = h('button', { type: 'button', class: 'button', onclick: async () => {
    allow.disabled = true;
    const isAllowed = await folders.allow();
    if (isAllowed) toast('The backups on this device go on.');
    if (card.isConnected) app.reload();
  } }, 'Allow it again');
  const card = h('section', { class: 'card device-card', 'aria-labelledby': 'waiting-title' },
    h('h2', { id: 'waiting-title' }, 'Backups on this device are waiting'),
    unasked.length > 0 && h('p', {}, `The browser has to ask you again before HELIOS may write in ${unasked.length === 1 ? 'the folder' : 'the folders'} with the backups of ${list.format(unasked.map(({ galaxy }) => nameOf.get(galaxy)))}.`),
    others.map(({ galaxy, folder, problem }) => h('p', {}, h('a', { href: `/g/${galaxy}/backups` }, nameOf.get(galaxy)), `: ${TROUBLE[problem](folder)}`)),
    unasked.length > 0 && h('div', { class: 'form-actions' }, allow));
  return card;
}
