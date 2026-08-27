/** What does the planner actually decide, and does it look like thinking? */
import { generateBatch } from '../lib/generate.js';
import { diagnose } from '../lib/diagnose.js';
import { plan, NEVER } from '../lib/plan.js';
import { CAUSES } from '../lib/world.js';
import type { Cause, Record_ } from '../lib/types.js';

const batch = generateBatch({ seed: 909, count: 30_000 });
const rupees = (p: number) => '\u20b9' + (p / 100).toFixed(0);

function walk(r: Record_): string {
  const prior = diagnose({
    rail: r.observable.rail,
    attempts: r.observable.attempts,
    priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
    priorRecoveredFailures: r.observable.priorRecoveredFailures,
  }).posterior;

  const CONTACT_BUDGET = 4;
  let retriesLeft = 3, contactsLeft = CONTACT_BUDGET, lastFailureDay = 0;
  let lastContactDay = NEVER;
  const trace: string[] = [];
  const failureDayOfMonth = new Date(r.observable.firstFailureIsoDate + 'T00:00:00Z').getUTCDate();

  for (let day = 0; day < 21; day++) {
    const d = plan({
      amountPaise: r.observable.amountPaise,
      prior, day, retriesLeft, contactsLeft, lastFailureDay, lastContactDay,
      contactBudget: CONTACT_BUDGET,
      failureDayOfMonth,
      observedRecoveryDays: r.observable.priorRecoveryDaysOfMonth,
    });
    if (d.kind === 'wait') continue;
    if (d.kind === 'give_up') { trace.push('d' + day + ' stop'); break; }
    if (d.kind === 'retry_debit') {
      trace.push('d' + day + ' retry');
      retriesLeft--; lastFailureDay = day;
    } else {
      trace.push('d' + day + ' ' + d.kind.replace('request_', '').replace('send_', ''));
      contactsLeft--; lastContactDay = day;
    }
    if (retriesLeft === 0 && contactsLeft === 0) break;
  }
  return trace.join('  ');
}

console.log('the plan the agent forms, by what is actually wrong');
console.log('(it does not know the cause; this groups by truth to show whether it lands)\n');

for (const p of CAUSES) {
  const sample = batch.records.filter((r) => r.latent.cause === p.cause).slice(0, 2);
  console.log(p.cause);
  for (const r of sample) {
    const clears = r.latent.conditionClearsDay;
    const seen = r.observable.priorRecoveryDaysOfMonth;
    console.log(
      '  ' + rupees(r.observable.amountPaise).padEnd(7) +
      ('clears d' + (clears === null ? 'never' : clears)).padEnd(14) +
      ('knows ' + (seen.length ? seen.join('/') : '-')).padEnd(14) +
      walk(r),
    );
  }
  console.log('');
}
