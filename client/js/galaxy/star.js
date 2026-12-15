import { changeNumber, numberFor } from '../../../shared/calc.js';
import { nameKey } from '../../../shared/syntax.js';
import { api } from '../api.js';
import { isLocal } from '../device/mark.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { icon, menuButton, toast } from '../ui.js';
import { pageMemory, showMarkdown } from './markdown-view.js';
import { commentsPanel } from './comments.js';
import { starPanel } from './panel.js';
import { pictureAdder, PICTURE_TYPES } from './pictures.js';
import { moveDialog } from './tree-view.js';

const MODES = { edit: 'Edit', split: 'Split', read: 'Read' };
const narrow = matchMedia('(max-width: 52rem)');
const wide = matchMedia('(min-width: 75rem)');

/** One note: its title, the editor, the page it makes, or both. */
export async function starView(space, { params: [param], query }) {
  const id = Number(param);
  const { live } = space;
  // Lit here without a connection, and known to the server by another number since.
  const now = isLocal(id) && await space.movedTo(id);
  if (now) {
    space.app.go(space.starPath(now) + location.search + location.hash, { replace: true });
    return { title: '', content: null };
  }
  const note = live.open(id);
  let loaded;
  let createEditor;
  try {
    [loaded, { createEditor }] = await Promise.all([
      api.get(`${space.path}/stars/${id}`),
      import('./editor.js'),
      // Right after it was made, the tree does not have it yet.
      space.star(id) ? null : space.refresh(),
      // Without a connection the page shows the text as it was last saved.
      Promise.race([note.ready, new Promise((done) => { setTimeout(done, 1500); })]),
    ]);
  } catch (error) {
    live.close(note);
    throw error;
  }

  // A new star opens for writing, whatever was used last.
  const isNew = query.has('new') || query.has('write');
  let mode = localStorage.getItem('helios.mode') ?? 'edit';
  if (isNew && mode === 'read') mode = 'edit';
  let editor = null;
  let isLeft = false;
  const offs = [];
  const star = () => space.star(id);
  const addPictures = pictureAdder(space, note);
  const pictureInput = h('input', {
    type: 'file', accept: PICTURE_TYPES.join(','), multiple: true, hidden: true,
    onchange: () => {
      const files = [...pictureInput.files];
      pictureInput.value = '';
      addPictures(files, editor && shownMode() !== 'read' ? editor.view.state.selection.main.head : undefined);
    },
  });
  const text = () => (note.isSynced ? note.text.toString() : loaded.star.body);

  /* The page the text makes */

  const page = h('article', { class: 'note', 'aria-label': 'Note' });
  const reading = h('div', { class: 'reading', tabindex: 0 }, page);
  const work = h('div', { class: 'work' });
  const format = h('div', { class: 'star-format' });
  let pageTimer = null;
  const memory = pageMemory();

  /** Ticks the task on that line of the text. */
  function toggle(line) {
    const lines = note.text.toString().split('\n');
    const mark = /^([\s>]*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(lines[line]);
    if (!mark) return drawPage();
    const at = lines.slice(0, line).join('\n').length + (line ? 1 : 0) + mark[1].length;
    note.doc.transact(() => {
      note.text.delete(at, 1);
      note.text.insert(at, mark[2] === ' ' ? 'x' : ' ');
    });
  }
  /**
   * Writes the number of a slider in the text: in "a = 2" on that line, or on a line of its own above it for a letter
   * that had no number yet. Tells whether it did.
   */
  function setNumber({ line, name, value, isNew }) {
    const lines = note.text.toString().split('\n');
    if (lines[line] === undefined) return false;
    const start = lines.slice(0, line).join('\n').length + (line ? 1 : 0);
    const [quote] = /^[\s>]*/.exec(lines[line]);
    // A line above an item of a list would not be in it.
    if (isNew && /^(?:[-*+]|\d+[.)])\s/.test(lines[line].slice(quote.length))) return false;
    const change = isNew ? { from: 0, to: 0, insert: `${quote}${name} = ${numberFor(value)}\n` } : changeNumber(lines[line], name, value);
    if (!change) return false;
    note.doc.transact(() => {
      note.text.delete(start + change.from, change.to - change.from);
      note.text.insert(start + change.from, change.insert);
    });
    return true;
  }
  function drawPage() {
    clearTimeout(pageTimer);
    pageTimer = null;
    if (!star()) return;
    const controls = 'input, summary, button, [tabindex]';
    const hadFocus = page.contains(document.activeElement) && [...page.querySelectorAll(controls)].indexOf(document.activeElement);
    memory.begin();
    page.replaceChildren(...showMarkdown(space, star(), text(), { toggle: space.mayEdit && note.isSynced && toggle, setNumber: space.mayEdit && note.isSynced && setNumber, memory, own: { id, text: text() } }));
    if (!page.childNodes.length) page.append(h('p', { class: 'quiet' }, space.mayEdit ? 'There is no text in this star yet.' : 'Nobody has written in this star yet.'));
    if (typeof hadFocus === 'number' && hadFocus >= 0) page.querySelectorAll(controls)[hadFocus]?.focus({ preventScroll: true });
  }
  const drawPageSoon = () => { if (shownMode() !== 'edit') pageTimer ??= setTimeout(drawPage, 100); };

  /* Editing, reading or both */

  const shownMode = () => {
    if (!space.mayEdit || !note.isSynced) return 'read';
    return mode === 'split' && narrow.matches ? 'edit' : mode;
  };
  const modes = h('div', { class: 'modes', role: 'group', 'aria-label': 'View' }, Object.entries(MODES).map(([name, label]) => h('button', {
    type: 'button', 'data-mode': name, onclick: () => setMode(name),
  }, label)));

  function setMode(name) {
    const wasWriting = editor?.view.hasFocus;
    mode = name;
    localStorage.setItem('helios.mode', name);
    drawMode();
    if (name !== 'read') editor.view.focus();
    else if (wasWriting) reading.focus({ preventScroll: true });
  }
  function drawMode() {
    const shown = shownMode();
    if (shown !== 'read' && !editor) editor = createEditor({ space, star, note, label: 'Text of the star', open, addPictures, choosePictures: () => pictureInput.click(), isAlone: () => shownMode() === 'edit', setNumber });
    if (work.dataset.mode !== shown) {
      work.dataset.mode = shown;
      work.replaceChildren(...[shown !== 'read' && editor.dom, shown !== 'edit' && reading].filter(Boolean));
      format.replaceChildren(...(shown === 'read' ? [] : [editor.bar]));
      if (shown !== 'edit') drawPage();
      editor?.view.requestMeasure();
      editor?.redrawBlocks();
    }
    modes.hidden = !space.mayEdit || !note.isSynced;
    for (const button of modes.children) button.setAttribute('aria-pressed', String(button.dataset.mode === shown));
  }

  /** Follows a [[link]] from the editor. */
  function open({ target, heading }) {
    const found = target ? space.names.resolve(target, star().sectorId) : id;
    const hash = heading ? `#${encodeURIComponent(heading)}` : '';
    if (found === id) {
      if (heading) editor.goTo(heading);
    } else if (found) space.app.go(space.starPath(found) + hash);
    else space.follow(target, id);
  }

  /* Links and tags */

  const panel = starPanel(space, id, loaded, text);
  const panelButton = h('button', { type: 'button', class: 'button text square', 'aria-label': 'Links and tags', title: 'Links and tags', onclick: () => setPanel(panel.dom.hidden) }, icon('link'));
  function showPanel(isOpen) {
    panel.dom.hidden = !isOpen;
    panelButton.setAttribute('aria-expanded', String(isOpen));
  }
  function setPanel(isOpen) {
    // The comments make way. Not through showComments, which would put back the panel as it was before.
    if (isOpen) {
      comments.dom.hidden = true;
      commentsButton.setAttribute('aria-expanded', 'false');
    }
    showPanel(isOpen);
    // On a small screen it covers the note, so it only opens when asked for.
    if (wide.matches) localStorage.setItem('helios.panel', isOpen ? 'open' : 'closed');
  }
  const showUsualPanel = () => { if (comments.dom.hidden) showPanel(wide.matches && localStorage.getItem('helios.panel') !== 'closed'); };

  /* Comments: on a heading or a piece of text. They take the place of the links panel. */

  const headingAbove = (lines, line) => {
    for (let n = line; n >= 0; n -= 1) {
      const match = /^#{1,6}\s+(.*?)\s*#*$/.exec(lines[n]);
      if (match) return match[1];
    }
    return null;
  };
  /** The selected text, and the heading above it. */
  function about() {
    if (editor && shownMode() !== 'read') {
      const { from, to } = editor.view.state.selection.main;
      const doc = editor.view.state.doc;
      const quote = doc.sliceString(from, to).trim().slice(0, 300) || null;
      return { quote, heading: headingAbove(doc.toString().split('\n'), doc.lineAt(from).number - 1) };
    }
    return pageAbout ?? { quote: null, heading: null };
  }
  // On the page, a selection is gone once the comment box has the focus, so the last one is kept.
  let pageAbout = null;
  function onSelection() {
    const selection = getSelection();
    if (!selection.rangeCount || !page.contains(selection.anchorNode)) return;
    const quote = selection.toString().trim().slice(0, 300) || null;
    const headings = [...page.querySelectorAll('h1, h2, h3, h4, h5, h6')]
      .filter((one) => one.compareDocumentPosition(selection.anchorNode) & Node.DOCUMENT_POSITION_FOLLOWING);
    pageAbout = { quote, heading: headings.at(-1)?.textContent ?? null };
  }
  document.addEventListener('selectionchange', onSelection);
  /** Shows in the note what a thread is about. False when that text is gone. */
  function showAbout({ quote, heading }) {
    const body = text();
    const at = quote ? body.indexOf(quote) : -1;
    if (editor && shownMode() !== 'read') {
      if (at >= 0) {
        editor.view.dispatch({ selection: { anchor: at, head: at + quote.length }, scrollIntoView: true });
        editor.view.focus();
        return true;
      }
      if (heading && nameKey(heading) && body.split('\n').some((line) => nameKey(line.replace(/^#{1,6}\s+/, '')) === nameKey(heading))) {
        editor.goTo(heading);
        editor.view.focus();
        return !quote;
      }
      return false;
    }
    const target = (at >= 0 && [...page.querySelectorAll('p, li, td, th, blockquote, h1, h2, h3, h4, h5, h6')].findLast((one) => one.textContent.includes(quote.slice(0, 60))))
      || (heading && page.querySelector(`[data-heading="${CSS.escape(nameKey(heading))}"]`));
    if (!target) return false;
    target.scrollIntoView({ block: 'center' });
    target.classList.add('is-shown');
    setTimeout(() => target.classList.remove('is-shown'), 2000);
    return at >= 0 || !quote;
  }
  const commentCount = h('span', { class: 'comment-count', 'aria-hidden': 'true' });
  const commentsButton = h('button', {
    type: 'button', class: 'button text square comments-button', 'aria-label': 'Comments', title: 'Comments', 'aria-expanded': 'false',
    onclick: () => showComments(comments.dom.hidden),
  }, icon('comment'), commentCount);
  const comments = commentsPanel(space, id, {
    about,
    show: showAbout,
    onCount(count) {
      commentCount.textContent = count ? String(count) : '';
      commentsButton.setAttribute('aria-label', count ? `Comments, ${count} open` : 'Comments');
      commentsButton.title = commentsButton.getAttribute('aria-label');
    },
  });
  function showComments(isOpen) {
    comments.dom.hidden = !isOpen;
    commentsButton.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) showPanel(false);
    else showUsualPanel();
  }
  showUsualPanel();

  /* Title and state */

  const title = h('input', {
    class: 'star-title',
    value: star().title,
    maxlength: 120,
    'aria-label': 'Title',
    readonly: !space.mayEdit,
    autocomplete: 'off',
    onkeydown: (event) => {
      if (event.key === 'Escape') title.value = star().title;
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      if (editor && shownMode() !== 'read') editor.view.focus();
      else title.blur();
    },
    onblur: async () => {
      const value = title.value.trim();
      if (!value) title.value = star()?.title ?? '';
      if (!star() || !value || value === star().title) return;
      if (!await space.changeStar(star(), { title: value })) title.focus();
    },
  });
  const place = h('span', {});
  const changed = h('a', { class: 'last-change', href: `${space.starPath(id)}/history`, title: 'See the history' });
  const state = h('span', { class: 'save-state' });

  function drawPlace() {
    const { path } = star();
    place.replaceChildren(space.mayEdit
      ? h('button', { type: 'button', class: 'place', title: 'Move to another sector', onclick: () => moveDialog(space, star(), false) }, icon('sector', 16), path.join(' / ') || 'No sector')
      : h('span', { class: 'place' }, icon('sector', 16), path.join(' / ') || 'No sector'));
  }
  function drawState() {
    const at = note.savedAt ?? loaded.star.updatedAt;
    const by = note.savedBy ?? loaded.star.updatedBy;
    changed.textContent = `Last change ${moment(at)}${by ? ` by ${by === space.app.user.displayName ? 'you' : by}` : ''}`;
    if (!live.isOnline) {
      state.textContent = live.hasUnsent() ? 'Offline. Keep this tab open, your changes are saved when you are back.'
        : note.isAhead ? 'Offline. Kept on this device.' : 'Offline';
    }
    else if (!space.mayEdit) state.textContent = 'Read only';
    else state.textContent = live.isSaved(note) ? 'Saved' : 'Saving…';
    state.classList.toggle('warning', !live.isOnline);
  }

  const content = h('div', { class: 'star-page' },
    h('header', { class: 'star-head' },
      h('p', { class: 'star-facts' }, place, changed, state),
      h('div', { class: 'star-tools' },
        modes,
        h('div', { class: 'star-buttons' }, commentsButton, panelButton, h('a', { class: 'button text square', href: `${space.base}?orbit=${id}`, 'aria-label': 'See its orbit on the Star Map', title: 'See its orbit' }, icon('orbit')), menuButton({ class: 'button text square', 'aria-label': 'More for this star', title: 'More' }, icon('more'), () => [
          ['History', () => space.app.go(`${space.starPath(id)}/history`)],
          ['Find a path from here…', () => space.app.go(`${space.base}?from=${id}`)],
          space.isPinned(id) ? ['Unpin from the sidebar', () => space.unpin(id)] : ['Pin to the sidebar', () => space.pin(id)],
          space.isOwner && ['Share a read-only link', () => space.share({ star: id }, star().title)],
          ...space.mayEdit ? [
            note.isSynced && ['Add a picture…', () => pictureInput.click()],
            ['Keep a version now', () => space.keepVersion(id)],
            ['Rename', () => { title.focus(); title.select(); }],
            ['Move…', () => moveDialog(space, star(), false)],
            ['Delete…', () => space.deleteStar(star()), { class: 'danger' }],
          ] : [],
        ])))),
    h('div', { class: 'star-body' }, h('div', { class: 'star-main' }, format, h('h1', {}, title), work), panel.dom, comments.dom, pictureInput));

  content.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'e' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || modes.hidden) return;
    event.preventDefault();
    setMode(shownMode() === 'read' ? 'edit' : 'read');
  });

  /** For [[Star#Heading]]. */
  function goToHeading() {
    let name;
    try {
      name = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }
    if (!name) return;
    if (shownMode() !== 'read') editor.goTo(name);
    if (shownMode() !== 'edit') page.querySelector(`[data-heading="${CSS.escape(nameKey(name))}"]`)?.scrollIntoView();
  }

  /** For a task that was opened from the list of tasks. */
  function goToLine(line) {
    if (shownMode() !== 'read') editor.goToLine(line);
    if (shownMode() === 'edit') return;
    const box = page.querySelector(`[data-line="${line}"]`);
    box?.scrollIntoView({ block: 'center' });
    box?.focus({ preventScroll: true });
  }

  /** The server gave this star its number. The page goes on at its new address, where you were. */
  function carryOn(to) {
    const { main } = editor?.view.state.selection ?? {};
    space.carried = { star: to, title: document.activeElement === title ? title.value : null, selection: editor?.view.hasFocus ? { anchor: main.anchor, head: main.head } : null };
    space.app.go(space.starPath(to), { replace: true });
  }

  function drawAll() {
    drawPlace();
    drawState();
    drawMode();
    drawPage();
  }
  // Without a connection nobody tells when the links and tags are read again, but this device can do it.
  let linksTimer = null;
  const onText = () => {
    drawPageSoon();
    clearTimeout(linksTimer);
    if (!live.isOnline && note.isKept) linksTimer = setTimeout(panel.refresh, 1500);
  };
  note.text.observe(onText);
  note.ready.then(() => { if (!isLeft) drawAll(); });
  narrow.addEventListener('change', drawMode);
  wide.addEventListener('change', showUsualPanel);
  addEventListener('hashchange', goToHeading);
  const clock = setInterval(drawState, 30_000);
  offs.push(
    live.on('state', (about) => { if (!about || about === note) drawState(); }),
    live.on('links', panel.refresh),
    space.texts.on('change', drawPageSoon),
    live.on('comments', ({ star: about }) => { if (about === id) comments.refresh(); }),
    space.on('crew', comments.crewChanged),
    live.on('refused', ({ star: refused, reason }) => {
      if (refused !== id) return;
      if (!note.isKept) toast(reason === 'full' ? 'This star is full, so your last change was not kept. Split it into several stars.' : 'You can only read this galaxy, so your last change was not kept.');
      space.app.reload();
    }),
    // It is another star than the one this device had under this number.
    live.on('gone', ({ star: gone }) => { if (gone === id && note.rev && star()) space.refresh().then(() => { if (star()) space.app.reload(); }, () => {}); }),
    space.on('tree', () => {
      if (!star()) {
        const to = space.hasMovedTo(id);
        if (to) return carryOn(to);
        // What was typed without a connection never reached the server, so it is not in Wreckage either.
        if (note.isAhead && note.isKept) toast(`“${loaded.star.title}” was moved to Wreckage while you were offline. What you typed since then is kept on this device: you find it under Your galaxies.`);
        else toast(note.isAhead
          ? `“${loaded.star.title}” was moved to Wreckage while you were offline. What you typed since then could not be kept.`
          : `“${loaded.star.title}” was moved to Wreckage.`);
        return space.app.go(space.base, { replace: true });
      }
      loaded.star.title = star().title;
      if (document.activeElement !== title) title.value = star().title;
      document.title = `${star().title} · HELIOS`;
      drawPlace();
      // Links can lead somewhere else now.
      panel.refresh();
      editor?.redrawLinks();
      if (shownMode() !== 'edit') drawPage();
    }),
  );
  drawAll();

  return {
    title: star().title,
    content,
    shown() {
      if (isNew) history.replaceState(null, '', location.pathname);
      const { carried } = space;
      space.carried = null;
      if (carried?.star === id) {
        if (carried.title !== null) {
          title.value = carried.title;
          title.focus();
        } else if (carried.selection && shownMode() !== 'read') {
          editor.view.dispatch({ selection: carried.selection, scrollIntoView: true });
          editor.view.focus();
        }
      } else if (query.has('new')) {
        title.focus();
        title.select();
      } else if (isNew) editor?.view.focus();
      else if (/^\d{1,7}$/.test(query.get('line') ?? '')) goToLine(Number(query.get('line')));
      else goToHeading();
      // Opened from the inbox.
      if (Number(query.get('comment')) > 0) {
        showComments(true);
        comments.reveal(Number(query.get('comment')));
      }
    },
    leave() {
      isLeft = true;
      // Saves a title that is still being typed.
      if (document.activeElement === title) title.blur();
      clearTimeout(pageTimer);
      clearTimeout(linksTimer);
      clearInterval(clock);
      note.text.unobserve(onText);
      narrow.removeEventListener('change', drawMode);
      wide.removeEventListener('change', showUsualPanel);
      panel.stop();
      comments.stop();
      document.removeEventListener('selectionchange', onSelection);
      removeEventListener('hashchange', goToHeading);
      offs.forEach((off) => off());
      editor?.destroy();
      live.close(note);
    },
  };
}
