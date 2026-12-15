import { api } from '../api.js';
import { h } from '../dom.js';
import { clusterName, confirmButton, copy, field, form, toast } from '../ui.js';
import { OPEN_TO, publicAddress } from '../format.js';
import { deviceCard } from '../device/cards.js';
import { reachFields } from '../views/clusters.js';
import { vaultCard } from './vault-card.js';
import { webhooksCard } from './webhooks-card.js';

export async function galaxySettingsView(space) {
  const { crew } = await api.get(`${space.path}/crew`).catch((error) => {
    if (error.status !== 0 || !space.app.device?.keeps(space.id)) throw error;
    return { crew: null };
  });
  if (!crew) {
    return {
      title: `Settings of ${space.galaxy.name}`,
      content: h('div', { class: 'page sections' },
        h('div', { class: 'page-head' }, h('h1', {}, 'Galaxy settings')),
        h('p', { class: 'page-intro' }, 'You are offline. The other settings need a connection.'),
        deviceCard(space)),
    };
  }
  const you = crew.find((member) => member.isYou);
  // Somebody who is here through the cluster leaves with the cluster.
  const isThrough = you.crewRole === null;
  const leave = !isThrough && confirmButton('Leave galaxy', 'Leave this galaxy? You need a new invite to come back.', async () => {
    await api.del(`${space.path}/crew/${you.id}`);
    space.app.go('/');
    toast(`You left ${space.galaxy.name}.`);
  });
  return {
    title: `Settings of ${space.galaxy.name}`,
    content: h('div', { class: 'page sections' },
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
      space.isOwner && clusterCard(space),
      space.isOwner && publicLinksCard(space),
      space.isOwner && webhooksCard(space),
      vaultCard(space),
      deviceCard(space),
      h('section', { class: 'card', 'aria-labelledby': 'leave-title' },
        h('h2', { id: 'leave-title' }, space.isOwner ? 'Leave or delete' : 'Leave'),
        h('p', {}, isThrough
          ? ['You are here through ', h('a', { href: `/clusters/${space.galaxy.cluster.id}` }, space.galaxy.cluster.name), '. To leave the galaxy, leave the cluster, or ask an owner there.',
            space.isOwner ? ' Deleting it removes all its stars for everybody, and cannot be undone.' : '']
          : space.isOwner
            ? `${space.galaxy.cluster ? `You can leave: the owners of ${space.galaxy.cluster.name} keep it.` : 'You can only leave when the galaxy has another owner.'} Deleting it removes all its stars for everybody, and cannot be undone.`
            : 'The stars you wrote stay in the galaxy.'),
        h('div', { class: 'form-actions' }, leave,
          space.isOwner && confirmButton('Delete galaxy', `Delete ${space.galaxy.name} and everything in it?`, async () => {
            await api.del(space.path);
            space.app.go('/');
            toast(`${space.galaxy.name} is deleted.`);
          })))),
  };
}

/** Which cluster the galaxy is in, and who in it may open it. For owners. */
function clusterCard(space) {
  const card = h('section', { class: 'card cluster-card', 'aria-labelledby': 'cluster-title', hidden: true });
  const save = async (input) => {
    const moved = await api.put(`${space.path}/cluster`, input);
    // Moving it in takes a manager or an owner of the cluster. An owner of the galaxy who is not in it may still
    // choose who in the cluster opens it.
    const isSame = space.galaxy.cluster?.id === moved.clusterId;
    space.galaxy.cluster = moved.clusterId ? { id: moved.clusterId, name: moved.name, isMember: isSame ? space.galaxy.cluster.isMember : true } : null;
    space.drawName();
    return moved;
  };
  async function load() {
    const settings = await api.get(`${space.path}/cluster`);
    // As it is now: somebody else may have moved it since this galaxy was opened.
    const cluster = settings.clusterId ? { id: settings.clusterId, name: settings.name, isMember: settings.rank !== null } : null;
    space.galaxy.cluster = cluster;
    space.drawName();
    if (cluster) {
      card.replaceChildren(...[
        h('h2', { id: 'cluster-title' }, 'Cluster'),
        h('p', {}, 'This galaxy is in ', clusterName(cluster, {}),
          '. Its owners own it too. Who else in the cluster opens it is up to you.'),
        form({
          class: 'cluster-reach',
          action: 'Save',
          submit: async (values) => {
            const saved = await save({ ...values, cluster: settings.clusterId });
            toast(`${OPEN_TO[saved.openTo]} can open it now.`);
          },
        }, reachFields(settings)),
        settings.rank === 'owner' && h('div', { class: 'form-actions' },
          confirmButton('Take it out of the cluster', `Take ${space.galaxy.name} out of ${cluster.name}? Only its crew keeps it.`, async () => {
            await save({ ...settings, cluster: null });
            toast(`${space.galaxy.name} is no longer in ${cluster.name}. You own it.`);
            space.app.reload();
          })),
      ].filter(Boolean));
      card.hidden = false;
      return;
    }
    // Into one of the clusters where you may add galaxies.
    const fillable = (await api.get('/clusters')).clusters.filter((cluster) => cluster.rank !== 'member');
    if (!fillable.length) return;
    card.replaceChildren(
      h('h2', { id: 'cluster-title' }, 'Move to a cluster'),
      h('p', {}, 'Its crew stays. The owners of the cluster become its owners too, and only they can take it out again.'),
      form({
        action: 'Move it',
        busy: 'Moving…',
        primary: false,
        submit: async (values) => {
          const moved = await save(values);
          toast(`${space.galaxy.name} is in ${moved.name} now.`);
          space.app.reload();
        },
      },
      field('Cluster', h('select', { name: 'cluster' }, fillable.map((cluster) => h('option', { value: cluster.id }, cluster.name)))),
      reachFields()));
    card.hidden = false;
  }
  load().catch((error) => toast(error.message));
  return card;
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
