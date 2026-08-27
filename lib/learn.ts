/**
 * Fits the diagnosis model from a training batch.
 *
 * This file is on the simulator side and reads the hidden state, which is
 * exactly what training is allowed to do: a merchant does eventually find out
 * why a payment failed. Inference does not get the same privilege, so what
 * comes out of here is a plain JSON file of estimated probabilities and that
 * file is all the agent ever sees.
 *
 * The training seed and the evaluation seed are different, and nothing is
 * fitted on the batch the numbers are reported from.
 */

import { HORIZON_DAYS, type Cause, type DeclineCode, type Rail } from './types.js';
import { CAUSES } from './world.js';
import type { Batch } from './types.js';

/** Tenure is bucketed because the estimate is weak and the buckets are honest. */
export const TENURE_BUCKETS: readonly (readonly [number, number])[] = [
  [0, 1],
  [2, 4],
  [5, 9],
  [10, 19],
  [20, Infinity],
];

export function tenureBucket(cycles: number): number {
  for (let i = 0; i < TENURE_BUCKETS.length; i++) {
    const b = TENURE_BUCKETS[i]!;
    if (cycles >= b[0] && cycles <= b[1]) return i;
  }
  return TENURE_BUCKETS.length - 1;
}

export type CauseModel = {
  trainedOnSeed: number;
  trainedOnCount: number;
  causes: Cause[];
  priorByRail: Record<Rail, Record<string, number>>;
  codeGivenCause: Record<string, Record<string, number>>;
  tenureGivenCause: Record<string, number[]>;
  priorFailureGivenCause: Record<string, number>;
  /**
   * P(the blocking condition has still not cleared by day d | cause).
   *
   * The most useful thing the agent owns. A retry that fails on day 5 is
   * almost impossible under a degraded rail, which clears in hours, and is
   * exactly what a dead mandate predicts. Belief sharpens with every failure,
   * which is what lets the agent stop spending retries on a mandate that
   * cannot pay and start asking for a new one.
   */
  survivalGivenCause: Record<string, number[]>;
  /**
   * P(this customer acts | we asked them the right thing).
   *
   * The only handle there is on silent churn. Churn is invisible in a decline
   * code -- the held-out recall for it at day zero is under one per cent -- so
   * it cannot be diagnosed, only *elicited*. A customer who ignores a
   * correctly targeted ask is telling you something no rail ever will.
   */
  respondGivenCause: Record<string, number>;
  /**
   * Population distribution of salary dates, indexed 1..30. The prior a
   * customer with no observed history falls back to, and the thing a customer
   * with two observed recoveries barely needs.
   */
  paydayPrior: number[];
};

/** Laplace, so an unseen pair is improbable rather than impossible. */
const ALPHA = 1;

function normalise(counts: Map<string, number>, keys: readonly string[]): Record<string, number> {
  let total = 0;
  for (const k of keys) total += (counts.get(k) ?? 0) + ALPHA;
  const out: Record<string, number> = {};
  for (const k of keys) out[k] = ((counts.get(k) ?? 0) + ALPHA) / total;
  return out;
}

export function fit(batch: Batch): CauseModel {
  const causes = CAUSES.map((c) => c.cause);
  const codes: DeclineCode[] = [
    'INSUFFICIENT_FUNDS', 'ISSUER_UNAVAILABLE', 'MANDATE_NOT_FOUND',
    'MANDATE_EXPIRED', 'CARD_EXPIRED', 'PAYMENT_LIMIT_EXCEEDED',
    'DO_NOT_HONOUR', 'AUTHENTICATION_FAILED',
  ];

  const priorByRail = {} as Record<Rail, Record<string, number>>;
  for (const rail of ['upi_autopay', 'card_emandate'] as const) {
    const counts = new Map<string, number>();
    for (const r of batch.records) {
      if (r.observable.rail !== rail) continue;
      counts.set(r.latent.cause, (counts.get(r.latent.cause) ?? 0) + 1);
    }
    priorByRail[rail] = normalise(counts, causes);
  }

  const codeGivenCause: Record<string, Record<string, number>> = {};
  const tenureGivenCause: Record<string, number[]> = {};
  const priorFailureGivenCause: Record<string, number> = {};
  const survivalGivenCause: Record<string, number[]> = {};
  const respondGivenCause: Record<string, number> = {};

  for (const cause of causes) {
    const rows = batch.records.filter((r) => r.latent.cause === cause);

    const codeCounts = new Map<string, number>();
    const tenureCounts = new Map<string, number>();
    let withPriorFailure = 0;

    for (const r of rows) {
      const code = r.observable.attempts[0]!.declineCode;
      codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
      const b = String(tenureBucket(r.observable.priorSuccessfulCycles));
      tenureCounts.set(b, (tenureCounts.get(b) ?? 0) + 1);
      if (r.observable.priorRecoveredFailures > 0) withPriorFailure++;
    }

    codeGivenCause[cause] = normalise(codeCounts, codes);
    const bucketKeys = TENURE_BUCKETS.map((_, i) => String(i));
    const t = normalise(tenureCounts, bucketKeys);
    tenureGivenCause[cause] = bucketKeys.map((k) => t[k]!);
    priorFailureGivenCause[cause] =
      (withPriorFailure + ALPHA) / (rows.length + 2 * ALPHA);

    const survival: number[] = [];
    for (let day = 0; day < HORIZON_DAYS; day++) {
      const stillBlocked = rows.filter((r) => {
        const c = r.latent.conditionClearsDay;
        return c === null || c > day;
      }).length;
      survival.push((stillBlocked + ALPHA) / (rows.length + 2 * ALPHA));
    }
    survivalGivenCause[cause] = survival;

    const mean = rows.reduce((sum, r) => sum + r.latent.rescueProbability, 0) / rows.length;
    // Floored, because "never, ever" is a claim a finite sample cannot support
    // and an agent that treats one ignored message as proof of departure will
    // abandon people who were in a meeting.
    respondGivenCause[cause] = Math.max(0.02, Math.min(0.98, mean));
  }

  // Estimated from customers whose problem was a balance, because a payday is
  // only visible in the records where it mattered.
  const paydayCounts = new Array<number>(31).fill(0);
  let paydayTotal = 0;
  for (const r of batch.records) {
    const d = r.latent.paydayOfMonth;
    if (d === null) continue;
    paydayCounts[d] = (paydayCounts[d] ?? 0) + 1;
    paydayTotal++;
  }
  const paydayPrior = paydayCounts.map((c, i) =>
    i === 0 ? 0 : (c + ALPHA) / (paydayTotal + 30 * ALPHA),
  );

  return {
    trainedOnSeed: batch.seed,
    trainedOnCount: batch.records.length,
    causes,
    priorByRail,
    codeGivenCause,
    tenureGivenCause,
    priorFailureGivenCause,
    survivalGivenCause,
    respondGivenCause,
    paydayPrior,
  };
}
