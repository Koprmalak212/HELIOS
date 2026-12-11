import { Router } from 'express';
import { mayEdit, needs } from '../access.js';
import { localDate } from '../time.js';
import { check, HttpError } from '../validate.js';

export const MAX_TEMPLATE = 20_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const FIRST_YEAR = 1900;
const LAST_YEAR = 2200;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// "- [ ] something", also with * or +, at any depth. A ticked one has x or X.
const OPEN_TASK = /^[ \t]*[-*+] \[ \][ \t]+(\S.*)$/gm;
const DONE_TASK = /^[ \t]*[-*+] \[[xX]\](?:[ \t]|$)/gm;

const toDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayAfter = (date, days) => toDate(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000);

/** A real date in the years HELIOS knows, or null. */
function dateOf(value) {
  const match = typeof value === 'string' && DATE.exec(value);
  if (!match || Number(match[1]) < FIRST_YEAR || Number(match[1]) > LAST_YEAR) return null;
  return toDate(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) === value ? value : null;
}
const dateRule = (value) => dateOf(value) ?? (() => { throw new HttpError(400, 'Choose a day, as YYYY-MM-DD.'); })();
function monthRule(value) {
  const match = typeof value === 'string' && MONTH.exec(value);
  const isMonth = match && Number(match[1]) >= FIRST_YEAR && Number(match[1]) <= LAST_YEAR && Number(match[2]) >= 1 && Number(match[2]) <= 12;
  if (!isMonth) throw new HttpError(400, 'Choose a month, as YYYY-MM.');
  return value;
}
/** The template as it was typed, ends of lines and all. Only characters that cannot be in a note go. */
function templateRule(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'The template should be text.');
  const cleaned = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  if (cleaned.length > MAX_TEMPLATE) throw new HttpError(400, `Keep the template under ${MAX_TEMPLATE.toLocaleString('en')} characters.`);
  return cleaned;
}
const flag = (value) => (typeof value === 'boolean' ? value : (() => { throw new HttpError(400, 'Choose whether tasks are carried over.'); })());

/** The note without its code blocks, which can show tasks as examples. Lines stay where they are. */
function withoutFences(body) {
  let fence = null;
  return body.split('\n').map((line) => {
    const mark = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = null;
      return '';
    }
    if (mark) [, fence] = mark;
    return fence ? '' : line;
  }).join('\n');
}

/** The tasks of a note that are not ticked yet, each once, as "- [ ] ..." without its indent. */
export const openTasks = (body) => [...new Set([...withoutFences(body).matchAll(OPEN_TASK)].map((match) => `- [ ] ${match[1].trimEnd()}`))];

/** The text of a new daily star: the template with its {{words}} filled in, and the carried tasks. */
export function dailyText(template, { date, tasks = [], from = null }) {
  const list = tasks.length ? `${tasks.join('\n')}\n` : '';
  const words = {
    date,
    weekday: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()],
    yesterday: dayAfter(date, -1),
    tomorrow: dayAfter(date, 1),
    tasks: list,
  };
  const filled = template.replace(/\{\{\s*(date|weekday|yesterday|tomorrow|tasks)\s*\}\}/g, (all, word) => words[word]);
  if (!list || /\{\{\s*tasks\s*\}\}/.test(template)) return filled;
  const carried = `## Carried over from [[${from}]]\n\n${list}`;
  return filled.trim() ? `${filled.trimEnd()}\n\n${carried}` : carried;
}

/** Daily stars: one per date, from a template per galaxy, with a month view. */
export function dailyRoutes({ db, docs, index, tree, now }) {
  const router = Router({ mergeParams: true });
  const settingsOf = db.prepare('SELECT template, carry_over AS carryOver FROM daily_settings WHERE galaxy_id = ?');
  const save = db.prepare(`INSERT INTO daily_settings (galaxy_id, template, carry_over, updated_by, updated_at) VALUES (@galaxy, @template, @carryOver, @by, @at)
    ON CONFLICT (galaxy_id) DO UPDATE SET template = @template, carry_over = @carryOver, updated_by = @by, updated_at = @at`);
  const dated = "title GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";
  const lastBefore = db.prepare(`SELECT title, body FROM stars WHERE galaxy_id = ? AND ${dated} AND title < ? ORDER BY title DESC, id LIMIT 1`);
  const inMonth = db.prepare(`SELECT id, title, body FROM stars WHERE galaxy_id = ? AND ${dated} AND title GLOB ? ORDER BY title, id`);

  const settings = (galaxyId) => {
    const found = settingsOf.get(galaxyId);
    return { template: found?.template ?? '', carryOver: found ? Boolean(found.carryOver) : true };
  };

  /** The star of a date: the one there is, or a new one. Only on today's, tasks are carried over. */
  function dayStar(req, res, date) {
    const found = index.resolverFor(req.galaxy.id).resolve(date);
    if (found) return res.json({ id: found, isNew: false });
    if (!mayEdit(req.galaxy.role)) throw new HttpError(403, 'Nobody has lit a star for this day yet, and you can only read this galaxy.');
    const { template, carryOver } = settings(req.galaxy.id);
    let tasks = [];
    let from = null;
    if (carryOver && date === localDate(now(), req.user.timezone)) {
      // What is typed in yesterday's star right now counts too.
      docs.settle(req.galaxy.id);
      const last = lastBefore.get(req.galaxy.id, date);
      if (last) {
        // The template's own tasks are there already.
        const own = new Set(openTasks(dailyText(template, { date })));
        [tasks, from] = [openTasks(last.body).filter((task) => !own.has(task)), last.title];
      }
    }
    const [id] = tree.addAll(req.galaxy.id, req.user.id, [{ path: ['Daily'], title: date, body: dailyText(template, { date, tasks, from }) }]);
    res.status(201).json({ id, isNew: true, carried: tasks.length });
  }

  /** Today's star, which is created when there is none. */
  router.post('/today', (req, res) => dayStar(req, res, localDate(now(), req.user.timezone)));

  router.post('/daily', (req, res) => {
    const { date } = check(req.body ?? {}, { date: dateRule });
    dayStar(req, res, date);
  });

  router.get('/daily', (req, res) => {
    const { month } = check(req.query, { month: monthRule });
    docs.settle(req.galaxy.id);
    const days = inMonth.all(req.galaxy.id, `${month}-[0-9][0-9]`).filter((star) => dateOf(star.title))
      .map(({ id, title, body }) => ({ date: title, id, open: openTasks(body).length, done: body.match(DONE_TASK)?.length ?? 0 }));
    // One star per day: the first, as for a [[link]].
    const seen = new Set();
    res.json({ month, today: localDate(now(), req.user.timezone), days: days.filter((day) => !seen.has(day.date) && seen.add(day.date)) });
  });

  router.get('/daily/settings', (req, res) => res.json(settings(req.galaxy.id)));

  router.put('/daily/settings', needs('editor'), (req, res) => {
    const { template, carryOver } = check(req.body ?? {}, { template: templateRule, carryOver: flag });
    save.run({ galaxy: req.galaxy.id, template, carryOver: carryOver ? 1 : 0, by: req.user.id, at: now().toISOString() });
    res.json(settings(req.galaxy.id));
  });

  return router;
}
