// Turns off two-step sign-in for an account: npm run two-step-off -- name@example.com
// For somebody who lost both their authenticator app and their recovery codes, when no admiral can do it on the Bridge.
import { adminLog } from '../src/server/admin-log.js';
import { DB_FILE } from '../src/server/config.js';
import { openDb } from '../src/server/db.js';
import { twoStep } from '../src/server/two-step.js';

const email = process.argv[2];
if (!email) {
  console.error('Give the email address or username of the account: npm run two-step-off -- name@example.com');
  process.exit(1);
}
const db = openDb(DB_FILE);
try {
  const user = db.prepare('SELECT id, email, display_name FROM users WHERE email = ?').get(email.trim().toLowerCase());
  const steps = twoStep(db);
  if (!user) {
    console.error(`There is no account ${email}.`);
    process.exitCode = 1;
  } else if (!steps.isOn(user.id)) {
    console.log(`${user.email} signs in without a code already.`);
  } else {
    steps.turnOff(user.id);
    adminLog(db).add({ action: 'two-step-off', target: user });
    console.log(`${user.email} signs in with only the password now. They can turn two-step sign-in on again in Settings.`);
  }
} finally {
  db.close();
}
