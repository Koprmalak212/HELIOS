import { api, ApiError } from '../api.js';
import { avatarButton } from '../avatar.js';
import { h } from '../dom.js';
import { clusterPicture } from '../cluster-picture.js';
import { CLUSTER_ROLE, moment, OPEN_TO, plural, RANK, until } from '../format.js';
import { pauseButton } from '../motion.js';
import { setPlace } from '../theme.js';
import { themeChoice } from '../theme-choice.js';
import { THEMES } from '../../../shared/themes.js';
import { actionSelect, confirmButton, copy, empty, field, form, icon, onDemand, toast } from '../ui.js';
import { pluginsCard } from '../galaxy/plugins-card.js';
import { galaxyRow } from './galaxies.js';
import { tr } from '../../../shared/i18n.js';

/** What each rank may do, said once on the members page and in the invite. */
const MEANS = {
  owner: tr`Runs the cluster and owns every galaxy in it.`,
  manager: tr`Invites people, and adds galaxies to the cluster.`,
  member: tr`Opens the galaxies that are open to everybody in the cluster.`,
};
const LEVEL = { owner: 3, manager: 2, member: 1 };
const linkFor = (token) => `${location.origin}/join-cluster/${token}`;
const options = (labels, chosen) => Object.entries(labels).map(([value, label]) => h('option', { value, selected: value === chosen }, label));

/** Who in the cluster opens a new galaxy, and whether they write in it. Also in the settings of a galaxy. */
export const reachFields = ({ openTo = 'member', clusterRole = 'editor' } = {}) => h('div', { class: 'reach-fields' },
  h('div', { class: 'pair' },
    field(tr`Who in the cluster can open it`, h('select', { name: 'openTo' }, options(OPEN_TO, openTo))),
    field(tr`What they can do in it`, h('select', { name: 'clusterRole' }, options(CLUSTER_ROLE, clusterRole)))),
  h('p', { class: 'hint' }, tr`Owners of the cluster can always open it, and own it.`));

const clusterRow = (cluster) => h('li', {}, h('a', { class: 'galaxy-row cluster-row', href: `/clusters/${cluster.id}` },
  clusterPicture(cluster),
  h('span', { class: 'galaxy-text' },
    h('strong', {}, cluster.name),
    h('span', {}, [plural(cluster.galaxies, 'galaxy', 'galaxies'), plural(cluster.members, 'member', 'members'), RANK[cluster.rank].toLowerCase()].join(', ')),
    cluster.about && h('span', { class: 'cluster-about' }, cluster.about))));

export async function clustersView(app) {
  const { clusters, isHere } = await api.get('/clusters');
  if (isHere) throw new ApiError(0, tr`Clusters need a connection. The galaxies that are kept on this device are under Galaxies.`);
  const made = onDemand({ label: tr`New cluster`, isPrimary: true, isOpen: !clusters.length }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'new-cluster' },
    h('h2', { id: 'new-cluster' }, tr`New cluster`),
    form({
      action: tr`Create cluster`,
      busy: tr`Creating…`,
      extra: close && h('button', { type: 'button', class: 'button text', onclick: close }, tr`Cancel`),
      submit: async (values) => app.go(`/clusters/${(await api.post('/clusters', values)).cluster.id}`),
    },
    field(tr`Name`, h('input', { name: 'name', maxlength: 80, autocomplete: 'off', required: true })),
    field(tr`What it is for`, h('textarea', { name: 'about', rows: 2, maxlength: 300 }), { optional: true }))));
  return {
    title: tr`Clusters`,
    content: h('div', { class: 'column' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Clusters`), made.button),
      !clusters.length && h('section', { class: 'card' }, empty(tr`No clusters yet`,
        tr`A cluster holds the galaxies of a team. Its owners decide who in it opens which galaxy, so some can be for managers only.`)),
      made.box,
      clusters.length > 0 && h('ul', { class: 'galaxies' }, clusters.map(clusterRow))),
  };
}

/* One cluster, with a tab for its galaxies, its members and its settings. */

const TABS = [['', tr`Galaxies`], ['/map', tr`Cluster Map`], ['/members', tr`Members`], ['/settings', tr`Settings`]];

export async function clusterView(app, { params: [clusterId, asked = ''] }) {
  const path = `/clusters/${clusterId}`;
  const { cluster, galaxies, members } = await api.get(path);
  const isOwner = cluster.rank === 'owner';
  const mayFill = LEVEL[cluster.rank] >= LEVEL.manager;
  // Settings are for owners. Anybody else who follows a link there sees the galaxies.
  const tab = asked === '/settings' && !isOwner ? '' : asked;
  const space = { app, path, cluster, isOwner, mayFill, reload: () => app.reload() };

  const head = h('header', { class: 'cluster-head' },
    h('a', { href: `${path}/map`, 'aria-label': tr`Cluster Map`, title: tr`Cluster Map` }, clusterPicture({ id: cluster.id, pictures: galaxies.slice().sort((a, b) => b.stars - a.stars) }, 104)),
    h('div', { class: 'cluster-title' },
      h('h1', {}, cluster.name),
      cluster.about && h('p', { class: 'cluster-about' }, cluster.about),
      h('p', { class: 'quiet' }, [
        plural(galaxies.length, 'galaxy', 'galaxies'), plural(members, 'member', 'members'), tr`you are ${RANK[cluster.rank].toLowerCase()}`,
      ].join(' · '))));
  const tabs = h('nav', { class: 'tabs', 'aria-label': cluster.name },
    TABS.filter(([at]) => at !== '/settings' || isOwner).map(([at, label]) => h('a', {
      href: path + at, 'aria-current': at === tab && 'page',
    }, label)));

  const body = tab === '/map' ? await mapTab(space, galaxies)
    : tab === '/members' ? await membersTab(space)
    : tab === '/settings' ? settingsTab(space)
      : await galaxiesTab(space, galaxies);
  return {
    title: tab ? tr`${TABS.find(([at]) => at === tab)[1]} of ${cluster.name}` : cluster.name,
    theme: cluster.theme,
    content: h('div', { class: 'sections cluster' }, head, tabs, body),
  };
}

const noGalaxies = (mayFill) => h('section', { class: 'card' }, empty(tr`No galaxies here yet`, mayFill
  ? tr`Create one, or move one of your own galaxies in. You decide who in the cluster can open it.`
  : tr`A manager or an owner adds galaxies to the cluster. The ones you can open appear here.`));

/* The Cluster Map */

const PAIRS = 8; // shown before "Show all"

/** The names of what two galaxies share, tags in their own colour. */
const topicsOf = (pair) => [
  pair.topics.flatMap((topic, i) => [i > 0 && ', ', topic.startsWith('#') ? h('span', { class: 'topic-tag' }, topic) : topic]),
  pair.total > pair.topics.length && tr` and ${pair.total - pair.topics.length} more`,
];

async function mapTab(space, galaxies) {
  const { app, path, cluster, mayFill } = space;
  if (!galaxies.length) return [noGalaxies(mayFill)];
  const [{ pairs }, { clusterMap }] = await Promise.all([api.get(`${path}/shared`), import('../cluster-map.js')]);
  const nameOf = new Map(galaxies.map((galaxy) => [galaxy.id, galaxy.name]));
  const others = (galaxy) => pairs.filter((pair) => pair.a === galaxy.id || pair.b === galaxy.id)
    .map((pair) => ({ ...pair, other: nameOf.get(pair.a === galaxy.id ? pair.b : pair.a) }));
  const map = clusterMap({
    id: cluster.id,
    name: cluster.name,
    galaxies,
    pairs,
    caption: (galaxy) => plural(galaxy.stars, 'star', 'stars'),
    about: (galaxy) => [
      h('span', {}, galaxy.crew > 1 ? tr`Crew of ${galaxy.crew}` : tr`Only you`),
      galaxy.openTo !== 'member' && h('span', {}, tr`Open to ${OPEN_TO[galaxy.openTo].toLowerCase()}`),
      galaxy.updatedAt && h('span', { class: 'map-card-facts' }, tr`Last change ${moment(galaxy.updatedAt)}`),
      ...others(galaxy).slice(0, 3).map((pair) => h('span', {}, tr`Shares ${plural(pair.total, 'topic', 'topics')} with ${pair.other}`)),
    ].filter(Boolean),
    open: app.visit,
  });
  const list = h('ul', { class: 'shared-topics' });
  const more = h('div', { class: 'form-actions' });
  const show = (count) => {
    list.replaceChildren(...pairs.slice(0, count).map((pair) => h('li', {},
      h('strong', {}, tr`${nameOf.get(pair.a)} and ${nameOf.get(pair.b)}`), h('p', {}, topicsOf(pair)))));
    more.replaceChildren(...pairs.length > count ? [h('button', { type: 'button', class: 'button', onclick: () => show(pairs.length) }, tr`Show all ${pairs.length}`)] : []);
  };
  show(PAIRS);
  return [
    map,
    h('div', { class: 'cluster-map-foot' },
      h('p', { class: 'quiet' }, tr`A line connects galaxies that use the same tags, or have stars with the same title. Choose a galaxy to fly into it.`), pauseButton()),
    galaxies.length > 1 && h('section', { class: 'card', 'aria-labelledby': 'shared-title' },
      h('h2', { id: 'shared-title' }, tr`What they share`),
      pairs.length ? h('div', {}, list, more) : h('p', { class: 'quiet' }, tr`Nothing yet. Use the same #tag in two of these galaxies, or light a star with the same title, and a line connects them.`)),
  ].filter(Boolean);
}

async function galaxiesTab(space, galaxies) {
  const { app, path, cluster, isOwner, mayFill } = space;
  const rows = galaxies.map((galaxy) => {
    const row = galaxyRow({ ...galaxy, cluster: { openTo: galaxy.openTo, role: galaxy.clusterRole } });
    if (!isOwner) return row;
    const out = confirmButton(tr`Take out`, tr`Take ${galaxy.name} out of ${cluster.name}? Only its crew keeps it.`, async () => {
      await api.put(`/galaxies/${galaxy.id}/cluster`, { cluster: null, openTo: galaxy.openTo, clusterRole: galaxy.clusterRole });
      toast(tr`${galaxy.name} is no longer in ${cluster.name}. You own it.`);
      space.reload();
    });
    out.firstChild.setAttribute('aria-label', tr`Take out ${galaxy.name}`);
    row.classList.add('with-action');
    row.append(out);
    return row;
  });
  // Galaxies of your own that could move in.
  const movable = mayFill
    ? (await api.get('/galaxies')).galaxies.filter((galaxy) => !galaxy.cluster && galaxy.role === 'owner')
    : [];
  const cancel = (close) => h('button', { type: 'button', class: 'button text', onclick: close }, tr`Cancel`);
  const made = mayFill && onDemand({ label: tr`New galaxy`, isPrimary: true }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'cluster-new-galaxy' },
    h('h2', { id: 'cluster-new-galaxy' }, tr`New galaxy in ${cluster.name}`),
    form({
      action: tr`Create galaxy`,
      busy: tr`Creating…`,
      extra: cancel(close),
      submit: async (values) => app.go(`/g/${(await api.post('/galaxies', { ...values, cluster: cluster.id })).galaxy.id}`),
    },
    field(tr`Name`, h('input', { name: 'name', maxlength: 80, autocomplete: 'off', required: true })),
    reachFields())));
  const moved = movable.length > 0 && onDemand({ label: tr`Move a galaxy in` }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'cluster-move-in' },
    h('h2', { id: 'cluster-move-in' }, tr`Move a galaxy in`),
    h('p', {}, tr`Its crew stays. Owners of the cluster become its owners too, and only they can take it out again.`),
    form({
      action: tr`Move it in`,
      busy: tr`Moving…`,
      extra: cancel(close),
      submit: async ({ galaxy, ...values }) => {
        await api.put(`/galaxies/${galaxy}/cluster`, { ...values, cluster: cluster.id });
        toast(tr`${movable.find((one) => String(one.id) === galaxy).name} is in ${cluster.name} now.`);
        space.reload();
      },
    },
    field(tr`Galaxy`, h('select', { name: 'galaxy' }, movable.map((galaxy) => h('option', { value: galaxy.id }, galaxy.name)))),
    reachFields())));
  return [
    mayFill && h('div', { class: 'tab-actions' }, made.button, moved && moved.button),
    made && made.box,
    moved && moved.box,
    galaxies.length
      ? h('ul', { class: 'galaxies' }, rows)
      : noGalaxies(mayFill),
    h('p', { class: 'quiet cluster-path' }, h('a', { href: `${path}/members` }, tr`Who is in it`)),
  ].filter(Boolean);
}

/* Members */

function memberRow(space, member) {
  const { path, cluster, isOwner } = space;
  const rank = isOwner
    ? actionSelect({ 'aria-label': tr`Rank of ${member.name}`, value: member.rank },
      Object.entries(RANK).map(([value, label]) => h('option', { value }, label)),
      async (value) => {
        try {
          await api.put(`${path}/members/${member.id}`, { rank: value });
          toast(tr`${member.name} is now ${RANK[value].toLowerCase()}.`);
        } catch (error) {
          toast(error.message);
        }
        space.reload();
      })
    : h('span', { class: 'quiet' }, RANK[member.rank]);
  const mayRemove = !member.isYou && (isOwner || (cluster.rank === 'manager' && member.rank === 'member'));
  return h('li', {},
    avatarButton(member),
    h('span', { class: 'crew-name' },
      h('strong', {}, member.name, member.isYou && h('span', { class: 'quiet' }, ' (you)')),
      member.email && h('span', { class: 'quiet' }, member.email)),
    rank,
    mayRemove && confirmButton(tr`Remove`, tr`Remove ${member.name}?`, async () => {
      await api.del(`${path}/members/${member.id}`);
      toast(tr`${member.name} is no longer in ${cluster.name}.`);
      space.reload();
    }));
}

async function membersTab(space) {
  const { app, path, cluster, isOwner, mayFill } = space;
  const { members, invites } = await api.get(`${path}/members`);
  const you = members.find((member) => member.isYou);
  const made = h('div', { role: 'status' });
  const ranks = isOwner ? ['member', 'manager'] : ['member'];
  return [
    h('section', { class: 'card', 'aria-labelledby': 'members-title' },
      h('h2', { id: 'members-title' }, plural(members.length, 'member', 'members')),
      h('ul', { class: 'crew' }, members.map((member) => memberRow(space, member))),
      h('dl', { class: 'ranks' }, Object.entries(RANK).map(([value, label]) => [h('dt', {}, label), h('dd', {}, MEANS[value])]))),
    mayFill && h('section', { class: 'card', 'aria-labelledby': 'cluster-invite' },
      h('h2', { id: 'cluster-invite' }, tr`Invite somebody`),
      h('p', { class: 'quiet' }, tr`HELIOS makes a link and you send it yourself. It works once, for a week, for whoever opens it and signs in.`),
      form({
        class: 'invite-form',
        action: tr`Create invite link`,
        busy: tr`Creating…`,
        submit: async (values, node) => {
          const { invite } = await api.post(`${path}/invites`, values);
          node.reset();
          made.replaceChildren(h('p', { class: 'invite-made' }, tr`The link for ${invite.email}:`),
            h('div', { class: 'in-line' },
              h('input', { readonly: true, value: linkFor(invite.token), 'aria-label': tr`Invite link`, onfocus: (event) => event.target.select() }),
              h('button', { type: 'button', class: 'button', onclick: () => copy(linkFor(invite.token), tr`Invite link copied.`) }, tr`Copy link`)));
        },
      },
      field(tr`Email`, h('input', { name: 'email', type: 'email', autocomplete: 'off', required: true })),
      field(tr`Rank`, h('select', { name: 'rank' }, ranks.map((value) => h('option', { value }, RANK[value]))))),
      made,
      invites.length > 0 && [h('h3', {}, tr`Open invites`), h('ul', { class: 'crew' }, invites.map((invite) => h('li', {},
        h('span', { class: 'crew-name' }, h('strong', {}, invite.email), h('span', { class: 'quiet' }, tr`${RANK[invite.rank]}, works until ${until(invite.expiresAt)}`)),
        h('button', { type: 'button', class: 'button', onclick: () => copy(linkFor(invite.token), tr`Invite link copied.`) }, tr`Copy link`),
        confirmButton(tr`Withdraw`, tr`Withdraw this invite?`, async () => {
          await api.del(`${path}/invites/${invite.id}`);
          space.reload();
        }))))]),
    h('section', { class: 'card', 'aria-labelledby': 'leave-cluster' },
      h('h2', { id: 'leave-cluster' }, tr`Leave`),
      h('p', {}, isOwner
        ? tr`You can only leave when the cluster has another owner. You leave its galaxies too, also the ones you made.`
        : tr`You leave its galaxies too, also the ones you made. The stars you wrote stay.`),
      h('div', { class: 'form-actions' }, confirmButton(tr`Leave cluster`, tr`Leave ${cluster.name}? You need a new invite to come back.`, async () => {
        await api.del(`${path}/members/${you.id}`);
        app.go('/clusters');
        toast(tr`You left ${cluster.name}.`);
      }))),
  ];
}

/* Settings, for owners */

function themeCard({ path, cluster }) {
  const NONE = 'none';
  // Saving takes a moment, and you can be on another page by then.
  const showSaved = () => { if (`${location.pathname}/`.startsWith(`${path}/`)) setPlace(cluster.theme); };
  const { node } = themeChoice({
    label: tr`Theme of this cluster`,
    value: cluster.theme ?? NONE,
    none: { key: NONE, name: tr`No theme of its own`, about: tr`Everybody sees the theme from their own settings.` },
    show: (key) => setPlace(key === NONE ? null : key),
    undo: showSaved,
    save: async (key) => {
      cluster.theme = (await api.put(`${path}/theme`, { theme: key === NONE ? null : key })).cluster.theme;
      showSaved();
      toast(cluster.theme ? tr`Everybody in this cluster sees ${THEMES.find((theme) => theme.key === key).name} now.` : tr`This cluster has no theme of its own now.`);
    },
  });
  return h('section', { class: 'card', 'aria-labelledby': 'cluster-theme' },
    h('h2', { id: 'cluster-theme' }, tr`Theme`),
    h('p', {}, tr`For everybody in the cluster, on its pages and in all its galaxies. A galaxy that has a theme of its own keeps that one.`),
    node);
}

function settingsTab(space) {
  const { app, path, cluster } = space;
  return [
    h('section', { class: 'card', 'aria-labelledby': 'cluster-name' },
      h('h2', { id: 'cluster-name' }, tr`Name`),
      form({
        action: tr`Save`,
        submit: async (values) => {
          await api.put(path, values);
          toast(tr`Saved.`);
          space.reload();
        },
      },
      field(tr`Name of the cluster`, h('input', { name: 'name', value: cluster.name, maxlength: 80, autocomplete: 'off' })),
      field(tr`What it is for`, h('textarea', { name: 'about', rows: 2, maxlength: 300, value: cluster.about }), { optional: true }))),
    themeCard(space),
    pluginsCard({ path, isOwner: true, cluster }).card,
    h('section', { class: 'card', 'aria-labelledby': 'delete-cluster' },
      h('h2', { id: 'delete-cluster' }, tr`Delete`),
      h('p', {}, tr`A cluster can go once it has no galaxies. Take them out first, or delete them: nothing in them is lost by accident.`),
      h('div', { class: 'form-actions' }, confirmButton(tr`Delete cluster`, tr`Delete ${cluster.name}?`, async () => {
        await api.del(path);
        app.go('/clusters');
        toast(tr`${cluster.name} is deleted.`);
      }))),
  ];
}

/* Joining */

export async function clusterJoinView(app, { params: [token] }) {
  const { cluster, rank, invitedBy, members, isMember, clusterId } = await api.get(`/cluster-invites/${token}`);
  return {
    title: tr`Join ${cluster}`,
    content: h('div', { class: 'narrow' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Join ${cluster}`)),
      h('section', { class: 'card' }, isMember
        ? [
          h('p', {}, tr`You are in this cluster already. The link still works for the person it was meant for.`),
          h('p', { class: 'form-actions' }, h('a', { class: 'button primary', href: `/clusters/${clusterId}` }, tr`Open the cluster`)),
        ]
        : [
          h('p', { class: 'join-cluster' }, icon('cluster'), h('span', {},
            tr`${invitedBy ?? tr`Somebody`} invites you to ${cluster}, with ${plural(members, 'member', 'members')}, as ${RANK[rank].toLowerCase()}. ${MEANS[rank]}`)),
          form({
            action: tr`Join the cluster`,
            busy: tr`Joining…`,
            extra: h('a', { class: 'button text', href: '/' }, tr`Not now`),
            submit: async () => app.go(`/clusters/${(await api.post(`/cluster-invites/${token}/accept`)).cluster.id}`, { replace: true }),
          }),
        ])),
  };
}
