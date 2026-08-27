/**
 * When is this customer's money going to arrive.
 *
 * The largest single cause of a failed recurring debit in this batch is a thin
 * balance, and a thin balance is not a permanent condition. It is a wait, and
 * the length of the wait is set by a date the merchant does not hold: the day
 * the salary lands.
 *
 * Nobody outside the customer's bank can see that date. What a merchant *can*
 * see is the day of the month on which this customer's previous failures were
 * eventually paid, because they watched the money arrive. One such observation
 * is weak. Two or three are close to decisive, and about forty-five per cent of
 * thin-balance customers in this population have at least one.
 *
 * This is the whole reason a fixed schedule of days 1, 3 and 7 leaves money on
 * the table. A customer who failed on the 9th with a salary on the 30th cannot
 * be recovered by any retry inside the first week, and the three attempts spent
 * there are the three that are then unavailable on the 30th.
 */

import type { CauseModel } from './learn.js';

/** Days in the cycle we model. Salary dates are a monthly phenomenon. */
const CYCLE = 30;

/**
 * How far a recovery lands from the payday that funded it. Money arrives, and
 * the debit that catches it is the same day or the next one.
 */
const JITTER_DAYS = [0, 1] as const;

/** Days from a failure on `failureDayOfMonth` until day-of-month `target`. */
export function daysUntil(failureDayOfMonth: number, target: number): number {
  const d = target - failureDayOfMonth;
  return d >= 0 ? d : d + CYCLE;
}

/**
 * Posterior over the customer's payday, given the population prior and
 * whatever past recoveries were observed. Returns an array indexed 1..30;
 * index 0 is unused and held at zero so the day-of-month reads directly.
 */
export function paydayPosterior(
  observedRecoveryDays: readonly number[],
  model: CauseModel,
): number[] {
  const prior = model.paydayPrior ?? [];
  const post = new Array<number>(CYCLE + 1).fill(0);

  let total = 0;
  for (let payday = 1; payday <= CYCLE; payday++) {
    let w = prior[payday] ?? 1 / CYCLE;
    for (const seen of observedRecoveryDays) {
      // A recovery is consistent with a payday if it landed on it or the day
      // after. Anything else is possible but unlikely: a customer can pay from
      // a windfall, and the floor keeps a single odd observation from ruling
      // out an otherwise well-supported date.
      const consistent = JITTER_DAYS.some(
        (j) => ((payday + j - 1) % CYCLE) + 1 === seen,
      );
      w *= consistent ? 0.45 : 0.02;
    }
    post[payday] = w;
    total += w;
  }

  if (total <= 0) return post;
  for (let d = 1; d <= CYCLE; d++) post[d] = post[d]! / total;
  return post;
}

/**
 * P(a thin balance has been topped up by `day`), for this specific customer.
 *
 * Falls back to the population curve when nothing was ever observed, which is
 * the majority of records. The point is not that this is always sharp. It is
 * that where it *is* sharp, it is sharp about the one thing that decides
 * whether a retry lands.
 */
export function toppedUpBy(
  failureDayOfMonth: number,
  observedRecoveryDays: readonly number[],
  horizonDays: number,
  model: CauseModel,
): number[] {
  const post = paydayPosterior(observedRecoveryDays, model);
  const out = new Array<number>(horizonDays).fill(0);

  for (let payday = 1; payday <= CYCLE; payday++) {
    const w = post[payday] ?? 0;
    if (w === 0) continue;
    // Settled a day after it lands, on average, matching how the money was
    // observed to arrive.
    const arrives = daysUntil(failureDayOfMonth, payday);
    for (let day = 0; day < horizonDays; day++) {
      if (day >= arrives) out[day] = out[day]! + w;
    }
  }

  return out;
}

/**
 * How much this customer's payday is actually known, in bits saved against
 * knowing nothing. Carried so the audit trail can say "we knew" or "we were
 * working from the population" rather than presenting both as the same claim.
 */
export function paydayConfidenceBits(
  observedRecoveryDays: readonly number[],
  model: CauseModel,
): number {
  const post = paydayPosterior(observedRecoveryDays, model);
  let h = 0;
  for (let d = 1; d <= CYCLE; d++) {
    const p = post[d] ?? 0;
    if (p > 0) h -= p * Math.log2(p);
  }
  return Math.log2(CYCLE) - h;
}
