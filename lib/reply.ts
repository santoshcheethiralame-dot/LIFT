/**
 * Reading what the customer wrote back.
 *
 * This is the second job the model gets, and unlike the first it is contested:
 * a keyword matcher does a respectable job of it. So both are built, both are
 * scored on the same labelled set, and `npm run replies` prints the comparison.
 * If the matcher wins, the matcher is what runs. Deciding that by measurement
 * rather than by taste is the whole point of building both.
 *
 * What comes out is a typed reading, never free text, and never something the
 * agent acts on without the evidence being present in the message. A promise
 * to pay on the 7th is only a promise to pay on the 7th if the customer wrote
 * a 7. The model is not permitted to remember one.
 */

import { ask, type Provider } from './llm.js';

export type Reading =
  /** A dated commitment. The only reading that changes the plan. */
  | { kind: 'promise_to_pay'; onDayOfMonth: number; confidence: number }
  | { kind: 'already_paid'; confidence: number }
  | { kind: 'cancel_request'; confidence: number }
  | { kind: 'disputes'; confidence: number }
  | { kind: 'question'; confidence: number }
  /** Nobody could tell. Goes to a person; never guessed at. */
  | { kind: 'unclear'; confidence: number };

export type ReadingKind = Reading['kind'];

/**
 * Below this, the reading is discarded and the message goes to a human.
 *
 * The asymmetry is deliberate. Acting on a misread reply means either chasing
 * someone who has already paid or standing down for a promise nobody made,
 * and both are worse than a person spending ten seconds on it.
 */
export const CONFIDENCE_FLOOR = 0.55;

const KINDS: ReadingKind[] = [
  'promise_to_pay', 'already_paid', 'cancel_request', 'disputes', 'question', 'unclear',
];

/**
 * The keyword baseline. Written to be beaten, and written honestly: these are
 * the patterns anyone would reach for, in both languages, not a deliberately
 * weak opponent.
 */
export function baseline(text: string): Reading {
  const t = text.toLowerCase();

  if (/\b(already paid|paid it|kar diya|ho gaya|payment done|done hai|maine pay)/.test(t)) {
    return { kind: 'already_paid', confidence: 0.7 };
  }
  if (/\b(cancel|band kar|stop it|unsubscribe|nahi chahiye|close my)/.test(t)) {
    return { kind: 'cancel_request', confidence: 0.7 };
  }
  if (/\b(never signed|didn't sign|nahi liya|galat|wrong charge|fraud|i did not)/.test(t)) {
    return { kind: 'disputes', confidence: 0.65 };
  }

  const day = dayIn(t);
  if (day !== null && /\b(will pay|pay by|kar dunga|kar dungi|karunga|karungi|salary|tarikh|ko de|by the|on the)/.test(t)) {
    return { kind: 'promise_to_pay', onDayOfMonth: day, confidence: 0.65 };
  }

  if (/\?|^(kyun|why|kaise|how|what|kya)\b/.test(t)) {
    return { kind: 'question', confidence: 0.6 };
  }
  return { kind: 'unclear', confidence: 0.3 };
}

/**
 * Whether a day-of-month is literally written in the message.
 *
 * The ordinal suffix matters and cost an evening. A plain word boundary after
 * the digits does not match "the 15th", because a letter follows them -- so the
 * check that exists to stop the model inventing a date was also throwing away
 * every real promise an English speaker wrote in the ordinary way.
 */
export function appearsIn(text: string, day: number): boolean {
  return new RegExp(`(^|\\D)0?${day}(st|nd|rd|th|\\D|$)`, 'i').test(text);
}

/** The first day-of-month mentioned, or null. Used to check the model too. */
export function dayIn(text: string): number | null {
  const m = /\b(\d{1,2})\s*(?:st|nd|rd|th|tarikh|tareekh)?\b/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 31 ? n : null;
}

const SYSTEM = [
  'You classify one short reply from a customer about a failed subscription payment.',
  'Replies may be in English, Hindi written in Latin script, or a mixture.',
  'Answer with JSON only, no other text, in this shape:',
  '{"kind": "...", "onDayOfMonth": 0, "confidence": 0.0}',
  'kind must be exactly one of:',
  '  promise_to_pay  - they say they will pay, and name a day',
  '  already_paid    - they say it is already done',
  '  cancel_request  - they want the subscription stopped',
  '  disputes        - they say the charge is wrong or not theirs',
  '  question        - they are asking something',
  '  unclear         - anything else, or you are not sure',
  'onDayOfMonth is 1 to 31, and only for promise_to_pay. Use 0 otherwise.',
  'Only give a day that literally appears in the message. Never infer one.',
  'confidence is 0 to 1. Be honest: use a low number when the message is short or ambiguous.',
].join('\n');

/**
 * Validate a model's JSON into a `Reading`, refusing anything it cannot
 * support. The date check is the important one: a model that names a day the
 * customer never wrote has produced a commitment out of nothing, and the agent
 * would then stand down for three days on the strength of it.
 */
export function validate(raw: string, original: string): Reading {
  let parsed: unknown;
  try {
    const json = /\{[\s\S]*\}/.exec(raw)?.[0] ?? raw;
    parsed = JSON.parse(json);
  } catch {
    return { kind: 'unclear', confidence: 0 };
  }

  const obj = parsed as Record<string, unknown>;
  const kind = obj['kind'];
  if (typeof kind !== 'string' || !KINDS.includes(kind as ReadingKind)) {
    return { kind: 'unclear', confidence: 0 };
  }

  const confidence =
    typeof obj['confidence'] === 'number' && obj['confidence'] >= 0 && obj['confidence'] <= 1
      ? obj['confidence']
      : 0;

  if (kind === 'promise_to_pay') {
    const day = obj['onDayOfMonth'];
    if (typeof day !== 'number' || day < 1 || day > 31) {
      return { kind: 'unclear', confidence: 0 };
    }
    // The day has to be in the message. Not approximately, not plausibly.
    if (!appearsIn(original, day)) {
      return { kind: 'unclear', confidence: 0 };
    }
    return { kind: 'promise_to_pay', onDayOfMonth: day, confidence };
  }

  return { kind: kind as Exclude<ReadingKind, 'promise_to_pay'>, confidence };
}

/** Read a reply with the model, falling back to the baseline if it cannot. */
export async function readReply(
  text: string,
  provider: Provider,
): Promise<Reading> {
  let reading: Reading;
  try {
    const res = await ask(provider, {
      task: 'read-reply',
      system: SYSTEM,
      user: text,
      // Generous, because a reasoning model that runs out mid-thought
      // returns an empty string rather than an error.
      maxTokens: 700,
    });
    reading = validate(res.text, text);
  } catch {
    reading = baseline(text);
  }

  if (reading.confidence < CONFIDENCE_FLOOR) {
    return { kind: 'unclear', confidence: reading.confidence };
  }
  return reading;
}

/**
 * A dated promise changes what the agent expects, and therefore when it acts.
 * It does not change what the agent is allowed to do: the gates are unmoved by
 * anything a customer says.
 */
export function promisedDay(reading: Reading): number | null {
  return reading.kind === 'promise_to_pay' ? reading.onDayOfMonth : null;
}
