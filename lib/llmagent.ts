/**
 * A language model choosing the actions, instead of the arithmetic.
 *
 * This exists because the rest of the project makes a claim it had not
 * earned. Diagnosis is a counted posterior and the schedule is a dynamic
 * program, and the README says both are better as arithmetic than as a model.
 * That was my judgement, asserted — and assertion is precisely what this
 * project refuses to accept from anybody else.
 *
 * So the model gets a real turn. Each day it is handed the observable state of
 * one record and a typed tool surface, and it picks the action. It runs through
 * the same world, the same gates, the same records and the same measurement as
 * every other policy, which is the only reason its number is allowed in the
 * same table.
 *
 * It is told the constraints — the retry budget, the contact spacing, the
 * horizon — because a comparison where one side is kept ignorant of the rules
 * measures the briefing rather than the reasoning. The planner knows them; so
 * does this.
 *
 * Whatever the result, the submission is better for having run it. If the
 * arithmetic wins, "we chose not to use a model here" stops being taste and
 * becomes a measurement. If the model wins, the model should be shipped and I
 * was wrong, which is worth finding out before somebody else does.
 */

import { ask, type Provider } from './llm.js';
import type { Situation } from './run.js';
import type { ActionKind } from './types.js';

/** Exactly what the model may return. Anything else is treated as `wait`. */
const TOOLS: { name: ActionKind | 'wait'; what: string }[] = [
  { name: 'retry_debit', what: 'Re-present the failed debit on the existing mandate. Spends one of three retries, for ever.' },
  { name: 'request_new_mandate', what: 'Ask the customer to authorise a fresh mandate. The only thing that works if the mandate is dead.' },
  { name: 'request_instrument_update', what: 'Ask the customer to replace the saved card.' },
  { name: 'send_payment_link', what: 'Send a one-off link on a different rail.' },
  { name: 'remind', what: 'A plain nudge. Only works on someone who already has the money.' },
  { name: 'wait', what: 'Do nothing today. Costs nothing, keeps every option.' },
  { name: 'give_up', what: 'Close the record. Nothing further will be attempted.' },
];

const NAMES = new Set(TOOLS.map((t) => t.name));

const SYSTEM = [
  'You are recovering a failed subscription payment for an Indian merchant.',
  'Each day you choose exactly one action. You will be asked again tomorrow.',
  '',
  'What you are working against:',
  '- A payment recovers only if the underlying block has lifted AND you re-present after it lifts.',
  '- Blocks lift for different reasons. A short balance clears when the salary lands. A degraded',
  '  bank clears within hours. A revoked or expired mandate never clears, and no retry can work.',
  '- You get ONE execution attempt plus THREE retries per mandate, total, for the whole 21 days.',
  '  Spending one early means not having it later.',
  '- You may contact the customer at most 4 times, and never twice within 3 days.',
  '- Contacting somebody too often makes them leave, and then nothing recovers them.',
  '',
  'Your tools:',
  ...TOOLS.map((t) => '  ' + t.name + ' — ' + t.what),
  '',
  'Reply with JSON only, no other text:',
  '{"action": "...", "why": "one short sentence"}',
].join('\n');

function describe(s: Situation): string {
  const codes = s.attempts.map((a) => 'd' + a.day + ' ' + a.declineCode).join(', ');
  const paid = s.priorRecoveryDaysOfMonth.length
    ? s.priorRecoveryDaysOfMonth.join(', ')
    : 'never seen';
  return [
    'day: ' + s.day + ' of 21 (' + s.daysLeft + ' left)',
    'amount: ₹' + Math.round(s.amountPaise / 100),
    'rail: ' + s.rail,
    'failed attempts so far: ' + codes,
    'the original debit fell on day-of-month ' + s.failureDayOfMonth,
    'this customer has previously been paid on day-of-month: ' + paid,
    'billing cycles they have paid without incident: ' + s.priorSuccessfulCycles,
    'times they have failed and come back before: ' + s.priorRecoveredFailures,
    'retries left: ' + s.retriesLeft,
    'contacts left: ' + s.contactsLeft,
    s.lastContactDay < 0
      ? 'you have not contacted them yet'
      : 'last contacted on day ' + s.lastContactDay,
  ].join('\n');
}

export type LlmChoice = {
  kind: ActionKind | null;
  because: string;
  audit: { expectedValuePaise?: number; stopValuePaise?: number; topCause?: string; topP?: number };
};

/**
 * One decision. Anything the model returns that is not a tool name becomes a
 * `wait` — the same treatment a malformed reply gets everywhere else here. A
 * model that answers off-schema does not get to act on a guess about what it
 * meant.
 */
export async function decide(s: Situation, provider: Provider): Promise<LlmChoice> {
  let raw = '';
  try {
    const res = await ask(provider, {
      task: 'choose-action',
      system: SYSTEM,
      user: describe(s),
      maxTokens: 700,
    });
    raw = res.text;
  } catch {
    return { kind: null, because: 'the model could not be reached; waited', audit: {} };
  }

  let parsed: { action?: unknown; why?: unknown };
  try {
    parsed = JSON.parse(/\{[\s\S]*\}/.exec(raw)?.[0] ?? raw);
  } catch {
    return { kind: null, because: 'the model did not return JSON; waited', audit: {} };
  }

  const a = typeof parsed.action === 'string' ? parsed.action.trim() : '';
  const why = typeof parsed.why === 'string' ? parsed.why.slice(0, 140) : 'no reason given';

  if (!NAMES.has(a as ActionKind | 'wait')) {
    return { kind: null, because: 'the model named no tool this system has; waited', audit: {} };
  }
  if (a === 'wait') return { kind: null, because: why, audit: {} };
  return { kind: a as ActionKind, because: why, audit: {} };
}
