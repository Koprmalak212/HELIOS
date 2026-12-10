import { createApp } from './app.js';
import { DB_FILE, sessionSecret } from './config.js';
import { openDb } from './db.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || 'localhost';
const db = openDb(DB_FILE);

const server = createApp({ db, secret: sessionSecret() }).listen(port, host, (error) => {
  if (error) {
    console.error(error.code === 'EADDRINUSE'
      ? `Port ${port} is already in use. Stop the other program, or pick another port with PORT=3001.`
      : error);
    process.exit(1);
  }
  console.log(`HELIOS is running on http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    db.close();
    process.exit(0);
  });
}
