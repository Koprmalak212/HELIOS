import { createHelios } from './app.js';
import { BUNDLED_SUN_DIR, CLIENT, DB_FILE, PICTURES_DIR, sessionSecret, SUN_DIR } from './config.js';
import { openDb } from './db.js';
import { keepSunPhoto } from './sun-photo.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || 'localhost';
const db = openDb(DB_FILE);

// `npm run dev` serves the front end from its source files and reloads the page when they change.
let vite;
if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite');
  vite = (await createServer({ root: CLIENT, server: { middlewareMode: true, ws: { port: port + 20_000 } } })).middlewares;
}

// Webhooks to this computer or the local network only when whoever runs HELIOS allows it.
const webhooks = { allowLocal: process.env.HELIOS_LOCAL_WEBHOOKS === '1' };
const { server, close } = createHelios({ db, secret: sessionSecret(), sunDir: SUN_DIR, picturesDir: PICTURES_DIR, vite, webhooks });
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is already in use. Stop the other program, or pick another port with PORT=3001.`
    : error);
  process.exit(1);
});
server.listen(port, host, () => {
  console.log(`HELIOS is running on http://localhost:${port}`);
  keepSunPhoto({ dir: SUN_DIR, bundled: BUNDLED_SUN_DIR });
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    close();
    server.close();
    db.close();
    process.exit(0);
  });
}
