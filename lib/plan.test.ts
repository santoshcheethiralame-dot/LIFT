import { test } from 'node:test';
import assert from 'node:assert/strict';

import { plan, NEVER, CONTACT_SPACING_DAYS, type PlanInput } from './plan.js';
import { loadModel } from './diagnose.js';
import type { Cause } from './types.js';

const CAUSES: Cause[] = [
  'THIN_BALANCE', 'RAIL_DEGRADED', 'MANDATE_DEAD',
  'NEEDS_CUSTOMER_ACTION', 'OVER_CEILING', 'ISSUER_RISK_BLOCK', 'SILENT_CHURN',
];

/** A prior that puts almost everything on one cause, for isolating behaviour. */
function certain(cause: Cause, p = 0.94): Record<Cause, number> {
  const rest = (1 - p) / (CAUSES.length - 1);
  const out = {} as Record<Cause, number>;
  for (const c of CAUSES) out[c] = c === cause ? p : rest;
  return out;
}

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    amountPaise: 99900,
    prior: certain('THIN_BALANCE'),
    failureDayOfMonth: 5,
    observedRecoveryDays: [],
    day: 0,
    retriesLeft: 3,
    contactsLeft: 4,
    contactBudget: 4,
    lastFailureDay: 0,
    lastContactDay: NEVER,
    ...over,
  };
}

/** Walks the whole horizon, returning the days and kinds actually chosen. */
function schedule(over: Partial<PlanInput> = {}) {
  const base = input(over);
  let retriesLeft = base.retriesLeft;
  let contactsLeft = base.contactsLeft;
  let lastFailureDay = base.lastFailureDay;
  let lastContactDay = base.lastContactDay;
  const out: { day: number; kind: string }[] = [];

  for (let day = 0; day < 21; day++) {
    const d = plan({
      ...base, day, retriesLeft, contactsLeft, lastFailureDay, lastContactDay,
    });
    if (d.kind === 'wait') continue;
    if (d.kind === 'give_up') {
      out.push({ day, kind: 'give_up' });
      break;
    }
    out.push({ day, kind: d.kind });
    if (d.kind === 'retry_debit') {
      retriesLeft--;
      lastFailureDay = day;
    } else {
      contactsLeft--;
      lastContactDay = day;
    }
  }
  return out;
}

test('the same state produces the same decision', () => {
  const a = plan(input());
  const b = plan(input());
  assert.equal(a.kind, b.kind);
  assert.equal(a.expectedValuePaise, b.expectedValuePaise);
});

test('a salary date late in the cycle keeps the retries out of the first week', () => {
  // Failed on the 5th, and this customer has been paid on the 22nd twice.
  // The money is seventeen days away; there is nothing in week one to catch.
  const late = schedule({
    failureDayOfMonth: 5,
    observedRecoveryDays: [22, 22],
    prior: certain('THIN_BALANCE'),
  });
  // Not zero retries in week one, and the reason is worth stating. Six per
  // cent of the prior is on causes that clear immediately, so one cheap probe
  // early has real expected value even when the salary is three weeks out.
  // What must not happen is the budget being *spent* there.
  const retriesInWeekOne = late.filter((s) => s.kind === 'retry_debit' && s.day <= 7);
  assert.ok(
    retriesInWeekOne.length <= 1,
    `spent ${retriesInWeekOne.length} retries in the first week on a salary 25 days out`,
  );

  const held = late.filter((s) => s.kind === 'retry_debit' && s.day >= 15);
  assert.ok(
    held.length >= 1,
    'the retries should be held for the day the money actually arrives',
  );
});

test('a payday beyond the horizon is not chased with retries that cannot land', () => {
  // Failed on the 5th, paid on the 30th: twenty-five days out, and the horizon
  // closes at twenty-one. No re-presentment inside the window can succeed, and
  // the planner has to know that rather than spend the budget hoping.
  //
  // This is a real limitation of a fixed horizon and it is reported as one: a
  // merchant measuring over three weeks structurally cannot recover the
  // customers who failed just after their salary landed. Widening the horizon
  // would recover them and would also change every number in this repository,
  // so the horizon is fixed before the run and stated.
  const unreachable = schedule({
    failureDayOfMonth: 5,
    observedRecoveryDays: [30, 30],
    prior: certain('THIN_BALANCE', 0.99),
  });
  const retries = unreachable.filter((s) => s.kind === 'retry_debit');
  assert.ok(
    retries.length <= 1,
    `spent ${retries.length} retries on money that arrives after the horizon closes`,
  );
});

test('a salary date days away brings the retry forward', () => {
  // Failed on the 5th, paid on the 7th: two days, not twenty-five.
  const soon = schedule({
    failureDayOfMonth: 5,
    observedRecoveryDays: [7, 7],
    prior: certain('THIN_BALANCE'),
  });
  const firstRetry = soon.find((s) => s.kind === 'retry_debit');
  assert.ok(firstRetry, 'it should retry');
  assert.ok(
    firstRetry!.day <= 4,
    `first retry on day ${firstRetry!.day}, days after the money arrived`,
  );
});

test('knowing the payday changes the plan; that is the whole mechanism', () => {
  const known = schedule({ observedRecoveryDays: [30, 30], failureDayOfMonth: 5 });
  const unknown = schedule({ observedRecoveryDays: [], failureDayOfMonth: 5 });
  assert.notDeepEqual(
    known.map((s) => s.day + s.kind),
    unknown.map((s) => s.day + s.kind),
  );
});

test('a small amount on a dead mandate is closed rather than chased', () => {
  const d = plan(
    input({
      amountPaise: 4900,
      prior: certain('MANDATE_DEAD', 0.9),
      contactsLeft: 0,
      retriesLeft: 1,
      day: 14,
      lastFailureDay: 12,
    }),
  );
  assert.equal(d.kind, 'give_up');
  assert.equal(d.expectedValuePaise, 0);
});

test('the same record at a large amount is still worth working', () => {
  const small = plan(input({ amountPaise: 4900, prior: certain('MANDATE_DEAD', 0.9) }));
  const large = plan(input({ amountPaise: 299900, prior: certain('MANDATE_DEAD', 0.9) }));
  assert.ok(
    large.expectedValuePaise > small.expectedValuePaise,
    'expected value should rise with the amount at stake',
  );
  assert.notEqual(large.kind, 'give_up');
});

test('it never proposes a message inside the spacing window', () => {
  for (let sinceContact = 0; sinceContact < CONTACT_SPACING_DAYS; sinceContact++) {
    const d = plan(
      input({
        day: 10,
        lastContactDay: 10 - sinceContact,
        prior: certain('MANDATE_DEAD', 0.9),
      }),
    );
    assert.ok(
      d.kind === 'wait' || d.kind === 'retry_debit' || d.kind === 'give_up',
      `proposed ${d.kind} only ${sinceContact} days after the last message`,
    );
  }
});

test('a dead mandate is asked to re-authorise, not retried at', () => {
  const s = schedule({ prior: certain('MANDATE_DEAD', 0.92), amountPaise: 199900 });
  const first = s[0];
  assert.ok(first, 'it should do something');
  assert.equal(
    first!.kind,
    'request_new_mandate',
    `opened with ${first!.kind} against a mandate that cannot pay`,
  );
});

test('a degraded rail is retried first, and only messaged once it stops being one', () => {
  const s = schedule({ prior: certain('RAIL_DEGRADED', 0.92) });
  const first = s[0];
  assert.ok(first, 'it should do something');
  assert.equal(
    first!.kind,
    'retry_debit',
    `opened with ${first!.kind} about an outage the customer cannot fix`,
  );

  // Messages are permitted later. A rail that is still failing on day five was
  // never a two-hour outage, and the belief has already moved on by then.
  const earlyMessages = s.filter(
    (x) => x.kind !== 'retry_debit' && x.kind !== 'give_up' && x.day <= 2,
  );
  assert.equal(
    earlyMessages.length,
    0,
    'nobody should be messaged while an outage is still the leading explanation',
  );
});

test('every decision carries the belief it was taken under', () => {
  const d = plan(input());
  const total = Object.values(d.belief).reduce((s, p) => s + p, 0);
  assert.ok(Math.abs(total - 1) < 1e-6);
  assert.ok(d.because.length > 10, 'a decision with no stated reason is not auditable');
});

test('the retry budget is never exceeded, whatever the belief', () => {
  for (const cause of CAUSES) {
    const s = schedule({ prior: certain(cause), amountPaise: 299900 });
    const retries = s.filter((x) => x.kind === 'retry_debit').length;
    assert.ok(retries <= 3, `${cause} produced ${retries} retries, over the NPCI budget`);
  }
});

test('the model it plans against is the one that was fitted', () => {
  assert.ok(loadModel().paydayPrior.length > 0, 'no payday prior in the model file');
});
