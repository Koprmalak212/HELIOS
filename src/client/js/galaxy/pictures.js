import * as Y from 'yjs';
import { api } from '../api.js';
import { toast } from '../ui.js';

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_PICTURE = 5 * 1024 * 1024;

/** Whether a paste or a drop holds pictures. */
export const picturesIn = (transfer) => [...transfer?.files ?? []].filter((file) => PICTURE_TYPES.includes(file.type));

/**
 * Adds pictures to the text of a note: each is sent, and its ![](pictures/…) goes where `at` was, on its own line.
 * The place is kept as a position in the shared text, so what others type meanwhile does not move it.
 */
export function pictureAdder(space, note) {
  return async function add(files, at = note.text.length) {
    if (!files.length) return;
    if (!note.isSynced) return toast('Pictures can be added when HELIOS is connected again.');
    const place = Y.createRelativePositionFromTypeIndex(note.text, Math.min(at, note.text.length));
    toast(files.length === 1 ? 'Adding the picture…' : `Adding ${files.length} pictures…`);
    const lines = [];
    for (const file of files) {
      if (!PICTURE_TYPES.includes(file.type)) {
        toast(`“${file.name}” is not a PNG, JPEG, GIF or WebP picture.`);
        continue;
      }
      if (file.size > MAX_PICTURE) {
        toast(`“${file.name}” is larger than 5 MB.`);
        continue;
      }
      try {
        lines.push((await api.post(`${space.path}/pictures?name=${encodeURIComponent(file.name)}`, file, file.type)).markdown);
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
    toast(lines.length === 1 ? 'The picture is added.' : `${lines.length} pictures are added.`);
  };
}
