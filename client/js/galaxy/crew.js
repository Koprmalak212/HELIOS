import { api } from '../api.js';
import { h } from '../dom.js';
import { RANK, ROLE, until } from '../format.js';
import { avatar, confirmButton, copy, field, form, toast } from '../ui.js';

const linkFor = (token) => `${location.origin}/join/${token}`;

function memberRow(space, member, reload) {
  const cluster = space.galaxy.cluster;
  // Somebody who is here only through the cluster: their rank there decides, so it is changed there.
  const isThrough = member.crewRole === null;
  const through = member.clusterRank && cluster && h('span', { class: 'quiet' },
    isThrough ? `${RANK[member.clusterRank]} of ` : `Also ${RANK[member.clusterRank].toLowerCase()} of `,
    h('a', { href: `/clusters/${cluster.id}` }, cluster.name));
  const role = space.isOwner && !isThrough
    ? h('select', {
      'aria-label': `Role of ${member.name}`,
      value: member.crewRole ?? member.role,
      onchange: async (event) => {
        try {
          await api.put(`${space.path}/crew/${member.id}`, { role: event.target.value });
          toast(`${member.name} is now ${ROLE[event.target.value].toLowerCase()}.`);
          if (member.isYou) space.galaxy.role = event.target.value;
        } catch (error) {
          toast(error.message);
        }
        reload();
      },
    }, Object.entries(ROLE).map(([value, label]) => h('option', { value }, label)))
    : h('span', { class: 'quiet' }, ROLE[member.role]);
  return h('li', {},
    avatar(member),
    h('span', { class: 'crew-name' }, h('strong', {}, member.name, member.isYou && h('span', { class: 'quiet' }, ' (you)')), member.email && h('span', { class: 'quiet' }, member.email), through),
    role,
    space.isOwner && !member.isYou && !isThrough && confirmButton('Remove', `Remove ${member.name}?`, async () => {
      await api.del(`${space.path}/crew/${member.id}`);
      toast(`${member.name} is no longer in the crew.`);
      reload();
    }));
}

function inviteRow(space, invite, reload) {
  return h('li', {},
    h('span', { class: 'crew-name' }, h('strong', {}, invite.email), h('span', { class: 'quiet' }, `${ROLE[invite.role]}, works until ${until(invite.expiresAt)}`)),
    h('button', { type: 'button', class: 'button', onclick: () => copy(linkFor(invite.token), 'Invite link copied.') }, 'Copy link'),
    confirmButton('Withdraw', 'Withdraw this invite?', async () => {
      await api.del(`${space.path}/invites/${invite.id}`);
      reload();
    }));
}

function inviteCard(space, invites, reload) {
  const made = h('div', { role: 'status' });
  return h('section', { class: 'card', 'aria-labelledby': 'invite-title' },
    h('h2', { id: 'invite-title' }, 'Invite somebody'),
    h('p', { class: 'quiet' }, 'HELIOS makes a link and you send it yourself. It works once, for a week, for whoever opens it and signs in.'),
    form({
      class: 'invite-form',
      action: 'Create invite link',
      busy: 'Creating…',
      submit: async (values, node) => {
        const { invite } = await api.post(`${space.path}/invites`, values);
        node.reset();
        made.replaceChildren(h('p', { class: 'invite-made' }, `The link for ${invite.email}:`),
          h('div', { class: 'in-line' },
            h('input', { readonly: true, value: linkFor(invite.token), 'aria-label': 'Invite link', onfocus: (event) => event.target.select() }),
            h('button', { type: 'button', class: 'button', onclick: () => copy(linkFor(invite.token), 'Invite link copied.') }, 'Copy link')));
        reload({ keep: made });
      },
    },
    field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'off', required: true })),
    field('Role', h('select', { name: 'role' }, h('option', { value: 'editor' }, 'Editor: reads and writes'), h('option', { value: 'viewer' }, 'Viewer: only reads')))),
    made,
    h('div', { class: 'open-invites' }, openInvites(space, invites, reload)));
}

const openInvites = (space, invites, reload) => invites.length > 0 && [
  h('h3', {}, 'Open invites'), h('ul', { class: 'crew' }, invites.map((invite) => inviteRow(space, invite, reload)))];

export async function crewView(space) {
  const { crew, invites } = await api.get(`${space.path}/crew`);
  const list = h('ul', { class: 'crew' });
  const draw = (members) => list.replaceChildren(...members.map((member) => memberRow(space, member, reload)));
  async function reload() {
    if (!list.isConnected) return;
    const fresh = await api.get(`${space.path}/crew`).catch(() => null);
    if (!fresh) return space.app.reload();
    draw(fresh.crew);
    const box = document.querySelector('.open-invites');
    if (Boolean(box) !== space.isOwner) return space.app.reload();
    box?.replaceChildren(...[openInvites(space, fresh.invites, reload) || []].flat());
  }
  draw(crew);
  return {
    title: `Crew of ${space.galaxy.name}`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Crew')),
      h('section', { class: 'card', 'aria-label': 'Members' }, list),
      space.isOwner && inviteCard(space, invites, reload)),
    leave: space.on('crew', reload),
  };
}
