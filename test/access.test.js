import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';

/** Every route of the app, as [method, path], read from Express itself so that a new route is never left out. */
function routesOf(stack, prefix = '') {
  const found = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) found.push([method.toUpperCase(), prefix + layer.route.path]);
    } else if (layer.handle?.stack) {
      found.push(...routesOf(layer.handle.stack, prefix + (layer.slash || typeof layer.rawPath !== 'string' ? '' : layer.rawPath)));
    }
  }
  return found;
}

const galaxyRoutes = (server) => routesOf(server.listeners('request')[0].router.stack)
  .filter(([, path]) => path.startsWith('/api/galaxies/:galaxy'));

// Writes that are a person's own business, not the galaxy's: their pins, reminders, saved views and visits, and the daily
// star, which a viewer may open when it is there. Each refuses on its own when a viewer would change the galaxy.
// POST /copies only reads: it asks for the stars by a list that is too long for an address.
const OWN = new Set(['POST /map-views', 'DELETE /map-views/:view', 'POST /property-views', 'DELETE /property-views/:view', 'PUT /pins/:star', 'DELETE /pins/:star',
  'POST /visit', 'POST /visit/left', 'POST /visit/done', 'POST /today', 'POST /daily', 'POST /weekly', 'POST /monthly', 'DELETE /crew/:user', 'DELETE /comments/:comment', 'POST /copies',
  'PUT /stars/:id/tasks/reminder', 'PUT /tasks/reminders',
  // Runs for whoever uses the plugin, to the sites that an owner allowed.
  'POST /plugins/:plugin/request']);

const send = (person, method, path) => {
  if (method === 'GET') return person.get(path);
  if (method === 'DELETE') return person.del(path);
  return person[method.toLowerCase()](path, {});
};

test('nobody outside a galaxy reaches any of its routes, and the answer tells nothing', async (t) => {
  const { server, outsider, galaxy } = await crewed(t);
  const routes = galaxyRoutes(server);
  assert.ok(routes.length > 60, `only ${routes.length} routes found`);
  const missing = (await outsider.get('/api/galaxies/999999/')).body;
  for (const [method, path] of routes) {
    const url = path.replace(':galaxy', galaxy).replace(/:\w+/g, '1');
    const answer = await send(outsider, method, url);
    assert.equal(answer.status, 404, `${method} ${path}`);
    assert.deepEqual(answer.body, missing, `${method} ${path}`);
  }
});

test('a viewer cannot change anything in a galaxy', async (t) => {
  const { server, viewer, owner, galaxy, at } = await crewed(t);
  // Real ids, so that a route which looks up its star or comment before it checks the role cannot hide behind a 404.
  const star = (await owner.post(`${at}/stars`, { title: 'Moon', sectorId: null })).body.id;
  const comment = (await owner.post(`${at}/stars/${star}/comments`, { body: 'Look.' })).body.comment.id;
  const writes = galaxyRoutes(server).filter(([method, path]) => method !== 'GET' && !OWN.has(`${method} ${path.slice('/api/galaxies/:galaxy'.length)}`));
  assert.ok(writes.length > 30, `only ${writes.length} writes found`);
  for (const [method, path] of writes) {
    const url = path.replace(':galaxy', galaxy).replace(/:(id|star)\b/g, star).replace(':comment', comment).replace(/:\w+/g, '1');
    const answer = await send(viewer, method, url);
    assert.equal(answer.status, 403, `${method} ${path}: ${JSON.stringify(answer.body)}`);
  }
  const { body } = await owner.get(`${at}/stars/${star}`);
  assert.equal(body.star.title, 'Moon', 'nothing changed');
});
