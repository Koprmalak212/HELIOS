import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SourceError } from '../src/shared/formula.js';
import { asText, readQuery, runQuery } from '../src/shared/query.js';

const STARS = [
  { id: 1, title: 'Clients', path: ['Clients'], tags: [], properties: {}, createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' },
  { id: 2, title: 'Acme', path: ['Clients'], tags: ['type/client', 'big'], properties: { status: 'open', size: '10', since: '2025-03-01', 'template-type': 'a', owner: '[[Mia]]' }, createdAt: '2026-02-01T10:00:00.000Z', updatedAt: '2026-12-15T23:30:00.000Z' },
  { id: 3, title: 'Beta 10', path: ['Clients', 'Old'], tags: ['type/client'], properties: { status: 'Done', size: '9', people: ['Ann', 'Bo'] }, createdAt: '2026-03-01T10:00:00.000Z', updatedAt: '2026-06-01T10:00:00.000Z' },
  { id: 4, title: 'Beta 9', path: [], tags: ['typewriter'], properties: { status: 'wip', size: '100' }, createdAt: '2026-04-01T10:00:00.000Z', updatedAt: '2026-12-16T08:00:00.000Z' },
];
const ABOUT = { self: STARS[1], today: '2026-12-16', time: '12:00', local: (iso) => iso.slice(0, 16).replace('T', ' ') };
const ask = (source) => runQuery(readQuery(source), STARS, ABOUT);
const names = (rest) => ask(`TABLE WITHOUT ID file.name ${rest}`).rows.map(({ cells }) => cells[0]);

test('a table as people write them in Dataview', () => {
  const { kind, head, rows } = ask('TABLE WITHOUT ID file.link AS "Client", file.mtime AS Changed\nFROM "Clients"\nWHERE file.name != "Clients"\nSORT file.name ASC');
  assert.equal(kind, 'table');
  assert.deepEqual(head, ['Client', 'Changed']);
  assert.deepEqual(rows, [
    { star: 2, cells: [{ star: 2, title: 'Acme' }, { date: '2026-12-15', time: '23:30' }] },
    { star: 3, cells: [{ star: 3, title: 'Beta 10' }, { date: '2026-06-01', time: '10:00' }] },
  ]);
  assert.deepEqual(ask('TABLE\nFROM "Clients/Old"'), { kind: 'table', head: ['Star'], rows: [{ star: 3, cells: [{ star: 3, title: 'Beta 10' }] }] });
  assert.deepEqual(ask('table template-type, length(people) as "How many" from #type/client').rows.map(({ cells }) => cells.slice(1)), [['a', 0], [null, 2]]);
  assert.deepEqual(ask('LIST status FROM #big').rows[0].cells, [{ star: 2, title: 'Acme' }, 'open']);
});

test('where stars come from, and which of them fit', () => {
  for (const [rest, found] of [
    ['FROM ""', ['Clients', 'Acme', 'Beta 10', 'Beta 9']],
    ['FROM "clients" AND -"Clients/Old"', ['Clients', 'Acme']],
    ['FROM #type', ['Acme', 'Beta 10']],
    ['FROM #type and (#big or "Nowhere")', ['Acme']],
    ['FROM "Clients/Acme"', ['Acme']],
    ['WHERE status = "open" OR status = "wip"', ['Acme', 'Beta 9']],
    ['WHERE !status', ['Clients']],
    ['WHERE size >= 10 AND size < 100', ['Acme']],
    ['WHERE since >= date("2025-01-01")', ['Acme']],
    ['WHERE since < date(today) - dur(1 year)', ['Clients', 'Acme', 'Beta 10', 'Beta 9']],
    ['WHERE since and since < date(today) - dur(1 year)', ['Acme']],
    ['WHERE file.mday >= date(today) - dur(1 day)', ['Acme', 'Beta 9']],
    ['WHERE contains(people, "Bo")', ['Beta 10']],
    ['WHERE icontains(file.name, "BETA") and file.folder = ""', ['Beta 9']],
    ['WHERE contains(file.tags, "#big")', ['Acme']],
    ['WHERE owner = [[Mia]]', ['Acme']],
    ['WHERE size SORT size DESC', ['Beta 9', 'Acme', 'Beta 10']],
    ['WHERE size SORT file.name', ['Acme', 'Beta 9', 'Beta 10']],
    ['SORT default(size, 0) asc, file.name LIMIT 2', ['Clients', 'Beta 10']],
    ['WHERE file.name != this.file.name and status', ['Beta 10', 'Beta 9']],
    ['WHERE this.status = status', ['Acme']],
    ['\n// a remark\nLIMIT 1', ['Clients']],
  ]) assert.deepEqual(names(rest), found, rest);
});

test('GROUP BY puts stars together, and what comes after it is about the groups', () => {
  const { head, rows } = ask('TABLE length(rows) AS "How many", rows.file.link FROM #type/client OR "" WHERE size GROUP BY size > 9 AS Large SORT key DESC');
  assert.deepEqual(head, ['Large', 'How many', 'rows.file.link']);
  assert.deepEqual(rows.map(({ cells }) => [cells[0], cells[1], asText(cells[2])]), [[true, 2, 'Acme, Beta 9'], [false, 1, 'Beta 10']]);
  assert.deepEqual(ask('TABLE WITHOUT ID length(rows), status GROUP BY status WHERE status LIMIT 2').rows.map(({ cells }) => cells), [[1, 'Done'], [1, 'open']]);
  assert.equal(ask('LIST rows.title GROUP BY file.folder').rows.length, 3);
});

test('values are calculated, and never run', () => {
  const value = (of) => ask(`TABLE WITHOUT ID ${of} FROM #big`).rows[0].cells[0];
  assert.equal(value('size * 2 + 1'), 21);
  assert.equal(value('size / 0'), null);
  assert.equal(value('status + "!"'), 'open!');
  assert.equal(value('upper(status)'), 'OPEN');
  assert.equal(value('choice(size > 5, "big", "small")'), 'big');
  assert.equal(value('dateformat(since, "dd-MM-yyyy")'), '01-03-2025');
  assert.equal(asText(value('since + dur(1 month)')), '2025-04-01');
  assert.equal(asText(value('date(eom)')), '2026-12-31');
  assert.equal(value('constructor'), null);
  assert.equal(value('join(["a", 2], " and ")'), 'a and 2');
});

test('what HELIOS does not know says so in words', () => {
  for (const [source, words] of [
    ['', /starts with TABLE or LIST/], ['TASK FROM #x', /Tasks page/], ['CALENDAR file.day', /CALENDAR does not work/], ['SELECT *', /starts with TABLE or LIST/],
    ['TABLE a FLATTEN b', /FLATTEN does not work/], ['TABLE a GROUP x', /After GROUP comes BY/], ['TABLE evil(1)', /does not know the function evil/], ['TABLE constructor("x")', /does not know the function/],
    ['TABLE file.inlinks', /does not know file\.inlinks/], ['TABLE a FROM [[X]]', /link to a star/], ['TABLE a FROM', /After FROM/], ['TABLE a WHERE (b', /should be a “\)”/],
    ['TABLE a WHERE <% tp %>', /does not understand it near “%/], ['TABLE a LIMIT x', /After LIMIT/], ['TABLE a b', /does not understand/], ['TABLE WITHOUT ID', /needs something to show/],
    [`TABLE ${'('.repeat(500)}a`, /too many brackets/], [`TABLE ${'a'.repeat(5000)}`, /too long/], ['TABLE dur(soon)', /not a time/], ['LIST WHERE a =', /stops too early/],
  ]) {
    assert.throws(() => runQuery(readQuery(source), STARS, ABOUT), (error) => error instanceof SourceError && words.test(error.message), source.slice(0, 40));
  }
});
