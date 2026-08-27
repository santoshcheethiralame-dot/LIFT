import { test } from 'node:test';
import assert from 'node:assert/strict';

import { generateBatch } from './generate.js';
import { diagnose, loadModel } from './diagnose.js';
import type { Attempt, Cause, Record_ } from './types.js';

/** Never the seed the model was fitted on. Guarded below. */
const EVAL_SEED = 909;
const EVAL = generateBatch({ seed: EVAL_SEED, count: 30_000 });

function believe(r: Record_, extra: Partial<Parameters<typeof diagnose>[0]> = {}) {
  return diagnose({
    rail: r.observable.rail,
    attempts: r.observable.attempts,
    priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
    priorRecoveredFailures: r.observable.priorRecoveredFailures,
    ...extra,
  });
}

test('the evaluation batch was never trained on', () => {
  // The whole point of the number below.
  assert.notEqual(loadModel().trainedOnSeed, EVAL_SEED);
});

test('the posterior is a distribution', () => {
  for (const r of EVAL.records.slice(0, 500)) {
    const b = believe(r);
    const total = Object.values(b.posterior).reduce((s, p) => s + p, 0);
    assert.ok(Math.abs(total - 1) < 1e-9, `posterior sums to ${total}`);
    for (const p of Object.values(b.posterior)) {
      assert.ok(p >= 0 && p <= 1);
    }
    assert.ok(b.entropyBits >= 0 && b.entropyBits <= Math.log2(7) + 1e-9);
  }
});

test('it beats guessing the most common cause every time', () => {
  const right = EVAL.records.filter((r) => believe(r).top.cause === r.latent.cause).length;
  const acc = right / EVAL.records.length;

  const counts = new Map<Cause, number>();
  for (const r of EVAL.records) {
    counts.set(r.latent.cause, (counts.get(r.latent.cause) ?? 0) + 1);
  }
  const majority = Math.max(...counts.values()) / EVAL.records.length;

  assert.ok(
    acc > majority + 0.2,
    `accuracy ${(acc * 100).toFixed(1)}% barely beats the majority class at ${(majority * 100).toFixed(1)}%`,
  );
});

test('when it says seventy per cent it is right about seventy per cent of the time', () => {
  // Expected calibration error over ten bins. This is the property that makes
  // the posterior usable in an expected-value calculation at all: a number
  // that is merely ranked correctly cannot be multiplied by a rupee amount.
  const rows = EVAL.records.map((r) => {
    const b = believe(r);
    return { p: b.top.p, right: b.top.cause === r.latent.cause };
  });

  let ece = 0;
  for (let lo = 0; lo < 10; lo++) {
    const a = lo / 10;
    const z = (lo + 1) / 10;
    const bin = rows.filter((r) => r.p >= a && (z === 1 ? r.p <= z : r.p < z));
    if (bin.length === 0) continue;
    const conf = bin.reduce((s, r) => s + r.p, 0) / bin.length;
    const hit = bin.filter((r) => r.right).length / bin.length;
    ece += (bin.length / rows.length) * Math.abs(hit - conf);
  }

  assert.ok(ece < 0.03, `expected calibration error is ${(ece * 100).toFixed(2)}%`);
});

test('a failure on day five all but rules out a degraded rail', () => {
  // A rail that is down comes back in hours. Something still failing on day
  // five is not that, and the belief has to know it or the agent will keep
  // waiting for a recovery that already happened or never will.
  const r = EVAL.records.find((x) => x.latent.cause === 'RAIL_DEGRADED')!;
  const before = believe(r).posterior['RAIL_DEGRADED'];
  const late: Attempt[] = [
    ...r.observable.attempts,
    { day: 5, declineCode: r.observable.attempts[0]!.declineCode, ours: true },
  ];
  const after = believe(r, { attempts: late }).posterior['RAIL_DEGRADED'];
  assert.ok(after < before / 5, `day-five belief only fell from ${before} to ${after}`);
});

test('silence is the only thing that finds silent churn', () => {
  const churners = EVAL.records.filter((r) => r.latent.cause === 'SILENT_CHURN');

  const atDayZero =
    churners.filter((r) => believe(r).top.cause === 'SILENT_CHURN').length /
    churners.length;

  const afterSilence =
    churners.filter((r) => {
      const attempts: Attempt[] = [
        ...r.observable.attempts,
        { day: 12, declineCode: r.observable.attempts[0]!.declineCode, ours: true },
      ];
      return (
        believe(r, { attempts, asksSent: 3, asksAnswered: 0 }).top.cause ===
        'SILENT_CHURN'
      );
    }).length / churners.length;

  assert.ok(atDayZero < 0.05, `churn should be invisible at day zero, got ${atDayZero}`);
  assert.ok(
    afterSilence > 0.35,
    `three ignored asks should surface churn, got ${(afterSilence * 100).toFixed(1)}%`,
  );
});

test('churn belief is never precise enough to act on alone', () => {
  // Recall climbs with silence and precision falls with it. At the point the
  // agent can find half the churners it is wrong about four in five of the
  // people it names. This is pinned as a test because it is the reason the
  // stopping rule is an expected-value calculation and not a churn detector.
  let named = 0;
  let namedRight = 0;
  for (const r of EVAL.records) {
    const attempts: Attempt[] = [
      ...r.observable.attempts,
      { day: 12, declineCode: r.observable.attempts[0]!.declineCode, ours: true },
    ];
    const b = believe(r, { attempts, asksSent: 3, asksAnswered: 0 });
    if (b.top.cause === 'SILENT_CHURN') {
      named++;
      if (r.latent.cause === 'SILENT_CHURN') namedRight++;
    }
  }
  const precision = namedRight / named;
  assert.ok(
    precision < 0.4,
    `churn precision is ${(precision * 100).toFixed(1)}%, which is higher than this model has any right to be`,
  );
});

test('answering an ask pushes belief away from churn', () => {
  const r = EVAL.records.find((x) => x.latent.cause === 'MANDATE_DEAD')!;
  const ignored = believe(r, { asksSent: 2, asksAnswered: 0 }).posterior['SILENT_CHURN'];
  const answered = believe(r, { asksSent: 2, asksAnswered: 1 }).posterior['SILENT_CHURN'];
  assert.ok(answered < ignored, 'a reply should reduce the belief that they have gone');
});
