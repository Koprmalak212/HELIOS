import { api } from '../api.js';
import { h } from '../dom.js';
import { moment, plural } from '../format.js';
import { confirmButton, empty, emptyPage, icon, toast } from '../ui.js';

const DAY = 86_400_000;

/** "today 14:05", "yesterday 14:05" or "3 December 14:05". */
function when(iso) {
  const said = moment(iso);
  return /^\d\d:\d\d$/.test(said) ? `today ${said}` : said;
}

function gone(expiresAt) {
  const days = Math.ceil((Date.parse(expiresAt) - Date.now()) / DAY);
  return days > 1 ? `Gone in ${days} days.` : 'Gone within a day.';
}

/** What the toast says after a restore. */
function cameBack(wreck, { renamedTo, isAtTop }) {
  const as = renamedTo ? ` as “${renamedTo}”, because the ${wreck.kind === 'star' ? 'title' : 'name'} was taken` : '';
  const where = isAtTop ? `${as ? ',' : ''} at the top, because its sector is gone` : '';
  return `“${wreck.name}” is back${as}${where}.`;
}

/** The stars and sectors that were deleted, for editors and owners. */
export async function wreckageView(space) {
  if (!space.mayEdit) {
    return {
      title: `Wreckage of ${space.galaxy.name}`,
      content: h('div', { class: 'narrow' }, emptyPage('Wreckage is for editors',
        'Only editors and owners can see deleted stars and sectors, and restore them.',
        h('a', { class: 'button', href: space.base }, 'Go to the Star Map'))),
    };
  }
  const path = `${space.path}/wreckage`;
  let { wrecks } = await api.get(path);
  const heading = h('h1', { tabindex: -1 }, 'Wreckage');
  const box = h('section', { class: 'card', 'aria-label': 'Deleted stars and sectors' });

  function row(wreck) {
    const by = wreck.deletedBy === space.app.user.displayName ? 'you' : wreck.deletedBy;
    const place = wreck.path.length ? `in ${wreck.path.join(' / ')}` : 'at the top';
    const restore = h('button', { type: 'button', class: 'button', onclick: async () => {
      restore.disabled = true;
      try {
        const result = await api.post(`${path}/${wreck.id}/restore`);
        toast(cameBack(wreck, result));
        await space.refresh();
      } catch (error) {
        toast(error.message);
      }
      await reload();
    } }, 'Restore');
    return h('li', { 'data-wreck': wreck.id },
      icon(wreck.kind === 'star' ? 'star' : 'sector', 20),
      h('span', { class: 'wreck-text' },
        h('strong', {}, wreck.name),
        h('span', { class: 'quiet' }, wreck.kind === 'sector' ? `${place} · ${plural(wreck.stars, 'star')}` : place),
        h('span', { class: 'quiet' }, `Deleted${by ? ` by ${by},` : ''} ${when(wreck.deletedAt)}. ${gone(wreck.expiresAt)}`)),
      h('span', { class: 'wreck-actions' },
        restore,
        confirmButton('Delete forever', `Delete “${wreck.name}” forever?`, async () => {
          await api.del(`${path}/${wreck.id}`);
          toast(`“${wreck.name}” is gone for good.`);
          await reload();
        })));
  }

  // The button that has the focus, or had it until it was disabled for a moment.
  let held = null;
  box.addEventListener('focusin', ({ target }) => {
    const at = target.closest('[data-wreck]');
    held = at && { id: Number(at.dataset.wreck), button: [...at.querySelectorAll('button')].indexOf(target), node: target };
  });

  function draw() {
    // The focus stays on its row. When that row went, the next one gets it, or the heading.
    const active = document.activeElement;
    const isLost = held && (!active || active === document.body) && (held.node.disabled || !held.node.isConnected);
    const kept = (box.contains(active) || isLost) && held;
    box.replaceChildren(wrecks.length
      ? h('ul', { class: 'wrecks' }, wrecks.map(row))
      : empty('Wreckage is empty', 'Deleted stars and sectors wait here for 30 days.'));
    if (!kept) return;
    const same = box.querySelector(`[data-wreck="${kept.id}"]`);
    const next = wrecks.find((wreck) => wreck.id < kept.id);
    if (same) {
      const buttons = same.querySelectorAll('button');
      // "Keep" or "Delete forever" in a question that closed: back to the button that asked it.
      buttons[Math.min(kept.button, buttons.length - 1)].focus();
    }
    else if (next) box.querySelector(`[data-wreck="${next.id}"] button`).focus();
    else heading.focus();
  }

  let isLeft = false;
  async function reload() {
    try {
      const fresh = await api.get(path);
      // Most changes to the tree leave Wreckage as it is. Then a question that is open stays open.
      if (isLeft || JSON.stringify(fresh.wrecks) === JSON.stringify(wrecks)) return;
      ({ wrecks } = fresh);
      draw();
    } catch (error) {
      // A role that changed reloads the page by itself.
      if (error.status !== 403) toast(error.message);
    }
  }

  draw();
  const off = space.on('tree', reload);
  return {
    title: `Wreckage of ${space.galaxy.name}`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, heading),
      h('p', { class: 'page-intro' }, 'Deleted stars and sectors stay here for 30 days. After that they are gone for good.'),
      box),
    leave() {
      isLeft = true;
      off();
    },
  };
}
