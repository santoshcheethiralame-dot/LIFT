import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Runner } from './ledger.js';
import type { GateContext, ProposedAction } from './policy.js';

function ctx(over: Partial<GateContext> = {}): GateContext {
  return {
    recordId: 'atr_1',
    rail: 'upi_autopay',
    category: 'general',
    representmentsUsed: 0,
    contactsMade: 0,
    contactCeiling: 3,
    lastContactDay: null,
    preDebitNoticeDay: 0,
    afaCollected: false,
    stopped: false,
    executed: [],
    ...over,
  };
}

function debit(day: number, over: Partial<ProposedAction> = {}): ProposedAction {
  return {
    recordId: 'atr_1',
    kind: 'retry_debit',
    day,
    istHour: 9,
    channel: 'none',
    amountPaise: 49900,
    reason: 'test',
    ...over,
  };
}

test('a refused action still lands in the ledger, with its refusals', () => {
  const r = new Runner(ctx({ stopped: true }));
  const entry = r.propose(debit(2));
  assert.equal(entry.status, 'refused');
  assert.equal(r.entries.length, 1);
  if (entry.status === 'refused') {
    assert.ok(entry.refusals.some((x) => x.rule === 'stopped'));
  }
});

test('a refused debit spends no retry budget', () => {
  // The point of gating before the rail rather than after it. Three refused
  // proposals must leave all three NPCI retries still available.
  const r = new Runner(ctx());
  for (let i = 0; i < 3; i++) {
    const e = r.propose(debit(i + 1, { istHour: 11 })); // outside the window
    assert.equal(e.status, 'refused');
  }
  assert.equal(r.state.representmentsUsed, 0);
  const good = r.propose(debit(4));
  assert.equal(good.status, 'executed');
});

test('the retry budget is spent by executions and runs out at three', () => {
  const r = new Runner(ctx());
  for (const day of [1, 3, 7]) {
    assert.equal(r.propose(debit(day)).status, 'executed');
  }
  const fourth = r.propose(debit(9));
  assert.equal(fourth.status, 'refused');
  if (fourth.status === 'refused') {
    assert.ok(fourth.refusals.some((x) => x.rule === 'npci_retry_budget'));
  }
});

test('the same action twice on the same day is refused the second time', () => {
  const r = new Runner(ctx());
  assert.equal(r.propose(debit(3)).status, 'executed');
  const dup = r.propose(debit(3));
  assert.equal(dup.status, 'refused');
  if (dup.status === 'refused') {
    assert.ok(dup.refusals.some((x) => x.rule === 'idempotent'));
  }
});

test('asking for a new mandate serves as the pre-debit notice for what follows', () => {
  const r = new Runner(ctx({ preDebitNoticeDay: null }));
  const tooSoon = r.propose(debit(1));
  assert.equal(tooSoon.status, 'refused');

  const ask = r.propose(
    debit(2, { kind: 'request_new_mandate', channel: 'whatsapp', istHour: 10 }),
  );
  assert.equal(ask.status, 'executed');

  // Same day is still inside 24 hours.
  assert.equal(r.propose(debit(2)).status, 'refused');
  assert.equal(r.propose(debit(3)).status, 'executed');
});

test('a plain reminder is not a pre-debit notice', () => {
  // A notice has to say what is about to be debited. "You have a payment due"
  // is not that, and treating it as one would be the convenient reading.
  const r = new Runner(ctx({ preDebitNoticeDay: null }));
  r.propose(debit(1, { kind: 'remind', channel: 'whatsapp', istHour: 10 }));
  assert.equal(r.state.preDebitNoticeDay, null);
  assert.equal(r.propose(debit(3)).status, 'refused');
});

test('giving up stops everything after it', () => {
  const r = new Runner(ctx());
  assert.equal(r.propose(debit(1, { kind: 'give_up' })).status, 'executed');
  assert.equal(r.state.stopped, true);
  assert.equal(r.propose(debit(3)).status, 'refused');
  assert.equal(
    r.propose(debit(4, { kind: 'remind', channel: 'sms', istHour: 10 })).status,
    'refused',
  );
});

test('representment days report only what actually went out', () => {
  const r = new Runner(ctx());
  r.propose(debit(1));
  r.propose(debit(2, { istHour: 11 })); // refused, outside the window
  r.propose(debit(5));
  assert.deepEqual(r.representmentDays(), [1, 5]);
});

test('the rail answer is recorded against the action that asked', () => {
  const r = new Runner(ctx());
  const e = r.propose(debit(1));
  r.settle(e.seq, 'declined', 'INSUFFICIENT_FUNDS');
  const stored = r.entries[0]!;
  assert.equal(stored.status, 'executed');
  if (stored.status === 'executed') {
    assert.equal(stored.railResult, 'declined');
    assert.equal(stored.declineCode, 'INSUFFICIENT_FUNDS');
  }
});

test('settling something that was refused is an error, not a silent no-op', () => {
  const r = new Runner(ctx({ stopped: true }));
  const e = r.propose(debit(1));
  assert.throws(() => r.settle(e.seq, 'succeeded', null), /cannot settle/);
});
