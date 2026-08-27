/**
 * Draws a batch of at-risk records, and the truth underneath each one.
 *
 * The generator is the only place `Latent` is written. Nothing downstream of
 * the agent boundary may read it; `lib/boundary.test.ts` enforces that.
 */

import {
  HORIZON_DAYS,
  type Arm,
  type AtRisk,
  type Batch,
  type Cause,
  type Latent,
  type Rail,
  type Record_,
} from './types.js';
import { chance, firstHazardDay, intBetween, rng, weighted } from './rng.js';
import { prevalenceTable, profileFor } from './world.js';

/**
 * Salary dates in India cluster hard. The 1st and the last working day carry
 * most of the mass, the 7th carries public-sector and a lot of the private
 * mid-month cycle, and the rest is spread thin. This is the single biggest
 * driver of when a thin balance stops being thin, and therefore of whether a
 * retry on day 3 was skill or luck.
 */
const PAYDAY_WEIGHTS: readonly (readonly [number, number])[] = [
  [1, 30], [2, 8], [3, 4], [4, 3], [5, 6], [6, 3], [7, 14], [8, 3],
  [9, 2], [10, 5], [11, 2], [12, 2], [13, 2], [14, 2], [15, 6],
  [20, 2], [25, 5], [28, 3], [30, 9], [31, 4],
];

const RAILS: readonly (readonly [Rail, number])[] = [
  // Autopay carries the larger share of Indian recurring volume and the larger
  // share of its failures. Cards are the minority of records and a minority of
  // the problem.
  ['upi_autopay', 68],
  ['card_emandate', 32],
];

/** Ticket sizes for Indian subscription products, in paise. */
const TICKETS: readonly (readonly [number, number])[] = [
  [14900, 20],   // a streaming plan
  [29900, 16],   // a mid-tier SaaS seat
  [49900, 14],
  [99900, 12],
  [199900, 10],  // an insurance premium
  [299900, 8],
  [59900, 12],
  [9900, 8],
];

function daysUntilPayday(failureDayOfMonth: number, payday: number): number {
  const d = payday - failureDayOfMonth;
  return d >= 0 ? d : d + 30;
}

function drawLatent(
  r: () => number,
  cause: Cause,
  failureDayOfMonth: number,
): Latent {
  const profile = profileFor(cause);
  const hazardDay = firstHazardDay(
    r,
    [profile.clearHazardPerDay],
    HORIZON_DAYS,
  );

  let payday: number | null = null;
  let clears = hazardDay;

  if (cause === 'THIN_BALANCE') {
    payday = weighted(r, PAYDAY_WEIGHTS);
    const wait = daysUntilPayday(failureDayOfMonth, payday);
    // Money lands, and then takes a day or so to still be there.
    const settled = wait + intBetween(r, 0, 1);
    const withinHorizon = settled < HORIZON_DAYS ? settled : null;
    clears = pickEarlier(withinHorizon, hazardDay);
  }

  return {
    cause,
    conditionClearsDay: clears,
    paydayOfMonth: payday,
    // Most people will take three or four nudges before it costs you something.
    contactTolerance: intBetween(r, 2, 5),
    rescueProbability: profile.rescueProbability,
    responseDelayDays: intBetween(r, 0, 3),
  };
}

function pickEarlier(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return a < b ? a : b;
}

function drawObservable(
  r: () => number,
  id: string,
  rail: Rail,
  cause: Cause,
  failureIso: string,
  latent: Latent,
): AtRisk {
  const profile = profileFor(cause);
  const declineCode = weighted(r, profile.emits);

  // A customer who has paid many cycles without incident is a different
  // proposition from one who failed on their second. Both are observable, both
  // are drawn from the cause, and both are weak signals rather than answers --
  // which is the point. If tenure settled the question there would be nothing
  // to diagnose.
  const priorSuccessfulCycles = Math.min(
    36,
    Math.round(-profile.tenureMean * Math.log(1 - r())),
  );
  const priorRecoveredFailures = chance(r, profile.priorFailureRate)
    ? intBetween(r, 1, 3)
    : 0;

  // Where the problem is a balance, past recoveries landed near the day the
  // money arrives, give or take a day. Where it is anything else, the day a
  // past failure happened to clear says nothing about a salary date, so it
  // falls wherever it falls -- which is what stops this from being a free
  // label for the cause.
  const priorRecoveryDaysOfMonth: number[] = [];
  for (let i = 0; i < priorRecoveredFailures; i++) {
    if (latent.paydayOfMonth !== null) {
      const jitter = intBetween(r, 0, 1);
      priorRecoveryDaysOfMonth.push(((latent.paydayOfMonth + jitter - 1) % 30) + 1);
    } else {
      priorRecoveryDaysOfMonth.push(intBetween(r, 1, 30));
    }
  }

  return {
    id,
    customerId: `cust_${id.slice(-6)}`,
    rail,
    amountPaise: weighted(r, TICKETS),
    priorSuccessfulCycles,
    priorRecoveredFailures,
    priorRecoveryDaysOfMonth,
    attempts: [{ day: 0, declineCode, ours: false }],
    contactsMade: 0,
    firstFailureIsoDate: failureIso,
  };
}

export type GenerateOptions = {
  seed: number;
  count: number;
  /** First day of the month failures are spread across. Fixed, never "now". */
  monthStartIso?: string;
  /** Share assigned to the untouched control arm. */
  controlShare?: number;
};

export function generateBatch(opts: GenerateOptions): Batch {
  const { seed, count } = opts;
  const monthStartIso = opts.monthStartIso ?? '2026-08-01';
  const controlShare = opts.controlShare ?? 0.3;

  const r = rng(seed);
  const monthStart = new Date(`${monthStartIso}T00:00:00Z`);
  const records: Record_[] = [];
  const arms = new Map<string, Arm>();

  for (let i = 0; i < count; i++) {
    const id = `atr_${String(seed).padStart(4, '0')}${String(i).padStart(6, '0')}`;
    const rail = weighted(r, RAILS);
    const cause = weighted(r, prevalenceTable(rail));

    // Failures are spread across a billing month, which is what makes the
    // payday model bite: the same cause is a three-day wait or a nineteen-day
    // wait depending only on when in the month the debit was presented.
    const dayOffset = intBetween(r, 0, 27);
    const failure = new Date(monthStart.getTime() + dayOffset * 86_400_000);
    const failureIso = failure.toISOString().slice(0, 10);
    const failureDayOfMonth = failure.getUTCDate();

    // Latent first: what the customer's payday is decides what the merchant
    // saw the last time this happened.
    const latent = drawLatent(r, cause, failureDayOfMonth);
    records.push({
      observable: drawObservable(r, id, rail, cause, failureIso, latent),
      latent,
    });

    // Assigned before anything runs, by a coin the agent never sees. Randomised
    // per record rather than by any customer or amount attribute, because a
    // control arm chosen by convenience is not a control arm.
    arms.set(id, chance(r, controlShare) ? 'control' : 'treatment');
  }

  return {
    seed,
    generatedAtIso: `${monthStartIso}T00:00:00Z`,
    records,
    arms,
  };
}
