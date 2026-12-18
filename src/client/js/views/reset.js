import { api } from '../api.js';
import { h } from '../dom.js';
import { emptyPage, field } from '../ui.js';
import { page } from './auth.js';

/** A link from an admiral or "npm run reset-link": choose a new password, and enter on the sun's wave. */
export async function resetView(app, { params: [token] }) {
  let link;
  try {
    link = await api.get(`/reset/${token}`);
  } catch (error) {
    if (error.status !== 404) throw error;
    return {
      title: 'Link does not work',
      content: h('div', { class: 'narrow' }, emptyPage('This link does not work any more',
        'A link to choose a new password works once, for an hour. Ask an admiral of HELIOS for a new one.',
        h('a', { class: 'button', href: '/login' }, 'Go to sign in'))),
    };
  }
  return page(app, 'Choose a new password', {
    send: (values) => api.post(`/reset/${token}`, values), action: 'Save and sign in', busy: 'Saving…',
  }, [
    h('p', { class: 'quiet' }, `For ${link.email}. Every browser where this account is signed in is signed out.`),
    field('New password', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true, autofocus: true }),
      { hint: 'At least 8 characters.' }),
  ]);
}
