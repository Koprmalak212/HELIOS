import { tagPath } from '../../../shared/syntax.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { plural } from '../format.js';
import { empty, icon } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const starRow = (space, id, ...more) => {
  const star = space.star(id);
  return star && h('li', {}, h('a', { class: 'result', href: space.starPath(id) },
    icon('star', 16),
    h('span', { class: 'result-text' }, h('strong', {}, star.title), star.path.length > 0 && h('span', { class: 'quiet' }, star.path.join(' / ')), ...more)));
};

/** Every tag, or the stars with one of them. */
export async function tagsView(space, { params: [path] }) {
  const tag = path ? path.split('/').filter(Boolean).map(decodeURIComponent).join('/') : null;
  return tag ? tagView(space, tag) : allTags(space);
}

async function allTags(space) {
  const { tags } = await api.get(`${space.path}/tags`);
  return {
    title: tr`Tags`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Tags`)),
      tags.length
        ? h('ul', { class: 'tags' }, tags.map(({ tag, stars }) => h('li', {}, h('a', { href: space.base + tagPath(tag) },
          h('span', { class: 'tag' }, tag.includes('/') && h('span', { class: 'tag-parent' }, `#${tag.slice(0, tag.lastIndexOf('/') + 1)}`),
            tag.includes('/') ? tag.slice(tag.lastIndexOf('/') + 1) : `#${tag}`), h('span', { class: 'quiet' }, plural(stars, 'star', 'stars'))))))
        : empty(tr`No tags yet`, tr`Write a # with a word in any star, like #idea, and it appears here.`)),
  };
}

async function tagView(space, tag) {
  const [{ stars }, { tags }] = await Promise.all([api.get(`${space.path}/tagged?tag=${encodeURIComponent(tag)}`), api.get(`${space.path}/tags`)]);
  const below = tags.filter((one) => one.tag.startsWith(`${tag}/`));
  const rows = space.stars.filter((star) => stars.includes(star.id)).map((star) => starRow(space, star.id));
  return {
    title: `#${tag}`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, `#${tag}`), h('a', { class: 'button text', href: `${space.base}/tags` }, tr`All tags`)),
      below.length > 0 && h('p', { class: 'below' }, tr`Including `, below.map((one, i) => [i > 0 && ', ', h('a', { class: 'tag', href: space.base + tagPath(one.tag) }, `#${one.tag}`)])),
      rows.length ? h('ul', { class: 'results' }, rows) : empty(tr`No stars with this tag`, tr`It may have been removed from the last star that had it.`, h('a', { class: 'button', href: `${space.base}/tags` }, tr`See all tags`))),
  };
}

/** Full-text search. The address keeps what was typed, so going back shows the same results. */
export function searchView(space, { query }) {
  const results = h('div', { role: 'region', 'aria-label': tr`Results`, 'aria-live': 'polite' });
  let timer;
  let asked = 0;
  async function run() {
    const typed = input.value.trim();
    history.replaceState(null, '', typed ? `?q=${encodeURIComponent(typed)}` : location.pathname);
    const thisOne = asked += 1;
    if (!typed) return results.replaceChildren(h('p', { class: 'quiet' }, tr`Type one or more words. Stars that contain all of them appear here.`));
    try {
      const found = await api.get(`${space.path}/search?q=${encodeURIComponent(typed)}`);
      if (thisOne !== asked) return;
      const rows = found.results.map(({ id, snippet }) => starRow(space, id, h('span', { class: 'snippet' }, snippet.map((piece) => (piece.isFound ? h('mark', {}, piece.text) : piece.text)))));
      results.replaceChildren(...rows.length
        ? [h('p', { class: 'quiet' }, found.hasMore ? tr`The best ${rows.length} results` : plural(rows.length, 'result', 'results')), h('ul', { class: 'results' }, rows)]
        : [empty(tr`Nothing found`, tr`No star in ${space.galaxy.name} contains “${typed}”. Try fewer or shorter words.`)]);
    } catch (error) {
      if (thisOne === asked) results.replaceChildren(h('p', { class: 'form-error' }, error.message));
    }
  }
  const input = h('input', {
    type: 'search', value: query.get('q') ?? '', maxlength: 200, 'aria-label': tr`Search in all stars`, placeholder: tr`Search in all stars`, autofocus: true, autocomplete: 'off',
    oninput: () => { clearTimeout(timer); timer = setTimeout(run, 150); },
  });
  return {
    title: tr`Search`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Search`),
        space.mayEdit && h('a', { class: 'button text', href: `${space.base}/replace`, onclick: (event) => { event.currentTarget.href = `${space.base}/replace${input.value.trim() ? `?q=${encodeURIComponent(input.value.trim())}` : ''}`; } }, tr`Find and replace`)),
      h('div', { class: 'search-box' }, icon('search', 20), input), results),
    shown: run,
    leave: () => { clearTimeout(timer); asked += 1; },
  };
}
