import { api } from '../api.js';
import { h } from '../dom.js';
import { goneIn, plural, when } from '../format.js';
import { confirmButton, empty, emptyPage, icon, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

/** What the toast says after a restore. */
function cameBack(wreck, { renamedTo, isAtTop }) {
  const as = !renamedTo ? '' : wreck.kind === 'star' ? tr` as “${renamedTo}”, because the title was taken` : tr` as “${renamedTo}”, because the name was taken`;
  const where = isAtTop ? tr`${as ? ',' : ''} at the top, because its sector is gone` : '';
  return tr`“${wreck.name}” is back${as}${where}.`;
}

/** The stars and sectors that were deleted, for editors and owners. */
export async function wreckageView(space) {
  if (!space.mayEdit) {
    return {
      title: tr`Wreckage of ${space.galaxy.name}`,
      content: h('div', { class: 'narrow' }, emptyPage(tr`Wreckage is for editors`,
        tr`Only editors and owners can see deleted stars and sectors, and restore them.`,
        h('a', { class: 'button', href: space.base }, tr`Go to the Star Map`))),
    };
  }
  const path = `${space.path}/wreckage`;
  let { wrecks } = await api.get(path);
  const heading = h('h1', { tabindex: -1 }, tr`Wreckage`);
  const box = h('section', { class: 'card', 'aria-label': tr`Deleted stars and sectors` });

  function row(wreck) {
    const by = wreck.deletedBy === space.app.user.displayName ? tr`you` : wreck.deletedBy;
    const place = wreck.path.length ? tr`in ${wreck.path.join(' / ')}` : tr`at the top`;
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
    } }, tr`Restore`);
    return h('li', { 'data-wreck': wreck.id },
      icon(wreck.kind === 'star' ? 'star' : 'sector', 20),
      h('span', { class: 'wreck-text' },
        h('strong', {}, wreck.name),
        h('span', { class: 'quiet' }, wreck.kind === 'sector' ? `${place} · ${plural(wreck.stars, 'star', 'stars')}` : place),
        h('span', { class: 'quiet' }, tr`Deleted${by ? tr` by ${by},` : ''} ${when(wreck.deletedAt)}. ${goneIn(wreck.expiresAt)}`)),
      h('span', { class: 'wreck-actions' },
        restore,
        confirmButton(tr`Delete forever`, tr`Delete “${wreck.name}” forever? Only backups from before still have it.`, async () => {
          await api.del(`${path}/${wreck.id}`);
          toast(tr`“${wreck.name}” is gone from Wreckage.`);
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
      : empty(tr`Wreckage is empty`, tr`Nothing deleted is waiting to be restored.`));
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
    title: tr`Wreckage of ${space.galaxy.name}`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, heading),
      h('p', { class: 'page-intro' }, tr`Deleted stars and sectors stay here for 30 days. After that only the `, h('a', { href: `${space.base}/backups` }, 'backups'), tr` from before still have them. An owner can remove a backup.`),
      box),
    leave() {
      isLeft = true;
      off();
    },
  };
}
