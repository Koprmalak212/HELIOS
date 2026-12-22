import { api } from '../api.js';
import { h } from '../dom.js';
import { ROLE } from '../format.js';
import { form } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const MEANS = { editor: tr`You can read everything in it and write along.`, viewer: tr`You can read everything in it, but not change it.` };

export async function joinView(app, { params: [token] }) {
  const { galaxy, role, invitedBy, isMember, galaxyId } = await api.get(`/invites/${token}`);
  return {
    title: tr`Join ${galaxy}`,
    content: h('div', { class: 'narrow' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Join ${galaxy}`)),
      h('section', { class: 'card' }, isMember
        ? [
          h('p', {}, tr`You are in the crew of this galaxy already. The link still works for the person it was meant for.`),
          h('p', { class: 'form-actions' }, h('a', { class: 'button primary', href: `/g/${galaxyId}` }, tr`Open the galaxy`)),
        ]
        : [
          h('p', {}, tr`${invitedBy ?? tr`Somebody`} invites you to the crew as ${ROLE[role].toLowerCase()}. ${MEANS[role]}`),
          form({
            action: tr`Join the crew`,
            busy: tr`Joining…`,
            extra: h('a', { class: 'button text', href: '/' }, tr`Not now`),
            submit: async () => app.go(`/g/${(await api.post(`/invites/${token}/accept`)).galaxy.id}`, { replace: true }),
          }),
        ])),
  };
}
