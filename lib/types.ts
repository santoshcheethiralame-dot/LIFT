/**
 * The domain, split in two on purpose.
 *
 * `AtRisk` is what a merchant can actually see on day 0: an amount, a rail, a
 * decline code, a little history. Everything an agent is allowed to read.
 *
 * `Latent` is what is true underneath and nobody in the real world observes:
 * why the payment really failed, whether it would have healed on its own, and
 * what the customer would do if contacted. It exists so we can score the agent
 * against a counterfactual instead of against zero.
 *
 * Nothing in the agent path may import `Latent`. That rule is enforced by a
 * test, not by good intentions.
 */

/** Days we model after the first failure. Everything is scored inside it. */
export const HORIZON_DAYS = 21;

/**
 * Decline codes as the rail reports them, not as we would like them grouped.
 * These are the observable signal; `Cause` below is the hidden reality, and the
 * mapping between them is deliberately many-to-many. An agent that assumes
 * `INSUFFICIENT_FUNDS` means "no money" will be right most of the time and
 * expensively wrong the rest.
 */
export type DeclineCode =
  | 'INSUFFICIENT_FUNDS'
  | 'ISSUER_UNAVAILABLE'
  | 'MANDATE_NOT_FOUND'
  | 'MANDATE_EXPIRED'
  | 'CARD_EXPIRED'
  | 'PAYMENT_LIMIT_EXCEEDED'
  | 'DO_NOT_HONOUR'
  | 'AUTHENTICATION_FAILED';

/** The rail the mandate sits on. Gates and retry budgets differ by rail. */
export type Rail = 'upi_autopay' | 'card_emandate';

/** What is actually wrong. Hidden from the agent. */
export type Cause =
  /** Balance is short and will be topped up on a payday we do not know. */
  | 'THIN_BALANCE'
  /** The issuer or PSP is degraded. Clears on its own, usually within hours. */
  | 'RAIL_DEGRADED'
  /** The mandate is gone. No retry on any schedule will ever work. */
  | 'MANDATE_DEAD'
  /** The instrument needs the customer to do something: new card, re-auth. */
  | 'NEEDS_CUSTOMER_ACTION'
  /** Debit exceeds a per-transaction ceiling and needs AFA or a split. */
  | 'OVER_CEILING'
  /** Issuer risk decline. Another rail often works where this one will not. */
  | 'ISSUER_RISK_BLOCK'
  /** The customer is done and has not said so yet. Chasing costs goodwill. */
  | 'SILENT_CHURN';

/** What an agent is allowed to do. Each one is gated; see lib/gates.ts. */
export type ActionKind =
  /** Re-present the debit on the same mandate. Budgeted by NPCI rules. */
  | 'retry_debit'
  /** Ask the customer to authorise a fresh mandate. */
  | 'request_new_mandate'
  /** Send a one-time payment link on a different rail. */
  | 'send_payment_link'
  /** Ask the customer to update the instrument. */
  | 'request_instrument_update'
  /** A plain reminder with no money action attached. */
  | 'remind'
  /** Stop working this record and say why. */
  | 'give_up';

export type Channel = 'whatsapp' | 'sms' | 'email' | 'none';

/** One failed debit attempt as recorded on the record. */
export type Attempt = {
  /** Day index from first failure. 0 is the original due date. */
  day: number;
  declineCode: DeclineCode;
  /** True where we initiated it; false for the rail's own original attempt. */
  ours: boolean;
};

/** Everything the agent may read. */
export type AtRisk = {
  id: string;
  customerId: string;
  rail: Rail;
  amountPaise: number;
  /** Billing cycles this customer has already paid without incident. */
  priorSuccessfulCycles: number;
  /** Whether this customer has failed a cycle before and come back. */
  priorRecoveredFailures: number;
  /**
   * The days of the month on which those earlier failures were eventually
   * paid. Observable, because the merchant watched the money arrive.
   *
   * For a customer whose problem is a thin balance this is the closest thing
   * to their salary date that anybody outside their bank can see, and it is
   * the single most valuable field on this record: the default schedule of
   * days 1, 3 and 7 exists precisely because nobody looked at it.
   */
  priorRecoveryDaysOfMonth: number[];
  /** Attempts so far, oldest first. Always at least the original failure. */
  attempts: Attempt[];
  /** Contacts already made this cycle, by us or anyone. */
  contactsMade: number;
  /** Local hour offset is out of scope; all times are IST. */
  firstFailureIsoDate: string;
};

/** The hidden truth. Simulator only. */
export type Latent = {
  cause: Cause;
  /**
   * The day the blocking condition stops blocking, all by itself: the salary
   * lands, the issuer comes back up, the risk flag ages out. `null` means it
   * never clears inside the horizon.
   *
   * Note what this is *not*. A cleared condition is not a recovered payment.
   * Money only moves if something re-presents the debit after the condition
   * clears, which is exactly why the control arm is not "nothing happens" but
   * "the rail's own default retries happen". Most of the gap between what a
   * dunning tool claims and what it caused lives in that distinction.
   */
  conditionClearsDay: number | null;
  /** Day of month the balance is replenished, where the cause is a thin one. */
  paydayOfMonth: number | null;
  /** How many contacts this customer tolerates before goodwill turns. */
  contactTolerance: number;
  /**
   * Probability the single correct intervention rescues a record whose
   * condition would never have cleared on its own. Zero for `SILENT_CHURN` by
   * construction: there is no message that recovers a customer who has left.
   */
  rescueProbability: number;
  /** Days the customer takes to act once they have been asked correctly. */
  responseDelayDays: number;
};

/** A record as the simulator holds it: observable half plus hidden half. */
export type Record_ = {
  observable: AtRisk;
  latent: Latent;
};

/** Which arm of the experiment a record was assigned to. */
export type Arm = 'treatment' | 'control';

export type Batch = {
  seed: number;
  generatedAtIso: string;
  records: Record_[];
  /** Record id -> arm. Assigned once, by seeded coin flip, before anything runs. */
  arms: Map<string, Arm>;
};
