import { render } from '../../../shared/markdown.js';
import { tagPath } from '../../../shared/syntax.js';
import { h } from '../dom.js';

function starLink(space, star, { target, heading }, children) {
  // [[#Heading]] is a place in the note itself.
  const id = target ? space.names.resolve(target, star.sectorId) : star.id;
  if (id) return h('a', { class: 'star-link', href: `${space.starPath(id)}${heading ? `#${encodeURIComponent(heading)}` : ''}` }, children);
  if (!space.mayEdit) return h('span', { class: 'star-link missing', title: 'This star does not exist yet' }, children);
  return h('button', {
    type: 'button', class: 'star-link missing', title: 'This star does not exist yet. Click to light it.', onclick: () => space.follow(target, star.id),
  }, children);
}

/** Builds the page for a note's text. `star` is the note it is in, and toggle(line) ticks a task. */
export function showMarkdown(space, star, text, { toggle } = {}) {
  const build = (node) => {
    if (typeof node === 'string') return node;
    const { tag, attrs = {}, isTight } = node;
    const children = (node.children ?? []).map(build);
    if (isTight) return children;
    if (tag === 'task-box') return h('input', { type: 'checkbox', checked: attrs.checked, disabled: !toggle, 'aria-label': 'Done', onchange: () => toggle(attrs.line) });
    if (tag === 'tag-link') return h('a', { class: 'tag', href: space.base + tagPath(attrs.tag) }, children);
    if (tag === 'star-link') return starLink(space, star, attrs, children);
    if (tag === 'picture') {
      return h('img', {
        class: 'picture', src: `/api${space.path}/pictures/${attrs.name}`, alt: attrs.alt, loading: 'lazy', decoding: 'async',
        onerror: (event) => event.currentTarget.replaceWith(h('span', { class: 'picture-gone' }, `Picture${attrs.alt ? ` “${attrs.alt}”` : ''} is not there any more`)),
      });
    }
    // A wide table scrolls by itself.
    if (tag === 'table') return h('div', { class: 'table-box', tabindex: 0, role: 'group', 'aria-label': 'Table' }, h('table', {}, children));
    return h(tag, attrs, children);
  };
  return render(text).map(build);
}
