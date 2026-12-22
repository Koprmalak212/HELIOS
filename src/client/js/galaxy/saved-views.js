import { api } from '../api.js';
import { h } from '../dom.js';
import { confirmButton, openDialog, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

/**
 * The window with your own views of a page: open one, delete one, or save what you see now. `path` is where they are
 * kept, `state()` gives what to keep and `apply(state)` shows it again.
 */
export async function savedViewsDialog(space, { path, state, apply, none }) {
  let views;
  try {
    ({ views } = await api.get(`${space.path}${path}`));
  } catch (error) {
    return toast(error.message);
  }
  const list = h('ul', { class: 'saved-views' });
  const name = h('input', { id: 'view-name', maxlength: 60, autocomplete: 'off', required: true });
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'views-title' },
    h('h2', { id: 'views-title' }, tr`Saved views`),
    list,
    h('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          const { view } = await api.post(`${space.path}${path}`, { name: name.value, state: state() });
          views = [...views.filter((one) => one.id !== view.id), view].sort((a, b) => a.name.localeCompare(b.name));
          name.value = '';
          draw();
          toast(tr`“${view.name}” is saved.`);
        } catch (error) {
          toast(error.message);
        }
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'view-name' }, tr`Save what you see now as`), name),
    h('div', { class: 'form-actions' },
      h('button', { class: 'button primary' }, tr`Save view`),
      h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Close`))));
  function draw() {
    list.replaceChildren(...views.length ? views.map((view) => h('li', {},
      h('button', { type: 'button', class: 'button text', onclick: () => { dialog.close(); apply(view.state); } }, view.name),
      confirmButton(tr`Delete`, tr`Delete it?`, async () => {
        await api.del(`${space.path}${path}/${view.id}`);
        views = views.filter((one) => one.id !== view.id);
        draw();
        name.focus();
      }))) : [h('li', { class: 'quiet' }, none)]);
  }
  draw();
  name.focus();
}
