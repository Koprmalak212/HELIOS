import { api } from '../api.js';
import { h } from '../dom.js';
import { fullDate, KIND, plural } from '../format.js';
import { parseNote } from '../note-syntax.js';
import { tagLink } from '../note-text.js';
import { empty } from '../ui.js';

const EXCERPT = 220;
const TAGS_ON_PHONE = 12;

/** The part of a text around the first match, with the matches marked. */
function excerpt(text, words) {
  const lower = text.toLowerCase();
  const found = words.map((word) => lower.indexOf(word.toLowerCase())).filter((index) => index >= 0);
  const first = found.length ? Math.min(...found) : 0;
  const start = first > 80 ? first - 60 : 0;
  const shown = text.slice(start, start + EXCERPT);
  const pieces = words.length
    ? shown.split(new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')).join('|')})`, 'gi')) : [shown];
  return [
    start > 0 && '…',
    pieces.map((piece, index) => (index % 2 ? h('mark', {}, piece) : piece)),
    start + EXCERPT < text.length && '…',
  ];
}

/** Link brackets go, and so do tags at the end, which are already in the row of tags below. */
function plainText(text) {
  const parts = parseNote(text);
  while (parts.length && (parts.at(-1).type === 'tag' || !parts.at(-1).text.trim())) parts.pop();
  return parts.map((part) => part.text).join('').trimEnd();
}

function result(note, words) {
  const kind = KIND[note.kind];
  // Without a title, the intention or the win says more than "Evening wrap-up" does.
  const said = plainText(note.intention ?? note.win);
  const name = note.title || said || kind;
  const lines = [note.title && said, plainText(note.note)].filter(Boolean);
  const matching = lines.filter((line) => words.some((word) => line.toLowerCase().includes(word.toLowerCase())));
  return h('li', {},
    h('h2', {}, h('a', { href: `/day/${note.date}#${note.kind}` }, excerpt(name, words))),
    h('p', { class: 'quiet' }, fullDate(note.date), name !== kind && `, ${kind.toLowerCase()}`,
      note.event && [', about ', excerpt(note.event, words)]),
    (matching.length ? matching : lines.slice(-1)).map((line) => h('p', { class: 'journal excerpt' }, excerpt(line, words))),
    note.tags.length > 0 && h('p', { class: 'tags' }, note.tags.map((tag) => tagLink(tag))));
}

/** Most used first. A phone starts with the first dozen, so the notes stay in reach. */
function tagList(tags) {
  const list = h('ul', { class: 'tag-list' }, tags.map(({ name, count }) => h('li', {}, tagLink(name), h('span', { class: 'quiet' }, String(count)))));
  if (tags.length <= TAGS_ON_PHONE) return list;
  list.classList.add('shortened');
  const all = h('button', { type: 'button', class: 'button text all-tags', onclick: () => {
    list.classList.remove('shortened');
    all.remove();
    list.children[TAGS_ON_PHONE].querySelector('a').focus();
  } }, `Show all ${tags.length} tags`);
  return [list, all];
}

export async function notesView(app, { query }) {
  const q = query.get('q')?.trim() ?? '';
  const [{ results, words, more }, { tags }] = await Promise.all([
    api.get(`/search?q=${encodeURIComponent(q)}`), api.get('/tags'),
  ]);

  const input = h('input', { name: 'q', type: 'search', value: q, placeholder: 'A word or #tag', 'aria-label': 'Search your notes', maxlength: 200, enterkeyhint: 'search' });
  const search = h('form', { class: 'search', role: 'search', onsubmit: async (event) => {
    event.preventDefault();
    const wanted = input.value.trim();
    await app.go(wanted ? `/notes?q=${encodeURIComponent(wanted)}` : '/notes');
  } }, input, h('button', { class: 'button primary' }, 'Search'));

  const found = results.length ? h('ol', { class: 'results' }, results.map((note) => result(note, words)))
    : q ? empty(`Nothing found for “${q}”`, 'Try a shorter word, or pick one of your tags.', h('a', { class: 'button', href: '/notes' }, 'Show all notes'))
      : empty('No notes yet', 'What you write in your check-ins and wrap-ups shows up here, ready to search.',
        h('a', { class: 'button primary', href: '/' }, 'Write today’s'));

  return {
    title: q ? `Search: ${q}` : 'Notes',
    content: h('div', {},
      h('div', { class: 'page-head' }, h('h1', {}, 'Notes')),
      search,
      h('div', { class: 'with-aside aside-first' },
        h('section', { class: 'card', 'aria-labelledby': 'tags-title' },
          h('h2', { id: 'tags-title' }, 'Tags'),
          tags.length
            ? tagList(tags)
            : h('p', { class: 'quiet' }, 'Write #something in a note and it becomes a tag you can filter by.')),
        h('section', { class: 'card', 'aria-label': q ? 'Search results' : 'Latest notes' },
          results.length > 0 && h('p', { class: 'quiet', role: 'status' },
            more ? `The newest ${results.length} ${q ? 'matches' : 'notes'}` : q ? plural(results.length, 'match', 'matches') : plural(results.length, 'note')),
          found))),
  };
}
