/**
 * The physics of the world: given a record and everything that was done to it,
 * did the money arrive, and on what day.
 *
 * One rule holds the whole project up. A payment recovers when two separate
 * things are both true:
 *
 *   1. the blocking condition has cleared, and
 *   2. something re-presented the debit on or after the day it cleared.
 *
 * Neither alone is a recovery. This is why the control arm is not an empty
 * arm: the rail runs its own retries on days 1, 3 and 7 whether or not anybody
 * builds anything, and every one of those that lands is revenue no agent
 * caused. Reporting gross recovery bills the merchant for that work.
 */

import { DEFAULT_RETRY_DAYS } from './world.js';
import { HORIZON_DAYS, type Record_ } from './types.js';

export type Outcome = {
  recovered: boolean;
  /** Day the money actually arrived, or null. */
  recoveredOnDay: number | null;
  /** How the recovery happened, for the audit trail. */
  via: 'representment' | 'customer_action' | null;
};

const NOT_RECOVERED: Outcome = {
  recovered: false,
  recoveredOnDay: null,
  via: null,
};

/**
 * The outcome for a record that nobody touches: the rail's own schedule, and
 * nothing else. This is the counterfactual every treated record is measured
 * against, and the reason a lift figure means anything.
 */
export function controlOutcome(record: Record_): Outcome {
  return representmentOutcome(record, DEFAULT_RETRY_DAYS);
}

/**
 * Earliest re-presentment that lands on or after the condition clears.
 * Re-presenting before it clears does nothing except spend a retry.
 */
export function representmentOutcome(
  record: Record_,
  days: readonly number[],
): Outcome {
  const clears = record.latent.conditionClearsDay;
  if (clears === null) return NOT_RECOVERED;

  const landing = [...days]
    .sort((a, b) => a - b)
    .find((d) => d >= clears && d < HORIZON_DAYS);

  if (landing === undefined) return NOT_RECOVERED;
  return { recovered: true, recoveredOnDay: landing, via: 'representment' };
}
