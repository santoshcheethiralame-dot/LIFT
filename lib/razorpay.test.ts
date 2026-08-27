import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import {
  mapDeclineReason, mappedReasons, readPaymentFailed, refusedReasons,
  verifyWebhookSignature,
} from './razorpay.js';

const SECRET = 'whsec_test_do_not_use';

function sign(body: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

/** A `payment.failed` payload in the shape Razorpay actually sends. */
const FAILED = JSON.stringify({
  entity: 'event',
  event: 'payment.failed',
  contains: ['payment'],
  payload: {
    payment: {
      entity: {
        id: 'pay_TESTonly000001',
        amount: 49900,
        currency: 'INR',
        status: 'failed',
        method: 'upi',
        error_code: 'BAD_REQUEST_ERROR',
        error_description: 'Your payment did not go through as the account did not have enough funds.',
        error_reason: 'insufficient_funds',
        created_at: 1756200000,
      },
    },
  },
});

test('a correctly signed body verifies', () => {
  assert.equal(verifyWebhookSignature(FAILED, sign(FAILED), SECRET), true);
});

test('a body signed with the wrong secret does not', () => {
  assert.equal(verifyWebhookSignature(FAILED, sign(FAILED, 'other'), SECRET), false);
});

test('one changed byte invalidates the signature', () => {
  const tampered = FAILED.replace('49900', '49901');
  assert.equal(verifyWebhookSignature(tampered, sign(FAILED), SECRET), false);
});

test('re-serialised JSON does not verify, which is the whole point of raw bytes', () => {
  // The failure everyone hits: parse, then hash. Key order and spacing move,
  // the bytes are no longer the bytes that were signed, and every webhook is
  // rejected -- or worse, verification gets "fixed" by removing it.
  const reserialised = JSON.stringify(JSON.parse(FAILED));
  const spaced = JSON.stringify(JSON.parse(FAILED), null, 2);
  assert.equal(verifyWebhookSignature(spaced, sign(FAILED), SECRET), false);
  assert.equal(verifyWebhookSignature(reserialised, sign(reserialised), SECRET), true);
});

test('an empty or missing signature never verifies', () => {
  assert.equal(verifyWebhookSignature(FAILED, '', SECRET), false);
  assert.equal(verifyWebhookSignature(FAILED, sign(FAILED), ''), false);
});

test('a signature of the wrong length is rejected without throwing', () => {
  assert.equal(verifyWebhookSignature(FAILED, 'abc123', SECRET), false);
  assert.equal(verifyWebhookSignature(FAILED, sign(FAILED) + 'ff', SECRET), false);
});

test('a buffer body and a string body agree', () => {
  const s = sign(FAILED);
  assert.equal(verifyWebhookSignature(Buffer.from(FAILED, 'utf8'), s, SECRET), true);
});

test("Razorpay's reasons map to the codes this project reasons about", () => {
  const cases: [string, string][] = [
    ['insufficient_funds', 'INSUFFICIENT_FUNDS'],
    ['bank_technical_error', 'ISSUER_UNAVAILABLE'],
    ['gateway_technical_error', 'ISSUER_UNAVAILABLE'],
    ['payment_declined', 'DO_NOT_HONOUR'],
    ['card_declined', 'DO_NOT_HONOUR'],
    ['card_expired', 'CARD_EXPIRED'],
    ['authentication_failed', 'AUTHENTICATION_FAILED'],
    ['incorrect_cvv', 'AUTHENTICATION_FAILED'],
    ['transaction_limit_exceeded', 'PAYMENT_LIMIT_EXCEEDED'],
  ];
  for (const [reason, code] of cases) {
    const m = mapDeclineReason(reason);
    assert.equal(m.known, true, `${reason} should be readable`);
    if (m.known) assert.equal(m.code, code);
  }
});

test('a reason it cannot read becomes an exception, never a nearest guess', () => {
  // The rule the whole project runs on, applied at the edge. A confident wrong
  // answer here would enter a calibrated posterior and corrupt it quietly.
  for (const reason of ['some_new_reason_2027', 'credit_failed', 'payment_cancelled']) {
    const m = mapDeclineReason(reason);
    assert.equal(m.known, false, `${reason} was guessed at`);
    if (!m.known) assert.ok(m.note.length > 10, `${reason} was refused with no reason given`);
  }
});

test('customer-present reasons are refused, and the ground is stated', () => {
  // A recurring debit has nobody sitting in front of it, so these mean the
  // integration is wrong, not that the customer did something.
  for (const { reason, note } of refusedReasons()) {
    const m = mapDeclineReason(reason);
    assert.equal(m.known, false, `${reason} should be refused`);
    assert.ok(note.length > 10);
  }
});

test('the mapping is case and whitespace insensitive', () => {
  const m = mapDeclineReason('  Insufficient_Funds  ');
  assert.equal(m.known, true);
  if (m.known) assert.equal(m.code, 'INSUFFICIENT_FUNDS');
});

test('a missing reason is an exception rather than a default', () => {
  for (const empty of [null, undefined, '']) {
    assert.equal(mapDeclineReason(empty).known, false);
  }
});

test('every mapped reason states why it maps where it does', () => {
  for (const reason of mappedReasons()) {
    const m = mapDeclineReason(reason);
    assert.equal(m.known, true);
    if (m.known) {
      assert.ok(m.note.length > 15, `${reason} maps with no explanation`);
    }
  }
});

test('the judgement calls are labelled as judgement calls', () => {
  const m = mapDeclineReason('invalid_vpa');
  assert.equal(m.known, true);
  if (m.known) {
    assert.ok(
      m.note.startsWith('JUDGEMENT'),
      'a mapping that is an interpretation must say so',
    );
  }
});

test('a real payload reduces to the one fact worth reading', () => {
  const read = readPaymentFailed(JSON.parse(FAILED));
  assert.ok(read);
  assert.equal(read!.paymentId, 'pay_TESTonly000001');
  assert.equal(read!.amountPaise, 49900);
  assert.equal(read!.mapped.known, true);
  if (read!.mapped.known) assert.equal(read!.mapped.code, 'INSUFFICIENT_FUNDS');
});

test('a payload that is not a payment event reads as nothing', () => {
  assert.equal(readPaymentFailed({}), null);
  assert.equal(readPaymentFailed({ payload: {} }), null);
});

test('it falls back to error_code where no reason is given', () => {
  const noReason = JSON.parse(FAILED);
  noReason.payload.payment.entity.error_reason = null;
  noReason.payload.payment.entity.error_code = 'card_expired';
  const read = readPaymentFailed(noReason);
  assert.equal(read!.mapped.known, true);
  if (read!.mapped.known) assert.equal(read!.mapped.code, 'CARD_EXPIRED');
});
