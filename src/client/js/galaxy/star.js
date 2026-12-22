import { changeNumber, numberFor } from '../../../shared/calc.js';
import { countText, cssClassesOf, headingsOf, nameKey } from '../../../shared/syntax.js';
import { tickEdits } from '../../../shared/tasks.js';
import { api } from '../api.js';
import { isLocal } from '../device/mark.js';
import { h } from '../dom.js';
import { chooseDay } from '../due.js';
import { moment, plural, todayIn } from '../format.js';
import { icon, menuButton, toast } from '../ui.js';
import { pageMemory, showMarkdown } from './markdown-view.js';
import { drawnIn } from './block-mermaid.js';
import { printing } from '../theme.js';
import { commentsPanel } from './comments.js';
import { starPanel } from './panel.js';
import { ACCEPTED } from '../../../shared/picture-files.js';
import { pictureAdder } from './pictures.js';
import { chooseTemplate, saveAsTemplate } from './templates.js';
import { moveDialog } from './tree-view.js';
import { locale, tr } from '../../../shared/i18n.js';

const STARTS = 4; // templates named in an empty star
const MODES = { edit: tr`Edit`, split: tr`Split`, read: tr`Read` };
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
    type: 'file', accept: ACCEPTED, multiple: true, hidden: true,
    onchange: () => {
      const files = [...pictureInput.files];
      pictureInput.value = '';
      addPictures(files, editor && shownMode() !== 'read' ? editor.view.state.selection.main.head : undefined);
    },
  });
  const text = () => (note.isSynced ? note.text.toString() : loaded.star.body);

  /* The page the text makes */

  const page = h('article', { class: 'note markdown-preview-section', 'aria-label': tr`Note` });
  // The other names are those of Obsidian, for themes and snippets.
  const reading = h('div', { class: 'reading markdown-preview-view markdown-rendered', tabindex: 0 }, page);
  const work = h('div', { class: 'work' });
  const format = h('div', { class: 'star-format' });
  const startFrom = h('div', { class: 'start-from', role: 'group', 'aria-label': tr`Start from a template`, hidden: true });
  let pageTimer = null;
  const memory = pageMemory();

  /** Ticks the task on that line of the text. */
  function toggle(line) {
    const body = note.text.toString();
    const today = todayIn(space.app.user?.timezone);
    const edits = [true, false].map((isDone) => tickEdits(body, line, isDone, today)).find((found) => found.length);
    if (!edits) return drawPage();
    note.doc.transact(() => {
      for (const { from, to, insert } of edits.toReversed()) {
        note.text.delete(from, to - from);
        note.text.insert(from, insert);
      }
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
  let classes = [];
  /** "cssclasses: dashboard" at the top of a note names what the snippets of the galaxy have rules for. */
  function drawClasses() {
    reading.classList.remove(...classes);
    classes = space.hasStyles() ? cssClassesOf(text()) : [];
    reading.classList.add(...classes);
  }
  function drawPage() {
    clearTimeout(pageTimer);
    pageTimer = null;
    if (!star()) return;
    drawClasses();
    const controls = 'input, summary, button, [tabindex]';
    const hadFocus = page.contains(document.activeElement) && [...page.querySelectorAll(controls)].indexOf(document.activeElement);
    memory.begin();
    page.replaceChildren(...showMarkdown(space, star(), text(), { toggle: space.mayEdit && note.isSynced && toggle, setNumber: space.mayEdit && note.isSynced && setNumber, memory, own: { id, text: text() } }));
    if (!page.childNodes.length) page.append(h('p', { class: 'quiet' }, space.mayEdit ? tr`There is no text in this star yet.` : tr`Nobody has written in this star yet.`));
    const goesOver = space.plugins.changesPages();
    reading.classList.toggle('plugin-changed', goesOver);
    if (goesOver && page.isConnected) space.plugins.changePage(page, star());
    if (typeof hadFocus === 'number' && hadFocus >= 0) page.querySelectorAll(controls)[hadFocus]?.focus({ preventScroll: true });
  }
  const drawPageSoon = () => { if (shownMode() !== 'edit') pageTimer ??= setTimeout(drawPage, 100); };

  /* On paper, or as a PDF: the page that the text makes, also when only the text is on the screen */

  const printed = h('div', { class: 'printed' });
  // The title is a field, which does not wrap on paper.
  const printedTitle = h('p', { class: 'printed-title', 'aria-hidden': 'true' });
  function beforePrint() {
    printedTitle.textContent = title.value.trim() || star().title;
    if (reading.isConnected && reading.parentNode !== printed) return;
    drawPage();
    printed.replaceChildren(reading);
  }
  const afterPrint = () => printed.replaceChildren();
  addEventListener('beforeprint', beforePrint);
  addEventListener('afterprint', afterPrint);
  async function printStar() {
    printing(true);
    beforePrint();
    // Pictures further down are only loaded when they come near, and diagrams are drawn anew in the colours for paper.
    for (const image of page.querySelectorAll('img[loading="lazy"]')) image.loading = 'eager';
    await Promise.race([
      drawnIn(page).then(() => Promise.all([...page.querySelectorAll('img')].map((image) => image.decode().catch(() => {})))),
      new Promise((done) => { setTimeout(done, 5000); }),
    ]);
    print();
  }

  /* Templates: the names of some in an empty star, and all of them in the / menu and the menu of the star */

  function addTemplate(template) {
    if (!template || !note.isSynced) return;
    const { text: made, cursor } = space.fill(template, title.value.trim() || star().title);
    if (shownMode() === 'read') {
      note.text.insert(note.text.length, `${note.text.length ? '\n\n' : ''}${made}`);
      return;
    }
    const { from, to } = editor.view.state.selection.main;
    editor.view.dispatch({ changes: { from, to, insert: made }, selection: { anchor: from + (cursor ?? made.length) }, scrollIntoView: true, userEvent: 'input.template' });
    editor.view.focus();
  }
  const askTemplate = async () => addTemplate(await chooseTemplate(space));
  async function askDay(set) {
    const chosen = await chooseDay({ today: todayIn(space.app.user?.timezone), withReminder: false });
    if (chosen) set(chosen.due);
    editor?.view.focus();
  }
  function drawStartFrom() {
    const templates = space.templatesNow();
    startFrom.hidden = !space.mayEdit || !note.isSynced || !templates.length || note.text.length > 0;
    if (startFrom.hidden) return;
    startFrom.replaceChildren(h('span', { class: 'quiet' }, tr`Start from`),
      ...templates.slice(0, STARTS).map((template) => h('button', { type: 'button', class: 'button', onclick: () => addTemplate(template) }, template.name)),
      ...(templates.length > STARTS ? [h('button', { type: 'button', class: 'button text', onclick: askTemplate }, tr`More…`)] : []));
  }

  /* Editing, reading or both */

  const shownMode = () => {
    if (!space.mayEdit || !note.isSynced) return 'read';
    return mode === 'split' && narrow.matches ? 'edit' : mode;
  };
  const modes = h('div', { class: 'modes', role: 'group', 'aria-label': tr`View` }, Object.entries(MODES).map(([name, label]) => h('button', {
    type: 'button', 'data-mode': name, onclick: () => setMode(name),
  }, label)));

  function setMode(name) {
    const wasWriting = editor?.view.hasFocus;
    mode = name;
    localStorage.setItem('helios.mode', name);
    drawMode();
    if (name !== 'read') editor.view.focus();
    else if (wasWriting) reading.focus({ preventScroll: true });
    // What was selected in the other view is not selected here.
    drawCount();
  }
  function drawMode() {
    const shown = shownMode();
    if (shown !== 'read' && !editor) editor = createEditor({ space, star, note, label: tr`Text of the star`, open, addPictures, choosePictures: () => pictureInput.click(), isAlone: () => shownMode() === 'edit', setNumber, addTemplate, chooseTemplate: askTemplate, chooseDay: askDay, onSelect: drawCount });
    if (work.dataset.mode !== shown) {
      work.dataset.mode = shown;
      work.replaceChildren(...[shown !== 'read' && editor.dom, shown !== 'edit' && reading].filter(Boolean));
      format.replaceChildren(...(shown === 'read' ? [] : [editor.bar]));
      if (shown !== 'edit') drawPage();
      editor?.view.requestMeasure();
      editor?.redrawBlocks();
    }
    // For the commands of plugins.
    space.editing = shown === 'read' ? null : editor;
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
  const panelButton = h('button', { type: 'button', class: 'button text square', 'aria-label': tr`Outline, links and tags`, title: tr`Outline, links and tags`, onclick: () => setPanel(panel.dom.hidden) }, icon('link'));

  /** Shows a heading of the outline: in the text, on the page, or both. */
  function showHeading({ key, line }) {
    const shown = shownMode();
    if (shown !== 'read') editor.goToTop(line);
    if (shown !== 'edit') {
      // The same heading can be there more than once.
      const nth = headingsOf(text()).filter((one) => one.key === key && one.line < line).length;
      const target = page.querySelectorAll(`[data-heading="${CSS.escape(key)}"]`)[nth];
      target?.scrollIntoView({ block: 'start' });
      if (shown === 'read') {
        target?.setAttribute('tabindex', '-1');
        target?.focus({ preventScroll: true });
      }
    }
    // On a small screen the panel covers the note.
    if (!wide.matches) setPanel(false);
  }
  const drawOutline = () => panel.drawOutline(headingsOf(text()), showHeading);
  function showPanel(isOpen) {
    panel.dom.hidden = !isOpen;
    if (isOpen) panel.back();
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
    if (shownMode() === 'read') drawCount();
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
    type: 'button', class: 'button text square comments-button', 'aria-label': tr`Comments`, title: tr`Comments`, 'aria-expanded': 'false',
    onclick: () => showComments(comments.dom.hidden),
  }, icon('comment'), commentCount);
  const comments = commentsPanel(space, id, {
    about,
    show: showAbout,
    onCount(count) {
      commentCount.textContent = count ? String(count) : '';
      commentsButton.setAttribute('aria-label', count ? tr`Comments, ${count} open` : tr`Comments`);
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
    'aria-label': tr`Title`,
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
  const changed = h('a', { class: 'last-change', href: `${space.starPath(id)}/history`, title: tr`See the history` });
  const state = h('span', { class: 'save-state' });
  const words = h('span', { class: 'star-count' });
  const characters = h('span', { class: 'star-count star-characters' });

  function drawPlace() {
    const { path } = star();
    place.replaceChildren(space.mayEdit
      ? h('button', { type: 'button', class: 'place', title: tr`Move to another sector`, onclick: () => moveDialog(space, star(), false) }, icon('sector', 16), path.join(' / ') || tr`No sector`)
      : h('span', { class: 'place' }, icon('sector', 16), path.join(' / ') || tr`No sector`));
  }
  /* How long it is: the words and characters of the whole star, or of what is selected, as "12 of 1,234 words". */

  let whole = null;
  let countTimer = null;
  function selected() {
    if (editor && shownMode() !== 'read') {
      const { from, to } = editor.view.state.selection.main;
      return from === to ? '' : editor.view.state.sliceDoc(from, to);
    }
    const selection = getSelection();
    return selection.rangeCount && page.contains(selection.anchorNode) ? selection.toString() : '';
  }
  function drawCount() {
    clearTimeout(countTimer);
    countTimer = null;
    if (!whole) drawOutline();
    whole ??= countText(text());
    const part = selected();
    const some = part && countText(part);
    words.textContent = some ? tr`${some.words.toLocaleString(locale())} of ${plural(whole.words, 'word', 'words')}` : plural(whole.words, 'word', 'words');
    characters.textContent = some ? tr`${some.characters.toLocaleString(locale())} of ${plural(whole.characters, 'character', 'characters')}` : plural(whole.characters, 'character', 'characters');
  }
  // A long star is counted again once the typing pauses, not at every letter.
  const countSoon = () => {
    whole = null;
    countTimer ??= setTimeout(drawCount, 300);
  };

  function drawState() {
    const at = note.savedAt ?? loaded.star.updatedAt;
    const by = note.savedBy ?? loaded.star.updatedBy;
    changed.textContent = (!by ? tr`Last change ${moment(at)}` : by === space.app.user.displayName ? tr`Last change ${moment(at)} by you` : tr`Last change ${moment(at)} by ${by}`);
    if (!live.isOnline) {
      state.textContent = live.hasUnsent() ? tr`Offline. Keep this tab open, your changes are saved when you are back.`
        : note.isAhead ? tr`Offline. Kept on this device.` : tr`Offline`;
    }
    else if (!space.mayEdit) state.textContent = tr`Read only`;
    else state.textContent = live.isSaved(note) ? tr`Saved` : tr`Saving…`;
    state.classList.toggle('warning', !live.isOnline);
  }

  const content = h('div', { class: 'star-page' },
    h('header', { class: 'star-head' },
      h('p', { class: 'star-facts' }, place, changed, words, characters, state),
      h('div', { class: 'star-tools' },
        modes,
        h('div', { class: 'star-buttons' }, commentsButton, panelButton, h('a', { class: 'button text square', href: `${space.base}?orbit=${id}`, 'aria-label': tr`See its orbit on the Star Map`, title: tr`See its orbit` }, icon('orbit')), menuButton({ class: 'button text square', 'aria-label': tr`More for this star`, title: tr`More` }, icon('more'), () => [
          [tr`History`, () => space.app.go(`${space.starPath(id)}/history`)],
          [tr`Find a path from here…`, () => space.app.go(`${space.base}?from=${id}`)],
          space.isPinned(id) ? [tr`Unpin from the sidebar`, () => space.unpin(id)] : [tr`Pin to the sidebar`, () => space.pin(id)],
          space.isOwner && [tr`Share a read-only link`, () => space.share({ star: id }, star().title)],
          [tr`Print or save as PDF…`, printStar],
          ...space.mayEdit ? [
            note.isSynced && [tr`Add a picture or file…`, () => pictureInput.click()],
            note.isSynced && [tr`Insert a template…`, askTemplate],
            [tr`Save as a template…`, () => saveAsTemplate(space, star().title, text())],
            [tr`Keep a version now`, () => space.keepVersion(id)],
            [tr`Rename`, () => { title.focus(); title.select(); }],
            [tr`Move…`, () => moveDialog(space, star(), false)],
            [tr`Delete…`, () => space.deleteStar(star()), { class: 'danger' }],
          ] : [],
        ])))),
    h('div', { class: 'star-body' }, h('div', { class: 'star-main' }, format, h('h1', {}, title), printedTitle, startFrom, work, printed), panel.dom, comments.dom, pictureInput));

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
    drawStartFrom();
    drawPlace();
    drawState();
    drawMode();
    drawPage();
    whole = null;
    drawCount();
  }
  // Without a connection nobody tells when the links and tags are read again, but this device can do it.
  let linksTimer = null;
  const onText = () => {
    drawPageSoon();
    countSoon();
    if (startFrom.hidden === !note.text.length) drawStartFrom();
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
    space.onStyles(drawClasses),
    space.plugins.onChange(drawPageSoon),
    live.on('templates', () => space.templates().then(() => { if (!isLeft) drawStartFrom(); }, () => {})),
    space.texts.on('change', drawPageSoon),
    live.on('comments', ({ star: about }) => { if (about === id) comments.refresh(); }),
    space.on('crew', comments.crewChanged),
    live.on('refused', ({ star: refused, reason }) => {
      if (refused !== id) return;
      if (!note.isKept) toast(reason === 'full' ? tr`This star is full, so your last change was not kept. Split it into several stars.` : tr`You can only read this galaxy, so your last change was not kept.`);
      space.app.reload();
    }),
    // It is another star than the one this device had under this number.
    live.on('gone', ({ star: gone }) => { if (gone === id && note.rev && star()) space.refresh().then(() => { if (star()) space.app.reload(); }, () => {}); }),
    space.on('tree', () => {
      if (!star()) {
        const to = space.hasMovedTo(id);
        if (to) return carryOn(to);
        // What was typed without a connection never reached the server, so it is not in Wreckage either.
        if (note.isAhead && note.isKept) toast(tr`“${loaded.star.title}” was moved to Wreckage while you were offline. What you typed since then is kept on this device: you find it under Your galaxies.`);
        else toast(note.isAhead
          ? tr`“${loaded.star.title}” was moved to Wreckage while you were offline. What you typed since then could not be kept.`
          : tr`“${loaded.star.title}” was moved to Wreckage.`);
        return space.app.go(space.base, { replace: true });
      }
      loaded.star.title = star().title;
      if (document.activeElement !== title) title.value = star().title;
      document.title = tr`${star().title} · HELIOS`;
      drawPlace();
      // Links can lead somewhere else now.
      panel.refresh();
      editor?.redrawLinks();
      if (shownMode() !== 'edit') drawPage();
    }),
  );
  drawAll();
  space.templates().then(() => { if (!isLeft) drawStartFrom(); }, () => {});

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
      space.editing = null;
      // Saves a title that is still being typed.
      if (document.activeElement === title) title.blur();
      clearTimeout(pageTimer);
      clearTimeout(linksTimer);
      clearTimeout(countTimer);
      clearInterval(clock);
      note.text.unobserve(onText);
      narrow.removeEventListener('change', drawMode);
      wide.removeEventListener('change', showUsualPanel);
      panel.stop();
      comments.stop();
      document.removeEventListener('selectionchange', onSelection);
      removeEventListener('hashchange', goToHeading);
      removeEventListener('beforeprint', beforePrint);
      removeEventListener('afterprint', afterPrint);
      offs.forEach((off) => off());
      editor?.destroy();
      live.close(note);
    },
  };
}
