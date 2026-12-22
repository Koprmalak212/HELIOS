import * as Y from 'yjs';
import { DEVICE_OTHER_FILE, FILE_MB, PICTURE_MB, PICTURE_TYPES } from '../../../shared/picture-files.js';
import { api } from '../api.js';
import { toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const isPicture = (file) => PICTURE_TYPES.includes(file.type);
const isOther = (file) => DEVICE_OTHER_FILE.test(file.name);

/** Whether a paste or a drop holds pictures or other files that a note can hold. */
export const picturesIn = (transfer) => [...transfer?.files ?? []].filter((file) => isPicture(file) || isOther(file));

/**
 * Adds pictures and files to the text of a note: each is sent, and its ![](pictures/…) goes where `at` was, on its own
 * line. The place is kept as a position in the shared text, so what others type meanwhile does not move it. What a
 * file really is, the server finds out from its first bytes.
 */
export function pictureAdder(space, note) {
  return async function add(files, at = note.text.length) {
    if (!files.length) return;
    if (!note.isSynced) return toast(tr`Pictures and files can be added when HELIOS is connected again.`);
    const place = Y.createRelativePositionFromTypeIndex(note.text, Math.min(at, note.text.length));
    const anyFile = files.some((file) => !isPicture(file));
    if (files.length === 1) toast(anyFile ? tr`Adding the file…` : tr`Adding the picture…`);
    else toast(anyFile ? tr`Adding ${files.length} files…` : tr`Adding ${files.length} pictures…`);
    const lines = [];
    for (const file of files) {
      if (!isPicture(file) && !isOther(file)) {
        toast(tr`“${file.name}” is not a picture (PNG, JPEG, GIF or WebP), or a PDF, Word, Excel, PowerPoint or sound file.`);
        continue;
      }
      const most = isPicture(file) ? PICTURE_MB : FILE_MB;
      if (file.size > most * 1024 * 1024) {
        toast(tr`“${file.name}” is larger than ${most} MB.`);
        continue;
      }
      try {
        lines.push((await api.post(`${space.path}/pictures?name=${encodeURIComponent(file.name)}`, file, file.type || 'application/octet-stream')).markdown);
      } catch (error) {
        toast(error.message);
      }
    }
    if (!lines.length) return;
    const index = Y.createAbsolutePositionFromRelativePosition(place, note.doc)?.index ?? note.text.length;
    const text = note.text.toString();
    const before = index > 0 && text[index - 1] !== '\n' ? '\n' : '';
    const after = index < text.length && text[index] !== '\n' ? '\n' : '';
    note.text.insert(index, `${before}${lines.join('\n')}${after}`);
    if (lines.length === 1) toast(anyFile ? tr`The file is added.` : tr`The picture is added.`);
    else toast(anyFile ? tr`${lines.length} files are added.` : tr`${lines.length} pictures are added.`);
  };
}
