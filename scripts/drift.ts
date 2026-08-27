/**
 * What happens when the world is not the one the model was fitted on.
 *
 * Everything else here is held out by *seed*, which controls for sampling and
 * for nothing else. A real merchant's population differs in ways a reshuffle
 * never reproduces. So the parameters are moved and the whole thing is re-run
 * against a world it was never shown, with the model file left exactly as it
 * was fitted.
 *
 * The interesting column is not the lift. It is what the lift does relative to
 * the diagnosis: if accuracy falls a long way and lift barely moves, then most
 * of the recovery was never coming from being right about the cause, and the
 * project should say so.
 */

import { generateBatch, type Drift } from '../lib/generate.js';
import { runBatch } from '../lib/run.js';
import { measure } from '../lib/measure.js';
import { diagnose } from '../lib/diagnose.js';
import type { Batch } from '../lib/types.js';

const SEED = Number(process.env['SEED'] ?? 2222);
const COUNT = Number(process.env['COUNT'] ?? 400);

const pp = (x: number) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1) + 'pp';
const pc = (x: number) => (x * 100).toFixed(1) + '%';

function accuracy(batch: Batch): number {
  let right = 0;
  for (const r of batch.records) {
    const b = diagnose({
      rail: r.observable.rail,
      attempts: r.observable.attempts,
      priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
      priorRecoveredFailures: r.observable.priorRecoveredFailures,
    });
    if (b.top.cause === r.latent.cause) right++;
  }
  return right / batch.records.length;
}

const WORLDS: { name: string; why: string; drift?: Drift }[] = [
  {
    name: 'as fitted',
    why: 'the world the model was trained on, held out by seed only',
  },
  {
    name: 'more dead mandates',
    why: 'a merchant whose customers revoke twice as often',
    drift: { prevalence: { MANDATE_DEAD: 2.2, THIN_BALANCE: 0.7 } },
  },
  {
    name: 'wealthier customers',
    why: 'balance is rarely the problem; instruments and issuers are',
    drift: { prevalence: { THIN_BALANCE: 0.35, NEEDS_CUSTOMER_ACTION: 1.8, ISSUER_RISK_BLOCK: 1.6 } },
  },
  {
    name: 'a stickier world',
    why: 'nothing clears on its own as readily as the model expects',
    drift: { hazard: 0.4 },
  },
  {
    name: 'a looser world',
    why: 'blocks lift faster than the model expects, flattering the control arm',
    drift: { hazard: 2.5 },
  },
  {
    name: 'a different payroll calendar',
    why: 'salaries land eleven days later than the population we learned',
    drift: { paydayShift: 11 },
  },
  {
    name: 'churn epidemic',
    why: 'three times the silent churn, which nothing can diagnose',
    drift: { prevalence: { SILENT_CHURN: 3 } },
  },
  {
    name: 'everything at once',
    why: 'the combination, which is what an actual different merchant looks like',
    drift: {
      prevalence: { MANDATE_DEAD: 1.8, THIN_BALANCE: 0.6, SILENT_CHURN: 2 },
      hazard: 0.6,
      paydayShift: 7,
    },
  },
];

console.log('the model is never refitted. only the world moves.\n');
console.log('  world                        diagnosis      lift       net caused   alienated');

for (const w of WORLDS) {
  const batch = generateBatch({
    seed: SEED,
    count: COUNT,
    ...(w.drift ? { drift: w.drift } : {}),
  });
  const m = measure(batch, runBatch(batch));
  const acc = accuracy(batch);
  console.log(
    '  ' + w.name.padEnd(28) +
    pc(acc).padStart(8) +
    pp(m.liftByCount).padStart(11) +
    ('₹' + Math.round(m.netLiftPaise / 100).toLocaleString('en-IN')).padStart(14) +
    String(m.alienated).padStart(12),
  );
  console.log('    ' + w.why);
}

console.log('');
console.log('Read the first two columns together. Diagnosis degrades under drift,');
console.log('because it was fitted on a population that no longer exists. What');
console.log('matters is whether the lift survives it — and where it does not, the');
console.log('honest reading is that this method is worth less to that merchant');
console.log('than to the one it was built for.');
