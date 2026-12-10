import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';

/** A fresh app on an in-memory database and a random port, closed when the test ends. */
export async function startApp(t, options = {}) {
  const db = openDb(':memory:');
  const app = createApp({ db, secret: 'test', bcryptRounds: 4, loginLimit: 1000, registerLimit: 1000, ...options });
  const server = await new Promise((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
    db.close();
  });
  return { db, base: `http://127.0.0.1:${server.address().port}` };
}

/** A browser stand-in: remembers its cookie, sends and receives JSON. */
export function client(base) {
  let cookie = '';
  const send = async (method, path, body, headers = {}) => {
    const response = await fetch(base + path, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), cookie, ...headers },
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

export async function signUp(base, name, settings = {}) {
  const user = client(base);
  const registered = await user.post('/api/register', {
    email: `${name}@example.com`, password: 'correct horse', displayName: name, timezone: 'Europe/Amsterdam',
  });
  if (registered.status !== 201) throw new Error(JSON.stringify(registered.body));
  await user.put('/api/settings', {
    displayName: name, lat: 52.37, lon: 4.9, timezone: 'Europe/Amsterdam', ...settings,
  });
  return user;
}
