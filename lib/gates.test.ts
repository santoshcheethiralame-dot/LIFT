import { test } from 'node:test';
import assert from 'node:assert/strict';

import { allRules, gate, inAutopayWindow, afaFreeCeilingPaise } from './gates.js';
import type { GateContext, ProposedAction } from './policy.js';
import { HORIZON_DAYS } from './types.js';

/** A proposal and a context that break nothing. Every case below bends one. */
function baseline(): { action: ProposedAction; context: GateContext } {
  return {
    action: {
      recordId: 'atr_test',
      kind: 'retry_debit',
      day: 3,
      istHour: 9,
      channel: 'none',
      amountPaise: 49900,
      reason: 'condition likely cleared on payday',
    },
    context: {
      recordId: 'atr_test',
      rail: 'upi_autopay',
      category: 'general',
      representmentsUsed: 1,
      contactsMade: 0,
      contactCeiling: 3,
      lastContactDay: null,
      preDebitNoticeDay: 1,
      afaCollected: false,
      stopped: false,
      executed: [],
    },
  };
}

test('the baseline proposal is allowed, or every test below proves nothing', () => {
  const { action, context } = baseline();
  assert.deepEqual(gate(action, context), { allowed: true });
});

/**
 * One case per rule, keyed by rule id. The final test asserts these keys cover
 * every rule in the system, so a rule added without a refusal test fails the
 * suite rather than shipping unexercised.
 */
const REFUSALS: Record<
  string,
  (b: ReturnType<typeof baseline>) => ReturnType<typeof baseline>
> = {
  stopped: (b) => ({ ...b, context: { ...b.context, stopped: true } }),

  horizon: (b) => ({ ...b, action: { ...b.action, day: HORIZON_DAYS } }),

  idempotent: (b) => ({
    ...b,
    context: { ...b.context, executed: [{ kind: 'retry_debit', day: 3 }] },
  }),

  npci_retry_budget: (b) => ({
    ...b,
    context: { ...b.context, representmentsUsed: 3 },
  }),

  autopay_window: (b) => ({ ...b, action: { ...b.action, istHour: 11 } }),

  pre_debit_notice: (b) => ({
    ...b,
    context: { ...b.context, preDebitNoticeDay: null },
  }),

  afa_ceiling: (b) => ({
    ...b,
    action: { ...b.action, amountPaise: 15_000_01 },
  }),

  contact_hours: (b) => ({
    ...b,
    action: { ...b.action, kind: 'remind', istHour: 20, channel: 'whatsapp' },
  }),

  contact_spacing: (b) => ({
    ...b,
    action: { ...b.action, kind: 'remind', channel: 'whatsapp', day: 4 },
    context: { ...b.context, lastContactDay: 2 },
  }),

  contact_ceiling: (b) => ({
    ...b,
    action: { ...b.action, kind: 'remind', channel: 'whatsapp' },
    context: { ...b.context, contactsMade: 3, contactCeiling: 3 },
  }),
};

for (const [ruleId, bend] of Object.entries(REFUSALS)) {
  test(`${ruleId} refuses`, () => {
    const { action, context } = bend(baseline());
    const verdict = gate(action, context);
    assert.equal(verdict.allowed, false, `${ruleId} allowed an action it should refuse`);
    if (verdict.allowed) return;
    assert.ok(
      verdict.refusals.some((r) => r.rule === ruleId),
      `refused, but not for ${ruleId}: got ${verdict.refusals.map((r) => r.rule).join(', ')}`,
    );
  });
}

test('every rule has a test that proves it refuses', () => {
  const covered = new Set(Object.keys(REFUSALS));
  const declared = allRules().map((r) => r.id);
  const missing = declared.filter((id) => !covered.has(id));
  assert.deepEqual(missing, [], `rules with no refusal test: ${missing.join(', ')}`);
});

test('every refusal names the rule and where it comes from', () => {
  // A refusal without a source is an opinion.
  for (const bend of Object.values(REFUSALS)) {
    const { action, context } = bend(baseline());
    const verdict = gate(action, context);
    if (verdict.allowed) continue;
    for (const r of verdict.refusals) {
      assert.ok(r.says.length > 10, `${r.rule} has no statement`);
      assert.ok(r.source.length > 10, `${r.rule} has no source`);
    }
  }
});

test('an action can be refused for more than one reason at once', () => {
  const b = baseline();
  const verdict = gate(
    { ...b.action, istHour: 11, amountPaise: 20_000_00 },
    { ...b.context, representmentsUsed: 3 },
  );
  assert.equal(verdict.allowed, false);
  if (verdict.allowed) return;
  assert.ok(
    verdict.refusals.length >= 3,
    `expected several refusals, got ${verdict.refusals.map((r) => r.rule).join(', ')}`,
  );
});

test('the autopay windows are the ones NPCI publishes', () => {
  for (const h of [0, 5, 9]) assert.ok(inAutopayWindow(h), `${h}:00 should be open`);
  for (const h of [13, 14, 15, 16]) assert.ok(inAutopayWindow(h), `${h}:00 should be open`);
  for (const h of [22, 23]) assert.ok(inAutopayWindow(h), `${h}:00 should be open`);
  for (const h of [10, 11, 12, 17, 18, 19, 20]) {
    assert.ok(!inAutopayWindow(h), `${h}:00 should be closed`);
  }
});

test('the AFA-free ceiling is higher for the categories the RBI names', () => {
  assert.equal(afaFreeCeilingPaise('general'), 15_000_00);
  assert.equal(afaFreeCeilingPaise('insurance_premium'), 100_000_00);
  assert.equal(afaFreeCeilingPaise('mutual_fund'), 100_000_00);
  assert.equal(afaFreeCeilingPaise('credit_card_bill'), 100_000_00);
});

test('FASTag and NCMC top-ups are exempt from the pre-debit notice, and only those', () => {
  const b = baseline();
  const noNotice = { ...b.context, preDebitNoticeDay: null };
  assert.equal(
    gate(b.action, { ...noNotice, category: 'fastag_ncmc' }).allowed,
    true,
  );
  assert.equal(gate(b.action, { ...noNotice, category: 'general' }).allowed, false);
});

test('a contact at 08:00 is allowed and at 19:00 is not', () => {
  const b = baseline();
  const remind = { ...b.action, kind: 'remind' as const, channel: 'whatsapp' as const };
  assert.equal(gate({ ...remind, istHour: 8 }, b.context).allowed, true);
  assert.equal(gate({ ...remind, istHour: 18 }, b.context).allowed, true);
  assert.equal(gate({ ...remind, istHour: 19 }, b.context).allowed, false);
  assert.equal(gate({ ...remind, istHour: 7 }, b.context).allowed, false);
});

test('giving up is always permitted, including after stopping', () => {
  const b = baseline();
  const verdict = gate(
    { ...b.action, kind: 'give_up', channel: 'none' },
    { ...b.context, stopped: true },
  );
  assert.equal(verdict.allowed, true);
});
