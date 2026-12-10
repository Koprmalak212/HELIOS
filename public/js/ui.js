import { h, s } from './dom.js';

let nextId = 0;
export const uniqueId = (prefix) => `${prefix}-${nextId += 1}`;

/* Icons: one 24px grid, one stroke width. */
const ICONS = {
  today: ['M4 17h16', 'M7 17a5 5 0 0 1 10 0', 'M12 5v3', 'M4.9 9.9 6.6 11.6', 'M19.1 9.9l-1.7 1.7', 'M8 20.5h8'],
  calendar: ['M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1z', 'M4 11h16', 'M8.5 4v4', 'M15.5 4v4'],
  notes: ['M6 4h9l4 4v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M9 12h6', 'M9 16h4'],
  insights: ['M4 20h16', 'M7 20v-6', 'M12 20V9', 'M17 20V5'],
  settings: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 5v4', 'M9 15v4'],
  previous: ['M14.5 6l-6 6 6 6'],
  next: ['M9.5 6l6 6-6 6'],
  link: ['M10 14a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7L11.5 7', 'M14 10a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.1-1.3'],
};

export const icon = (name, size = 22) => s('svg', {
  class: 'icon', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, ICONS[name].map((d) => s('path', { d })));

/**
 * A star for a score from 1 to 5, in the order of real stars: a small red dwarf is the coolest, a
 * large blue-white one the hottest. Without a score it is an empty ring.
 */
export function star(level, size = 28) {
  const rays = { 4: 13.5, 5: 16 }[level];
  const ray = (dx, dy) => `Q16 16 ${16 + dx} ${16 + dy}`;
  return s('svg', {
    class: level ? `star star-${level}` : 'star star-none', viewBox: '0 0 32 32', width: size, height: size, 'aria-hidden': 'true',
  },
  rays && s('path', { d: `M16 ${16 - rays}${ray(rays, 0)}${ray(0, rays)}${ray(-rays, 0)}${ray(0, -rays)}Z` }),
  s('circle', { class: 'star-disc', cx: 16, cy: 16, r: [7, 5, 6, 7, 7.75, 8.5][level ?? 0] }));
}

/** A labelled control with room for a hint and an error. */
export function field(label, control, { hint, optional } = {}) {
  control.id ||= uniqueId('field');
  const hintId = hint && `${control.id}-hint`;
  if (hintId) control.setAttribute('aria-describedby', hintId);
  return h('div', { class: 'field' },
    h('label', { for: control.id }, label, optional && h('span', { class: 'quiet' }, ' (optional)')),
    control,
    hint && h('p', { class: 'hint', id: hintId }, hint));
}

/** Five stars to pick from. Real radio buttons, so arrow keys and screen readers work. */
export function scale(name, legend, words, value) {
  const said = h('span', { class: 'scale-word' }, value ? words[value - 1] : '');
  return h('fieldset', { class: 'scale' },
    h('legend', {}, legend, ' ', said),
    h('div', { class: 'scale-options' }, words.map((word, index) => h('label', { title: word },
      h('input', {
        type: 'radio', name, value: String(index + 1), required: true, checked: value === index + 1,
        'aria-label': `${index + 1}, ${word}`, onchange: () => { said.textContent = word; },
      }),
      star(index + 1, 34),
      h('span', { 'aria-hidden': 'true' }, String(index + 1))))));
}

export function choices(name, legend, options, value) {
  return h('fieldset', { class: 'choices' },
    h('legend', {}, legend),
    h('div', {}, options.map(([key, word]) => h('label', {},
      h('input', { type: 'radio', name, value: key, checked: value === key }), h('span', {}, word)))));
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
export function form({ submit, action, busy = 'Saving…', extra, guard = false, primary = true, ...props }, ...children) {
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
          ? { message: 'Something went wrong. Reload the page and try again.' } : error);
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

/** Asks for a second click in place, instead of opening a dialog. */
export function confirmButton(label, question, action) {
  const box = h('span', { class: 'confirm' });
  const ask = h('button', { type: 'button', class: 'button text', onclick: () => {
    box.replaceChildren(h('span', {}, question), yes, no);
    no.focus();
  } }, label);
  const reset = () => { box.replaceChildren(ask); ask.focus(); };
  const no = h('button', { type: 'button', class: 'button text', onclick: reset }, 'Keep');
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

export const empty = (title, body, ...actions) => h('div', { class: 'empty' },
  star(0, 40), h('h3', {}, title), h('p', {}, body), actions.length > 0 && h('div', { class: 'form-actions' }, actions));
