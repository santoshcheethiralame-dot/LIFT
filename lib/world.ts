/**
 * The world the batch is drawn from.
 *
 * Every constant here is a modelling choice, so every constant here carries the
 * published figure it was set against or an explicit note that it is a guess.
 * The simulation is the foundation of the only number this project reports, and
 * a foundation nobody can audit is not a foundation.
 *
 * Two calibration targets the whole table is fitted to, both pinned by tests:
 *
 *   1. Soft declines are 80-90% of subscription payment failures. The causes
 *      below that present as retryable sum into that band.
 *   2. Recovery with no dunning automation at all runs 20-31%. Our control arm
 *      is exactly that population, so its recovery rate must land in the band.
 *      If it does not, the world is wrong and every lift figure built on it is
 *      worth nothing.
 */

import type { Cause, DeclineCode, Rail } from './types.js';

export type CauseProfile = {
  cause: Cause;
  /** Share of failed recurring debits, by rail. */
  prevalence: { upi_autopay: number; card_emandate: number };
  /** Codes this cause can surface as, with weights. Deliberately overlapping. */
  emits: readonly (readonly [DeclineCode, number])[];
  /** Whether the code it emits reads as retryable to anyone reading the code. */
  presentsAsSoft: boolean;
  /**
   * Per-day probability the blocking condition clears on its own, ignoring
   * paydays (which are handled separately for the thin-balance case).
   */
  clearHazardPerDay: number;
  /** Probability the correct intervention rescues an otherwise-dead record. */
  rescueProbability: number;
  /**
   * Mean number of billing cycles this customer has already paid without
   * incident. Tenure is weak evidence and it is real evidence: a customer who
   * has paid for two years is not the same proposition as one who signed up in
   * March, and the decline code says nothing about which you have.
   */
  tenureMean: number;
  /** Share of these customers who have failed a cycle before and come back. */
  priorFailureRate: number;
  /** One line, for the exception list. Written for a finance operator to read. */
  plainly: string;
};

/**
 * Prevalence differs by rail because the rails fail differently. UPI Autopay
 * recurring debits succeed far less often than card e-mandates, and a large
 * part of the gap is balance rather than instrument: the same customer who
 * keeps a card on file does not keep a float in the account the mandate hits.
 * Autopay revocations run around 20 million a month, driven by low balances,
 * so a dead mandate is a common outcome on UPI and a rare one on cards.
 */
export const CAUSES: readonly CauseProfile[] = [
  {
    cause: 'THIN_BALANCE',
    prevalence: { upi_autopay: 0.48, card_emandate: 0.33 },
    emits: [
      ['INSUFFICIENT_FUNDS', 9],
      // An issuer that times out while checking a balance reports a timeout,
      // not a shortfall. "The rail was down" and "there was no money" are the
      // same wire message often enough to matter, and telling them apart wrong
      // is what makes a blind retry schedule look cleverer than it is.
      ['ISSUER_UNAVAILABLE', 1],
    ],
    presentsAsSoft: true,
    // Handled by the payday model, not this hazard. Left near zero so a
    // customer with no modelled payday still has some chance of topping up.
    clearHazardPerDay: 0.012,
    rescueProbability: 0.0,
    tenureMean: 9,
    priorFailureRate: 0.45,
    plainly: 'Balance was short at the moment of debit.',
  },
  {
    cause: 'RAIL_DEGRADED',
    prevalence: { upi_autopay: 0.14, card_emandate: 0.12 },
    emits: [
      ['ISSUER_UNAVAILABLE', 6],
      // A degraded issuer does not always say so. Some of the time it declines
      // with a code that looks like the customer's fault, which is the single
      // most expensive misread in this dataset.
      ['DO_NOT_HONOUR', 2],
      ['AUTHENTICATION_FAILED', 1],
    ],
    presentsAsSoft: true,
    clearHazardPerDay: 0.62,
    rescueProbability: 0.0,
    tenureMean: 11,
    priorFailureRate: 0.22,
    plainly: 'The issuer or rail was degraded when we presented.',
  },
  {
    cause: 'MANDATE_DEAD',
    prevalence: { upi_autopay: 0.13, card_emandate: 0.08 },
    emits: [
      ['MANDATE_NOT_FOUND', 5],
      ['MANDATE_EXPIRED', 4],
      // A card e-mandate whose card has expired is reported against the card,
      // but the mandate died with it. Reading this as "ask them to update the
      // card" and nothing more leaves the mandate dead.
      ['CARD_EXPIRED', 2],
      // Some issuers report a revoked mandate as a plain decline. Retrying
      // these burns the entire NPCI budget on a mandate that cannot ever pay.
      ['DO_NOT_HONOUR', 1],
    ],
    presentsAsSoft: false,
    clearHazardPerDay: 0,
    rescueProbability: 0.36,
    tenureMean: 8,
    priorFailureRate: 0.25,
    plainly: 'The mandate is revoked or expired. No retry can succeed.',
  },
  {
    cause: 'NEEDS_CUSTOMER_ACTION',
    prevalence: { upi_autopay: 0.05, card_emandate: 0.14 },
    emits: [
      ['CARD_EXPIRED', 5],
      ['AUTHENTICATION_FAILED', 3],
      // A mandate that has simply reached the end of its validity period. It
      // reads identically to a revoked one and is the opposite situation: this
      // customer never left and will re-authorise if asked.
      ['MANDATE_EXPIRED', 2],
      ['DO_NOT_HONOUR', 1],
    ],
    presentsAsSoft: false,
    // Some customers replace a card without being asked.
    clearHazardPerDay: 0.011,
    rescueProbability: 0.47,
    tenureMean: 14,
    priorFailureRate: 0.18,
    plainly: 'The instrument needs the customer to replace or re-authorise it.',
  },
  {
    cause: 'OVER_CEILING',
    prevalence: { upi_autopay: 0.05, card_emandate: 0.07 },
    emits: [
      ['PAYMENT_LIMIT_EXCEEDED', 4],
      ['AUTHENTICATION_FAILED', 2],
    ],
    presentsAsSoft: true,
    clearHazardPerDay: 0.015,
    rescueProbability: 0.41,
    tenureMean: 10,
    priorFailureRate: 0.20,
    plainly: 'The debit exceeded a per-transaction ceiling and needed AFA.',
  },
  {
    cause: 'ISSUER_RISK_BLOCK',
    prevalence: { upi_autopay: 0.08, card_emandate: 0.19 },
    emits: [
      ['DO_NOT_HONOUR', 5],
      ['AUTHENTICATION_FAILED', 1],
      // Velocity and per-merchant rules decline as a limit breach even where
      // the customer is nowhere near their own ceiling.
      ['PAYMENT_LIMIT_EXCEEDED', 2],
    ],
    presentsAsSoft: true,
    clearHazardPerDay: 0.02,
    rescueProbability: 0.44,
    tenureMean: 9,
    priorFailureRate: 0.28,
    plainly: 'The issuer declined on risk. The same rail will keep declining.',
  },
  {
    cause: 'SILENT_CHURN',
    prevalence: { upi_autopay: 0.07, card_emandate: 0.07 },
    // Churn is invisible in the decline code. It arrives wearing the costume of
    // every soft failure, which is why no amount of code-reading finds it and
    // why chasing it is charged against goodwill rather than against revenue.
    emits: [
      ['INSUFFICIENT_FUNDS', 4],
      ['DO_NOT_HONOUR', 2],
      ['MANDATE_NOT_FOUND', 2],
    ],
    presentsAsSoft: true,
    clearHazardPerDay: 0,
    rescueProbability: 0,
    tenureMean: 4,
    priorFailureRate: 0.30,
    plainly: 'The customer has already left and has not said so.',
  },
];

/**
 * The rail's own retry schedule, which runs whether or not anyone builds an
 * agent. Days 1, 3 and 7 after the failure: one execution attempt plus the
 * three retries NPCI permits per mandate, spaced the way the published dunning
 * guidance recommends when nothing is known about the customer.
 *
 * This is the control arm. Everything an agent claims has to beat it.
 */
export const DEFAULT_RETRY_DAYS: readonly number[] = [1, 3, 7];

/**
 * NPCI permits one execution attempt plus three retries per mandate. The
 * original failure consumed the execution attempt, so three remain, and they
 * are the same three the default schedule is already spending.
 */
export const RETRY_BUDGET = 3;

export function profileFor(cause: Cause): CauseProfile {
  const p = CAUSES.find((c) => c.cause === cause);
  if (!p) throw new Error(`no profile for cause ${cause}`);
  return p;
}

export function prevalenceTable(rail: Rail): readonly (readonly [Cause, number])[] {
  return CAUSES.map((c) => [c.cause, c.prevalence[rail]] as const);
}
