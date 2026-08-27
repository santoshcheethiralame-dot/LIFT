import { test } from 'node:test';
import assert from 'node:assert/strict';

import { generateBatch } from './generate.js';
import { controlOutcome } from './outcome.js';
import { CAUSES } from './world.js';

const BATCH = generateBatch({ seed: 11, count: 20_000 });

/**
 * The load-bearing test in this repository.
 *
 * If the untouched control arm does not recover at roughly the rate the
 * published benchmarks report for businesses running no dunning automation at
 * all, then the world is not the world, and every lift figure computed inside
 * it is a number about a simulation rather than a number about payments.
 */
test('the untouched arm recovers 20-31%, matching the no-automation benchmark', () => {
  const outcomes = BATCH.records.map(controlOutcome);
  const rate = outcomes.filter((o) => o.recovered).length / outcomes.length;
  assert.ok(
    rate >= 0.2 && rate <= 0.31,
    `control arm recovers ${(rate * 100).toFixed(1)}%, outside the published 20-31% band`,
  );
});

test('by value, not just by count, the control arm is in the same band', () => {
  let recovered = 0;
  let total = 0;
  for (const r of BATCH.records) {
    total += r.observable.amountPaise;
    if (controlOutcome(r).recovered) recovered += r.observable.amountPaise;
  }
  const rate = recovered / total;
  assert.ok(
    rate >= 0.2 && rate <= 0.31,
    `control arm recovers ${(rate * 100).toFixed(1)}% by value`,
  );
});

test('a large share of what the control arm recovers is the degraded rail', () => {
  // This is the fact that makes naive attribution wrong. A rail that was down
  // for two hours comes back on its own; any tool that retried during that
  // window claims the money, and would have got it by doing nothing.
  const recovered = BATCH.records.filter((r) => controlOutcome(r).recovered);
  const degraded = recovered.filter((r) => r.latent.cause === 'RAIL_DEGRADED');
  assert.ok(
    degraded.length / recovered.length > 0.35,
    'the free-money share should be substantial, or the point does not land',
  );
});

test('the causes that never clear never recover, whatever the schedule', () => {
  for (const r of BATCH.records) {
    if (r.latent.cause === 'MANDATE_DEAD' || r.latent.cause === 'SILENT_CHURN') {
      assert.equal(controlOutcome(r).recovered, false);
    }
  }
});

test('every profile is exercised by a batch of this size', () => {
  // A cause nobody draws is a cause nobody tests.
  for (const p of CAUSES) {
    const n = BATCH.records.filter((r) => r.latent.cause === p.cause).length;
    assert.ok(n > 100, `${p.cause} only appeared ${n} times`);
  }
});
