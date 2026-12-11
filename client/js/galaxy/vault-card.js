import { api } from '../api.js';
import { h } from '../dom.js';
import { plural } from '../format.js';

const MAX_ZIP = 100 * 1024 * 1024;
const isHidden = (path) => path.split('/').some((part) => part.startsWith('.'));
const isNote = (path) => /\.(md|markdown)$/i.test(path) && !isHidden(path);
// Pictures go along: the server keeps those that a note uses.
const isPicture = (path) => /\.(png|jpe?g|gif|webp)$/i.test(path) && !isHidden(path);

/** Packs the notes of a chosen folder, without the name of the folder itself. */
async function zipFolder(files) {
  const { zip } = await import('fflate');
  const notes = {};
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1).join('/');
    if (isNote(path) || isPicture(path)) notes[path] = new Uint8Array(await file.arrayBuffer());
  }
  if (!Object.keys(notes).some(isNote)) throw new Error('There are no .md files in this folder.');
  return new Blob([await new Promise((done, failed) => { zip(notes, (error, data) => (error ? failed(error) : done(data))); })]);
}

function summary({ added, same, renamed, others, tooLarge, pictures }) {
  return [
    added ? `${plural(added, 'star')} added.` : 'No new stars.',
    same && `${plural(same, 'note was', 'notes were')} already here.`,
    pictures && `${plural(pictures, 'picture')} came along.`,
    renamed && `${plural(renamed, 'note has', 'notes have')} a number behind the title, because the title was taken.`,
    others && `${plural(others, 'other file was', 'other files were')} left out: only .md files become stars, and pictures that a note uses.`,
    tooLarge.length && `Too large: ${tooLarge.join(', ')}.`,
  ].filter(Boolean).join(' ');
}

/** On the settings page: the galaxy as a zip, and bringing in a zip or a folder. */
export function vaultCard(space) {
  const status = h('p', { class: 'vault-status', role: 'status' });
  async function bring(input, pack) {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return;
    buttons.forEach((button) => { button.disabled = true; });
    status.classList.remove('form-error');
    status.textContent = 'Importing…';
    try {
      const { data, name } = await pack(files);
      if (data.size > MAX_ZIP) throw new Error('This is larger than 100 MB. Split it into several zips.');
      const result = await api.post(`${space.path}/import?name=${encodeURIComponent(name)}`, data, 'application/zip');
      await space.refresh();
      status.textContent = summary(result);
    } catch (error) {
      status.classList.add('form-error');
      status.textContent = error.message;
    }
    buttons.forEach((button) => { button.disabled = false; });
  }
  const picker = (label, props, pack) => {
    const input = h('input', { type: 'file', hidden: true, ...props, onchange: () => bring(input, pack) });
    return [h('button', { type: 'button', class: 'button', onclick: () => input.click() }, label), input];
  };
  const [zipButton, zipInput] = picker('Import a zip…', { accept: '.zip,application/zip' }, async ([file]) => ({ data: file, name: file.name.replace(/\.zip$/i, '') }));
  const [folderButton, folderInput] = picker('Import a folder…', { webkitdirectory: true }, async (files) => ({ data: await zipFolder(files), name: '' }));
  const buttons = [zipButton, folderButton];
  return h('section', { class: 'card', 'aria-labelledby': 'vault-title' },
    h('h2', { id: 'vault-title' }, 'Import and export'),
    h('p', {}, space.mayEdit
      ? 'A galaxy is a folder of .md files, like an Obsidian vault. Import one to add its notes here, with folders as sectors. Nothing that is already here changes.'
      : 'Take all stars along as .md files, with sectors as folders. Obsidian can open them.'),
    h('div', { class: 'form-actions' }, space.mayEdit && [...buttons, zipInput, folderInput],
      h('a', { class: 'button', href: `/api${space.path}/export`, download: '' }, 'Export as zip')),
    status);
}
