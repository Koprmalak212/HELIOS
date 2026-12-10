import { api } from '../api.js';
import { h } from '../dom.js';
import { ROLE } from '../format.js';
import { form } from '../ui.js';

const MEANS = { editor: 'You can read everything in it and write along.', viewer: 'You can read everything in it, but not change it.' };

export async function joinView(app, { params: [token] }) {
  const { galaxy, role, invitedBy, isMember, galaxyId } = await api.get(`/invites/${token}`);
  return {
    title: `Join ${galaxy}`,
    content: h('div', { class: 'narrow' },
      h('div', { class: 'page-head' }, h('h1', {}, `Join ${galaxy}`)),
      h('section', { class: 'card' }, isMember
        ? [
          h('p', {}, 'You are in the crew of this galaxy already. The link still works for the person it was meant for.'),
          h('p', { class: 'form-actions' }, h('a', { class: 'button primary', href: `/g/${galaxyId}` }, 'Open the galaxy')),
        ]
        : [
          h('p', {}, `${invitedBy ?? 'Somebody'} invites you to the crew as ${ROLE[role].toLowerCase()}. ${MEANS[role]}`),
          form({
            action: 'Join the crew',
            busy: 'Joining…',
            extra: h('a', { class: 'button text', href: '/' }, 'Not now'),
            submit: async () => app.go(`/g/${(await api.post(`/invites/${token}/accept`)).galaxy.id}`, { replace: true }),
          }),
        ])),
  };
}
