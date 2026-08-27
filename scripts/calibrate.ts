/** Prints what the world is, so the numbers in the README are never hand-typed. */
import { generateBatch } from '../lib/generate.js';
import { controlOutcome } from '../lib/outcome.js';
import { CAUSES } from '../lib/world.js';

const b = generateBatch({ seed: 11, count: 20_000 });
const rupees = (p: number) => `\u20b9${(p / 100).toLocaleString('en-IN')}`;

let recValue = 0, totValue = 0, rec = 0;
for (const r of b.records) {
  totValue += r.observable.amountPaise;
  if (controlOutcome(r).recovered) { rec++; recValue += r.observable.amountPaise; }
}

console.log(`batch          ${b.records.length} records, ${rupees(totValue)} at risk`);
console.log(`control arm    ${((rec / b.records.length) * 100).toFixed(1)}% by count, ${((recValue / totValue) * 100).toFixed(1)}% by value`);
console.log(`               (published no-automation benchmark: 20-31%)`);
console.log('');
console.log('cause                    share   clears on its own   control recovers');
for (const p of CAUSES) {
  const rows = b.records.filter((r) => r.latent.cause === p.cause);
  const clears = rows.filter((r) => r.latent.conditionClearsDay !== null).length;
  const recovers = rows.filter((r) => controlOutcome(r).recovered).length;
  console.log(
    `${p.cause.padEnd(22)} ${((rows.length / b.records.length) * 100).toFixed(1).padStart(5)}%` +
    `   ${((clears / rows.length) * 100).toFixed(1).padStart(15)}%` +
    `   ${((recovers / rows.length) * 100).toFixed(1).padStart(14)}%`,
  );
}
