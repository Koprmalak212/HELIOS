import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO, GALAXIES, seed } from '../scripts/seed.js';
import { readChart, seriesOf, starRows, tableFor } from '../src/shared/chart.js';
import { readGraph } from '../src/shared/graph.js';
import { render } from '../src/shared/markdown.js';
import { mathTree } from '../src/shared/math.js';
import { propertiesOf, tagsOf } from '../src/shared/syntax.js';
import { client, signUp, startApp } from './helpers.js';

test('the demo has two users who share galaxies of linked stars', async (t) => {
  const { base, db } = await startApp(t);
  const visitor = await signUp(base, 'visitor');
  await visitor.post('/api/galaxies', { name: 'Solar System' });
  const added = seed(db, { bcryptRounds: 4 });
  assert.deepEqual(Object.keys(added), ['Solar System', 'Math Display']);
  assert.ok(Object.values(added).every((stars) => stars >= 30));
  for (const { email, password, role } of DEMO) {
    const user = client(base);
    assert.equal((await user.post('/api/login', { email, password })).status, 200);
    const { galaxies } = (await user.get('/api/galaxies')).body;
    assert.deepEqual(galaxies.map((galaxy) => [galaxy.name, galaxy.role, galaxy.crew]).sort(), [['Math Display', role, 2], ['Solar System', role, 2]]);
  }
  // Only these are missing on purpose: the notes of the Solar System invite you to light them.
  assert.deepEqual(db.prepare('SELECT DISTINCT target FROM star_links WHERE to_id IS NULL ORDER BY target').pluck().all(), ['dragonfly', 'europa clipper']);

  const everything = () => ['users', 'galaxies', 'stars'].map((table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get());
  const before = everything();
  assert.deepEqual(seed(db, { bcryptRounds: 4 }), { 'Solar System': 0, 'Math Display': 0 });
  assert.deepEqual(everything(), before);
  assert.deepEqual(seed(db, { bcryptRounds: 4, isReset: true }), added);
  assert.deepEqual(everything(), before);
  // Making one of them new leaves the other one as it is.
  const idOf = (name) => db.prepare('SELECT max(id) FROM galaxies WHERE name = ?').pluck().get(name);
  const [solar, math] = [idOf('Solar System'), idOf('Math Display')];
  assert.deepEqual(seed(db, { bcryptRounds: 4, isReset: true, only: 'Math Display' }), { 'Math Display': added['Math Display'] });
  assert.equal(idOf('Solar System'), solar);
  assert.notEqual(idOf('Math Display'), math);
  assert.equal((await visitor.get('/api/galaxies')).body.galaxies.length, 1);
});

test('everything in Math Display can be drawn', () => {
  const { notes } = GALAXIES.find(({ name }) => name === 'Math Display');
  const stars = notes.map(([sector, , body]) => ({ sectorId: sector || null, tags: tagsOf(body), properties: propertiesOf(body) }));
  const drawn = { math: 0, graph: 0, chart: 0, mermaid: 0 };
  const types = new Set();
  const formulas = [];
  const answers = [];
  for (const [, title, body] of notes) {
    const look = (node) => {
      if (typeof node === 'string') return assert.doesNotMatch(node, /\$/, `an equation in “${title}” that is not read as one: ${node}`);
      const { tag, attrs = {}, children = [] } = node;
      if (tag in drawn) drawn[tag] += 1;
      try {
        if (tag === 'math') mathTree(attrs.tex, attrs.isBlock, 'mathml');
        if (tag === 'graph') formulas.push(...readGraph(attrs.source, attrs).functions.map(({ name }) => name));
        if (tag === 'answer') answers.push(children.join(''));
        if (tag === 'chart') {
          const chart = readChart(attrs.source);
          types.add(chart.type);
          const rows = chart.rows ?? (chart.from === 'table' ? tableFor(chart, attrs.tables) : starRows(chart, stars, (sector) => sector));
          assert.ok(seriesOf(chart, rows).series[0].values.every((value) => value !== null), 'a row without a number');
        }
      } catch (error) {
        assert.fail(`${tag} in “${title}”: ${error.message}`);
      }
      // What somebody can copy from a page stands in code, and there a $ is a $.
      if (!['code', 'pre'].includes(tag)) children.forEach(look);
    };
    render(body).forEach(look);
  }
  assert.ok(drawn.math > 150 && drawn.graph > 25 && drawn.chart >= 15 && drawn.mermaid === 2, JSON.stringify(drawn));
  assert.deepEqual([...types].sort(), ['bar', 'line', 'pie', 'scatter']);
  assert.ok(answers.filter(Boolean).length >= 8 && !answers.includes('no answer'), answers.join(' | '));
  // Every function that a graph knows is in one of them.
  const all = formulas.join(' ');
  for (const name of ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'sqrt', 'cbrt', 'exp', 'ln', 'log', 'log2', 'floor', 'ceil', 'round', 'sign', 'abs', 'min', 'max']) {
    assert.match(all, new RegExp(`(?<![a-z])${name}\\(`), name);
  }
});
