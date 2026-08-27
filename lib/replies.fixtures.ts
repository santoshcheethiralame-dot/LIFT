/**
 * Replies, and what they actually mean.
 *
 * Hand-written rather than generated, because a set produced by a model and
 * then used to score a model measures agreement rather than accuracy. These
 * are written to look like what people send to a business about a failed
 * subscription payment: short, unpunctuated, mixed-script, and frequently
 * about something adjacent to the question.
 *
 * The hard ones are deliberate and labelled as such. A set on which everything
 * scores well is a set that has not been asked a question.
 */

import type { ReadingKind } from './reply.js';

export type Fixture = {
  text: string;
  kind: ReadingKind;
  /** Only for promise_to_pay. */
  day?: number;
  /** Why this one is difficult, where it is. */
  hard?: string;
};

export const REPLIES: readonly Fixture[] = [
  // Plain promises.
  { text: 'will pay on 5th', kind: 'promise_to_pay', day: 5 },
  { text: '7 tarikh ko kar dunga', kind: 'promise_to_pay', day: 7 },
  { text: 'salary aane par 1st ko pay kar dungi', kind: 'promise_to_pay', day: 1 },
  { text: 'I get paid on the 30th, will do it then', kind: 'promise_to_pay', day: 30 },
  { text: 'ok 15 ko', kind: 'promise_to_pay', day: 15, hard: 'almost no words' },
  { text: 'thoda time do, 10 tarikh tak ho jayega', kind: 'promise_to_pay', day: 10 },
  { text: 'next month 3rd', kind: 'promise_to_pay', day: 3, hard: 'no verb at all' },

  // Already paid.
  { text: 'maine kar diya hai', kind: 'already_paid' },
  { text: 'already paid it yesterday', kind: 'already_paid' },
  { text: 'payment ho gaya', kind: 'already_paid' },
  { text: 'done', kind: 'already_paid', hard: 'one word, could be anything' },
  { text: 'paid via upi already, check karo', kind: 'already_paid' },
  {
    text: 'I paid on the 4th',
    kind: 'already_paid',
    hard: 'carries a date, but it is in the past',
  },

  // Cancellations.
  { text: 'cancel my subscription', kind: 'cancel_request' },
  { text: 'ab nahi chahiye, band kar do', kind: 'cancel_request' },
  { text: 'stop taking money from my account', kind: 'cancel_request' },
  { text: 'unsubscribe', kind: 'cancel_request' },
  {
    text: 'dont want it anymore but will pay this one on 8th',
    kind: 'promise_to_pay',
    day: 8,
    hard: 'cancels and promises in the same breath; the promise is the actionable half',
  },

  // Disputes.
  { text: 'I never signed up for this', kind: 'disputes' },
  { text: 'maine ye kabhi liya hi nahi', kind: 'disputes' },
  { text: 'this is a wrong charge, refund karo', kind: 'disputes' },
  { text: 'someone else used my card', kind: 'disputes' },

  // Questions.
  { text: 'kis cheez ka payment hai ye?', kind: 'question' },
  { text: 'why did it fail?', kind: 'question' },
  { text: 'how much is pending', kind: 'question', hard: 'no question mark' },
  { text: 'kya main card change kar sakta hoon', kind: 'question' },

  // Genuinely unclear.
  { text: 'ok', kind: 'unclear' },
  { text: 'hmm', kind: 'unclear' },
  { text: 'ji', kind: 'unclear' },
  { text: 'thik hai dekhta hoon', kind: 'unclear', hard: 'agreeable, commits to nothing' },
  { text: 'k', kind: 'unclear' },
  { text: 'call me', kind: 'unclear' },
  {
    text: 'bank ka issue hai',
    kind: 'unclear',
    hard: 'explains, promises nothing, asks nothing',
  },

  // The ones a keyword matcher gets wrong, and the reason both were built.
  {
    text: 'I am not going to pay for something I cancelled in 2 months ago',
    kind: 'disputes',
    hard: 'contains "pay" and a number; means the opposite of a promise',
  },
  {
    text: 'paise nahi hai abhi',
    kind: 'unclear',
    hard: 'about money, names no day, promises nothing',
  },
  {
    text: 'aap log 3 baar message bhej chuke ho, band karo',
    kind: 'cancel_request',
    hard: 'the 3 is a count of our messages, not a payment date',
  },
  {
    text: 'my salary is on the 1st but I already paid this one',
    kind: 'already_paid',
    hard: 'a salary date and a past payment; only one of them matters',
  },
  {
    text: 'will pay',
    kind: 'unclear',
    hard: 'a promise with no date is not a promise the agent can plan around',
  },
  {
    text: 'kal kar dunga',
    kind: 'unclear',
    hard: '"tomorrow" is a relative date, and we do not tell the model what today is',
  },
];
