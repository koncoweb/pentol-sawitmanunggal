import crypto from 'crypto';
import fs from 'fs';
import { Client } from '@neondatabase/serverless';

const envPath = new URL('../.env', import.meta.url);
const env = Object.fromEntries(
  fs.readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line && !line.trim().startsWith('#') && line.includes('='))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, '')];
    })
);

const databaseUrl = env.EXPO_PUBLIC_NEON_DATABASE_URL;
const privateKey = env.IMAGEKIT_PRIVATE_KEY || env.EXPO_PUBLIC_IMAGEKIT_PRIVATE_KEY;
const publicKey = env.EXPO_PUBLIC_IMAGEKIT_PUBLIC_KEY;

if (!databaseUrl || !privateKey || !publicKey) {
  console.log(JSON.stringify({ ok: false, message: 'database url, public key, or private key missing' }));
  process.exit(1);
}

const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  await client.query(`
    CREATE TABLE IF NOT EXISTS app_secrets (
      name text PRIMARY KEY,
      value text NOT NULL
    )
  `);
  await client.query('REVOKE ALL ON TABLE app_secrets FROM PUBLIC');
  await client.query(`
    CREATE OR REPLACE FUNCTION imagekit_upload_signature(token text, expire text)
    RETURNS text
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $$
      SELECT encode(
        hmac(
          convert_to(token || expire, 'utf8'),
          convert_to(value, 'utf8'),
          'sha1'
        ),
        'hex'
      )
      FROM app_secrets
      WHERE name = 'imagekit_private_key'
    $$
  `);
  await client.query(
    `INSERT INTO app_secrets (name, value)
     VALUES ('imagekit_private_key', $1)
     ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`,
    [privateKey]
  );

  const token = `sig${Date.now().toString(36)}`;
  const expire = String(Math.floor(Date.now() / 1000) + 600);
  const { rows } = await client.query(
    'SELECT imagekit_upload_signature($1, $2) AS signature',
    [token, expire]
  );
  const expected = crypto.createHmac('sha1', privateKey).update(`${token}${expire}`).digest('hex');
  const signature = rows[0]?.signature;
  if (signature !== expected) {
    console.log(JSON.stringify({ ok: false, message: 'signature mismatch' }));
    process.exit(1);
  }

  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'pentol-signature-check.png');
  form.append('fileName', 'pentol-signature-check.png');
  form.append('folder', 'harvest');
  form.append('useUniqueFileName', 'true');
  form.append('publicKey', publicKey);
  form.append('signature', signature);
  form.append('expire', expire);
  form.append('token', token);

  const uploaded = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
    method: 'POST',
    body: form,
  });
  const body = await uploaded.json().catch(() => ({}));
  let deleted = null;
  if (body.fileId) {
    const auth = `Basic ${Buffer.from(`${privateKey}:`).toString('base64')}`;
    const response = await fetch(`https://api.imagekit.io/v1/files/${body.fileId}`, {
      method: 'DELETE',
      headers: { Authorization: auth },
    });
    deleted = response.status;
  }

  console.log(JSON.stringify({
    ok: uploaded.ok && Boolean(body.fileId),
    uploadStatus: uploaded.status,
    deleted,
    message: body.message || null,
  }));

  if (!uploaded.ok || !body.fileId) {
    process.exit(1);
  }
} finally {
  await client.end();
}

const envText = fs.readFileSync(envPath, 'utf8');
if (envText.includes('EXPO_PUBLIC_IMAGEKIT_PRIVATE_KEY=')) {
  const renamed = envText.replace(/^EXPO_PUBLIC_IMAGEKIT_PRIVATE_KEY=/m, 'IMAGEKIT_PRIVATE_KEY=');
  fs.writeFileSync(envPath, renamed);
  console.log(JSON.stringify({ env: 'private key renamed off EXPO_PUBLIC_' }));
}
