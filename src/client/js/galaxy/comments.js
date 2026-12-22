import { api } from '../api.js';
import { avatar } from '../avatar.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { REACTION, REACTIONS } from '../../../shared/reactions.js';
import { confirmButton, icon, menuButton, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const MAX_COMMENT = 4000;

/** Words of a comment, with the @names of the crew marked. */
function withMentions(body, crew) {
  const names = crew.map((member) => member.name).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length) return [body];
  const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`@(?:${escaped.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
  const parts = [];
  let at = 0;
  for (const match of body.matchAll(pattern)) {
    if (match.index > 0 && /[\p{L}\p{N}_]/u.test(body[match.index - 1])) continue;
    parts.push(body.slice(at, match.index), h('span', { class: 'mention' }, match[0]));
    at = match.index + match[0].length;
  }
  parts.push(body.slice(at));
  return parts;
}

/**
 * A text box for a comment. Typing @ offers the people of the crew; arrows choose, Enter or Tab takes one,
 * Escape closes the list.
 */
function commentBox(crew, { label, placeholder, value = '' }) {
  const id = `mentions-${Math.random().toString(36).slice(2, 8)}`;
  const options = h('ul', { class: 'mention-list', role: 'listbox', id, hidden: true, 'aria-label': tr`People in the crew` });
  // A text box cannot say it is expanded, as a combobox can, and a textarea cannot be a combobox. The chosen person
  // is announced through aria-activedescendant.
  const box = h('textarea', {
    class: 'comment-text', rows: 3, maxlength: MAX_COMMENT, placeholder, 'aria-label': label, 'aria-autocomplete': 'list', 'aria-controls': id,
  });
  box.value = value;
  let found = [];
  let chosen = 0;

  const typed = () => /(^|[^\p{L}\p{N}_])@([\p{L}\p{N}_.' -]{0,30})$/u.exec(box.value.slice(0, box.selectionStart));
  function close() {
    found = [];
    options.hidden = true;
    box.removeAttribute('aria-activedescendant');
  }
  function draw() {
    options.replaceChildren(...found.map((member, n) => h('li', {
      id: `${id}-${n}`, role: 'option', 'aria-selected': String(n === chosen), onmousedown: (event) => { event.preventDefault(); take(member); },
    }, avatar(member, { isCalm: true }), member.name)));
    options.hidden = !found.length;
    if (found.length) box.setAttribute('aria-activedescendant', `${id}-${chosen}`);
  }
  function take(member) {
    const match = typed();
    if (!match) return close();
    const start = box.selectionStart - match[2].length;
    box.setRangeText(`${member.name} `, start, box.selectionStart, 'end');
    close();
    box.focus();
  }
  box.addEventListener('input', () => {
    const match = typed();
    if (!match) return close();
    const start = match[2].toLowerCase();
    found = crew().filter((member) => !member.isYou && member.name.toLowerCase().startsWith(start.trimStart())).slice(0, 6);
    chosen = 0;
    draw();
  });
  box.addEventListener('keydown', (event) => {
    if (!found.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      chosen = (chosen + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
      draw();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      take(found[chosen]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  box.addEventListener('blur', () => setTimeout(close, 150));
  return { box, dom: h('div', { class: 'comment-box' }, box, options) };
}

/**
 * The comments of a star, next to the note. `about()` gives the selected text and the heading above it, for a
 * new thread; `show(thread)` shows what a thread is about in the note. Viewers read, editors write.
 */
export function commentsPanel(space, id, { about, show, onCount }) {
  const dom = h('aside', { class: 'star-panel comments-panel', 'aria-labelledby': `comments-title-${id}`, hidden: true });
  let threads = [];
  let crew = [];
  let asked = 0;
  let isResolvedOpen = false;
  let replyingTo = null;
  let editing = null;
  let draft = { quote: null, heading: null };
  // The open Answer and Change forms. They are kept over redraws, with what is typed in them, because a redraw
  // comes whenever somebody else comments.
  const forms = new Map();
  const kept = (key, make) => {
    if (!forms.has(key)) forms.set(key, make());
    return forms.get(key);
  };

  async function send(work, after) {
    try {
      await work();
      after?.();
      await load();
      return true;
    } catch (error) {
      toast(error.message);
      return false;
    }
  }

  function writer(row) {
    const author = { name: tr`Former member`, ...row.author, color: row.author?.color ?? 'var(--ink-3)' };
    return h('div', { class: 'comment-who' },
      avatar(author, { isCalm: true }),
      h('strong', {}, author.name),
      author.isFromBackup && h('span', { class: 'quiet' }, tr`from a backup`),
      h('span', { class: 'quiet' }, `${moment(row.createdAt)}${row.editedAt ? tr`, changed` : ''}`));
  }

  const editForm = (row) => kept(`edit-${row.id}`, () => {
    const { box, dom: field } = commentBox(() => crew, { label: tr`Change the comment`, value: row.body });
    const done = () => { editing = null; draw(); };
    queueMicrotask(() => box.focus());
    return h('form', {
      class: 'comment-form',
      onsubmit: (event) => {
        event.preventDefault();
        send(() => api.put(`${space.path}/comments/${row.id}`, { body: box.value }), () => { editing = null; });
      },
      onkeydown: (event) => { if (event.key === 'Escape') { event.preventDefault(); done(); } },
    }, field, h('div', { class: 'form-actions' },
      h('button', { class: 'button' }, tr`Save`),
      h('button', { type: 'button', class: 'button text', onclick: done }, tr`Cancel`)));
  });

  /** Who gave a reaction, "you" first: "you, Sam and Denis". */
  const whoGave = ({ isYours, others }) => {
    const names = [...(isYours ? [tr`you`] : []), ...others];
    return names.length > 1 ? tr`${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  };
  const toggle = (row, key, isYours) => send(() => (isYours ? api.del : api.put)(`${space.path}/comments/${row.id}/reactions/${key}`));

  /** The reactions a comment has, each a button that gives or takes back yours. For a viewer they only show. */
  function reactions(row) {
    if (!row.reactions?.length) return null;
    return h('div', { class: 'reactions' }, row.reactions.map((given) => {
      const { emoji, name } = REACTION[given.key] ?? { emoji: '?', name: given.key };
      const about = tr`${name}, given by ${whoGave(given)}`;
      const content = [h('span', { class: 'reaction-emoji', 'aria-hidden': 'true' }, emoji), h('span', {}, given.count)];
      return space.mayEdit
        ? h('button', { type: 'button', class: 'reaction', 'aria-pressed': String(given.isYours), title: about, 'aria-label': `${about}. ${given.isYours ? tr`Take yours back` : tr`Give it too`}`, onclick: () => toggle(row, given.key, given.isYours) }, content)
        : h('span', { class: 'reaction', title: about, role: 'img', 'aria-label': about }, content);
    }));
  }

  /** Gives a reaction, or takes one back that is yours, from a menu of the set. */
  const reactionMenu = (row) => menuButton({ class: 'button text square reaction-add', 'aria-label': tr`React`, title: tr`React` }, icon('smile', 16),
    () => REACTIONS.map(({ key, emoji, name }) => {
      const isYours = row.reactions?.some((given) => given.key === key && given.isYours) ?? false;
      return [h('span', {}, h('span', { class: 'menu-emoji', 'aria-hidden': 'true' }, emoji), name), () => toggle(row, key, isYours),
        { role: 'menuitemcheckbox', 'aria-checked': String(isYours) }];
    }));

  function comment(row) {
    const isOwner = space.galaxy.role === 'owner';
    const actions = [
      space.mayEdit && reactionMenu(row),
      row.isYours && space.mayEdit && h('button', { type: 'button', class: 'button text', onclick: () => { editing = row.id; draw(); } }, tr`Change`),
      ((row.isYours && space.mayEdit) || isOwner) && confirmButton(tr`Delete`, row.replies?.length ? tr`With its answers?` : tr`Delete it?`, async () => {
        await api.del(`${space.path}/comments/${row.id}`);
        await load();
      }),
    ].filter(Boolean);
    return h('div', { class: 'comment', id: `comment-${row.id}` },
      writer(row),
      editing === row.id ? editForm(row) : h('p', { class: 'comment-body' }, withMentions(row.body, crew)),
      editing !== row.id && reactions(row),
      editing !== row.id && actions.length > 0 && h('div', { class: 'comment-actions' }, actions));
  }

  function aboutLine(thread) {
    if (!thread.quote && !thread.heading) return null;
    const label = thread.quote ? `“${thread.quote.length > 140 ? `${thread.quote.slice(0, 139)}…` : thread.quote}”` : tr`Under “${thread.heading}”`;
    return h('button', { type: 'button', class: 'thread-about', title: tr`Show it in the note`, onclick: () => {
      if (!show(thread)) toast(tr`The text this is about is not in the star any more.`);
    } }, label);
  }

  const replyForm = (thread) => kept(`reply-${thread.id}`, () => {
    const { box, dom: field } = commentBox(() => crew, { label: tr`Answer`, placeholder: tr`Answer. Type @ to name somebody.` });
    queueMicrotask(() => box.focus());
    const done = () => { replyingTo = null; draw(); };
    return h('form', {
      class: 'comment-form',
      onsubmit: (event) => {
        event.preventDefault();
        send(() => api.post(`${space.path}/stars/${id}/comments`, { body: box.value, parentId: thread.id }), () => { replyingTo = null; });
      },
      onkeydown: (event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); done(); } },
    }, field, h('div', { class: 'form-actions' },
      h('button', { class: 'button' }, tr`Answer`),
      h('button', { type: 'button', class: 'button text', onclick: done }, tr`Cancel`)));
  });

  function threadView(thread) {
    return h('article', { class: thread.resolvedAt ? 'thread resolved' : 'thread', 'data-thread': thread.id },
      aboutLine(thread),
      comment(thread),
      thread.replies.length > 0 && h('div', { class: 'replies' }, thread.replies.map(comment)),
      thread.resolvedAt && h('p', { class: 'quiet thread-state' }, tr`Resolved by ${thread.resolvedBy ?? tr`a former member`}, ${moment(thread.resolvedAt)}`),
      replyingTo === thread.id ? replyForm(thread) : space.mayEdit && h('div', { class: 'comment-actions' },
        !thread.resolvedAt && h('button', { type: 'button', class: 'button text', onclick: () => { replyingTo = thread.id; draw(); } }, tr`Answer`),
        h('button', {
          type: 'button', class: 'button text',
          onclick: () => send(() => api.post(`${space.path}/comments/${thread.id}/${thread.resolvedAt ? 'reopen' : 'resolve'}`)),
        }, thread.resolvedAt ? tr`Open again` : tr`Resolve`)));
  }

  function newThread() {
    const { box, dom: field } = commentBox(() => crew, { label: tr`New comment`, placeholder: tr`Comment. Select text in the note first to comment on it. Type @ to name somebody.` });
    const aboutChip = h('p', { class: 'comment-about', hidden: true });
    const drawAbout = () => {
      const text = draft.quote ? tr`About “${draft.quote.length > 80 ? `${draft.quote.slice(0, 79)}…` : draft.quote}”` : draft.heading && tr`Under “${draft.heading}”`;
      aboutChip.hidden = !text;
      aboutChip.replaceChildren(...[h('span', {}, text || ''), text && h('button', {
        type: 'button', class: 'button text square', 'aria-label': tr`About the whole star instead`, title: tr`About the whole star instead`,
        onclick: () => { draft = { quote: null, heading: null }; drawAbout(); box.focus(); },
      }, icon('close', 16))].filter(Boolean));
    };
    // What is selected when you start to write is what the comment is about.
    box.addEventListener('focus', () => {
      if (box.value) return;
      draft = about();
      drawAbout();
    });
    return h('form', {
      class: 'comment-form new-thread',
      onsubmit: (event) => {
        event.preventDefault();
        send(() => api.post(`${space.path}/stars/${id}/comments`, { body: box.value, quote: draft.quote, heading: draft.heading }), () => {
          box.value = '';
          draft = { quote: null, heading: null };
          drawAbout();
        });
      },
    }, aboutChip, field, h('div', { class: 'form-actions' }, h('button', { class: 'button' }, tr`Comment`)));
  }

  const form = space.mayEdit ? newThread() : null;
  const list = h('div', { class: 'threads' });

  function draw() {
    const open = threads.filter((thread) => !thread.resolvedAt);
    const resolved = threads.filter((thread) => thread.resolvedAt);
    for (const key of forms.keys()) if (key !== `edit-${editing}` && key !== `reply-${replyingTo}`) forms.delete(key);
    // Redrawing keeps what was focused: in a form that stays, with the cursor where it was, and otherwise by its place
    // among the buttons of its comment.
    const active = document.activeElement;
    const typing = [...forms.values()].some((one) => one.contains(active)) ? { active, start: active.selectionStart, end: active.selectionEnd } : null;
    const focused = !typing && list.contains(active) && active.closest('[data-thread]');
    const focusedLabel = focused && active.textContent;
    list.replaceChildren(...[
      ...open.length ? open.map(threadView) : [h('p', { class: 'quiet' }, space.mayEdit ? tr`No open comments. Write one above.` : tr`No open comments.`)],
      resolved.length > 0 && h('details', { class: 'resolved-threads', open: isResolvedOpen, ontoggle: (event) => { isResolvedOpen = event.currentTarget.open; } },
        h('summary', {}, tr`Resolved (${resolved.length})`), resolved.map(threadView)),
    ].filter(Boolean));
    if (typing?.active.isConnected) {
      typing.active.focus();
      if (typing.start != null) typing.active.setSelectionRange(typing.start, typing.end);
    } else if (focused) {
      const again = list.querySelector(`[data-thread="${focused.dataset.thread}"]`);
      ([...again?.querySelectorAll('button') ?? []].find((button) => button.textContent === focusedLabel) ?? again?.querySelector('button'))?.focus();
    }
    onCount(open.length);
  }

  async function load() {
    const thisOne = asked += 1;
    try {
      const [fresh, people] = await Promise.all([api.get(`${space.path}/stars/${id}/comments`), crew.length ? null : api.get(`${space.path}/crew`)]);
      if (thisOne !== asked) return;
      threads = fresh.threads;
      if (people) crew = people.crew;
      draw();
    } catch {
      // The page itself notices when the star or the connection is gone.
    }
  }

  dom.append(h('section', {},
    h('h2', { id: `comments-title-${id}` }, tr`Comments`),
    form,
    list));
  load();

  return {
    dom,
    refresh: load,
    crewChanged() {
      crew = [];
      load();
    },
    /** Scrolls to a thread, after it was opened from the inbox. */
    async reveal(commentId) {
      await load();
      const found = dom.querySelector(`#comment-${commentId}`);
      const thread = found?.closest('.thread');
      if (thread?.classList.contains('resolved')) {
        isResolvedOpen = true;
        draw();
      }
      const target = dom.querySelector(`#comment-${commentId}`);
      if (!target) return toast(tr`This comment is not there any more.`);
      target.classList.add('is-shown');
      target.scrollIntoView({ block: 'center' });
      target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    },
    stop() { asked += 1; },
  };
}
