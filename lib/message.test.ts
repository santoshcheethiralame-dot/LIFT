import { test } from 'node:test';
import assert from 'node:assert/strict';

import { check, compose, MAX_CHARS, rupees, template, type Brief } from './message.js';
import { assertNoPii, stubProvider, type Provider } from './llm.js';

const KINDS: Brief['kind'][] = [
  'request_new_mandate', 'request_instrument_update', 'send_payment_link', 'remind',
];

function brief(over: Partial<Brief> = {}): Brief {
  return { kind: 'send_payment_link', amountPaise: 49900, language: 'en', ...over };
}

/** A provider that says exactly what the test tells it to. */
function saying(text: string): Provider {
  return { name: 'fixed', async complete() { return text; } };
}

test('every template passes the check that judges the model', () => {
  // The fallback has to be safe unconditionally, because it is what gets sent
  // whenever anything else goes wrong. A template that failed its own editor
  // would mean the failure path is the dangerous one.
  for (const kind of KINDS) {
    for (const language of ['en', 'hinglish'] as const) {
      for (const amountPaise of [9900, 49900, 199900, 2999900]) {
        const b = brief({ kind, language, amountPaise });
        assert.deepEqual(check(template(b), b), [], `${kind}/${language}/${amountPaise}`);
      }
    }
  }
});

test('a draft that invents a deadline is rejected', () => {
  const b = brief();
  const problems = check(
    'Your payment of ₹499 failed. Please pay within 3 days: {{LINK}}',
    b,
  );
  assert.ok(
    problems.some((p) => p.includes('numbers we did not give it')),
    `expected the invented 3 to be caught, got ${problems.join('; ')}`,
  );
});

test('a draft that invents an amount is rejected', () => {
  const b = brief({ amountPaise: 49900 });
  const problems = check('You owe ₹1,499. Pay here: {{LINK}}', b);
  assert.ok(problems.length > 0);
});

test('a draft that threatens is rejected, however politely', () => {
  const b = brief();
  for (const bad of [
    'Your ₹499 is due. We may take legal action. {{LINK}}',
    'Pay ₹499 immediately: {{LINK}}',
    'Urgent: ₹499 pending {{LINK}}',
    'Your ₹499 is unpaid and your credit score may be affected {{LINK}}',
  ]) {
    const problems = check(bad, b);
    assert.ok(problems.length > 0, `let this through: ${bad}`);
  }
});

test('a draft with no link, or two, is rejected', () => {
  const b = brief();
  assert.ok(check('Pay ₹499 now', b).length > 0);
  assert.ok(check('Pay ₹499 at {{LINK}} or {{LINK}}', b).length > 0);
});

test('a draft that runs long is rejected', () => {
  const b = brief();
  const long = 'We could not collect ₹499. ' + 'x'.repeat(MAX_CHARS) + ' {{LINK}}';
  assert.ok(check(long, b).some((p) => p.includes('longer than')));
});

test('an empty draft is rejected without inspecting it further', () => {
  assert.deepEqual(check('   ', brief()), ['empty']);
});

test('a good draft is used, and says so', async () => {
  const b = brief();
  const good = 'We could not collect ₹499 from your saved method. You can pay here: {{LINK}}';
  const out = await compose(b, saying(good));
  assert.equal(out.source, 'model');
  assert.equal(out.text, good);
  assert.deepEqual(out.rejectedFor, []);
});

test('a bad draft is discarded and the reason is kept', async () => {
  const b = brief();
  const out = await compose(b, saying('Pay ₹499 within 2 days or face legal action {{LINK}}'));
  assert.equal(out.source, 'template');
  assert.equal(out.text, template(b));
  assert.ok(out.rejectedFor.length >= 2, 'both faults should be recorded, not just the first');
});

test('a provider that fails is a duller message, not an outage', async () => {
  const broken: Provider = {
    name: 'broken',
    async complete() { throw new Error('rate limited'); },
  };
  const b = brief();
  const out = await compose(b, broken);
  assert.equal(out.source, 'template');
  assert.equal(out.text, template(b));
});

test('the stub provider produces something sendable in both languages', async () => {
  for (const kind of KINDS) {
    for (const language of ['en', 'hinglish'] as const) {
      const b = brief({ kind, language });
      const out = await compose(b, stubProvider());
      assert.deepEqual(check(out.text, b), [], `${kind}/${language}: ${out.text}`);
    }
  }
});

test('amounts are written the way an Indian customer reads them', () => {
  assert.equal(rupees(49900), '₹499');
  assert.equal(rupees(2999900), '₹29,999');
  assert.equal(rupees(19999900), '₹1,99,999');
});

test('nothing identifying a person can be sent to a provider', () => {
  for (const bad of [
    'customer cust_a91b22 owes money',
    'record atr_0042000117 failed',
    'call them on 9876543210',
    'contact +91 9876543210',
    'email raj@example.com about it',
  ]) {
    assert.throws(() => assertNoPii(bad), /refusing to send/, `let through: ${bad}`);
  }
});

test('the brief a message is built from carries no person in it', () => {
  // The type has three fields and none of them can hold a person. This test
  // exists so that adding a fourth is a decision somebody has to make here.
  const b = brief();
  assert.deepEqual(Object.keys(b).sort(), ['amountPaise', 'kind', 'language']);
});
