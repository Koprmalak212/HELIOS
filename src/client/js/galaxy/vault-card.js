import { DEVICE_FILE } from '../../../shared/picture-files.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { plural } from '../format.js';
import { progressBar } from '../progress.js';

const MAX_ZIP = 100 * 1024 * 1024;
const isHidden = (path) => path.split('/').some((part) => part.startsWith('.'));
const isNote = (path) => /\.(md|markdown)$/i.test(path) && !isHidden(path);
// Pictures and other files go along: the server keeps those that a note uses.
const isPicture = (path) => DEVICE_FILE.test(path) && !isHidden(path);
const megabytes = (bytes) => (bytes / 1024 / 1024).toFixed(1);

/**
 * Packs the notes and pictures among `files` as a zip, each at the path that `pathOf(file)` gives, one file at a time,
 * so that `onPacked(files done, of how many, share of the bytes)` can say how far it is. Gives the zip and how many notes it holds.
 */
async function zipped(files, pathOf, none, onPacked) {
  const { Zip, ZipDeflate, ZipPassThrough } = await import('fflate');
  const chosen = files.map((file) => [pathOf(file), file]).filter(([path]) => isNote(path) || isPicture(path));
  if (!chosen.some(([path]) => isNote(path))) throw new Error(none);
  const total = chosen.reduce((sum, [, file]) => sum + file.size, 0) || 1;
  const chunks = [];
  let failed = null;
  const zip = new Zip((error, chunk) => {
    if (error) failed = error;
    else chunks.push(chunk);
  });
  let packed = 0;
  let rested = performance.now();
  for (const [index, [path, file]] of chosen.entries()) {
    // Pictures are packed already.
    const entry = isPicture(path) ? new ZipPassThrough(path) : new ZipDeflate(path, { level: 6 });
    zip.add(entry);
    entry.push(new Uint8Array(await file.arrayBuffer()), true);
    if (failed) throw failed;
    packed += file.size;
    onPacked(index + 1, chosen.length, packed / total);
    // Now and then the page gets a moment to show it.
    if (performance.now() - rested > 12) {
      await new Promise((rest) => setTimeout(rest));
      rested = performance.now();
    }
  }
  zip.end();
  if (failed) throw failed;
  return { data: new Blob(chunks, { type: 'application/zip' }), notes: chosen.filter(([path]) => isNote(path)).length };
}

/** The notes of a chosen folder, without the name of the folder itself. */
const zipFolder = (files, onPacked) => zipped(files, (file) => file.webkitRelativePath.split('/').slice(1).join('/'), 'There are no .md files in this folder.', onPacked);
/** Chosen .md files, and the pictures they use, as stars at the top of the galaxy. */
const zipFiles = (files, onPacked) => zipped(files, (file) => file.name, 'Choose one or more .md files.', onPacked);

function summary({ added, same, renamed, others, tooLarge, pictures, files }) {
  return [
    added ? `${plural(added, 'star')} added.` : 'No new stars.',
    same && `${plural(same, 'note was', 'notes were')} already here.`,
    pictures && `${plural(pictures, 'picture')} came along.`,
    files && `${plural(files, 'other file')} came along: PDF, audio or Office.`,
    renamed && `${plural(renamed, 'note has', 'notes have')} a number behind the title, because the title was taken.`,
    others && `${plural(others, 'other file was', 'other files were')} left out: only .md files become stars, and pictures and other files that a note uses.`,
    tooLarge.length && `Too large: ${tooLarge.join(', ')}.`,
  ].filter(Boolean).join(' ');
}

/** On the settings page: the galaxy as a zip, and bringing in a zip, a folder or single files. */
export function vaultCard(space) {
  const status = h('p', { class: 'vault-status', id: 'vault-step', role: 'status' });
  const progress = progressBar(status);

  /** `pack(files, onPacked)` gives the zip to send. When it packs files itself, that is the first half of the bar. */
  async function bring(input, { pack, isPacking, tooLarge }) {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return;
    buttons.forEach((button) => { button.disabled = true; });
    status.classList.remove('form-error');
    try {
      const sendFrom = isPacking ? 0.5 : 0;
      const packing = (done, of, share) => progress.show('Packing the notes…', share * sendFrom, `${done.toLocaleString('en')} of ${plural(of, 'file')}`);
      if (isPacking) packing(0, files.length, 0);
      const { data, name, notes } = await pack(files, packing);
      if (data.size > MAX_ZIP) throw new Error(tooLarge);
      progress.show('Sending the notes…', sendFrom, `0.0 of ${megabytes(data.size)} MB`);
      const result = await api.upload(`${space.path}/import?name=${encodeURIComponent(name)}`, data, 'application/zip', (sent, total) => {
        if (sent < total) progress.show('Sending the notes…', sendFrom + (sent / total) * (0.95 - sendFrom), `${megabytes(sent)} of ${megabytes(total)} MB`);
        else progress.show('Adding the stars…', 0.95, notes ? plural(notes, 'note') : '', true);
      });
      progress.show('Adding the stars…', 1);
      await space.refresh();
      progress.hide();
      status.replaceChildren(summary(result));
      if (result.added) status.append(' ', h('a', { href: `${space.base}/link-health` }, 'Check the links'));
    } catch (error) {
      progress.hide();
      status.classList.add('form-error');
      status.textContent = error.message;
    }
    buttons.forEach((button) => { button.disabled = false; });
  }
  const picker = (label, props, how) => {
    const input = h('input', { type: 'file', hidden: true, ...props, onchange: () => bring(input, how) });
    return [h('button', { type: 'button', class: 'button', onclick: () => input.click() }, label), input];
  };
  const [zipButton, zipInput] = picker('Import a zip…', { accept: '.zip,application/zip' }, {
    pack: async ([file]) => ({ data: file, name: file.name.replace(/\.zip$/i, '') }),
    tooLarge: 'This is larger than 100 MB. Split it into several zips.',
  });
  const [folderButton, folderInput] = picker('Import a folder…', { webkitdirectory: true }, {
    pack: async (files, onPacked) => ({ ...await zipFolder(files, onPacked), name: '' }),
    isPacking: true,
    tooLarge: 'This folder is larger than 100 MB, even packed. Import its folders one at a time.',
  });
  const [filesButton, filesInput] = picker('Import .md files…', { multiple: true, accept: '.md,.markdown,text/markdown,.png,.jpg,.jpeg,.gif,.webp' }, {
    pack: async (files, onPacked) => ({ ...await zipFiles(files, onPacked), name: '' }),
    isPacking: true,
    tooLarge: 'These files are larger than 100 MB together. Import them in several goes.',
  });
  const buttons = [zipButton, folderButton, filesButton];
  return h('section', { class: 'card', 'aria-labelledby': 'vault-title' },
    h('h2', { id: 'vault-title' }, 'Import and export'),
    h('p', {}, space.mayEdit
      ? 'A galaxy is a folder of .md files, like an Obsidian vault. Import a vault to add its notes here, with folders as sectors, or choose single .md files to add them at the top. Up to 100 MB at a time. Nothing that is already here changes.'
      : 'Take all stars along as .md files, with sectors as folders. Obsidian can open them.'),
    h('div', { class: 'form-actions' }, space.mayEdit && [...buttons, zipInput, folderInput, filesInput],
      h('a', { class: 'button', href: `/api${space.path}/export`, download: '' }, 'Export as zip')),
    progress.element);
}
