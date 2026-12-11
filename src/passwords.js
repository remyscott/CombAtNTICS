// Password proofs and the hashes stored from them.
// The browser never sends a password, only a proof of it: PBKDF2 of the password with the settings below, worked out by
// passwordProof in public/js/auth-client.js (which reads them from GET /api/auth-config). The server stores
// scrypt(proof, a salt of the account's own), so a leaked database holds nothing that can sign in. The PBKDF2 salt is
// shared because a proof has to be worked out before the server is asked anything.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

export const SALT = 'combantics-password-v1', ITERATIONS = 100_000, BYTES = 32;
const HASH_BYTES = 64;
const pbkdf2 = promisify(crypto.pbkdf2);
// Async scrypt runs on the libuv pool, so a burst of sign-ins does not stall the game loop.
const scrypt = promisify(crypto.scrypt);

export const proofOf = async (password) => (await pbkdf2(password, SALT, ITERATIONS, BYTES, 'sha256')).toString('hex');

const PROOF = new RegExp(`^[0-9a-f]{${BYTES * 2}}$`);
export const isProof = (value) => typeof value === 'string' && PROOF.test(value);

export async function hashProof(proof, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: (await scrypt(proof, salt, HASH_BYTES)).toString('hex') };
}

export async function verifyProof(proof, salt, hash) {
  const stored = Buffer.from(hash, 'hex');
  const actual = await scrypt(proof, salt, HASH_BYTES);
  return stored.length === actual.length && crypto.timingSafeEqual(stored, actual);
}
