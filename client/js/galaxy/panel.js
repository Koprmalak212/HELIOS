import { findLinks, tagPath, targetKey } from '../../../shared/syntax.js';
import { api } from '../api.js';
import { h } from '../dom.js';

const section = (title, content) => h('section', {}, h('h2', {}, title), content);

/** Next to a note: the stars that point here, the stars it points to, and its tags. readText() gives the note. */
export function starPanel(space, id, first, readText) {
  const dom = h('aside', { class: 'star-panel', 'aria-label': 'Links and tags' });
  let timer;
  let asked = 0;

  function outLink({ target, star }) {
    if (space.star(star)) return h('a', { href: space.starPath(star) }, space.star(star).title);
    // The index keeps targets in small letters. The note has them as they were written.
    const written = findLinks(readText()).find((link) => targetKey(link.target) === target)?.target ?? target;
    return space.mayEdit
      ? h('button', { type: 'button', class: 'star-link missing', title: 'This star does not exist yet. Click to light it.', onclick: () => space.follow(written, id) }, written)
      : h('span', { class: 'star-link missing', title: 'This star does not exist yet' }, written);
  }

  function draw({ backlinks, links, tags }) {
    const others = links.filter((link) => link.star !== id);
    dom.replaceChildren(
      section('Stars that point here', backlinks.length
        ? h('ul', { class: 'backlinks' }, backlinks.map((from) => h('li', {}, h('a', { href: space.starPath(from.id) }, h('strong', {}, from.title), from.context && h('span', {}, from.context)))))
        : h('p', {}, `None yet. Write [[${space.star(id)?.title}]] in another star to point here.`)),
      section('Links from here', others.length
        ? h('ul', { class: 'out-links' }, others.map((link) => h('li', {}, outLink(link))))
        : h('p', {}, space.mayEdit ? 'None yet. Type [[ to link to another star.' : 'None yet.')),
      section('Tags', tags.length
        ? h('p', { class: 'tag-list' }, tags.map((tag) => h('a', { class: 'tag', href: space.base + tagPath(tag) }, `#${tag}`)))
        : h('p', {}, space.mayEdit ? 'None yet. Type # and a word.' : 'None yet.')));
  }

  async function load() {
    const thisOne = asked += 1;
    try {
      const fresh = await api.get(`${space.path}/stars/${id}`);
      if (thisOne === asked) draw(fresh);
    } catch {
      // The page itself notices when the star or the connection is gone.
    }
  }

  draw(first);
  return {
    dom,
    refresh() {
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    },
    stop() {
      clearTimeout(timer);
      asked += 1;
    },
  };
}
