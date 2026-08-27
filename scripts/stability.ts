/**
 * Is the headline a fact about the method, or about seed 4242?
 *
 * Everything else in this repository reports one batch. That invites exactly
 * the right question — did you pick that seed — and the only answer worth
 * giving is the distribution.
 *
 * Two things are measured here and the second is the more important one.
 *
 * **Spread.** How much the lift moves across independent batches. A method
 * whose result swings from +5pp to +50pp has not measured anything.
 *
 * **Coverage.** For each batch, the estimator reports a 95% interval, and the
 * oracle says what actually happened. If the estimator is honest, the truth
 * should fall inside its interval about 95 times in 100. Below that it is
 * overconfident; far above it, it is uselessly wide. This is the property that
 * decides whether the number transfers to a merchant who has no oracle, and it
 * cannot be checked from a single run at all.
 */

import { mkdirSync, writeFileSync } from 'node:fs';

import { generateBatch } from '../lib/generate.js';
import { runBatch } from '../lib/run.js';
import { measure, oracleLift } from '../lib/measure.js';

const SEEDS = Number(process.env['SEEDS'] ?? 30);
const COUNT = Number(process.env['COUNT'] ?? 300);
const FIRST = Number(process.env['FIRST_SEED'] ?? 1000);

const pp = (x: number) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1);

type Row = {
  seed: number;
  lift: number;
  low: number;
  high: number;
  oracle: number;
  covered: boolean;
  width: number;
};

const rows: Row[] = [];

console.log(
  'stability across ' + SEEDS + ' independent batches of ' + COUNT + ' records\n',
);
console.log('  seed     lift    95% interval        oracle   truth inside');

for (let i = 0; i < SEEDS; i++) {
  const seed = FIRST + i * 7;
  const batch = generateBatch({ seed, count: COUNT });
  const m = measure(batch, runBatch(batch));
  const o = oracleLift(batch);
  const covered =
    o.byCount >= m.liftByCountCI.low && o.byCount <= m.liftByCountCI.high;

  rows.push({
    seed,
    lift: m.liftByCount,
    low: m.liftByCountCI.low,
    high: m.liftByCountCI.high,
    oracle: o.byCount,
    covered,
    width: m.liftByCountCI.high - m.liftByCountCI.low,
  });

  console.log(
    '  ' + String(seed).padEnd(8) +
    (pp(m.liftByCount) + 'pp').padStart(8) +
    ('  ' + pp(m.liftByCountCI.low) + ' to ' + pp(m.liftByCountCI.high)).padEnd(22) +
    (pp(o.byCount) + 'pp').padStart(8) +
    (covered ? '   yes' : '   NO'),
  );
}

const lifts = rows.map((r) => r.lift).sort((a, b) => a - b);
const mean = lifts.reduce((s, x) => s + x, 0) / lifts.length;
const sd = Math.sqrt(
  lifts.reduce((s, x) => s + (x - mean) ** 2, 0) / (lifts.length - 1),
);
const median = lifts[Math.floor(lifts.length / 2)]!;
const covered = rows.filter((r) => r.covered).length;
const meanWidth = rows.reduce((s, r) => s + r.width, 0) / rows.length;
const oracles = rows.map((r) => r.oracle);
const oracleMean = oracles.reduce((s, x) => s + x, 0) / oracles.length;

console.log('');
console.log('lift by count, across ' + SEEDS + ' batches');
console.log('  mean      ' + pp(mean) + 'pp');
console.log('  median    ' + pp(median) + 'pp');
console.log('  range     ' + pp(lifts[0]!) + 'pp to ' + pp(lifts[lifts.length - 1]!) + 'pp');
console.log('  sd        ' + (sd * 100).toFixed(1) + 'pp');
console.log('  oracle    ' + pp(oracleMean) + 'pp mean, against the estimator’s ' + pp(mean) + 'pp');
console.log('');
console.log('interval coverage');
console.log(
  '  the truth fell inside the reported 95% interval in ' +
  covered + ' of ' + SEEDS + ' batches (' +
  ((covered / SEEDS) * 100).toFixed(0) + '%)',
);
console.log('  mean interval width ' + (meanWidth * 100).toFixed(1) + 'pp');
console.log('');
// Written out so the report can draw thirty batches without running them. Half
// an hour of compute does not belong in a build that has to finish in seconds.
mkdirSync('data', { recursive: true });
writeFileSync(
  'data/stability.json',
  JSON.stringify(
    {
      seeds: SEEDS,
      count: COUNT,
      meanLift: mean,
      medianLift: median,
      sdLift: sd,
      minLift: lifts[0],
      maxLift: lifts[lifts.length - 1],
      meanOracle: oracleMean,
      covered,
      meanWidth,
      rows,
    },
    null,
    2,
  ) + '\n',
);
console.log('');
console.log('  written to data/stability.json');
console.log('');

if (covered / SEEDS >= 0.9) {
  console.log('  An estimator that claims 95% and delivers about 95% is one you can');
  console.log('  hand to a merchant who has no oracle to check it against.');
} else {
  console.log('  Coverage is below what the interval claims. The estimator is');
  console.log('  overconfident and the headline number overstates its own precision.');
}
