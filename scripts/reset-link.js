// Makes a link to choose a new password: npm run reset-link -- name@example.com
// HELIOS sends no email, so the person who runs it hands the link on. It works once, for an hour.
import { RESET_MINUTES, makeResetLink } from '../src/server/accounts.js';
import { DB_FILE } from '../src/server/config.js';
import { openDb } from '../src/server/db.js';

const email = process.argv[2];
if (!email) {
  console.error('Give the email address of the account: npm run reset-link -- name@example.com');
  process.exit(1);
}
const db = openDb(DB_FILE);
try {
  const { token, email: found } = makeResetLink({ db, email });
  const base = process.env.HELIOS_URL || `http://localhost:${Number(process.env.PORT) || 3000}`;
  console.log(`A link for ${found} to choose a new password. It works once, for ${RESET_MINUTES} minutes:`);
  console.log(`${base}/reset/${token}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
