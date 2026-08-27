import { test } from 'node:test';
import assert from 'node:assert/strict';

import { generateBatch } from './generate.js';
import { CAUSES, prevalenceTable } from './world.js';
import { HORIZON_DAYS, type Cause, type DeclineCode } from './types.js';

const BIG = generateBatch({ seed: 7, count: 20_000 });

function shareOf(pred: (c: Cause) => boolean): number {
  const n = BIG.records.filter((r) => pred(r.latent.cause)).length;
  return n / BIG.records.length;
}

test('the same seed produces the same batch, field for field', () => {
  const a = generateBatch({ seed: 42, count: 200 });
  const b = generateBatch({ seed: 42, count: 200 });
  assert.deepEqual(
    a.records.map((r) => [r.observable, r.latent]),
    b.records.map((r) => [r.observable, r.latent]),
  );
  assert.deepEqual([...a.arms.entries()], [...b.arms.entries()]);
});

test('a different seed produces a different batch', () => {
  const a = generateBatch({ seed: 1, count: 200 });
  const b = generateBatch({ seed: 2, count: 200 });
  assert.notDeepEqual(
    a.records.map((r) => r.latent.cause),
    b.records.map((r) => r.latent.cause),
  );
});

test('prevalence sums to one on each rail', () => {
  for (const rail of ['upi_autopay', 'card_emandate'] as const) {
    const total = prevalenceTable(rail).reduce((s, [, w]) => s + w, 0);
    assert.ok(
      Math.abs(total - 1) < 1e-9,
      `${rail} prevalence sums to ${total}, not 1`,
    );
  }
});

test('soft declines are 80-90% of failures, as the literature reports', () => {
  const soft = shareOf((c) => CAUSES.find((p) => p.cause === c)!.presentsAsSoft);
  assert.ok(
    soft >= 0.8 && soft <= 0.9,
    `soft share is ${(soft * 100).toFixed(1)}%, outside the published 80-90% band`,
  );
});

test('no decline code identifies its cause on its own', () => {
  // If any code mapped to exactly one cause, an agent could read causes
  // straight off the wire and the whole problem would be a lookup table.
  const byCode = new Map<DeclineCode, Set<Cause>>();
  for (const r of BIG.records) {
    const code = r.observable.attempts[0]!.declineCode;
    const set = byCode.get(code) ?? new Set<Cause>();
    set.add(r.latent.cause);
    byCode.set(code, set);
  }
  for (const [code, causes] of byCode) {
    assert.ok(
      causes.size > 1,
      `${code} maps to exactly one cause (${[...causes][0]}), which is too easy`,
    );
  }
});

test('a dead mandate never clears on its own', () => {
  for (const r of BIG.records) {
    if (r.latent.cause === 'MANDATE_DEAD' || r.latent.cause === 'SILENT_CHURN') {
      assert.equal(
        r.latent.conditionClearsDay,
        null,
        `${r.latent.cause} cleared on day ${r.latent.conditionClearsDay}`,
      );
    }
  }
});

test('churn is never rescuable, by construction', () => {
  for (const r of BIG.records) {
    if (r.latent.cause === 'SILENT_CHURN') {
      assert.equal(r.latent.rescueProbability, 0);
    }
  }
});

test('every clearing day falls inside the horizon', () => {
  for (const r of BIG.records) {
    const d = r.latent.conditionClearsDay;
    if (d !== null) {
      assert.ok(d >= 0 && d < HORIZON_DAYS, `clearing day ${d} is out of range`);
    }
  }
});

test('a degraded rail nearly always comes back, and quickly', () => {
  const degraded = BIG.records.filter((r) => r.latent.cause === 'RAIL_DEGRADED');
  const cleared = degraded.filter((r) => r.latent.conditionClearsDay !== null);
  assert.ok(
    cleared.length / degraded.length > 0.98,
    'a degraded rail should almost always recover inside three weeks',
  );
  const byDayTwo = degraded.filter(
    (r) => r.latent.conditionClearsDay !== null && r.latent.conditionClearsDay <= 2,
  );
  assert.ok(byDayTwo.length / degraded.length > 0.9, 'and it should be fast');
});

test('thin balances clear on paydays, not on a schedule of our choosing', () => {
  const thin = BIG.records.filter(
    (r) => r.latent.cause === 'THIN_BALANCE' && r.latent.conditionClearsDay !== null,
  );
  // The spread of waits should be wide. If almost everything cleared inside a
  // week, the default retry schedule would look brilliant for free.
  const late = thin.filter((r) => r.latent.conditionClearsDay! > 7);
  assert.ok(
    late.length / thin.length > 0.3,
    `only ${((late.length / thin.length) * 100).toFixed(0)}% of thin balances clear after day 7; ` +
      'the payday model is not biting',
  );
});

test('arms are assigned to every record, and only to real records', () => {
  assert.equal(BIG.arms.size, BIG.records.length);
  for (const r of BIG.records) {
    assert.ok(BIG.arms.has(r.observable.id));
  }
});

test('the control arm is close to the requested share', () => {
  const control = [...BIG.arms.values()].filter((a) => a === 'control').length;
  const share = control / BIG.arms.size;
  assert.ok(
    Math.abs(share - 0.3) < 0.02,
    `control share is ${(share * 100).toFixed(1)}%, not close enough to 30%`,
  );
});

test('arm assignment is uncorrelated with cause', () => {
  // A control arm that happened to hold the easy records would flatter the
  // treatment arm without anyone noticing.
  for (const profile of CAUSES) {
    const inCause = BIG.records.filter((r) => r.latent.cause === profile.cause);
    const control = inCause.filter(
      (r) => BIG.arms.get(r.observable.id) === 'control',
    ).length;
    const share = control / inCause.length;
    assert.ok(
      Math.abs(share - 0.3) < 0.04,
      `${profile.cause} is ${(share * 100).toFixed(1)}% control, which is not 30%`,
    );
  }
});
