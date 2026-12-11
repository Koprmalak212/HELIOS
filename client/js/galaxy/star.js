import { nameKey } from '../../../shared/syntax.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { icon, menuButton, toast } from '../ui.js';
import { showMarkdown } from './markdown-view.js';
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
  let pageTimer = null;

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
  function drawPage() {
    clearTimeout(pageTimer);
    pageTimer = null;
    if (!star()) return;
    const hadFocus = page.contains(document.activeElement) && [...page.querySelectorAll('input')].indexOf(document.activeElement);
    page.replaceChildren(...showMarkdown(space, star(), text(), { toggle: space.mayEdit && note.isSynced && toggle }).flat());
    if (!page.childNodes.length) page.append(h('p', { class: 'quiet' }, space.mayEdit ? 'There is no text in this star yet.' : 'Nobody has written in this star yet.'));
    if (typeof hadFocus === 'number' && hadFocus >= 0) page.querySelectorAll('input')[hadFocus]?.focus();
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
    if (shown !== 'read' && !editor) editor = createEditor({ space, star, note, label: 'Text of the star', open, addPictures });
    if (work.dataset.mode !== shown) {
      work.dataset.mode = shown;
      work.replaceChildren(...[shown !== 'read' && editor.dom, shown !== 'edit' && reading].filter(Boolean));
      if (shown !== 'edit') drawPage();
      editor?.view.requestMeasure();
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
    showPanel(isOpen);
    // On a small screen it covers the note, so it only opens when asked for.
    if (wide.matches) localStorage.setItem('helios.panel', isOpen ? 'open' : 'closed');
  }
  const showUsualPanel = () => showPanel(wide.matches && localStorage.getItem('helios.panel') !== 'closed');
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
    if (!live.isOnline) state.textContent = live.hasUnsent() ? 'Offline. Keep this tab open, your changes are saved when you are back.' : 'Offline';
    else if (!space.mayEdit) state.textContent = 'Read only';
    else state.textContent = live.isSaved(note) ? 'Saved' : 'Saving…';
    state.classList.toggle('warning', !live.isOnline);
  }

  const content = h('div', { class: 'star-page' },
    h('header', { class: 'star-head' },
      h('h1', {}, title),
      h('div', { class: 'star-tools' },
        modes,
        h('div', { class: 'star-buttons' }, panelButton, h('a', { class: 'button text square', href: `${space.base}?orbit=${id}`, 'aria-label': 'See its orbit on the Star Map', title: 'See its orbit' }, icon('orbit')), menuButton({ class: 'button text square', 'aria-label': 'More for this star', title: 'More' }, icon('more'), () => [
          ['History', () => space.app.go(`${space.starPath(id)}/history`)],
          space.isPinned(id) ? ['Unpin from the sidebar', () => space.unpin(id)] : ['Pin to the sidebar', () => space.pin(id)],
          ...space.mayEdit ? [
            note.isSynced && ['Add a picture…', () => pictureInput.click()],
            ['Keep a version now', () => space.keepVersion(id)],
            ['Rename', () => { title.focus(); title.select(); }],
            ['Move…', () => moveDialog(space, star(), false)],
            ['Delete…', () => space.deleteStar(star()), { class: 'danger' }],
          ] : [],
        ]))),
      h('p', { class: 'star-facts' }, place, changed, state)),
    h('div', { class: 'star-body' }, work, panel.dom, pictureInput));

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

  function drawAll() {
    drawPlace();
    drawState();
    drawMode();
    drawPage();
  }
  const onText = () => { drawPageSoon(); };
  note.text.observe(onText);
  note.ready.then(() => { if (!isLeft) drawAll(); });
  narrow.addEventListener('change', drawMode);
  wide.addEventListener('change', showUsualPanel);
  addEventListener('hashchange', goToHeading);
  const clock = setInterval(drawState, 30_000);
  offs.push(
    live.on('state', (about) => { if (!about || about === note) drawState(); }),
    live.on('links', panel.refresh),
    live.on('refused', ({ star: refused, reason }) => {
      if (refused !== id) return;
      toast(reason === 'full' ? 'This star is full, so your last change was not kept. Split it into several stars.' : 'You can only read this galaxy, so your last change was not kept.');
      space.app.reload();
    }),
    space.on('tree', () => {
      if (!star()) {
        // What was typed without a connection never reached the server, so it is not in Wreckage either.
        toast(note.isAhead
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
      if (query.has('new')) {
        title.focus();
        title.select();
      } else if (isNew) editor?.view.focus();
      else goToHeading();
    },
    leave() {
      isLeft = true;
      // Saves a title that is still being typed.
      if (document.activeElement === title) title.blur();
      clearTimeout(pageTimer);
      clearInterval(clock);
      note.text.unobserve(onText);
      narrow.removeEventListener('change', drawMode);
      wide.removeEventListener('change', showUsualPanel);
      panel.stop();
      removeEventListener('hashchange', goToHeading);
      offs.forEach((off) => off());
      editor?.destroy();
      live.close(note);
    },
  };
}
