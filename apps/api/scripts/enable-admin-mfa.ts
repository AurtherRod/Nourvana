/**
 * Dev helper: enables TOTP MFA for an admin account and prints the secret.
 * Usage (from apps/api):
 *   node --env-file=../../.env ../../node_modules/tsx/dist/cli.mjs scripts/enable-admin-mfa.ts admin@fitbro.local
 * Add the printed secret to an authenticator app, or read the current code from this script's output.
 */
import pg from 'pg';
import { generateTotpSecret, totpCode } from '../src/auth/totp.js';

const email = process.argv[2];
if (!email) throw new Error('Usage: enable-admin-mfa.ts <admin email>');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const secret = generateTotpSecret();
  const { rowCount } = await client.query(
    `UPDATE users SET mfa_secret = $2, mfa_enabled = true
      WHERE lower(email) = lower($1) AND role IN ('support', 'admin', 'super_admin')`,
    [email, secret],
  );
  if (!rowCount) throw new Error(`No admin user found for ${email}`);
  console.log(`MFA enabled for ${email}`);
  console.log(`Secret (base32): ${secret}`);
  console.log(`otpauth://totp/FitBro:${encodeURIComponent(email)}?secret=${secret}&issuer=FitBro`);
  console.log(`Current code: ${totpCode(secret)}`);
} finally {
  await client.end();
}
