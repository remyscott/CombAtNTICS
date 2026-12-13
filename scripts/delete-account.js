// Deletes an account, for when its password is lost: npm run delete-account -- <username>
// Run it where the server's database is (on Render: the service's Shell). It asks you to type the name again
// before deleting; --yes skips that. Everything the account owns goes with it (builds, runs, cosmetics, sessions),
// and the name is free to register again.
import readline from 'node:readline/promises';
import { openDb } from '../src/db.js';
import { createAccounts } from '../src/accounts.js';

const username = process.argv[2];
if (!username) {
  console.error('Usage: npm run delete-account -- <username> [--yes]');
  process.exit(1);
}
if (!process.argv.includes('--yes')) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const again = await rl.question(`This deletes the account ${username} and everything it owns. Type the name again to go on: `);
  rl.close();
  if (again.trim().toLowerCase() !== username.toLowerCase()) {
    console.error('The names do not match: nothing was deleted.');
    process.exit(1);
  }
}
if (createAccounts(openDb()).removeAccount(username)) {
  console.log(`${username} is deleted. The name can be registered again.`);
} else {
  console.error(`No account is named ${username}.`);
  process.exit(1);
}
