/**
 * How much of the headline depends on a number we chose.
 *
 * The cost of contacting a customer is a declared parameter, not a measured
 * one. If the result only holds at the value we picked, the result is about
 * the value we picked. So sweep it, and print the sweep.
 */
import { generateBatch } from '../lib/generate.js';
import { runAll } from '../lib/run.js';
import { costOf } from '../lib/run.js';

/**
 * Swept on a tuning seed, never on the seed the headline is reported from.
 * Choosing this parameter by looking at the evaluation batch would be fitting
 * the policy to the answer, which is the exact failure this project exists to
 * argue against.
 */
const TUNING_SEED = Number(process.env['SEED'] ?? 777);
const batch = generateBatch({ seed: TUNING_SEED, count: 1200 });
const rupees = (p: number) => '\u20b9' + Math.round(p / 100).toLocaleString('en-IN');

const control = runAll(batch, 'control');
let cRec = 0, cTot = 0;
for (const r of control) {
  cTot += r.amountPaise;
  if (r.recovered) cRec += r.amountPaise;
}
const controlRate = cRec / cTot;

console.log('what the contact price changes\n');
console.log('  charged   recovered   contacts   alienated        walked      net caused');
for (const cost of [0, 2000, 8000, 32000, 64000, 128000, 256000, 512000]) {
  const rows = runAll(batch, 'planner', cost);
  let rec = 0, tot = 0, spend = 0, contacts = 0, alien = 0, walked = 0;
  for (const r of rows) {
    tot += r.amountPaise;
    if (r.recovered) rec += r.amountPaise;
    spend += costOf(r.entries);
    contacts += r.entries.filter(
      (e) => e.status === 'executed' && e.kind !== 'retry_debit' && e.kind !== 'give_up',
    ).length;
    if (r.alienated) { alien++; walked += r.amountPaise; }
  }
  const net = rec - controlRate * tot - spend - walked;
  console.log(
    '  ' + rupees(cost).padEnd(10) +
    ((rec / tot) * 100).toFixed(1).padStart(8) + '%' +
    String(contacts).padStart(11) +
    String(alien).padStart(12) +
    rupees(walked).padStart(14) +
    rupees(net).padStart(16),
  );
}
