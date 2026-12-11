// Makes an account an admin: npm run make-admin -- <username>
import { openDb } from '../src/db.js';
import { createAccounts } from '../src/accounts.js';

const username = process.argv[2];
if (!username) {
  console.error('Usage: npm run make-admin -- <username>');
  process.exit(1);
}
if (createAccounts(openDb()).setRole(username, 'admin')) {
  console.log(`${username} is now an admin.`);
} else {
  console.error(`No account is named ${username}.`);
  process.exit(1);
}
