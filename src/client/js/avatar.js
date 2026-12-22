import { h } from './dom.js';
import { isStill, onStill } from './motion.js';
import { openDialog } from './ui.js';
import { tr } from '../../shared/i18n.js';

// A person: their profile picture, or else their initials, always with their colour around it.

/** What was shown before. A list that is drawn again then starts with the picture, not with the initials. */
const seen = new Set();

/** `picture` is the address from the server. A picture that moves also has versions that stand still. */
export const isMoving = (picture) => Boolean(picture?.endsWith('-moving'));
const addressOf = ({ picture, size, calm }) => `${picture}/${size}${isMoving(picture) && (calm === 'yes' || isStill()) ? '-still' : ''}`;

function photo(picture, size, { isCalm = false, alt = '' } = {}) {
  const image = h('img', { alt, draggable: 'false', 'data-picture': picture, 'data-size': size, 'data-calm': isCalm ? 'yes' : 'no' });
  image.src = addressOf(image.dataset);
  return image;
}

onStill(() => {
  for (const image of document.querySelectorAll('img[data-picture]')) image.src = addressOf(image.dataset);
});

/** `isCalm` keeps a moving picture still: for next to a text that somebody reads or writes. */
export function avatar({ name, color, picture }, { isCalm = false, ...props } = {}) {
  const words = name.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word[0]));
  const initials = (words.length > 1 ? words[0][0] + words.at(-1)[0] : [...name.trim()].slice(0, 2).join('')).toUpperCase();
  const node = h('span', { class: 'avatar', 'aria-hidden': 'true', ...props }, initials);
  node.style.backgroundColor = color;
  if (!picture) return node;
  const image = photo(picture, 'small', { isCalm });
  node.classList.toggle('pictured', seen.has(picture));
  image.addEventListener('load', () => {
    seen.add(picture);
    node.classList.add('pictured');
  });
  // No connection, or the person has another picture by now.
  image.addEventListener('error', () => {
    seen.delete(picture);
    node.classList.remove('pictured');
    image.remove();
  });
  node.append(image);
  return node;
}

/** The whole picture, as large as it is, or as large as fits. */
export function showPicture({ name, picture }) {
  const image = photo(picture, 'large', { alt: tr`Profile picture of ${name}` });
  const { dialog } = openDialog({ class: 'picture-window', 'aria-label': tr`Profile picture of ${name}` }, image,
    h('div', {}, h('strong', {}, name), h('button', { type: 'button', class: 'button', autofocus: true, onclick: () => dialog.close() }, tr`Close`)));
  image.addEventListener('error', () => image.replaceWith(h('p', {}, tr`This picture cannot be shown now.`)));
}

/** A person in a list: their picture opens large. Initials stay what they are. */
export const avatarButton = (person, props) => (person.picture
  ? h('button', { type: 'button', class: 'avatar-button', title: tr`Show the picture`, 'aria-label': tr`Show the picture of ${person.name}`, onclick: () => showPicture(person) }, avatar(person, props))
  : avatar(person, props));
