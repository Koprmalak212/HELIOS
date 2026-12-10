import { Router } from 'express';
import { linkReader } from '../links.js';
import { localDate } from '../time.js';
import { publicUser } from './auth.js';
import { ENTRY_SELECT, presentEntry } from './entries.js';

const DONE = { yes: 'Yes', partly: 'Partly', no: 'No' };
const dayTitle = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const writtenAt = ({ date, written }) => (written.date === date ? written.time : `${written.date} ${written.time}`);

function entryMarkdown(entry) {
  const facts = entry.kind === 'morning' ? [
    ['Mood', `${entry.mood}/5`],
    ['Energy', `${entry.energy}/5`],
    ['Slept', entry.sleepHours !== null && `${entry.sleepHours} h`],
    ['Today I want to', entry.intention],
  ] : [
    ['Day', `${entry.rating}/5`],
    ['Intention done', DONE[entry.intentionDone]],
    ['One win', entry.win],
    ['About', entry.event && `${entry.event.title} (${entry.event.date})`],
  ];
  return [
    `### ${entry.kind === 'morning' ? 'Morning check-in' : 'Evening wrap-up'} (${writtenAt(entry)})`,
    facts.filter(([, value]) => value).map(([name, value]) => `- ${name}: ${value}`).join('\n'),
    entry.title && `#### ${entry.title}`,
    entry.note,
  ].filter(Boolean).join('\n\n');
}

export function toMarkdown({ profile, exportedAt, entries, events }) {
  const days = [...new Set([...entries, ...events].map(({ date }) => date))].sort();
  const entriesOn = Map.groupBy(entries, ({ date }) => date);
  const eventsOn = Map.groupBy(events, ({ date }) => date);
  const sections = days.map((date) => [
    `## ${dayTitle.format(new Date(`${date}T00:00:00Z`)).replaceAll(',', '')}`,
    eventsOn.has(date) && `### Events\n\n${eventsOn.get(date)
      .map((event) => `- ${event.time ? `${event.time} ` : ''}${event.title}${event.source === 'ics' ? ' (imported)' : ''}`).join('\n')}`,
    ...(entriesOn.get(date) ?? []).map(entryMarkdown),
  ].filter(Boolean).join('\n\n'));
  return `${[`# HELIOS journal of ${profile.displayName}`, `Exported on ${exportedAt.slice(0, 10)}.`, ...sections].join('\n\n')}\n`;
}

export function exportRoutes({ db, now }) {
  const router = Router();
  const entriesOf = db.prepare(`${ENTRY_SELECT} WHERE e.user_id = ? ORDER BY e.date, e.kind DESC`);
  const eventsOf = db.prepare(`SELECT id, date, time, title, source, created_at AS createdAt FROM events
    WHERE user_id = ? ORDER BY date, time IS NOT NULL, time, id`);
  const tagsOf = db.prepare(`SELECT et.entry_id, t.name FROM tags t JOIN entry_tags et ON et.tag_id = t.id
    WHERE t.user_id = ? ORDER BY t.name`);
  const linksOf = linkReader(db);

  // One transaction, so an entry saved halfway through cannot end up half in the file.
  const collect = db.transaction((user) => {
    const tags = Map.groupBy(tagsOf.all(user.id), (row) => row.entry_id);
    return {
      app: 'HELIOS',
      exportedAt: now().toISOString(),
      profile: { ...publicUser(user), createdAt: user.created_at },
      entries: entriesOf.all(user.id).map((row) => ({
        ...presentEntry(row, user),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        tags: (tags.get(row.id) ?? []).map(({ name }) => name),
        ...linksOf(row, user.id),
      })),
      events: eventsOf.all(user.id),
    };
  });

  const send = (extension, type, write) => (req, res) => {
    res.attachment(`helios-${localDate(now(), req.user.timezone)}.${extension}`);
    res.type(type).send(write(collect(req.user)));
  };
  router.get('/export.json', send('json', 'application/json', (data) => JSON.stringify(data, null, 2)));
  router.get('/export.md', send('md', 'text/markdown; charset=utf-8', toMarkdown));

  return router;
}
