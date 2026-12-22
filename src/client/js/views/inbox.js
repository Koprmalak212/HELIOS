import { api } from '../api.js';
import { h } from '../dom.js';
import { plainWords } from '../../../shared/markdown.js';
import { dueChip, dueWords } from '../due.js';
import { moment } from '../format.js';
import { refreshInbox } from '../inbox.js';
import { empty, toast, uniqueId } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const WHAT = { mention: tr`mentioned you`, reply: tr`answered your comment` };

/** Reminders of tasks, and mentions and replies, from every galaxy you are in. HELIOS sends no email, so this is where they arrive. */
export async function inboxView() {
  const { today, reminders, notifications } = await api.get('/inbox');
  const list = h('ul', { class: 'inbox' });
  const tasks = h('ul', { class: 'inbox' });
  const isNew = () => [...notifications, ...reminders].some((one) => !one.read);
  const allRead = h('button', { type: 'button', class: 'button', hidden: !isNew(), onclick: async () => {
    try {
      await api.post('/inbox/read', { all: true });
      for (const one of [...notifications, ...reminders]) one.read = true;
      draw();
      refreshInbox();
      document.querySelector('.inbox-page h1').focus();
    } catch (error) {
      toast(error.message);
    }
  } }, tr`Mark all as read`);

  const markRead = (one) => {
    if (one.read) return;
    one.read = true;
    api.post('/inbox/read', { ids: [one.id] }).then(refreshInbox, () => {});
  };

  function item(one) {
    const where = one.star ? tr`in “${one.star.title}”, ${one.galaxy.name}` : tr`in a star of ${one.galaxy.name} that was deleted`;
    const heading = h('span', { class: 'inbox-head' }, h('strong', {}, one.actor ?? tr`Former member`), ` ${WHAT[one.kind]} ${where}`);
    const body = [heading, h('span', { class: 'inbox-excerpt' }, one.excerpt), h('span', { class: 'quiet' }, moment(one.createdAt))];
    return h('li', { class: one.read ? 'inbox-item' : 'inbox-item unread' },
      one.star
        ? h('a', { href: `/g/${one.galaxy.id}/star/${one.star.id}?comment=${one.comment}`, onclick: () => markRead(one) }, body)
        : h('div', {}, body),
      !one.read && h('span', { class: 'visually-hidden' }, tr`New`));
  }

  const readTask = (one) => {
    if (one.read) return;
    one.read = true;
    api.post('/inbox/read', { reminders: [{ star: one.star.id, words: one.words, due: one.due }] }).then(refreshInbox, () => {});
  };

  /** A task that is done here stays in the list until you leave, so that a slip can be undone. */
  async function tick(one, box) {
    box.disabled = true;
    try {
      await api.put(`/galaxies/${one.galaxy.id}/stars/${one.star.id}/tasks`, { line: one.line, text: one.text, isDone: box.checked });
      one.isDone = box.checked;
      one.read = true;
      refreshInbox();
    } catch (error) {
      toast(error.status === 409 ? tr`This task has changed in its star. Open the star to see it.` : error.message);
    }
    draw();
    tasks.children[reminders.indexOf(one)].querySelector('input')?.focus();
  }

  function taskItem(one) {
    const id = uniqueId('reminder');
    const words = plainWords(one.words);
    const chip = dueChip(one.due, today, one.isDone);
    chip.textContent = dueWords(one.due, today);
    return h('li', { class: `inbox-item inbox-task${one.read ? '' : ' unread'}${one.isDone ? ' done' : ''}` },
      h('a', { id, href: `/g/${one.galaxy.id}/star/${one.star.id}?line=${one.line}`, onclick: () => readTask(one) },
        h('strong', { class: 'inbox-excerpt' }, words),
        h('span', { class: 'inbox-due' }, chip, h('span', { class: 'quiet' }, ` · ${one.star.title}, ${one.galaxy.name}`))),
      one.mayEdit && h('input', { type: 'checkbox', checked: Boolean(one.isDone), 'aria-label': tr`Done: ${words}`, onchange: (event) => tick(one, event.target) }),
      !one.read && h('span', { class: 'visually-hidden' }, tr`New`));
  }

  function draw() {
    list.replaceChildren(...notifications.map(item));
    tasks.replaceChildren(...reminders.map(taskItem));
    allRead.hidden = !isNew();
  }
  draw();

  return {
    title: tr`Inbox`,
    content: h('div', { class: 'column inbox-page' },
      h('div', { class: 'page-head' }, h('h1', { tabindex: -1 }, tr`Inbox`), allRead),
      reminders.length > 0 && h('section', { 'aria-labelledby': 'inbox-tasks' }, h('h2', { id: 'inbox-tasks' }, tr`Tasks`), tasks),
      notifications.length > 0 && h('section', { 'aria-labelledby': 'inbox-comments' }, reminders.length > 0 && h('h2', { id: 'inbox-comments' }, tr`Comments`), list),
      !reminders.length && !notifications.length && h('section', { class: 'card' },
        empty(tr`Nothing here yet`, tr`When somebody names you with @ in a comment, or answers a comment of yours, it shows up here. So do tasks you set a reminder for, on their day. HELIOS sends no email.`))),
  };
}
