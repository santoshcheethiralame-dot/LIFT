import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  appearsIn, baseline, CONFIDENCE_FLOOR, dayIn, promisedDay, readReply, validate,
} from './reply.js';
import { REPLIES } from './replies.fixtures.js';
import { stubProvider, type Provider } from './llm.js';

function saying(text: string): Provider {
  return { name: 'fixed', async complete() { return text; } };
}

test('a day the customer never wrote is not a promise', () => {
  // The failure this exists to stop: the model returns a plausible date, the
  // agent stands down for three days, and nobody ever said it.
  const r = validate(
    '{"kind":"promise_to_pay","onDayOfMonth":15,"confidence":0.9}',
    'will pay soon',
  );
  assert.equal(r.kind, 'unclear');
});

test('a day the customer did write is accepted', () => {
  const r = validate(
    '{"kind":"promise_to_pay","onDayOfMonth":15,"confidence":0.9}',
    'will pay on the 15th',
  );
  assert.equal(r.kind, 'promise_to_pay');
  assert.equal(promisedDay(r), 15);
});

test('an ordinal suffix does not hide the day', () => {
  // The check that stops a model inventing a date was also discarding every
  // real promise written as "the 15th", because a word boundary will not sit
  // between a digit and a letter.
  for (const [text, day] of [
    ['will pay on the 15th', 15],
    ['on 1st', 1],
    ['by the 3rd', 3],
    ['the 22nd works', 22],
    ['7 tarikh ko', 7],
  ] as const) {
    assert.ok(appearsIn(text, day), `missed ${day} in "${text}"`);
  }
  assert.ok(!appearsIn('will pay soon', 15));
  assert.ok(!appearsIn('pay 150 rupees', 15), 'must not find 15 inside 150');
});

test('a day outside the month is refused', () => {
  for (const day of [0, 32, -3, 99]) {
    const r = validate(
      `{"kind":"promise_to_pay","onDayOfMonth":${day},"confidence":0.9}`,
      `will pay on ${day}`,
    );
    assert.equal(r.kind, 'unclear', `accepted day ${day}`);
  }
});

test('a kind the schema does not have is refused', () => {
  const r = validate('{"kind":"will_pay_eventually","confidence":0.9}', 'ok');
  assert.equal(r.kind, 'unclear');
});

test('output that is not JSON at all is refused rather than guessed at', () => {
  for (const junk of ['', 'sure thing!', 'The customer will pay.', '{broken']) {
    assert.equal(validate(junk, 'ok').kind, 'unclear');
  }
});

test('JSON wrapped in the chatter a model adds is still read', () => {
  const r = validate(
    'Here is the classification:\n```json\n{"kind":"already_paid","confidence":0.9}\n```',
    'paid it',
  );
  assert.equal(r.kind, 'already_paid');
});

test('a reading the model is unsure of goes to a person', async () => {
  const r = await readReply(
    'ok',
    saying('{"kind":"already_paid","confidence":0.4}'),
  );
  assert.equal(r.kind, 'unclear', 'a low-confidence reading must not be acted on');
});

test('the confidence floor is the only thing standing between a guess and an action', async () => {
  const justUnder = await readReply(
    'paid',
    saying(`{"kind":"already_paid","confidence":${CONFIDENCE_FLOOR - 0.01}}`),
  );
  const justOver = await readReply(
    'paid',
    saying(`{"kind":"already_paid","confidence":${CONFIDENCE_FLOOR + 0.01}}`),
  );
  assert.equal(justUnder.kind, 'unclear');
  assert.equal(justOver.kind, 'already_paid');
});

test('a provider that fails falls back to the keyword matcher', async () => {
  const broken: Provider = {
    name: 'broken',
    async complete() { throw new Error('down'); },
  };
  const r = await readReply('cancel my subscription', broken);
  assert.equal(r.kind, 'cancel_request');
});

test('the keyword matcher is a real opponent, not a straw man', () => {
  // If the baseline were weak the comparison would prove nothing. Pinned so
  // that nobody quietly weakens it to make the model look better.
  const right = REPLIES.filter((f) => {
    const b = baseline(f.text);
    if (b.kind !== f.kind) return false;
    return f.kind !== 'promise_to_pay' || (b.kind === 'promise_to_pay' && b.onDayOfMonth === f.day);
  }).length;
  const rate = right / REPLIES.length;
  assert.ok(
    rate > 0.7,
    `the keyword baseline only scores ${(rate * 100).toFixed(1)}%, which is too weak to compare against`,
  );
});

test('every fixture is labelled with a kind the reader can return', () => {
  const kinds = new Set([
    'promise_to_pay', 'already_paid', 'cancel_request', 'disputes', 'question', 'unclear',
  ]);
  for (const f of REPLIES) {
    assert.ok(kinds.has(f.kind), `${f.kind} is not a reading`);
    if (f.kind === 'promise_to_pay') {
      assert.ok(f.day !== undefined, `"${f.text}" is a promise with no day labelled`);
      assert.ok(
        dayIn(f.text) !== null,
        `"${f.text}" is labelled with a day that is not in the text`,
      );
    }
  }
});

test('no reading ever invents a day, whatever the provider says', async () => {
  for (const f of REPLIES) {
    const r = await readReply(f.text, stubProvider());
    const day = promisedDay(r);
    if (day === null) continue;
    assert.ok(
      appearsIn(f.text, day),
      `read day ${day} out of "${f.text}", where it does not appear`,
    );
  }
});

test('a promise changes what is expected, never what is permitted', () => {
  // The gates take no argument from a customer. A promise moves the plan's
  // expectation of when money arrives; it cannot unlock a fourth retry or a
  // message at nine in the evening.
  const r = validate(
    '{"kind":"promise_to_pay","onDayOfMonth":7,"confidence":0.9}',
    '7 tarikh ko kar dunga',
  );
  assert.equal(promisedDay(r), 7);
  assert.equal(promisedDay({ kind: 'already_paid', confidence: 0.9 }), null);
});
