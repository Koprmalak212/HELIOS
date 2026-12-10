import { api } from './api.js';
import { h } from './dom.js';
import { shortDate } from './format.js';
import { dateTarget, normalTarget, parseNote } from './note-syntax.js';
import { uniqueId } from './ui.js';

export const tagLink = (name, label = `#${name}`) => h('a', { class: 'tag', href: `/notes?q=${encodeURIComponent(`#${name}`)}` }, label);

function linkTo({ text, target }, links) {
  const found = links[target];
  if (found) return h('a', { href: `/day/${found.date}#${found.kind}` }, text);
  const day = dateTarget(target);
  if (day) return h('a', { href: `/day/${day.date}` }, text);
  return h('span', { class: 'missing-link', title: 'No note has this title yet' }, text);
}

/** Note text with its [[links]] and #tags working. Everything else stays plain text. */
export const noteText = (text, links) => text && parseNote(text).map((part) => {
  if (part.type === 'link') return linkTo(part, links);
  return part.type === 'tag' ? tagLink(part.name, part.text) : part.text;
});

/** Typing [[ in the textarea offers the titles of earlier notes. */
export function suggestLinks(textarea) {
  const list = h('ul', { class: 'suggestions', role: 'listbox', id: uniqueId('titles'), 'aria-label': 'Notes to link to', hidden: true });
  let titles;
  let matches = [];
  let active = 0;

  const typed = () => /\[\[([^[\]\n]*)$/.exec(textarea.value.slice(0, textarea.selectionStart))?.[1];
  const close = () => {
    list.hidden = true;
    textarea.removeAttribute('aria-activedescendant');
  };
  const choose = (title) => {
    const start = textarea.selectionStart - typed().length;
    const end = textarea.value.startsWith(']]', textarea.selectionStart) ? textarea.selectionStart + 2 : textarea.selectionStart;
    textarea.setRangeText(`${title}]]`, start, end, 'end');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    close();
  };
  const draw = () => {
    list.replaceChildren(...matches.map(({ title, date }, index) => h('li', {
      role: 'option', id: `${list.id}-${index}`, 'aria-selected': String(index === active),
      // mousedown, because a click would first take the focus out of the textarea.
      onmousedown: (event) => { event.preventDefault(); choose(title); },
    }, title, h('small', {}, shortDate(date)))));
    list.hidden = false;
    textarea.setAttribute('aria-activedescendant', `${list.id}-${active}`);
  };
  const update = async () => {
    if (typed() === undefined) return close();
    titles ??= api.get('/titles').then((data) => data.titles, () => []);
    const all = await titles;
    const query = typed();
    if (query === undefined) return close();
    const seen = new Set();
    matches = all.filter(({ title }) => {
      const key = normalTarget(title);
      return key.includes(normalTarget(query)) && !seen.has(key) && seen.add(key);
    }).slice(0, 6);
    active = 0;
    if (matches.length) draw();
    else close();
  };

  textarea.setAttribute('aria-controls', list.id);
  textarea.setAttribute('aria-autocomplete', 'list');
  textarea.addEventListener('input', update);
  textarea.addEventListener('blur', close);
  textarea.addEventListener('keydown', (event) => {
    if (list.hidden) return;
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move) {
      active = (active + move + matches.length) % matches.length;
      draw();
    } else if (event.key === 'Enter' || event.key === 'Tab') choose(matches[active].title);
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
  });
  return list;
}
