import { api } from '../api.js';
import { h } from '../dom.js';
import { clusterName, confirmButton, copy, field, form, toast } from '../ui.js';
import { OPEN_TO, publicAddress } from '../format.js';
import { deviceCard } from '../device/cards.js';
import { reachFields } from '../views/clusters.js';
import { pluginsCard } from './plugins-card.js';
import { stylesCard } from './styles.js';
import { templatesCard } from './templates.js';
import { vaultCard } from './vault-card.js';
import { webhooksCard } from './webhooks-card.js';
import { tr } from '../../../shared/i18n.js';

const DELETING = tr`Deleting it closes it for everybody. An owner can restore it for 30 days, under Your galaxies. Its invites, read-only links, tokens for scripts and webhooks are gone at once.`;

export async function galaxySettingsView(space) {
  const { crew } = await api.get(`${space.path}/crew`).catch((error) => {
    if (error.status !== 0 || !space.app.device?.keeps(space.id)) throw error;
    return { crew: null };
  });
  if (!crew) {
    return {
      title: tr`Settings of ${space.galaxy.name}`,
      content: h('div', { class: 'page sections' },
        h('div', { class: 'page-head' }, h('h1', {}, tr`Galaxy settings`)),
        h('p', { class: 'page-intro' }, tr`You are offline. The other settings need a connection.`),
        deviceCard(space)),
    };
  }
  const you = crew.find((member) => member.isYou);
  // Somebody who is here through the cluster leaves with the cluster.
  const isThrough = you.crewRole === null;
  const leave = !isThrough && confirmButton(tr`Leave galaxy`, tr`Leave this galaxy? You need a new invite to come back.`,
    () => goAway(`${space.path}/crew/${you.id}`, tr`You left ${space.galaxy.name}.`));
  /** Ends it with a request, and says so. The live connection ends at the same moment, and would say something else. */
  async function goAway(path, words) {
    space.isLeaving = true;
    try {
      await api.del(path);
    } catch (error) {
      space.isLeaving = false;
      throw error;
    }
    space.app.go('/');
    toast(words);
  }
  const styles = stylesCard(space);
  const plugins = pluginsCard({ path: space.path, isOwner: space.isOwner, plugins: space.plugins, cluster: space.galaxy.cluster });
  return {
    title: tr`Settings of ${space.galaxy.name}`,
    leave() {
      styles.stop();
      plugins.stop();
    },
    content: h('div', { class: 'page sections' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Galaxy settings`)),
      space.isOwner && h('section', { class: 'card', 'aria-labelledby': 'name-title' },
        h('h2', { id: 'name-title' }, tr`Name`),
        form({
          class: 'in-line',
          action: tr`Save name`,
          submit: async (values) => {
            space.galaxy.name = (await api.put(space.path, values)).galaxy.name;
            space.drawName();
            toast(tr`Name saved.`);
          },
        }, field(tr`Name of the galaxy`, h('input', { name: 'name', value: space.galaxy.name, maxlength: 80, autocomplete: 'off' })))),
      space.mayEdit && templatesCard(space),
      styles.card,
      plugins.card,
      space.isOwner && clusterCard(space),
      space.isOwner && publicLinksCard(space),
      space.isOwner && webhooksCard(space),
      vaultCard(space),
      deviceCard(space),
      h('section', { class: 'card', 'aria-labelledby': 'leave-title' },
        h('h2', { id: 'leave-title' }, space.isOwner ? tr`Leave or delete` : tr`Leave`),
        h('p', {}, isThrough
          ? [tr`You are here through `, h('a', { href: `/clusters/${space.galaxy.cluster.id}` }, space.galaxy.cluster.name), tr`. To leave the galaxy, leave the cluster, or ask an owner there.`,
            space.isOwner ? ` ${DELETING}` : '']
          : space.isOwner
            ? `${space.galaxy.cluster ? tr`You can leave: the owners of ${space.galaxy.cluster.name} keep it.` : tr`You can only leave when the galaxy has another owner.`} ${DELETING}`
            : tr`The stars you wrote stay in the galaxy.`),
        h('div', { class: 'form-actions' }, leave,
          space.isOwner && confirmButton(tr`Delete galaxy`, tr`Delete ${space.galaxy.name} and everything in it?`,
            () => goAway(space.path, tr`${space.galaxy.name} is deleted. You can restore it for 30 days, under Your galaxies.`))))),
  };
}

/** Which cluster the galaxy is in, and who in it may open it. For owners. */
function clusterCard(space) {
  const card = h('section', { class: 'card cluster-card', 'aria-labelledby': 'cluster-title', hidden: true });
  /** Its theme stays known while it is the same cluster. For another one galaxyStyles() gets it. */
  const setCluster = (id, name, isMember) => {
    const before = space.galaxy.cluster;
    space.galaxy.cluster = id ? { id, name, isMember, theme: before?.id === id ? before.theme : null } : null;
    space.drawName();
  };
  const save = async (input) => {
    const moved = await api.put(`${space.path}/cluster`, input);
    // Moving it in takes a manager or an owner of the cluster. An owner of the galaxy who is not in it may still
    // choose who in the cluster opens it.
    const isSame = space.galaxy.cluster?.id === moved.clusterId;
    setCluster(moved.clusterId, moved.name, isSame ? space.galaxy.cluster?.isMember : true);
    return moved;
  };
  async function load() {
    const settings = await api.get(`${space.path}/cluster`);
    // As it is now: somebody else may have moved it since this galaxy was opened.
    setCluster(settings.clusterId, settings.name, settings.rank !== null);
    const { cluster } = space.galaxy;
    if (cluster) {
      card.replaceChildren(...[
        h('h2', { id: 'cluster-title' }, tr`Cluster`),
        h('p', {}, tr`This galaxy is in `, clusterName(cluster, {}),
          tr`. Its owners own it too. Who else in the cluster opens it is up to you.`),
        form({
          class: 'cluster-reach',
          action: tr`Save`,
          submit: async (values) => {
            const saved = await save({ ...values, cluster: settings.clusterId });
            toast(tr`${OPEN_TO[saved.openTo]} can open it now.`);
          },
        }, reachFields(settings)),
        settings.rank === 'owner' && h('div', { class: 'form-actions' },
          confirmButton(tr`Take it out of the cluster`, tr`Take ${space.galaxy.name} out of ${cluster.name}? Only its crew keeps it.`, async () => {
            await save({ ...settings, cluster: null });
            toast(tr`${space.galaxy.name} is no longer in ${cluster.name}. You own it.`);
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
      h('h2', { id: 'cluster-title' }, tr`Move to a cluster`),
      h('p', {}, tr`Its crew stays. The owners of the cluster become its owners too, and only they can take it out again.`),
      form({
        action: tr`Move it`,
        busy: tr`Moving…`,
        primary: false,
        submit: async (values) => {
          const moved = await save(values);
          toast(tr`${space.galaxy.name} is in ${moved.name} now.`);
          space.app.reload();
        },
      },
      field(tr`Cluster`, h('select', { name: 'cluster' }, fillable.map((cluster) => h('option', { value: cluster.id }, cluster.name)))),
      reachFields()));
    card.hidden = false;
  }
  load().catch((error) => toast(error.message));
  return card;
}

/** The read-only links of the galaxy, for owners: copy one, or stop it. */
function publicLinksCard(space) {
  const box = h('div', {});
  const heading = h('h2', { id: 'public-links-title', tabindex: -1 }, tr`Read-only links`);
  async function load() {
    try {
      const { links } = await api.get(`${space.path}/public-links`);
      box.replaceChildren(links.length
        ? h('ul', { class: 'public-links' }, links.map((link) => h('li', {},
          h('span', { class: 'crew-name' },
            h('strong', {}, link.name),
            h('span', { class: 'quiet' }, link.isThere
              ? (link.kind === 'star' ? tr`A star` : tr`A sector, with every star in it`)
              : tr`In Wreckage. The link works again when it is restored.`),
            h('input', { class: 'public-address', value: publicAddress(link.token), readonly: true, 'aria-label': tr`Read-only link to ${link.name}`, onfocus: (event) => event.currentTarget.select() })),
          h('button', { type: 'button', class: 'button', onclick: () => copy(publicAddress(link.token), tr`Read-only link copied.`) }, tr`Copy link`),
          confirmButton(tr`Stop sharing`, tr`Stop this link?`, async () => {
            await api.del(`${space.path}/public-links/${link.id}`);
            toast(tr`The link to “${link.name}” no longer works.`);
            await load();
            heading.focus();
          }))))
        : h('p', { class: 'quiet' }, tr`None yet. "Share a read-only link" in the menu of a star or a sector makes one.`));
    } catch (error) {
      toast(error.message);
    }
  }
  load();
  return h('section', { class: 'card', 'aria-labelledby': 'public-links-title' },
    heading,
    h('p', {}, tr`Anybody who has one of these links can read that star, or the stars of that sector, without an account: the text and its pictures, nothing about the crew. Stop a link and it no longer works.`),
    box);
}
