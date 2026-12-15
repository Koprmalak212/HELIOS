import { api } from '../api.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { refreshInbox } from '../inbox.js';
import { empty, toast } from '../ui.js';

const WHAT = { mention: 'mentioned you', reply: 'answered your comment' };

/** Mentions and replies from every galaxy you are in. HELIOS sends no email, so this is where they arrive. */
export async function inboxView() {
  const { notifications } = await api.get('/inbox');
  const list = h('ul', { class: 'inbox' });
  const allRead = h('button', { type: 'button', class: 'button', hidden: !notifications.some((one) => !one.read), onclick: async () => {
    try {
      await api.post('/inbox/read', { all: true });
      for (const one of notifications) one.read = true;
      draw();
      refreshInbox();
      list.closest('.narrow').querySelector('h1').focus();
    } catch (error) {
      toast(error.message);
    }
  } }, 'Mark all as read');

  const markRead = (one) => {
    if (one.read) return;
    one.read = true;
    api.post('/inbox/read', { ids: [one.id] }).then(refreshInbox, () => {});
  };

  function item(one) {
    const where = one.star ? `in “${one.star.title}”, ${one.galaxy.name}` : `in a star of ${one.galaxy.name} that was deleted`;
    const heading = h('span', { class: 'inbox-head' }, h('strong', {}, one.actor ?? 'Former member'), ` ${WHAT[one.kind]} ${where}`);
    const body = [heading, h('span', { class: 'inbox-excerpt' }, one.excerpt), h('span', { class: 'quiet' }, moment(one.createdAt))];
    return h('li', { class: one.read ? 'inbox-item' : 'inbox-item unread' },
      one.star
        ? h('a', { href: `/g/${one.galaxy.id}/star/${one.star.id}?comment=${one.comment}`, onclick: () => markRead(one) }, body)
        : h('div', {}, body),
      !one.read && h('span', { class: 'visually-hidden' }, 'New'));
  }

  function draw() {
    list.replaceChildren(...notifications.map(item));
    allRead.hidden = !notifications.some((one) => !one.read);
  }
  draw();

  return {
    title: 'Inbox',
    content: h('div', { class: 'column inbox-page' },
      h('div', { class: 'page-head' }, h('h1', { tabindex: -1 }, 'Inbox'), allRead),
      notifications.length
        ? list
        : h('section', { class: 'card' }, empty('Nothing here yet', 'When somebody names you with @ in a comment, or answers a comment of yours, it shows up here. HELIOS sends no email.'))),
  };
}
