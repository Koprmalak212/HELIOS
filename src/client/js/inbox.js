import { api } from './api.js';
import { h } from './dom.js';
import { icon } from './ui.js';
import { tr } from '../../shared/i18n.js';

// The bell in the header: how many mentions, replies and reminders are new. It asks the server on every page, when the
// live connection of a galaxy says that something came in, and now and then on a page that stays open: a task is due
// because a day begins, and nobody has to do anything for that.

let unread = 0;

function draw(link) {
  link.setAttribute('aria-label', unread ? tr`Inbox, ${unread} new` : tr`Inbox`);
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

const EVERY = 10 * 60_000;
let askedAt = 0;
const askAgain = () => { if (!document.hidden && Date.now() - askedAt >= EVERY && document.querySelector('.inbox-link')) refreshInbox(); };
setInterval(askAgain, EVERY / 10);
document.addEventListener('visibilitychange', askAgain);

export async function refreshInbox() {
  askedAt = Date.now();
  try {
    ({ unread } = await api.get('/inbox/count'));
  } catch {
    return;
  }
  document.querySelectorAll('.inbox-link').forEach(draw);
}
