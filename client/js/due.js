// The day a task is due, and the reminder for it: how they look, and the window to choose them in.
import { dayAfter, weekdayName } from '../../shared/periods.js';
import { QUICK_DAYS } from '../../shared/tasks.js';
import { plainWords } from '../../shared/markdown.js';
import { h } from './dom.js';
import { plainDate } from './format.js';
import { field, openDialog } from './ui.js';

/** "Today", "Friday", or "24 December 2026" when it is further away. */
export function dayName(due, today) {
  const near = { [today]: 'Today', [dayAfter(today, 1)]: 'Tomorrow', [dayAfter(today, -1)]: 'Yesterday' }[due];
  if (near) return near;
  if (due > today && due <= dayAfter(today, 6)) return weekdayName(due);
  return due.slice(0, 4) === today.slice(0, 4) ? plainDate(due).replace(/ \d{4}$/, '') : plainDate(due);
}

/** The same in the middle of a sentence: "Due tomorrow", "Was due 3 December". */
export function dueWords(due, today, isPast = due < today) {
  const name = dayName(due, today);
  return `${isPast ? 'Was due' : 'Due'} ${/^(Today|Tomorrow|Yesterday)$/.test(name) ? name.toLowerCase() : name}`;
}

/** The day as it stands next to a task. A day that went by is marked, unless the task is done. */
export const dueChip = (due, today, isDone = false) => h('time', {
  class: due < today && !isDone ? 'task-due late' : 'task-due', datetime: due, title: plainDate(due),
}, dayName(due, today));

const REMIND = [['0', 'On the day'], ['1', 'The day before'], ['2', 'Two days before'], ['7', 'A week before']];

/**
 * Asks for the day of a task and for a reminder. `due` and `remind` (days before, or null) are what it has now, and
 * `withReminder` says whether there can be one. Resolves to { due, remind }, or to null when nothing was chosen.
 */
export async function chooseDay({ words = '', due = null, remind = null, remindAll = false, today, mayEdit = true, withReminder = true }) {
  let chosen = null;
  const day = h('input', { name: 'due', type: 'date', value: due ?? '', min: '1900-01-01', max: '2200-12-31', required: true, oninput: () => drawQuick() });
  const quick = h('div', { class: 'day-choices', role: 'group', 'aria-label': 'Days' }, QUICK_DAYS.map(([label, dayOf], i) => h('button', {
    type: 'button', class: 'button', 'data-day': dayOf(today), autofocus: !due && i === 0, onclick: () => { day.value = dayOf(today); day.dispatchEvent(new Event('input', { bubbles: true })); },
  }, label)));
  const drawQuick = () => { for (const button of quick.children) button.setAttribute('aria-pressed', String(button.dataset.day === day.value)); };
  drawQuick();
  // With every task of the galaxy in the inbox on its day, only an earlier one can be chosen.
  const reminder = h('select', { name: 'remind', value: remind === null ? (due || remindAll ? '' : '0') : String(remind) },
    h('option', { value: '' }, remindAll ? 'On the day, as for every task here' : 'No reminder'),
    REMIND.slice(remindAll ? 1 : 0).map(([value, label]) => h('option', { value }, label)));
  if (remindAll && remind === 0) reminder.value = '';
  const hint = h('p', { class: 'form-error', role: 'alert', hidden: true }, 'Choose a day.');
  const { dialog, closed } = openDialog({ class: 'ask', 'aria-labelledby': 'due-title' },
    h('h2', { id: 'due-title' }, mayEdit ? 'Due day' : 'Reminder'),
    words && h('p', { class: 'due-words' }, plainWords(words)),
    h('form', {
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        if (mayEdit && !day.value) {
          hint.hidden = false;
          return day.focus();
        }
        chosen = { due: mayEdit ? day.value : due, remind: withReminder && reminder.value !== '' ? Number(reminder.value) : null };
        dialog.close();
      },
    },
    mayEdit && [quick, field('Day', day)],
    withReminder && field('Remind me', reminder, { hint: 'In your own inbox, for you alone. HELIOS sends no email.' }),
    hint,
    h('div', { class: 'form-actions' },
      h('button', { class: 'button primary' }, mayEdit ? 'Set day' : 'Save'),
      mayEdit && due && h('button', { type: 'button', class: 'button text', onclick: () => { chosen = { due: null, remind: null }; dialog.close(); } }, 'Remove day'),
      h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'))));
  await closed;
  return chosen;
}
