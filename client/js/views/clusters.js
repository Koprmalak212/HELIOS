import { api, ApiError } from '../api.js';
import { h } from '../dom.js';
import { clusterPicture } from '../cluster-picture.js';
import { CLUSTER_ROLE, OPEN_TO, plural, RANK, until } from '../format.js';
import { actionSelect, avatar, confirmButton, copy, empty, field, form, icon, onDemand, toast } from '../ui.js';
import { galaxyRow } from './galaxies.js';

/** What each rank may do, said once on the members page and in the invite. */
const MEANS = {
  owner: 'Runs the cluster and owns every galaxy in it.',
  manager: 'Invites people, and adds galaxies to the cluster.',
  member: 'Opens the galaxies that are open to everybody in the cluster.',
};
const LEVEL = { owner: 3, manager: 2, member: 1 };
const linkFor = (token) => `${location.origin}/join-cluster/${token}`;
const options = (labels, chosen) => Object.entries(labels).map(([value, label]) => h('option', { value, selected: value === chosen }, label));

/** Who in the cluster opens a new galaxy, and whether they write in it. Also in the settings of a galaxy. */
export const reachFields = ({ openTo = 'member', clusterRole = 'editor' } = {}) => h('div', { class: 'reach-fields' },
  h('div', { class: 'pair' },
    field('Who in the cluster can open it', h('select', { name: 'openTo' }, options(OPEN_TO, openTo))),
    field('What they can do in it', h('select', { name: 'clusterRole' }, options(CLUSTER_ROLE, clusterRole)))),
  h('p', { class: 'hint' }, 'Owners of the cluster can always open it, and own it.'));

const clusterRow = (cluster) => h('li', {}, h('a', { class: 'galaxy-row cluster-row', href: `/clusters/${cluster.id}` },
  clusterPicture(cluster),
  h('span', { class: 'galaxy-text' },
    h('strong', {}, cluster.name),
    h('span', {}, [plural(cluster.galaxies, 'galaxy', 'galaxies'), plural(cluster.members, 'member'), RANK[cluster.rank].toLowerCase()].join(', ')),
    cluster.about && h('span', { class: 'cluster-about' }, cluster.about))));

export async function clustersView(app) {
  const { clusters, isHere } = await api.get('/clusters');
  if (isHere) throw new ApiError(0, 'Clusters need a connection. The galaxies that are kept on this device are under Galaxies.');
  const made = onDemand({ label: 'New cluster', isPrimary: true, isOpen: !clusters.length }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'new-cluster' },
    h('h2', { id: 'new-cluster' }, 'New cluster'),
    form({
      action: 'Create cluster',
      busy: 'Creating…',
      extra: close && h('button', { type: 'button', class: 'button text', onclick: close }, 'Cancel'),
      submit: async (values) => app.go(`/clusters/${(await api.post('/clusters', values)).cluster.id}`),
    },
    field('Name', h('input', { name: 'name', maxlength: 80, autocomplete: 'off', required: true })),
    field('What it is for', h('textarea', { name: 'about', rows: 2, maxlength: 300 }), { optional: true }))));
  return {
    title: 'Clusters',
    content: h('div', { class: 'column' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Clusters'), made.button),
      !clusters.length && h('section', { class: 'card' }, empty('No clusters yet',
        'A cluster holds the galaxies of a team. Its owners decide who in it opens which galaxy, so some can be for managers only.')),
      made.box,
      clusters.length > 0 && h('ul', { class: 'galaxies' }, clusters.map(clusterRow))),
  };
}

/* One cluster, with a tab for its galaxies, its members and its settings. */

const TABS = [['', 'Galaxies'], ['/members', 'Members'], ['/settings', 'Settings']];

export async function clusterView(app, { params: [clusterId, asked = ''] }) {
  const path = `/clusters/${clusterId}`;
  const { cluster, galaxies, members } = await api.get(path);
  const isOwner = cluster.rank === 'owner';
  const mayFill = LEVEL[cluster.rank] >= LEVEL.manager;
  // Settings are for owners. Anybody else who follows a link there sees the galaxies.
  const tab = asked === '/settings' && !isOwner ? '' : asked;
  const space = { app, path, cluster, isOwner, mayFill, reload: () => app.reload() };

  const head = h('header', { class: 'cluster-head' },
    clusterPicture({ id: cluster.id, pictures: galaxies.slice().sort((a, b) => b.stars - a.stars) }, 104),
    h('div', { class: 'cluster-title' },
      h('h1', {}, cluster.name),
      cluster.about && h('p', { class: 'cluster-about' }, cluster.about),
      h('p', { class: 'quiet' }, [
        plural(galaxies.length, 'galaxy', 'galaxies'), plural(members, 'member'), `you are ${RANK[cluster.rank].toLowerCase()}`,
      ].join(' · '))));
  const tabs = h('nav', { class: 'tabs', 'aria-label': cluster.name },
    TABS.filter(([at]) => at !== '/settings' || isOwner).map(([at, label]) => h('a', {
      href: path + at, 'aria-current': at === tab && 'page',
    }, label)));

  const body = tab === '/members' ? await membersTab(space)
    : tab === '/settings' ? settingsTab(space)
      : await galaxiesTab(space, galaxies);
  return {
    title: tab ? `${TABS.find(([at]) => at === tab)[1]} of ${cluster.name}` : cluster.name,
    content: h('div', { class: 'sections cluster' }, head, tabs, body),
  };
}

async function galaxiesTab(space, galaxies) {
  const { app, path, cluster, mayFill } = space;
  const rows = galaxies.map((galaxy) => galaxyRow({ ...galaxy, cluster: { openTo: galaxy.openTo, role: galaxy.clusterRole } }));
  // Galaxies of your own that could move in.
  const movable = mayFill
    ? (await api.get('/galaxies')).galaxies.filter((galaxy) => !galaxy.cluster && galaxy.role === 'owner')
    : [];
  const cancel = (close) => h('button', { type: 'button', class: 'button text', onclick: close }, 'Cancel');
  const made = mayFill && onDemand({ label: 'New galaxy', isPrimary: true }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'cluster-new-galaxy' },
    h('h2', { id: 'cluster-new-galaxy' }, `New galaxy in ${cluster.name}`),
    form({
      action: 'Create galaxy',
      busy: 'Creating…',
      extra: cancel(close),
      submit: async (values) => app.go(`/g/${(await api.post('/galaxies', { ...values, cluster: cluster.id })).galaxy.id}`),
    },
    field('Name', h('input', { name: 'name', maxlength: 80, autocomplete: 'off', required: true })),
    reachFields())));
  const moved = movable.length > 0 && onDemand({ label: 'Move a galaxy in' }, (close) => h('section', { class: 'made-here', 'aria-labelledby': 'cluster-move-in' },
    h('h2', { id: 'cluster-move-in' }, 'Move a galaxy in'),
    h('p', {}, 'Its crew stays. Owners of the cluster become its owners too, and only they can take it out again.'),
    form({
      action: 'Move it in',
      busy: 'Moving…',
      extra: cancel(close),
      submit: async ({ galaxy, ...values }) => {
        await api.put(`/galaxies/${galaxy}/cluster`, { ...values, cluster: cluster.id });
        toast(`${movable.find((one) => String(one.id) === galaxy).name} is in ${cluster.name} now.`);
        space.reload();
      },
    },
    field('Galaxy', h('select', { name: 'galaxy' }, movable.map((galaxy) => h('option', { value: galaxy.id }, galaxy.name)))),
    reachFields())));
  return [
    mayFill && h('div', { class: 'tab-actions' }, made.button, moved && moved.button),
    made && made.box,
    moved && moved.box,
    galaxies.length
      ? h('ul', { class: 'galaxies' }, rows)
      : h('section', { class: 'card' }, empty('No galaxies here yet', mayFill
        ? 'Create one, or move one of your own galaxies in. You decide who in the cluster can open it.'
        : 'A manager or an owner adds galaxies to the cluster. The ones you can open appear here.')),
    h('p', { class: 'quiet cluster-path' }, h('a', { href: `${path}/members` }, 'Who is in it')),
  ].filter(Boolean);
}

/* Members */

function memberRow(space, member) {
  const { path, cluster, isOwner } = space;
  const rank = isOwner
    ? actionSelect({ 'aria-label': `Rank of ${member.name}`, value: member.rank },
      Object.entries(RANK).map(([value, label]) => h('option', { value }, label)),
      async (value) => {
        try {
          await api.put(`${path}/members/${member.id}`, { rank: value });
          toast(`${member.name} is now ${RANK[value].toLowerCase()}.`);
        } catch (error) {
          toast(error.message);
        }
        space.reload();
      })
    : h('span', { class: 'quiet' }, RANK[member.rank]);
  const mayRemove = !member.isYou && (isOwner || (cluster.rank === 'manager' && member.rank === 'member'));
  return h('li', {},
    avatar(member),
    h('span', { class: 'crew-name' },
      h('strong', {}, member.name, member.isYou && h('span', { class: 'quiet' }, ' (you)')),
      member.email && h('span', { class: 'quiet' }, member.email)),
    rank,
    mayRemove && confirmButton('Remove', `Remove ${member.name}?`, async () => {
      await api.del(`${path}/members/${member.id}`);
      toast(`${member.name} is no longer in ${cluster.name}.`);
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
      h('h2', { id: 'members-title' }, plural(members.length, 'member')),
      h('ul', { class: 'crew' }, members.map((member) => memberRow(space, member))),
      h('dl', { class: 'ranks' }, Object.entries(RANK).map(([value, label]) => [h('dt', {}, label), h('dd', {}, MEANS[value])]))),
    mayFill && h('section', { class: 'card', 'aria-labelledby': 'cluster-invite' },
      h('h2', { id: 'cluster-invite' }, 'Invite somebody'),
      h('p', { class: 'quiet' }, 'HELIOS makes a link and you send it yourself. It works once, for a week, for whoever opens it and signs in.'),
      form({
        class: 'invite-form',
        action: 'Create invite link',
        busy: 'Creating…',
        submit: async (values, node) => {
          const { invite } = await api.post(`${path}/invites`, values);
          node.reset();
          made.replaceChildren(h('p', { class: 'invite-made' }, `The link for ${invite.email}:`),
            h('div', { class: 'in-line' },
              h('input', { readonly: true, value: linkFor(invite.token), 'aria-label': 'Invite link', onfocus: (event) => event.target.select() }),
              h('button', { type: 'button', class: 'button', onclick: () => copy(linkFor(invite.token), 'Invite link copied.') }, 'Copy link')));
        },
      },
      field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'off', required: true })),
      field('Rank', h('select', { name: 'rank' }, ranks.map((value) => h('option', { value }, RANK[value]))))),
      made,
      invites.length > 0 && [h('h3', {}, 'Open invites'), h('ul', { class: 'crew' }, invites.map((invite) => h('li', {},
        h('span', { class: 'crew-name' }, h('strong', {}, invite.email), h('span', { class: 'quiet' }, `${RANK[invite.rank]}, works until ${until(invite.expiresAt)}`)),
        h('button', { type: 'button', class: 'button', onclick: () => copy(linkFor(invite.token), 'Invite link copied.') }, 'Copy link'),
        confirmButton('Withdraw', 'Withdraw this invite?', async () => {
          await api.del(`${path}/invites/${invite.id}`);
          space.reload();
        }))))]),
    h('section', { class: 'card', 'aria-labelledby': 'leave-cluster' },
      h('h2', { id: 'leave-cluster' }, 'Leave'),
      h('p', {}, isOwner
        ? 'You can only leave when the cluster has another owner. You leave its galaxies too, also the ones you made.'
        : 'You leave its galaxies too, also the ones you made. The stars you wrote stay.'),
      h('div', { class: 'form-actions' }, confirmButton('Leave cluster', `Leave ${cluster.name}? You need a new invite to come back.`, async () => {
        await api.del(`${path}/members/${you.id}`);
        app.go('/clusters');
        toast(`You left ${cluster.name}.`);
      }))),
  ];
}

/* Settings, for owners */

function settingsTab(space) {
  const { app, path, cluster } = space;
  return [
    h('section', { class: 'card', 'aria-labelledby': 'cluster-name' },
      h('h2', { id: 'cluster-name' }, 'Name'),
      form({
        action: 'Save',
        submit: async (values) => {
          await api.put(path, values);
          toast('Saved.');
          space.reload();
        },
      },
      field('Name of the cluster', h('input', { name: 'name', value: cluster.name, maxlength: 80, autocomplete: 'off' })),
      field('What it is for', h('textarea', { name: 'about', rows: 2, maxlength: 300, value: cluster.about }), { optional: true }))),
    h('section', { class: 'card', 'aria-labelledby': 'delete-cluster' },
      h('h2', { id: 'delete-cluster' }, 'Delete'),
      h('p', {}, 'A cluster can go once it has no galaxies. Take them out first, or delete them: nothing in them is lost by accident.'),
      h('div', { class: 'form-actions' }, confirmButton('Delete cluster', `Delete ${cluster.name}?`, async () => {
        await api.del(path);
        app.go('/clusters');
        toast(`${cluster.name} is deleted.`);
      }))),
  ];
}

/* Joining */

export async function clusterJoinView(app, { params: [token] }) {
  const { cluster, rank, invitedBy, members, isMember, clusterId } = await api.get(`/cluster-invites/${token}`);
  return {
    title: `Join ${cluster}`,
    content: h('div', { class: 'narrow' },
      h('div', { class: 'page-head' }, h('h1', {}, `Join ${cluster}`)),
      h('section', { class: 'card' }, isMember
        ? [
          h('p', {}, 'You are in this cluster already. The link still works for the person it was meant for.'),
          h('p', { class: 'form-actions' }, h('a', { class: 'button primary', href: `/clusters/${clusterId}` }, 'Open the cluster')),
        ]
        : [
          h('p', { class: 'join-cluster' }, icon('cluster'), h('span', {},
            `${invitedBy ?? 'Somebody'} invites you to ${cluster}, with ${plural(members, 'member')}, as ${RANK[rank].toLowerCase()}. ${MEANS[rank]}`)),
          form({
            action: 'Join the cluster',
            busy: 'Joining…',
            extra: h('a', { class: 'button text', href: '/' }, 'Not now'),
            submit: async () => app.go(`/clusters/${(await api.post(`/cluster-invites/${token}/accept`)).cluster.id}`, { replace: true }),
          }),
        ])),
  };
}
