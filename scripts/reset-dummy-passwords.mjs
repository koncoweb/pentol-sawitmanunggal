/**
 * Sinkronkan ulang password akun dummy dengan kredensial yang didokumentasikan
 * di CREDENTIALS.md dan app/setup-users.tsx.
 *
 * Jalankan dari root project:
 *   node scripts/reset-dummy-passwords.mjs          # reset hash lalu verifikasi
 *   node scripts/reset-dummy-passwords.mjs --check  # hanya verifikasi sign-in
 *
 * Script memakai DATABASE_URL (atau EXPO_PUBLIC_NEON_DATABASE_URL) dari .env
 * dan ENDPOINT auth dari EXPO_PUBLIC_NEON_AUTH_URL.
 */

import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { Client } from '@neondatabase/serverless';
import { hashPassword } from 'better-auth/crypto';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// Jaga agar daftar ini tetap sama dengan app/setup-users.tsx dan CREDENTIALS.md.
const dummyAccounts = [
  { email: 'krani.panen@sawitmanunggal.com', password: 'panen123' },
  { email: 'krani.buah@sawitmanunggal.com', password: 'buah123' },
  { email: 'mandor@sawitmanunggal.com', password: 'mandor123' },
  { email: 'asisten@sawitmanunggal.com', password: 'asisten123' },
  { email: 'estate@sawitmanunggal.com', password: 'estate123' },
  { email: 'regional@sawitmanunggal.com', password: 'regional123' },
  { email: 'nurrahman.hakim@sawitmanunggal.com', password: 'rahina112218' },
];

const checkOnly = process.argv.includes('--check');
const origin = 'https://pentol.sawitmanunggal.com';

function loadEnv() {
  const env = {};
  const raw = readFileSync(join(projectRoot, '.env'), 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) {
      env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
  return env;
}

async function signIn(authUrl, email, password) {
  const response = await fetch(`${authUrl}/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email, password }),
  });
  return response.status;
}

async function main() {
  const env = loadEnv();
  const databaseUrl = env.DATABASE_URL || env.EXPO_PUBLIC_NEON_DATABASE_URL;
  const authUrl = env.EXPO_PUBLIC_NEON_AUTH_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL / EXPO_PUBLIC_NEON_DATABASE_URL tidak ditemukan di .env');
  }
  if (!authUrl) {
    throw new Error('EXPO_PUBLIC_NEON_AUTH_URL tidak ditemukan di .env');
  }

  if (!checkOnly) {
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      for (const account of dummyAccounts) {
        const hash = await hashPassword(account.password);
        const result = await client.query(
          `UPDATE neon_auth.account a
           SET password = $1, "updatedAt" = now()
           FROM neon_auth.user u
           WHERE a."userId" = u.id
             AND lower(u.email) = lower($2)
             AND a."providerId" = 'credential'
           RETURNING a.id`,
          [hash, account.email]
        );

        if (result.rowCount === 0) {
          console.warn(`LEWATI ${account.email}: akun credential tidak ditemukan`);
        } else {
          console.log(`RESET  ${account.email}`);
        }
      }
    } finally {
      await client.end();
    }
  }

  let failed = 0;
  for (const account of dummyAccounts) {
    const status = await signIn(authUrl, account.email, account.password);
    if (status === 200) {
      console.log(`OK     ${account.email}`);
    } else {
      failed += 1;
      console.error(`GAGAL  ${account.email} (HTTP ${status})`);
    }
  }

  if (failed > 0) {
    throw new Error(`${failed} akun dummy masih gagal login`);
  }
  console.log('\nSemua akun dummy berhasil login.');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
