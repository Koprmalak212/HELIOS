import { findLinks, tagPath, targetKey } from '../../../shared/syntax.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { toast, uniqueId } from '../ui.js';
import { pluginPanels } from './plugins.js';
import { locale, tr } from '../../../shared/i18n.js';

const section = (title, content) => h('section', {}, h('h2', {}, title), content);

/**
 * Next to a note: its outline, the stars that point here, the stars it points to, and its tags. readText() gives the
 * note.
 */
export function starPanel(space, id, first, readText) {
  const outline = h('section', { class: 'outline-section' });
  const own = h('div', {});
  const added = pluginPanels(space, () => space.star(id) ?? { id, sectorId: null });
  const dom = h('aside', { class: 'star-panel', 'aria-label': tr`Outline, links and tags` }, outline, own, added.dom);
  let shownHeadings = '';

  /** The headings of the note, indented by their level. go(heading) shows that one in the note. */
  function drawOutline(headings, go) {
    // While somebody types in a paragraph, nothing here changes.
    const now = JSON.stringify(headings.map(({ level, text }) => [level, text]));
    if (now === shownHeadings) return;
    shownHeadings = now;
    const top = Math.min(...headings.map(({ level }) => level));
    outline.replaceChildren(h('h2', {}, tr`Outline`), headings.length
      ? h('ul', { class: 'outline' }, headings.map((heading) => h('li', { 'data-depth': heading.level - top },
        h('button', { type: 'button', class: 'outline-heading', onclick: () => go(heading) }, heading.text))))
      : h('p', {}, space.mayEdit ? tr`No headings yet. Start a line with # and a space to add one.` : tr`No headings.`));
  }
  let timer;
  let asked = 0;
  const mentions = unlinkedMentions(space, id);

  function outLink({ target, star }) {
    if (space.star(star)) return h('a', { href: space.starPath(star) }, space.star(star).title);
    // The index keeps targets in small letters. The note has them as they were written.
    const written = findLinks(readText()).find((link) => targetKey(link.target) === target)?.target ?? target;
    return space.mayEdit
      ? h('button', { type: 'button', class: 'star-link missing', title: tr`This star does not exist yet. Click to light it.`, onclick: () => space.follow(written, id) }, written)
      : h('span', { class: 'star-link missing', title: tr`This star does not exist yet` }, written);
  }

  function draw({ backlinks, links, tags }) {
    const others = links.filter((link) => link.star !== id);
    own.replaceChildren(
      section(tr`Stars that point here`, backlinks.length
        ? h('ul', { class: 'backlinks' }, backlinks.map((from) => h('li', {}, h('a', { href: space.starPath(from.id) }, h('strong', {}, from.title), from.context && h('span', {}, from.context)))))
        : h('p', {}, tr`None yet. Write [[${space.star(id)?.title}]] in another star to point here.`)),
      mentions.dom,
      section(tr`Links from here`, others.length
        ? h('ul', { class: 'out-links' }, others.map((link) => h('li', {}, outLink(link))))
        : h('p', {}, space.mayEdit ? tr`None yet. Type [[ to link to another star.` : tr`None yet.`)),
      section(tr`Tags`, tags.length
        ? h('p', { class: 'tag-list' }, tags.map((tag) => h('a', { class: 'tag', href: space.base + tagPath(tag) }, `#${tag}`)))
        : h('p', {}, space.mayEdit ? tr`None yet. Type # and a word.` : tr`None yet.`)));
  }

  async function load() {
    const thisOne = asked += 1;
    try {
      const fresh = await api.get(`${space.path}/stars/${id}`);
      if (thisOne === asked) draw(fresh);
      mentions.refresh();
    } catch {
      // The page itself notices when the star or the connection is gone.
    }
  }

  draw(first);
  return {
    dom,
    drawOutline,
    /** After it was closed for a while. */
    back: added.back,
    refresh() {
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    },
    stop() {
      clearTimeout(timer);
      asked += 1;
      mentions.stop();
      added.stop();
    },
  };
}

/** Where other stars name this one without a link. Opened on request, because it searches every star. */
function unlinkedMentions(space, id) {
  const listId = uniqueId('mentions');
  const toggle = h('button', { type: 'button', class: 'disclosure', 'aria-expanded': 'false', 'aria-controls': listId, onclick: () => (isOpen ? close() : open()) }, tr`Unlinked mentions`);
  const list = h('div', { id: listId, class: 'mentions', hidden: true });
  const dom = h('section', {}, h('h2', {}, toggle), list);
  let isOpen = false;
  let asked = 0;

  async function load(focusAt) {
    const thisOne = asked += 1;
    try {
      const found = await api.get(`${space.path}/stars/${id}/mentions`);
      if (thisOne === asked && isOpen) draw(found, focusAt);
    } catch (error) {
      if (thisOne === asked && isOpen) list.replaceChildren(h('p', {}, error.message));
    }
  }

  async function link(from, at, place) {
    try {
      const { linked } = await api.post(`${space.path}/stars/${id}/mentions/link`, at === undefined ? { from } : { from, at });
      toast(linked === 1 ? tr`Linked.` : tr`${linked} mentions linked.`);
    } catch (error) {
      toast(error.message);
    }
    load(place);
  }

  function draw({ stars, hasMore }, focusAt) {
    const title = space.star(id)?.title ?? '';
    if (!stars.length) {
      list.replaceChildren(h('p', {}, tr`No other star names “${title}” without a link.`));
      if (focusAt !== undefined) toggle.focus();
      return;
    }
    list.replaceChildren(...[
      h('ul', {}, stars.map((star) => h('li', {},
        h('div', { class: 'mention-head' },
          h('a', { href: space.starPath(star.id) }, h('strong', {}, star.title)),
          space.mayEdit && star.count > 1 && h('button', { type: 'button', class: 'link-button', 'aria-label': tr`Link all ${star.count} mentions in ${star.title}`, onclick: (event) => link(star.id, undefined, place(event.currentTarget)) }, tr`Link all ${star.count}`)),
        h('ul', {}, star.mentions.map((mention) => h('li', {},
          h('span', { class: 'mention-text' }, mention.context.before, h('mark', {}, mention.context.found), mention.context.after),
          space.mayEdit && h('button', { type: 'button', class: 'link-button', 'aria-label': tr`Link “${mention.text}” in ${star.title}`, onclick: (event) => link(star.id, mention.at, place(event.currentTarget)) }, tr`Link`)))),
        star.count > star.mentions.length && h('p', { class: 'quiet' }, tr`And ${(star.count - star.mentions.length).toLocaleString(locale())} more in this star.`)))),
      hasMore && h('p', { class: 'quiet' }, tr`There may be more: HELIOS stops looking after 50 stars, or after a few million characters of notes.`),
    ].filter(Boolean));
    if (focusAt !== undefined) {
      const buttons = list.querySelectorAll('button');
      (buttons[Math.min(focusAt, buttons.length - 1)] ?? toggle).focus();
    }
  }

  const place = (button) => [...list.querySelectorAll('button')].indexOf(button);

  function open() {
    isOpen = true;
    toggle.setAttribute('aria-expanded', 'true');
    list.hidden = false;
    list.replaceChildren(h('p', {}, tr`Looking…`));
    load();
  }

  function close() {
    isOpen = false;
    asked += 1;
    toggle.setAttribute('aria-expanded', 'false');
    list.hidden = true;
  }

  return {
    dom,
    refresh: () => isOpen && load(),
    stop: () => {
      asked += 1;
    },
  };
}
