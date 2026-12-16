import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { seedStress, STRESS_GALAXY, WIKI_FILE } from '../scripts/seed-stress.js';
import { DEMO } from '../scripts/seed.js';
import { cleanName, starText, titlePath, wikiPages, wikiStars } from '../scripts/wikitext.js';
import { MAX_NAME, nameKey, nameProblem, tagsOf } from '../src/shared/syntax.js';
import { client, startApp } from './helpers.js';

const dump = (...pages) => `# Minecraft Wiki (offline copy)\n\nSource: https://minecraft.wiki - CC BY-NC-SA 3.0\nPages: ${pages.length}\n${
  pages.map(([title, text]) => `\n---\n\n# ${title}\n\n${text}\n`).join('')}`;
const textOf = (title, text) => starText(wikiStars(dump([title, text]))[0]);

test('templates inside a sentence leave their words, so that it has no holes', () => {
  assert.equal(textOf('Creeper', 'One of the most iconic mobs of {{MC}}, also in {{MCD}} as the {{MCD|Jungle Awakens}} DLC and in {{LCE}}.'),
    'One of the most iconic mobs of *Minecraft*, also in *Minecraft Dungeons* as the Jungle Awakens DLC and in Legacy Console Edition.');
  assert.equal(textOf('Apple', 'Restores {{hunger|4}}, has {{health|10}} health and drops {{xp|5}}. {{ctrl|using}} it with {{mouse|left}} or {{xbtn|A}}.'),
    'Restores 4 hunger, has 10 HP health and drops 5 experience. using it with **left** or **A**.');
  assert.equal(textOf('Time', 'Set to {{convert|6000|game tick|minute}}, see {{DCL|equippable}} and {{Command|1=attribute a=b}}. The {{JP|Blaze|ブレイズ|Bureizu}}.'),
    'Set to 6000 game tick, see `equippable` and `/attribute a=b`. The Blaze.');
});

test('a heading with nothing under it is left out, with the headings in it', () => {
  assert.equal(textOf('Tower', '== Use ==\n=== Top ===\nText\n=== Side ===\n{{unknown}}\n== Gallery ==\n<gallery>\nA.png|One\n</gallery>\n=== Arena ===\n<gallery>\nB.png\n</gallery>\n[[Category:Towers]]'),
    '## Use\n\n### Top\n\nText\n\n#towers');
  assert.equal(textOf('Code', '== Use ==\n<pre>\n# one\n# two\n</pre>'), '## Use\n\n```\n# one\n# two\n```');
});

test('letters right after a link belong to its words, as in the wiki', () => {
  assert.equal(textOf('Creeper', '[[Creeper]]s [[explode]]d near [[Block|block]]s, [[Stone]]-like and [[TNT]]X.'),
    '[[Creeper|Creepers]] [[explode|exploded]] near [[Block|blocks]], [[Stone]]-like and [[TNT]]X.');
});

test('a list item of which nothing is left goes, and does not make a heading of the line above it', () => {
  assert.equal(textOf('Loot', 'It drops:\n* {{drop|Item|Gunpowder}}\n* [[String]]\n** {{drop|Item|Disc}}\n\n<pre>\n-\n</pre>'), 'It drops:\n- [[String]]\n\n```\n-\n```');
});

test('a wiki page becomes markdown, with its categories as tags', () => {
  const text = textOf('Stone', [
    '{{about|the block|the item|Stone (item)}}',
    '\'\'\'Stone\'\'\' is a common [[block]] in the [[Overworld|overworld]], see \'\'[[Minecraft: Java Edition]]\'\'.<ref>{{cite|url=x}}</ref>',
    '[[File:Stone.png|thumb|A [[stone]] block]]',
    '== Obtaining ==',
    '* Mined with a [[pickaxe]]',
    '** drops [[cobblestone]]',
    '# first',
    'More on [https://minecraft.wiki the wiki] and [[Tutorial:Mining|mining]].',
    'A colour like #00ff00 is no tag.',
    '[[Category:Natural blocks]] [[de:Stein]]',
  ].join('\n'));
  assert.equal(text, [
    '**Stone** is a common [[block]] in the [[Overworld|overworld]], see *[[Minecraft - Java Edition|Minecraft: Java Edition]]*.',
    '',
    '## Obtaining',
    '',
    '- Mined with a [[pickaxe]]',
    '  - drops [[cobblestone]]',
    '1. first',
    '',
    'More on [the wiki](<https://minecraft.wiki>) and mining.',
    'A colour like \\#00ff00 is no tag.',
    '',
    '#natural-blocks',
  ].join('\n'));
  assert.deepEqual(tagsOf(text), ['natural-blocks']);
});

test('templates it knows become text or links, the others are left out', () => {
  assert.equal(textOf('Ore', 'Use {{BlockLink|Iron Ore}} with {{cmd|give @s stone}} in {{JE}}.{{Infobox|x=1}}'),
    'Use [[Iron Ore]] with `/give @s stone` in Java Edition.');
  assert.equal(textOf('Ore', '{{HistoryTable\n|{{HistoryLine|java}}\n|{{HistoryLine||1.0|Added ore.}}\n|{{HistoryLine||1.1|dev=Pre|Changed [[ore]].}}}}'),
    '**Java Edition**\n- 1.0: Added ore.\n- 1.1 (Pre): Changed [[ore]].');
  assert.equal(textOf('Ore', '{{main|Smelting}}'), '*Main article: [[Smelting]]*');
});

test('a table becomes a markdown table, with the | in a cell written as \\|', () => {
  const text = textOf('Paths', '{| class="wikitable"\n! System !! Place\n|-\n| style="x" | Windows || {{code|a|b}}\n|-\n| [[macOS|Mac]]\n| ~/x\n|}');
  assert.equal(text, '| System | Place |\n| --- | --- |\n| Windows | `a` |\n| [[macOS\\|Mac]] | ~/x |');
});

test('a page below another page is in a sector, and its links find it', () => {
  assert.deepEqual(titlePath('Advancement/Conditions/block'), ['Advancement', 'Conditions', 'block']);
  assert.equal(cleanName('How did we get here? (block)'), 'How did we get here\uff1f (block)');
  assert.equal(cleanName('.minecraft'), '\u2024minecraft');
  assert.equal(cleanName('Minecraft "Pretty Scary" 1.4: Trailer'), 'Minecraft \'Pretty Scary\' 1.4 - Trailer');
  assert.equal(cleanName('Con'), 'Con page');
  const stars = wikiStars(dump(['Stone', 'See [[/Gallery]] and [[Stone/Gallery#Old|old ones]].'], ['Stone/Gallery', 'Back to [[../]] or [[Stone]].'], ['stone', 'Twice']));
  assert.deepEqual(stars.map(({ path: where, title }) => [where, title]), [[[], 'Stone'], [['Stone'], 'Gallery'], [[], 'stone 2']]);
  assert.equal(starText(stars[0]), 'See [[Stone/Gallery|Gallery]] and [[Stone/Gallery#Old|old ones]].');
});

test('the Minecraft Wiki that comes with HELIOS gives 14,401 stars that can all be added', () => {
  const copy = zlib.gunzipSync(fs.readFileSync(WIKI_FILE)).toString('utf8');
  assert.equal(wikiPages(copy).length, 14_401);
  const stars = wikiStars(copy);
  assert.equal(stars.length, 14_401);
  const keys = new Set(stars.map((star) => [...star.path, star.title].map(nameKey).join('/')));
  assert.equal(keys.size, stars.length);
  for (const name of stars.flatMap((star) => [...star.path, star.title])) {
    assert.ok(name.length <= MAX_NAME && !nameProblem(name), name);
  }
  assert.ok(Math.max(...stars.map((star) => star.path.length)) <= 12);
});

test('the stress test galaxy is shared by the demo users, and its links are lit', async (t) => {
  const { base, db } = await startApp(t);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-wiki-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const source = path.join(folder, 'wiki.md.gz');
  fs.writeFileSync(source, zlib.gzipSync(dump(
    ['Stone', '\'\'\'Stone\'\'\' is a [[block]] in the [[Overworld]]. See [[/Gallery|its gallery]].\n[[Category:Natural blocks]]'],
    ['Stone/Gallery', 'Pictures of [[stone]].'],
    ['Overworld', 'Full of {{BlockLink|Stone}}.'],
    ['Minecraft', 'A game.'],
  )));

  assert.equal(seedStress(db, { source, bcryptRounds: 4 }), 5);
  for (const { email, password, role } of DEMO) {
    const user = client(base);
    await user.post('/api/login', { email, password });
    const galaxy = (await user.get('/api/galaxies')).body.galaxies.find((one) => one.name === STRESS_GALAXY);
    assert.deepEqual([galaxy.stars, galaxy.role, galaxy.crew], [5, role, 2]);
  }
  const links = db.prepare(`SELECT s.title, l.target, l.to_id IS NOT NULL AS isLit FROM star_links l JOIN stars s ON s.id = l.from_id
    ORDER BY s.title, l.target`).all().map(({ title, target, isLit }) => [title, target, Boolean(isLit)]);
  assert.deepEqual(links, [
    ['About this galaxy', 'minecraft', true],
    ['Gallery', 'stone', true],
    ['Overworld', 'stone', true],
    ['Stone', 'block', false],
    ['Stone', 'overworld', true],
    ['Stone', 'stone/gallery', true],
  ]);

  const count = () => db.prepare('SELECT count(*) FROM stars').pluck().get();
  const before = count();
  assert.equal(seedStress(db, { source, bcryptRounds: 4 }), 0);
  assert.equal(seedStress(db, { source, bcryptRounds: 4, isReset: true }), 5);
  assert.equal(count(), before);
});
