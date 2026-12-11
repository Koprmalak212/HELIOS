import { api } from '../api.js';
import { h } from '../dom.js';
import { confirmButton, copy, field, form, toast } from '../ui.js';
import { publicAddress } from '../format.js';
import { vaultCard } from './vault-card.js';
import { webhooksCard } from './webhooks-card.js';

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
      space.mayEdit && dailyCard(space),
      space.isOwner && publicLinksCard(space),
      space.isOwner && webhooksCard(space),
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

/** How new daily stars start: a template, and whether open tasks come along. For editors and owners. */
function dailyCard(space) {
  const template = h('textarea', { id: 'daily-template', rows: 7, maxlength: 20000, spellcheck: 'false', 'aria-describedby': 'daily-template-hint' });
  const carry = h('input', { type: 'checkbox', id: 'daily-carry' });
  const save = h('button', { class: 'button primary' }, 'Save');
  const card = h('section', { class: 'card daily-card', 'aria-labelledby': 'daily-title' },
    h('h2', { id: 'daily-title' }, 'Daily stars'),
    h('p', {}, 'Today’s star and the stars lit from the month view start with this text.'),
    h('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        save.disabled = true;
        try {
          await api.put(`${space.path}/daily/settings`, { template: template.value, carryOver: carry.checked });
          toast('The daily star is saved for the whole crew.');
        } catch (error) {
          toast(error.message);
        } finally {
          save.disabled = false;
        }
      },
    },
    h('div', { class: 'field' },
      h('label', { for: 'daily-template' }, 'Template'),
      template,
      h('p', { class: 'hint', id: 'daily-template-hint' },
        'Filled in for each day: {{date}}, {{weekday}}, {{yesterday}} and {{tomorrow}}. Put [[ ]] around a day to link to it. Carried tasks go where {{tasks}} is, or at the end.')),
    h('label', { class: 'check' }, carry, 'Carry over the open tasks of the last daily star to today’s'),
    h('div', { class: 'form-actions' }, save)));
  api.get(`${space.path}/daily/settings`).then((settings) => {
    template.value = settings.template;
    carry.checked = settings.carryOver;
  }).catch(() => {});
  return card;
}

/** The read-only links of the galaxy, for owners: copy one, or stop it. */
function publicLinksCard(space) {
  const box = h('div', {});
  const heading = h('h2', { id: 'public-links-title', tabindex: -1 }, 'Read-only links');
  async function load() {
    try {
      const { links } = await api.get(`${space.path}/public-links`);
      box.replaceChildren(links.length
        ? h('ul', { class: 'public-links' }, links.map((link) => h('li', {},
          h('span', { class: 'crew-name' },
            h('strong', {}, link.name),
            h('span', { class: 'quiet' }, link.isThere
              ? (link.kind === 'star' ? 'A star' : 'A sector, with every star in it')
              : 'In Wreckage. The link works again when it is restored.'),
            h('input', { class: 'public-address', value: publicAddress(link.token), readonly: true, 'aria-label': `Read-only link to ${link.name}`, onfocus: (event) => event.currentTarget.select() })),
          h('button', { type: 'button', class: 'button', onclick: () => copy(publicAddress(link.token), 'Read-only link copied.') }, 'Copy link'),
          confirmButton('Stop sharing', 'Stop this link?', async () => {
            await api.del(`${space.path}/public-links/${link.id}`);
            toast(`The link to “${link.name}” no longer works.`);
            await load();
            heading.focus();
          }))))
        : h('p', { class: 'quiet' }, 'None yet. "Share a read-only link" in the menu of a star or a sector makes one.'));
    } catch (error) {
      toast(error.message);
    }
  }
  load();
  return h('section', { class: 'card', 'aria-labelledby': 'public-links-title' },
    heading,
    h('p', {}, 'Anybody who has one of these links can read that star, or the stars of that sector, without an account: the text and its pictures, nothing about the crew. Stop a link and it no longer works.'),
    box);
}
