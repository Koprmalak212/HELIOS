import { api } from '../api.js';
import { h } from '../dom.js';
import { confirmButton, field, form, toast } from '../ui.js';
import { vaultCard } from './vault-card.js';

export async function galaxySettingsView(space) {
  const { crew } = await api.get(`${space.path}/crew`);
  const you = crew.find((member) => member.isYou);
  const leave = confirmButton('Leave galaxy', 'Leave this galaxy? You need a new invite to come back.', async () => {
    await api.del(`${space.path}/crew/${you.id}`);
    space.app.go('/');
    toast(`You left ${space.galaxy.name}.`);
  });
  return {
    title: `Settings of ${space.galaxy.name}`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Galaxy settings')),
      space.isOwner && h('section', { class: 'card', 'aria-labelledby': 'name-title' },
        h('h2', { id: 'name-title' }, 'Name'),
        form({
          class: 'in-line',
          action: 'Save name',
          submit: async (values) => {
            space.galaxy.name = (await api.put(space.path, values)).galaxy.name;
            space.drawName();
            toast('Name saved.');
          },
        }, field('Name of the galaxy', h('input', { name: 'name', value: space.galaxy.name, maxlength: 80, autocomplete: 'off' })))),
      vaultCard(space),
      h('section', { class: 'card', 'aria-labelledby': 'leave-title' },
        h('h2', { id: 'leave-title' }, space.isOwner ? 'Leave or delete' : 'Leave'),
        h('p', {}, space.isOwner
          ? 'You can only leave when the galaxy has another owner. Deleting it removes all its stars for everybody, and cannot be undone.'
          : 'The stars you wrote stay in the galaxy.'),
        h('div', { class: 'form-actions' }, leave,
          space.isOwner && confirmButton('Delete galaxy', `Delete ${space.galaxy.name} and everything in it?`, async () => {
            await api.del(space.path);
            space.app.go('/');
            toast(`${space.galaxy.name} is deleted.`);
          })))),
  };
}
