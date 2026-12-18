// Makes an account a super admin, an admin, or a user again: npm run account-type -- name@example.com superadmin
// In HELIOS itself a super admin chooses who is admin, and nobody can make a super admin: that is done here, on the server.
import { ACCOUNT_TYPES, setAccountType } from '../src/server/accounts.js';
import { adminLog } from '../src/server/admin-log.js';
import { DB_FILE } from '../src/server/config.js';
import { openDb } from '../src/server/db.js';

// As HELIOS shows them: ranks from Star Trek.
const NAMES = { user: 'an ensign (user)', admin: 'a captain (admin)', superadmin: 'an admiral (superadmin)' };
const [email, type] = process.argv.slice(2);
if (!email || !ACCOUNT_TYPES.includes(type)) {
  console.error(`Give the email address of the account and its type, one of ${ACCOUNT_TYPES.join(', ')}:`);
  console.error('npm run account-type -- name@example.com superadmin');
  console.error('HELIOS shows them as Ensign, Captain and Admiral.');
  process.exit(1);
}
const db = openDb(DB_FILE);
try {
  const before = db.prepare('SELECT id, display_name, account_type FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  const user = setAccountType({ db, email, type });
  // The Bridge lists it, as done on the server.
  if (before.account_type !== type) adminLog(db).add({ action: 'type', target: before, detail: type });
  console.log(`${user.email} is ${NAMES[user.account_type]} now. It shows after the next sign-in, or when the page is reloaded.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
