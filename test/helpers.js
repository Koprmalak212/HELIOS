import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHelios } from '../src/server/app.js';
import { openDb } from '../src/server/db.js';

/** A fresh app on an in-memory database and a random port, closed when the test ends. */
export async function startApp(t, options = {}) {
  const db = openDb(':memory:');
  const picturesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-pictures-'));
  // Only made when a test makes a server backup.
  const serverBackupsDir = `${picturesDir}-server-backups`;
  const { server, close, ...app } = createHelios({ db, secret: 'test', bcryptRounds: 4, loginLimit: 1000, registerLimit: 1000, picturesDir, serverBackupsDir, ...options });
  // The tests and the server share one process. While a test builds a large zip, neither runs, and a connection that
  // was idle for the 5 seconds Node allows could be closed by the server just as the test sends on it again.
  server.keepAliveTimeout = 60_000;
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => {
    close();
    server.closeAllConnections();
    server.close();
    db.close();
    fs.rmSync(picturesDir, { recursive: true, force: true });
    fs.rmSync(serverBackupsDir, { recursive: true, force: true });
  });
  return { ...app, db, server, picturesDir, serverBackupsDir, base: `http://127.0.0.1:${server.address().port}` };
}

/** A browser stand-in: remembers its cookie, sends and receives JSON. */
export function client(base) {
  let cookie = '';
  const send = async (method, path, body, headers = {}) => {
    const response = await fetch(base + path, {
      method,
      // A type of its own, as text/plain, replaces JSON.
      headers: { ...(body === undefined || Object.keys(headers).some((name) => name.toLowerCase() === 'content-type') ? {} : { 'Content-Type': 'application/json' }), cookie, ...headers },
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    });
    const set = response.headers.getSetCookie().find((c) => c.startsWith('helios.sid='));
    if (set) cookie = set.split(';')[0];
    const raw = await response.text();
    const isJson = response.headers.get('content-type')?.includes('json');
    return { status: response.status, headers: response.headers, setCookie: set, body: isJson ? JSON.parse(raw) : raw };
  };
  return {
    get: (path, headers) => send('GET', path, undefined, headers),
    post: (path, body, headers) => send('POST', path, body, headers),
    put: (path, body, headers) => send('PUT', path, body, headers),
    del: (path, headers) => send('DELETE', path, undefined, headers),
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
  };
}

export async function signUp(base, name) {
  const user = client(base);
  const registered = await user.post('/api/register', {
    email: `${name}@example.com`, password: 'correct horse', displayName: name, timezone: 'Europe/Amsterdam',
  });
  if (registered.status !== 201) throw new Error(JSON.stringify(registered.body));
  return user;
}

/** Puts somebody in the crew of a galaxy, through an invite link. */
export async function join(owner, galaxyId, guest, role) {
  const { body } = await owner.post(`/api/galaxies/${galaxyId}/invites`, { email: 'guest@example.com', role });
  return guest.post(`/api/invites/${body.invite.token}/accept`);
}

/** One galaxy with an owner, an editor and a viewer, and an outsider with a galaxy of their own. */
export async function crewed(t, options) {
  const app = await startApp(t, options);
  const { base } = app;
  const [owner, editor, viewer, outsider] = await Promise.all(['owner', 'editor', 'viewer', 'outsider'].map((name) => signUp(base, name)));
  const galaxy = (await owner.post('/api/galaxies', { name: 'Secret galaxy' })).body.galaxy.id;
  await join(owner, galaxy, editor, 'editor');
  await join(owner, galaxy, viewer, 'viewer');
  const elsewhere = (await outsider.post('/api/galaxies', { name: 'Elsewhere' })).body.galaxy.id;
  return { ...app, owner, editor, viewer, outsider, galaxy, elsewhere, at: `/api/galaxies/${galaxy}` };
}
