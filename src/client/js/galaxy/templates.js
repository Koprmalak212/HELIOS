import { fillTemplate, MAX_TEMPLATE, MAX_TEMPLATE_NAME } from '../../../shared/templates.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { timeIn, todayIn } from '../format.js';
import { confirmButton, field, form, openDialog, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

/** Keeps the templates of a galaxy at hand: for the / menu and a new star, which cannot wait for the server. */
export function galaxyTemplates(space) {
  let loading = null;
  let now = [];
  const load = () => {
    loading ??= api.get(`${space.path}/templates`).then((found) => {
      now = found.templates;
      return found;
    }, (error) => {
      loading = null;
      throw error;
    });
    return loading;
  };
  Object.assign(space, {
    /** { templates: [{ id, name, body }], week, month }. */
    templates: load,
    /** The ones with a name, as far as they are loaded. */
    templatesNow: () => now,
    /** What a template makes in a star with this title: { text, cursor }. */
    fill: (template, title) => {
      const { timezone } = space.app.user;
      return fillTemplate(template.body, { date: todayIn(timezone), time: timeIn(timezone), title });
    },
  });
  space.live.on('templates', () => {
    loading = null;
    load().catch(() => {});
  });
}

const settingsOf = (space) => `${space.base}/settings#templates`;
const noTemplates = (space, dialog) => [
  h('p', {}, space.mayEdit ? tr`There are no templates in this galaxy yet. Make one in the settings, or save a star as one from its menu.` : tr`There are no templates in this galaxy yet.`),
  h('div', { class: 'form-actions' },
    h('button', { type: 'button', class: 'button primary', autofocus: true, onclick: () => { dialog().close(); space.app.go(settingsOf(space)); } }, tr`Make a template`),
    h('button', { type: 'button', class: 'button text', onclick: () => dialog().close() }, tr`Cancel`)),
];

/** Asks which template. Resolves to it, or to null. */
export async function chooseTemplate(space) {
  let chosen = null;
  let found;
  try {
    found = await space.templates();
  } catch (error) {
    toast(error.message);
    return null;
  }
  const { templates } = found;
  const { dialog, closed } = openDialog({ class: 'ask', 'aria-labelledby': 'template-title' },
    h('h2', { id: 'template-title' }, tr`Insert a template`),
    templates.length ? [
      h('ul', { class: 'choices' }, templates.map((template) => h('li', {}, h('button', { type: 'button', onclick: () => { chosen = template; dialog.close(); } }, template.name)))),
      h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`)),
    ] : noTemplates(space, () => dialog));
  await closed;
  return chosen;
}

/** Lights a star that starts with a template. The title is asked first, as the template can use it. */
export async function starFromTemplate(space, sectorId) {
  let found;
  try {
    found = await space.templates();
  } catch (error) {
    return toast(error.message);
  }
  const { templates } = found;
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'template-title' },
    h('h2', { id: 'template-title' }, tr`New star from a template`),
    templates.length ? form({
      action: tr`Light`,
      busy: tr`Lighting…`,
      submit: async ({ title, template }) => {
        const name = title.trim();
        const { text } = space.fill(templates.find((one) => String(one.id) === template), name);
        const { id } = await api.post(`${space.path}/stars`, { title: name, sectorId, text });
        await space.refresh();
        dialog.close();
        space.app.go(`${space.starPath(id)}?write`);
      },
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
    },
    field(tr`Title`, h('input', { name: 'title', maxlength: 120, autocomplete: 'off', autofocus: true })),
    field(tr`Template`, h('select', { name: 'template' }, templates.map((one) => h('option', { value: one.id }, one.name)))))
      : noTemplates(space, () => dialog));
}

/** Keeps the text of a star as a template. */
export function saveAsTemplate(space, title, body) {
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'template-title' },
    h('h2', { id: 'template-title' }, tr`Save as a template`),
    form({
      action: tr`Save template`,
      submit: async ({ name }) => {
        await api.post(`${space.path}/templates`, { name, body });
        dialog.close();
        toast(tr`“${name.trim()}” is a template now. Type / in any star to use it.`);
      },
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
    }, field(tr`Name`, h('input', { name: 'name', value: title.slice(0, MAX_TEMPLATE_NAME), maxlength: MAX_TEMPLATE_NAME, autocomplete: 'off', autofocus: true }),
      { hint: tr`The whole crew can use it. {{title}}, {{date}} and {{time}} in it are filled in each time.` })));
}

const PERIODS = {
  day: {
    name: tr`Daily star`, about: tr`Today’s star, and the days lit from the month view`,
    hint: tr`Filled in for each day: {{date}}, {{weekday}}, {{yesterday}}, {{tomorrow}}, {{week}} and {{month}}. Put [[ ]] around one to link to its star. Carried tasks go where {{tasks}} is, or at the end.`,
  },
  week: {
    name: tr`Weekly star`, about: tr`One for each week, from Monday`,
    hint: tr`Filled in for each week: {{week}}, {{weeknumber}}, {{first}}, {{last}}, {{previous}}, {{next}} and {{month}}. {{days}} is a list that links to every day.`,
  },
  month: {
    name: tr`Monthly star`, about: tr`One for each month`,
    hint: tr`Filled in for each month: {{month}}, {{monthname}}, {{first}}, {{last}}, {{previous}} and {{next}}. {{weeks}} is a list that links to every week.`,
  },
};
const OWN_HINT = tr`Filled in when it is used: {{title}}, {{date}}, {{time}}, {{weekday}}, {{yesterday}}, {{tomorrow}}, {{week}} and {{month}}. {{date:D MMMM YYYY}} writes the date your way. The cursor goes to {{cursor}}.`;

/** How new stars start: the ones of days, weeks and months, and templates with a name. For editors and owners. */
export function templatesCard(space) {
  const heading = h('h2', { id: 'templates', tabindex: -1 }, tr`Templates`);
  const list = h('ul', { class: 'sessions templates' });
  const add = h('div', {});
  let open = null; // the row that is being edited: 'day', 'week', 'month', an id, or 'new'
  let found = { templates: [], week: '', month: '' };
  let daily = { template: '', carryOver: true };

  const textBox = (value) => h('textarea', { name: 'body', rows: 9, maxlength: MAX_TEMPLATE, spellcheck: 'false' }, value);
  const show = (which) => {
    open = which;
    draw();
    (which === null ? heading : card.querySelector('.template-form :is(input, textarea)')).focus();
  };
  const cancel = () => h('button', { type: 'button', class: 'button text', onclick: () => show(null) }, tr`Cancel`);
  async function done(message) {
    await load();
    show(null);
    toast(message);
  }

  function periodForm(period) {
    const { name, hint } = PERIODS[period];
    const carry = period === 'day' && h('input', { type: 'checkbox', name: 'carry', checked: daily.carryOver });
    const box = textBox(period === 'day' ? daily.template : found[period]);
    return form({
      class: 'template-form', action: tr`Save`, guard: true, extra: cancel(),
      submit: async () => {
        if (period === 'day') await api.put(`${space.path}/daily/settings`, { template: box.value, carryOver: carry.checked });
        else await api.put(`${space.path}/templates/${period}`, { template: box.value });
        await done(tr`The ${name.toLowerCase()} is saved for the whole crew.`);
      },
    }, field(name, box, { hint }), carry && h('label', { class: 'check' }, carry, tr`Carry over the open tasks of the last daily star to today’s`));
  }
  function ownForm(template) {
    const box = textBox(template?.body ?? '');
    return form({
      class: 'template-form', action: template ? tr`Save` : tr`Add template`, guard: true, extra: cancel(),
      submit: async ({ name }) => {
        if (template) await api.put(`${space.path}/templates/${template.id}`, { name, body: box.value });
        else await api.post(`${space.path}/templates`, { name, body: box.value });
        await done(template ? tr`“${name.trim()}” is saved for the whole crew.` : tr`“${name.trim()}” is a new template. Type / in any star to use it.`);
      },
    },
    field(tr`Name`, h('input', { name: 'name', value: template?.name ?? '', maxlength: MAX_TEMPLATE_NAME, autocomplete: 'off' })),
    field(tr`Text`, box, { hint: OWN_HINT }));
  }
  const row = (key, name, about, ...actions) => h('li', {},
    h('span', { class: 'session-text' }, h('strong', {}, name), about && h('span', { class: 'quiet' }, about)),
    h('span', { class: 'webhook-actions' },
      h('button', { type: 'button', class: 'button text', 'aria-label': tr`Edit ${name}`, onclick: () => show(key) }, tr`Edit`), actions));

  function draw() {
    list.replaceChildren(
      ...Object.entries(PERIODS).map(([period, { name, about }]) => (open === period ? h('li', {}, periodForm(period)) : row(period, name, about))),
      ...found.templates.map((template) => (open === template.id ? h('li', {}, ownForm(template))
        : row(template.id, template.name, null, confirmButton(tr`Delete`, tr`Delete “${template.name}”?`, async () => {
          await api.del(`${space.path}/templates/${template.id}`);
          await done(tr`“${template.name}” is deleted. Stars that started with it stay as they are.`);
        })))));
    add.replaceChildren(open === 'new' ? ownForm(null) : h('button', { type: 'button', class: 'button', onclick: () => show('new') }, tr`New template`));
  }
  async function load() {
    [found, daily] = await Promise.all([api.get(`${space.path}/templates`), api.get(`${space.path}/daily/settings`)]);
  }

  const card = h('section', { class: 'card', 'aria-labelledby': 'templates' },
    heading,
    h('p', {}, tr`How new stars start. Use one with a name from the / menu in a star, or with “New star from a template” in the menu of a sector.`),
    list,
    h('div', { class: 'templates-add' }, add));
  load().then(draw).catch((error) => toast(error.message));
  return card;
}
