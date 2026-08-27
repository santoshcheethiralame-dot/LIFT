/** How often the diagnosis is right, and whether its confidence means anything. */
import { generateBatch } from '../lib/generate.js';
import { diagnose } from '../lib/diagnose.js';
import { CAUSES } from '../lib/world.js';
import type { Cause } from '../lib/types.js';

const EVAL_SEED = 909; // never trained on
const batch = generateBatch({ seed: EVAL_SEED, count: 30_000 });

type Row = { p: number; right: boolean; truth: Cause; guess: Cause };
const rows: Row[] = batch.records.map((r) => {
  const b = diagnose({
    rail: r.observable.rail,
    attempts: r.observable.attempts,
    priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
    priorRecoveredFailures: r.observable.priorRecoveredFailures,
  });
  return {
    p: b.top.p,
    right: b.top.cause === r.latent.cause,
    truth: r.latent.cause,
    guess: b.top.cause,
  };
});

const acc = rows.filter((r) => r.right).length / rows.length;
console.log(`held-out seed ${EVAL_SEED}, ${rows.length} records`);
console.log(`top-cause accuracy   ${(acc * 100).toFixed(1)}%   (chance is 14.3%, always-guess-THIN_BALANCE is 43.3%)`);
console.log('');
console.log('confidence   n        says     actually   gap');
let ece = 0;
for (let lo = 0; lo < 10; lo++) {
  const a = lo / 10, b = (lo + 1) / 10;
  const bin = rows.filter((r) => r.p >= a && (b === 1 ? r.p <= b : r.p < b));
  if (bin.length === 0) continue;
  const conf = bin.reduce((s, r) => s + r.p, 0) / bin.length;
  const hit = bin.filter((r) => r.right).length / bin.length;
  ece += (bin.length / rows.length) * Math.abs(hit - conf);
  console.log(
    `${(a * 100).toFixed(0).padStart(3)}-${(b * 100).toFixed(0).padEnd(3)}` +
    `${String(bin.length).padStart(8)}` +
    `${(conf * 100).toFixed(1).padStart(10)}%` +
    `${(hit * 100).toFixed(1).padStart(10)}%` +
    `${((hit - conf) * 100).toFixed(1).padStart(8)}`,
  );
}
console.log('');
console.log(`expected calibration error   ${(ece * 100).toFixed(2)}%`);
console.log('');
console.log('recall by true cause');
for (const p of CAUSES) {
  const t = rows.filter((r) => r.truth === p.cause);
  const got = t.filter((r) => r.right).length;
  console.log(`${p.cause.padEnd(22)} ${((got / t.length) * 100).toFixed(1).padStart(5)}%  (n=${t.length})`);
}
