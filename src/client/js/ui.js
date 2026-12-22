import { h, s } from './dom.js';
import { tr } from '../../shared/i18n.js';

let nextId = 0;
export const uniqueId = (prefix) => `${prefix}-${nextId += 1}`;

/* Icons: one 24px grid, one stroke width. */
const ICONS = {
  star: ['M12 3.5c.9 5 3.5 7.6 8.5 8.5-5 .9-7.6 3.5-8.5 8.5-.9-5-3.5-7.6-8.5-8.5 5-.9 7.6-3.5 8.5-8.5z'],
  sector: ['M4 7.5a1 1 0 0 1 1-1h4.2l2 2.2H19a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z'],
  newSector: ['M4 7.5a1 1 0 0 1 1-1h4.2l2 2.2H19a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z', 'M12 11.2v5', 'M9.5 13.7h5'],
  map: ['M6 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M11 8.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M18 15.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M6.9 15.7l3.3-7.4', 'M12.5 7.8l4 4.3', 'M7.9 16.9l8.2-2.8'],
  bold: ['M7 5h6a3.5 3.5 0 0 1 0 7H7z', 'M7 12h7a3.5 3.5 0 0 1 0 7H7z'],
  italic: ['M11 5h7', 'M6 19h7', 'M14.5 5l-5 14'],
  heading: ['M6 5v14', 'M18 5v14', 'M6 12h12'],
  list: ['M9.5 6.5H20', 'M9.5 12H20', 'M9.5 17.5H20', 'M4.75 6.5h.01', 'M4.75 12h.01', 'M4.75 17.5h.01'],
  listNumbered: ['M10.5 6.5H20', 'M10.5 12H20', 'M10.5 17.5H20', 'M4 5l1.5-1v5', 'M4 13.4a1.5 1.5 0 0 1 3 .1c0 1.1-3 2.2-3 3.5h3'],
  task: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z', 'M8.5 12.2l2.4 2.4 4.6-5'],
  quote: ['M5 6v12', 'M9.5 8H19', 'M9.5 12H19', 'M9.5 16H15'],
  code: ['M9 7.5L4.5 12 9 16.5', 'M15 7.5l4.5 4.5-4.5 4.5', 'M13.2 5.5l-2.4 13'],
  table: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z', 'M4 9.5h16', 'M4 14.5h16', 'M10 9.5V20'],
  calendar: ['M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z', 'M4 10h16', 'M8 3v4', 'M16 3v4', 'M8 14h.01', 'M12 14h.01', 'M16 14h.01', 'M8 17h.01', 'M12 17h.01'],
  repeat: ['M5 11.5V10a3 3 0 0 1 3-3h10.5', 'M15.5 4l3 3-3 3', 'M19 12.5V14a3 3 0 0 1-3 3H5.5', 'M8.5 20l-3-3 3-3'],
  today: ['M4 17h16', 'M7 17a5 5 0 0 1 10 0', 'M12 5v3', 'M4.9 9.9 6.6 11.6', 'M19.1 9.9l-1.7 1.7', 'M8 20.5h8'],
  tag: ['M9.5 4.5l-2 15', 'M16.5 4.5l-2 15', 'M5 9.5h15', 'M4 14.5h15'],
  crew: ['M9 11.5A3.25 3.25 0 1 0 9 5a3.25 3.25 0 0 0 0 6.5z', 'M3.5 19a5.5 5.5 0 0 1 11 0', 'M15.5 5.3a3.25 3.25 0 0 1 0 5.9', 'M17 14.1a5.5 5.5 0 0 1 3.5 4.9'],
  settings: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 5v4', 'M9 15v4'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'M15.3 15.3 20 20'],
  plus: ['M12 5v14', 'M5 12h14'],
  orbit: ['M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M17.6 8.4a8 8 0 1 0 1.7 6.9', 'M19.5 12a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5z'],
  // Two stars, and the way from one to the other.
  path: ['M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7'],
  minus: ['M5 12h14'],
  fit: ['M4 9V5a1 1 0 0 1 1-1h4', 'M15 4h4a1 1 0 0 1 1 1v4', 'M20 15v4a1 1 0 0 1-1 1h-4', 'M9 20H5a1 1 0 0 1-1-1v-4'],
  more: ['M5.5 12h.01', 'M12 12h.01', 'M18.5 12h.01'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  open: ['M9.5 6l6 6-6 6'],
  back: ['M11 6l-6 6 6 6', 'M5.5 12H19'],
  copy: ['M9 9.5A1.5 1.5 0 0 1 10.5 8h8A1.5 1.5 0 0 1 20 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5z', 'M6 15.5h-.5A1.5 1.5 0 0 1 4 14V5.5A1.5 1.5 0 0 1 5.5 4H14a1.5 1.5 0 0 1 1.5 1.5V6'],
  link: ['M10 14a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7L11.5 7', 'M14 10a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.1-1.3'],
  history: ['M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4.5 8.7', 'M4.5 4.5v4.2h4.2', 'M12 8v4.3l2.8 1.7'],
  // A star broken in two.
  wreckage: ['M10.75 3.5 9.75 8.5l2 3-2 3 1 6C9.85 15.5 7.25 12.9 2.25 12c5-.9 7.6-3.5 8.5-8.5z', 'M13.25 3.5c.9 5 3.5 7.6 8.5 8.5-5 .9-7.6 3.5-8.5 8.5l-1-6 2-3-2-3z'],
  // A box on a shelf.
  backup: ['M4.5 5h15v4.5h-15z', 'M6 9.5V18a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9.5', 'M10 13h4'],
  news: ['M12 4.5v3', 'M12 16.5v3', 'M4.5 12h3', 'M16.5 12h3', 'M12 9.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z', 'M6.7 6.7l1.6 1.6', 'M15.7 15.7l1.6 1.6'],
  bell: ['M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z', 'M10 20.5a2 2 0 0 0 4 0'],
  comment: ['M5 5.5h14a1 1 0 0 1 1 1V15a1 1 0 0 1-1 1h-7.5L7 19.5V16H5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1z'],
  // A page with a folded corner, a note of music, and an arrow into a tray: files in notes.
  file: ['M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z', 'M13.5 3.5V8H18', 'M9 13h6', 'M9 16.5h4'],
  sound: ['M9.5 17.5V6.5l9-2v11', 'M9.5 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z', 'M18.5 15.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z'],
  download: ['M12 4.5v10', 'M7.75 10.5 12 14.75l4.25-4.25', 'M5 19.5h14'],
  // A face, for reacting to a comment.
  smile: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M8.75 13.5a4 4 0 0 0 6.5 0', 'M9.5 9.75h.01', 'M14.5 9.75h.01'],
  panel: ['M5 5h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M14.5 5v14'],
  // Three galaxies of different sizes, close together.
  cluster: ['M4.5 9a3.25 3.25 0 1 0 6.5 0 3.25 3.25 0 1 0-6.5 0z', 'M14.25 7.5a2.25 2.25 0 1 0 4.5 0 2.25 2.25 0 1 0-4.5 0z', 'M10.5 16.25a3.75 3.75 0 1 0 7.5 0 3.75 3.75 0 1 0-7.5 0z'],
  // A piece that fits into something else.
  plugin: ['M9 6.5a2.5 2.5 0 0 1 5 0V8h3.5a1 1 0 0 1 1 1v3H17a2.25 2.25 0 0 0 0 4.5h1.5V19a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1H9z'],
  lock: ['M8 11V8.5a4 4 0 0 1 8 0V11', 'M6.5 11h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V12a1 1 0 0 1 1-1z'],
  // For the admin page: who keeps watch over the accounts.
  shield: ['M12 3.5 19 6v5.5c0 4.3-2.8 7.4-7 9-4.2-1.6-7-4.7-7-9V6z', 'M9 12l2.2 2.2L15.5 10'],
};

export const icon = (name, size = 20) => s('svg', {
  class: 'icon', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, ICONS[name].map((d) => s('path', { d })));

/** An unlit star, for a place where nothing is yet. */
const unlit = (size = 40) => s('svg', { class: 'unlit', viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' },
  ICONS.star.map((d) => s('path', { d })));

/** A labelled control with room for a hint and an error. */
export function field(label, control, { hint, optional } = {}) {
  control.id ||= uniqueId('field');
  const hintId = hint && `${control.id}-hint`;
  if (hintId) control.setAttribute('aria-describedby', hintId);
  return h('div', { class: 'field' },
    h('label', { for: control.id }, label, optional && h('span', { class: 'quiet' }, tr` (optional)`)),
    control,
    hint && h('p', { class: 'hint', id: hintId }, hint));
}

export async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast(tr`Your browser did not allow copying. Select the text and copy it yourself.`);
  }
}

let toastTimer;
export function toast(message) {
  const box = document.getElementById('status');
  box.textContent = message;
  box.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('shown'), 4000);
}

const unsaved = new Set();
export const hasUnsavedWork = () => [...unsaved].some((form) => form.isConnected);
export const forgetUnsavedWork = () => unsaved.clear();
addEventListener('beforeunload', (event) => { if (hasUnsavedWork()) event.preventDefault(); });

function showProblem(form, error) {
  const alert = form.querySelector('.form-error');
  alert.textContent = error.message;
  alert.hidden = false;
  let first;
  for (const [name, message] of Object.entries(error.fields ?? {})) {
    const control = form.elements[name];
    const input = control instanceof RadioNodeList ? control[0] : control;
    if (!input) continue;
    first ??= input;
    const id = uniqueId('error');
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-errormessage', id);
    input.closest('.field, fieldset')?.append(h('p', { class: 'field-error', id }, message));
  }
  first?.focus();
}

/** A field's message goes as soon as that field changes, and the summary goes with the last one. */
function clearProblem(form, input) {
  const box = input.closest('.field, fieldset');
  const message = box?.querySelector(':scope > .field-error');
  if (!message) return;
  message.remove();
  for (const control of box.querySelectorAll('[aria-invalid]')) {
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-errormessage');
  }
  if (!form.querySelector('.field-error')) form.querySelector('.form-error').hidden = true;
}

/**
 * A form that sends its values to `submit`. While that runs the button is off, and if it
 * fails the message appears by the fields while everything typed stays in place.
 */
export function form({ submit, action, busy = tr`Saving…`, extra, guard = false, primary = true, ...props }, ...children) {
  const button = h('button', { class: primary ? 'button primary' : 'button' }, action);
  const node = h('form', {
    novalidate: true,
    ...props,
    onsubmit: async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      node.querySelectorAll('.field-error').forEach((e) => e.remove());
      node.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
      node.querySelector('.form-error').hidden = true;
      button.disabled = true;
      button.textContent = busy;
      try {
        await submit(Object.fromEntries(new FormData(node)), node);
        unsaved.delete(node);
      } catch (error) {
        if (error.status === undefined) console.error(error);
        showProblem(node, error.status === undefined
          ? { message: tr`Something went wrong. Reload the page and try again.` } : error);
      } finally {
        button.disabled = false;
        button.textContent = action;
      }
    },
    oninput: (event) => {
      if (guard) unsaved.add(node);
      clearProblem(node, event.target);
    },
  }, ...children,
  h('p', { class: 'form-error', role: 'alert', hidden: true }),
  h('div', { class: 'form-actions' }, button, extra));
  return node;
}

/**
 * The name of a cluster: a link for its members, and plain text for somebody who only has one of its galaxies, as
 * they have no cluster page to go to.
 */
export const clusterName = (cluster, props, ...content) => (cluster.isMember === false
  ? h('span', props, ...content, cluster.name)
  : h('a', { ...props, href: `/clusters/${cluster.id}` }, ...content, cluster.name));

/**
 * A select that changes something as soon as another option is chosen. Arrow keys on a closed select choose at once
 * in Chrome on Windows: from the keyboard it waits for Enter, or for the focus to leave, so that going through the
 * options does not change a rank on the way.
 */
export function actionSelect(props, options, act) {
  let isKeyboard = false;
  let isChosen = false;
  const done = () => {
    if (!isChosen) return;
    isChosen = false;
    act(select.value);
  };
  const select = h('select', {
    ...props,
    onkeydown: (event) => {
      isKeyboard = true;
      if (event.key === 'Enter') done();
    },
    onpointerdown: () => { isKeyboard = false; },
    onchange: () => {
      isChosen = true;
      if (!isKeyboard) done();
    },
    onblur: done,
  }, options);
  return select;
}

/**
 * A form that is only there once somebody asks for it. make(close) gives the part of the page with the form; what
 * comes back is that part and the button that opens it. With `isOpen` it is there from the start, and stays.
 */
export function onDemand({ label, isPrimary = false, isOpen = false }, make) {
  const close = () => {
    box.hidden = true;
    button.hidden = false;
    button.focus();
  };
  const box = make(!isOpen && close);
  const button = h('button', { type: 'button', class: isPrimary ? 'button primary' : 'button', hidden: isOpen, onclick: () => {
    box.hidden = false;
    button.hidden = true;
    box.querySelector('input, select, textarea').focus();
  } }, icon('plus', 18), label);
  box.hidden = !isOpen;
  if (!isOpen) box.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  return { box, button };
}

/** Asks for a second click in place, instead of opening a dialog. */
export function confirmButton(label, question, action) {
  const box = h('span', { class: 'confirm' });
  const ask = h('button', { type: 'button', class: 'button text', onclick: () => {
    box.replaceChildren(h('span', {}, question), yes, no);
    no.focus();
  } }, label);
  const reset = () => { box.replaceChildren(ask); ask.focus(); };
  const no = h('button', { type: 'button', class: 'button text', onclick: reset }, tr`Keep`);
  const yes = h('button', { type: 'button', class: 'button text danger', onclick: async () => {
    yes.disabled = true;
    try {
      await action();
    } catch (error) {
      toast(error.message);
      reset();
    } finally {
      yes.disabled = false;
    }
  } }, label);
  box.append(ask);
  return box;
}

/**
 * A list of actions next to an element or a point: [label, action, props] or nothing. Arrow keys move,
 * Escape closes, and the browser closes it on a click elsewhere.
 */
export function openMenu(at, items, { back = document.activeElement, closed } = {}) {
  const entries = items.filter(Boolean).map(([label, action, props]) => h('button', {
    type: 'button', role: 'menuitem', tabindex: -1, ...props, onclick: () => { list.hidePopover(); action(); },
  }, label));
  const list = h('div', { class: 'menu', role: 'menu', popover: 'auto' }, entries);
  list.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    // A click elsewhere has moved the focus already.
    const isLost = !document.activeElement || document.activeElement === document.body || list.contains(document.activeElement);
    list.remove();
    if (isLost && back?.isConnected) back.focus();
    closed?.();
  });
  list.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') list.hidePopover();
    const now = entries.indexOf(document.activeElement);
    const to = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: entries.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    entries[(to + entries.length) % entries.length].focus();
  });
  document.body.append(list);
  list.showPopover();
  const from = at instanceof Element ? at.getBoundingClientRect() : { right: at.x + list.offsetWidth, top: at.y, bottom: at.y };
  list.style.left = `${Math.max(8, Math.min(innerWidth - list.offsetWidth - 8, from.right - list.offsetWidth))}px`;
  list.style.top = `${from.bottom + list.offsetHeight + 8 > innerHeight ? Math.max(8, from.top - list.offsetHeight - 4) : from.bottom + 4}px`;
  entries[0].focus();
}

export function menuButton(props, content, items) {
  let closedAt = 0;
  const button = h('button', {
    type: 'button',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    ...props,
    onclick: () => {
      // The press that closed the menu is also the start of this click.
      if (performance.now() - closedAt < 250) return;
      button.setAttribute('aria-expanded', 'true');
      openMenu(button, items(), { back: button, closed: () => { closedAt = performance.now(); button.setAttribute('aria-expanded', 'false'); } });
    },
  }, content);
  return button;
}

/** A window over the page. Resolves when it closes. */
export function openDialog(props, ...children) {
  const dialog = h('dialog', props, ...children);
  // A click on the backdrop lands on the dialog itself.
  dialog.addEventListener('pointerdown', (event) => { if (event.target === dialog) dialog.close(); });
  const closed = new Promise((done) => { dialog.addEventListener('close', () => { dialog.remove(); done(); }); });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, closed };
}

/** Asks a question in a window. Resolves to whether the answer was yes. */
export async function ask(title, body, action) {
  let isYes = false;
  const { dialog, closed } = openDialog({ class: 'ask', 'aria-label': title },
    h('h2', {}, title), h('p', {}, body),
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'button primary', onclick: () => { isYes = true; dialog.close(); } }, action),
      h('button', { type: 'button', class: 'button text', autofocus: true, onclick: () => dialog.close() }, tr`Cancel`)));
  await closed;
  return isYes;
}

const emptyState = (heading) => (title, body, ...actions) => h('div', { class: 'empty' },
  unlit(), heading(title), h('p', {}, body), actions.length > 0 && h('div', { class: 'form-actions' }, actions));
/** Nothing to show in a part of a page, under the page's own heading. */
export const empty = emptyState((title) => h('h2', {}, title));
/** Nothing to show on a whole page: its title is the page's heading. */
export const emptyPage = emptyState((title) => h('h1', { class: 'empty-title' }, title));
