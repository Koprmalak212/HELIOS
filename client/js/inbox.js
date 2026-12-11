import { api } from './api.js';
import { h } from './dom.js';
import { icon } from './ui.js';

// The bell in the header: how many mentions and replies are new. It asks the server on every page,
// and when the live connection of a galaxy says that something came in.

let unread = 0;

function draw(link) {
  link.setAttribute('aria-label', unread ? `Inbox, ${unread} new` : 'Inbox');
  link.title = link.getAttribute('aria-label');
  const count = link.querySelector('.inbox-count');
  count.textContent = unread > 99 ? '99+' : String(unread);
  count.hidden = !unread;
}

export function inboxLink() {
  const link = h('a', { class: 'button text square inbox-link', href: '/inbox' }, icon('bell', 20), h('span', { class: 'inbox-count', 'aria-hidden': 'true' }));
  draw(link);
  return link;
}

export async function refreshInbox() {
  try {
    ({ unread } = await api.get('/inbox/count'));
  } catch {
    return;
  }
  document.querySelectorAll('.inbox-link').forEach(draw);
}
