/**
 * The agent's decisions, executed against Razorpay's actual test-mode API.
 *
 * The batch decides, as it always does, from a synthetic world. Where it chose
 * to send a payment link, that link is then created for real: a real API call,
 * a real `plink_...` id, a real URL you can open. Test mode, so no money moves
 * and nothing here is reversible-in-anger.
 *
 * What this demonstrates is narrow and worth being precise about. It does not
 * show the agent recovering real money — the population is simulated. It shows
 * that the actions it decides on are actions the rail accepts, in the shape the
 * rail wants, with the ledger entry and the resulting link tied together.
 *
 *   npm run rzp:demo
 *   npm run rzp:demo -- --write     to actually create the links
 *
 * Without `--write` it prints what it would create and calls nothing. A script
 * that writes to somebody's account by default is a script that will one day
 * write to the wrong one.
 */

import { generateBatch } from '../lib/generate.js';
import { runAll } from '../lib/run.js';
import { client, credentialsFromEnv } from '../lib/razorpay.js';
import { compose } from '../lib/message.js';
import { defaultProvider } from '../lib/llm.js';

const WRITE = process.argv.includes('--write');
const HOW_MANY = Number(process.env['LINKS'] ?? 3);

const creds = credentialsFromEnv();
if (!creds) {
  console.error('No Razorpay test credentials. See .env.local.example.');
  process.exit(1);
}

const rupees = (p: number) => '₹' + Math.round(p / 100).toLocaleString('en-IN');

const batch = generateBatch({ seed: 4242, count: 200 });
const results = runAll(batch, 'planner');

// Records where the planner decided a payment link was the right move, and the
// gates allowed it. Both conditions matter: an action that was refused is not
// an action, and sending it to the rail anyway would make the gates decorative.
// One per record. Taking the first N entries gave three links for the same
// customer, because a record that gets one payment link usually gets several.
const wanted = results
  .map((r) => {
    const entry = r.entries.find(
      (e) => e.status === 'executed' && e.kind === 'send_payment_link',
    );
    return entry ? { result: r, entry } : null;
  })
  .filter((x): x is NonNullable<typeof x> => x !== null)
  .slice(0, HOW_MANY);

console.log('key    ' + creds.keyId);
console.log(
  'mode   ' + (WRITE ? 'WRITING — real test-mode links will be created' : 'dry run — nothing will be created'),
);
console.log('');
console.log(
  wanted.length + ' of the batch\'s decisions were "send a payment link", and passed the gates.',
);
console.log('');

const provider = defaultProvider();

for (const { result, entry } of wanted) {
  const drafted = await compose(
    { kind: 'send_payment_link', amountPaise: result.amountPaise, language: 'hinglish' },
    provider,
  );

  console.log('record ' + result.recordId.slice(-8) + '  ' + rupees(result.amountPaise));
  console.log('  decided   day ' + entry.day + ', ' + entry.reason);
  if (entry.expectedValuePaise !== undefined) {
    console.log(
      '  worth     ' + rupees(entry.expectedValuePaise) +
      ' against ' + rupees(entry.stopValuePaise ?? 0) + ' to stop',
    );
  }
  if (entry.topCause) {
    console.log(
      '  believed  ' + entry.topCause + ' at ' +
      ((entry.topP ?? 0) * 100).toFixed(0) + '%',
    );
  }
  console.log('  message   [' + drafted.source + '] ' + drafted.text);
  if (drafted.rejectedFor.length) {
    // A silent fallback to a template is the failure mode this whole editor
    // exists to make visible, so it is printed rather than swallowed.
    console.log('  rejected  ' + drafted.rejectedFor.join('; '));
  }

  if (!WRITE) {
    console.log('  link      (dry run — pass --write to create it)');
    console.log('');
    continue;
  }

  try {
    const link = await client.createPaymentLink(creds, {
      amount: result.amountPaise,
      currency: 'INR',
      description: 'Subscription payment retry',
      // Ties the rail's record to ours. Without it, reconciling what the agent
      // decided against what the rail did is guesswork after the fact.
      reference_id: result.recordId,
    });
    console.log('  created   ' + link.id + '  ' + link.status);
    console.log('  url       ' + link.short_url);
  } catch (e) {
    console.log('  FAILED    ' + (e instanceof Error ? e.message.slice(0, 200) : String(e)));
  }
  console.log('');
}

if (!WRITE) {
  console.log('Nothing was created. Re-run with --write to hit the API.');
}
