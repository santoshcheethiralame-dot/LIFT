/**
 * Does the test account actually work, and what is in it.
 *
 * Read-only. Nothing here creates, charges or cancels anything. Run it first,
 * before anything that writes, because a credential problem should surface as
 * a clear message rather than as a confusing failure halfway through a batch.
 *
 *   npx tsx --env-file=.env.local scripts/rzp-check.ts
 */

import { credentialsFromEnv } from '../lib/razorpay.js';

const TIMEOUT_MS = 15_000;

const creds = credentialsFromEnv();
if (!creds) {
  console.error('No RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET in the environment.');
  console.error('Put them in .env.local and run with --env-file=.env.local');
  process.exit(1);
}

const auth = Buffer.from(creds.keyId + ':' + creds.keySecret).toString('base64');

async function get(path: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch('https://api.razorpay.com/v1' + path, {
    headers: { authorization: 'Basic ' + auth },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* leave as text */
  }
  return { status: res.status, body };
}

console.log('key    ' + creds.keyId + '  (test mode, enforced)');
console.log('');

const checks: { name: string; path: string }[] = [
  { name: 'payments', path: '/payments?count=5' },
  { name: 'orders', path: '/orders?count=5' },
  { name: 'plans', path: '/plans?count=5' },
  { name: 'subscriptions', path: '/subscriptions?count=5' },
  { name: 'payment links', path: '/payment_links' },
  { name: 'settlements', path: '/settlements?count=5' },
];

for (const c of checks) {
  try {
    const { status, body } = await get(c.path);
    const b = body as { count?: number; items?: unknown[]; error?: { description?: string }; payment_links?: unknown[] };
    if (status === 200) {
      const n = b.count ?? b.items?.length ?? b.payment_links?.length ?? 0;
      console.log('  ' + c.name.padEnd(16) + 'ok'.padEnd(8) + n + ' record(s)');
    } else {
      console.log(
        '  ' + c.name.padEnd(16) + String(status).padEnd(8) +
        (b.error?.description ?? JSON.stringify(body).slice(0, 90)),
      );
    }
  } catch (e) {
    console.log(
      '  ' + c.name.padEnd(16) + 'failed'.padEnd(8) +
      (e instanceof Error ? e.message : String(e)),
    );
  }
}

console.log('');
console.log('A 200 with zero records is the expected state for a fresh test account.');
console.log('A 401 means the key or secret is wrong. A 400 usually means the');
console.log('product is not enabled on the account, which is a dashboard setting');
console.log('rather than a code problem.');
