import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { parseAst } from 'rolldown/parseAst';

/** Every name the workspace gives to `space`, in the order it gives them. */
function namesGiven(file) {
  const names = [];
  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;
    const isSpace = (arg) => arg?.type === 'Identifier' && arg.name === 'space';
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.name === 'Object') {
      const [target, what] = node.arguments;
      if (isSpace(target) && node.callee.property.name === 'assign' && what?.type === 'ObjectExpression') {
        for (const property of what.properties) if (property.key) names.push(property.key.name ?? property.key.value);
      }
      if (isSpace(target) && node.callee.property.name === 'defineProperty') names.push(what.value);
    }
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && isSpace(node.left.object)) names.push(node.left.property.name);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(parseAst(fs.readFileSync(file, 'utf8'), { sourceType: 'module' }));
  return names;
}

test('the workspace gives each of its functions one name, so a later one cannot replace an earlier one', () => {
  const names = namesGiven('src/client/js/galaxy/workspace.js');
  assert.ok(names.length > 20, `only found ${names.length}`);
  const twice = names.filter((name, i) => names.indexOf(name) !== i);
  assert.deepEqual(twice, []);
  // A click on a link to a star that does not exist yet lights it.
  assert.ok(names.includes('follow'));
});
