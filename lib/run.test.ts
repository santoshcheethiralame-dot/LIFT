import { test } from 'node:test';
import assert from 'node:assert/strict';

import { generateBatch } from './generate.js';
import { runAll, runBatch, runRecord } from './run.js';
import { measure } from './measure.js';
import { controlOutcome } from './outcome.js';
import { DEFAULT_RETRY_DAYS } from './world.js';

const BATCH = generateBatch({ seed: 4242, count: 150 });

// Each policy is run once for the whole file. Re-running them per test was
// correct and made the suite take minutes, which is the same as not having one.
const CONTROL = runAll(BATCH, 'control');
const PLANNER = runAll(BATCH, 'planner');
const GREEDY = runAll(BATCH, 'greedy');
const ARMED = runBatch(BATCH);
const MEASURED = measure(BATCH, ARMED);

function rowsFor(policy: 'control' | 'planner' | 'greedy') {
  return policy === 'control' ? CONTROL : policy === 'planner' ? PLANNER : GREEDY;
}


test('a run is reproducible from the seed alone', () => {
  const a = ARMED;
  const b = runBatch(BATCH);
  assert.deepEqual(
    a.map((r) => [r.recordId, r.recovered, r.recoveredOnDay, r.entries.length]),
    b.map((r) => [r.recordId, r.recovered, r.recoveredOnDay, r.entries.length]),
  );
});

test('the control policy acts only on the days the rail would', () => {
  for (const r of CONTROL.slice(0, 100)) {
    for (const e of r.entries) {
      assert.ok(
        DEFAULT_RETRY_DAYS.includes(e.day),
        `control acted on day ${e.day}, which is not in the rail's schedule`,
      );
      assert.equal(e.kind, 'retry_debit', 'the control arm must never contact anyone');
    }
  }
});

test('the control loop agrees with the closed-form control outcome', () => {
  // Two independent implementations of the same claim. If they disagree, the
  // calibration test and the run loop are not measuring the same world.
  for (const record of BATCH.records.slice(0, 200)) {
    const looped = runRecord(record, 'control', BATCH.seed);
    const closed = controlOutcome(record);
    assert.equal(
      looped.recovered,
      closed.recovered,
      `${record.observable.id}: loop says ${looped.recovered}, formula says ${closed.recovered}`,
    );
    assert.equal(looped.recoveredOnDay, closed.recoveredOnDay);
  }
});

test('nothing ever recovers before its blocking condition clears', () => {
  for (const policy of ['control', 'planner', 'greedy'] as const) {
    for (const r of rowsFor(policy)) {
      if (!r.recovered) continue;
      const truth = BATCH.records.find((x) => x.observable.id === r.recordId)!;
      if (r.via !== 'representment') continue;
      const clears = truth.latent.conditionClearsDay;
      assert.ok(clears !== null, `${policy} recovered a record that never clears`);
      assert.ok(
        r.recoveredOnDay! >= clears!,
        `${policy} took money on day ${r.recoveredOnDay} from a block that lifted on ${clears}`,
      );
    }
  }
});

test('no policy can exceed the NPCI retry budget, however hard it tries', () => {
  for (const policy of ['control', 'planner', 'greedy'] as const) {
    for (const r of rowsFor(policy)) {
      const debits = r.entries.filter(
        (e) => e.status === 'executed' && e.kind === 'retry_debit',
      ).length;
      assert.ok(debits <= 3, `${policy} put ${debits} re-presentments through one mandate`);
    }
  }
});

test('the greedy policy is stopped by the gates, repeatedly', () => {
  // If this ever reaches zero, either the gates stopped working or greedy
  // stopped being greedy. Both are worth failing a build over.
  const refused = GREEDY
    .flatMap((r) => r.entries)
    .filter((e) => e.status === 'refused').length;
  assert.ok(refused > 100, `the gates only refused greedy ${refused} times`);
});

test('a customer is only alienated after being contacted past their tolerance', () => {
  for (const r of GREEDY) {
    if (!r.alienated) continue;
    const truth = BATCH.records.find((x) => x.observable.id === r.recordId)!;
    const contacts = r.entries.filter(
      (e) => e.status === 'executed' && e.kind !== 'retry_debit' && e.kind !== 'give_up',
    ).length;
    assert.ok(
      contacts > truth.latent.contactTolerance,
      `alienated after ${contacts} contacts against a tolerance of ${truth.latent.contactTolerance}`,
    );
  }
});

test('chasing harder recovers less', () => {
  // The single most useful thing this project has to say. Greedy maximises
  // recovery directly and gets less of it, because it spends the retry budget
  // before anything has cleared and drives customers away while doing it.
  const planner = PLANNER;
  const greedy = GREEDY;
  const rate = (rows: typeof planner) =>
    rows.filter((r) => r.recovered).length / rows.length;
  assert.ok(
    rate(planner) > rate(greedy),
    `planner ${(rate(planner) * 100).toFixed(1)}% vs greedy ${(rate(greedy) * 100).toFixed(1)}%`,
  );
});

test('lift is the difference between the arms, and nothing else', () => {
  const m = MEASURED;
  assert.ok(
    Math.abs(m.liftByCount - (m.treatment.rateByCount - m.control.rateByCount)) < 1e-12,
  );
  assert.ok(m.control.n > 0 && m.treatment.n > 0, 'both arms must be populated');
});

test('the reported interval contains the truth', () => {
  // The whole argument. The hold-out estimate is what a merchant could compute;
  // the oracle is what actually happened. If the interval misses, the estimator
  // is not one and the headline number is decoration.
  const m = MEASURED;
  const o = {
    byCount:
      PLANNER.filter((r) => r.recovered).length / PLANNER.length -
      CONTROL.filter((r) => r.recovered).length / CONTROL.length,
  };
  assert.ok(
    o.byCount >= m.liftByCountCI.low && o.byCount <= m.liftByCountCI.high,
    `oracle ${(o.byCount * 100).toFixed(1)}pp outside CI ` +
      `[${(m.liftByCountCI.low * 100).toFixed(1)}, ${(m.liftByCountCI.high * 100).toFixed(1)}]`,
  );
});

test('gross recovery overstates what the agent did', () => {
  const m = MEASURED;
  assert.ok(
    m.unattributableShare > 0.2,
    `only ${(m.unattributableShare * 100).toFixed(1)}% of gross was unearned, which is suspiciously low`,
  );
  assert.ok(m.netLiftPaise < m.treatment.recoveredValuePaise, 'net must sit below gross');
});

test('every executed action is settled with what the rail said', () => {
  for (const r of PLANNER.slice(0, 100)) {
    for (const e of r.entries) {
      if (e.status !== 'executed') continue;
      if (e.kind === 'give_up') continue;
      assert.notEqual(e.railResult, null, `action ${e.seq} was sent and never settled`);
    }
  }
});
