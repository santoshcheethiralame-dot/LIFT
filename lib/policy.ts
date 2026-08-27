/**
 * What an agent may propose, and what actually happened.
 *
 * Proposals are cheap and unprivileged: anything may propose anything. Between
 * a proposal and a money action sits `lib/gates.ts`, which is ordinary
 * deterministic code with no model anywhere near it. The agent cannot argue
 * with a gate, cannot be prompted past one, and never sees a reason to try.
 */

import type { ActionKind, Channel, Rail } from './types.js';

/**
 * AFA-free ceilings under the RBI Digital Payments E-Mandate Framework, 2026
 * differ by what is being paid for, so a mandate has to declare its category.
 */
export type MandateCategory =
  | 'general'
  | 'insurance_premium'
  | 'mutual_fund'
  | 'credit_card_bill'
  | 'fastag_ncmc';

export type ProposedAction = {
  recordId: string;
  kind: ActionKind;
  /** Day index from the first failure. */
  day: number;
  /** Hour of day, IST, 0-23. Both the rail and the regulator care. */
  istHour: number;
  channel: Channel;
  amountPaise: number;
  /** Why the agent wants this. Recorded whether or not it is allowed. */
  reason: string;
  /**
   * The arithmetic behind the choice, where there was any.
   *
   * An audit trail that records what was done is a log. One that records what
   * it was worth, what was believed at the time, and what the alternative was
   * scored at, is something a person can disagree with six months later.
   */
  expectedValuePaise?: number;
  /** What stopping instead was worth. Always zero, and recorded anyway. */
  stopValuePaise?: number;
  /** The leading hypothesis at the moment of the decision, and its weight. */
  topCause?: string;
  topP?: number;
  /**
   * The three heaviest hypotheses, in order.
   *
   * A leading cause on its own hides the shape of the belief: "94% thin
   * balance" and "42% over-ceiling, 38% risk-block" are both reported as a
   * top cause, and they are completely different epistemic states. The second
   * one is a coin toss the agent is about to act on, and the reader should be
   * able to see that.
   */
  belief3?: { cause: string; p: number }[];
};

/** The state a gate needs, all of it observable. */
export type GateContext = {
  recordId: string;
  rail: Rail;
  category: MandateCategory;
  /**
   * Re-presentments already made against this mandate, ours and the rail's.
   * The original failed execution is counted separately.
   */
  representmentsUsed: number;
  /** Contacts made to this customer this cycle, any channel. */
  contactsMade: number;
  /** Ceiling for this customer, set by policy rather than by the model. */
  contactCeiling: number;
  /** Day of the last contact, or null if this customer has not been messaged. */
  lastContactDay: number | null;
  /** Day a pre-debit notice was sent, or null if none has been. */
  preDebitNoticeDay: number | null;
  /** Whether an additional factor of authentication has been collected. */
  afaCollected: boolean;
  /** Set once the agent has stopped working this record. */
  stopped: boolean;
  /** Days on which an action of each kind has already been executed. */
  executed: readonly { kind: ActionKind; day: number }[];
};

export type Refusal = {
  /** Stable identifier for the rule, so refusals can be counted and charted. */
  rule: string;
  /** What the rule says, in the words of the thing that says it. */
  says: string;
  /** Where it comes from. Every refusal in this system is attributable. */
  source: string;
};

export type Verdict =
  | { allowed: true }
  | { allowed: false; refusals: Refusal[] };

/** Actions that move money and therefore face the payments rules. */
export const MONEY_ACTIONS: ReadonlySet<ActionKind> = new Set<ActionKind>([
  'retry_debit',
]);

/** Actions that reach a human and therefore face the conduct rules. */
export const CONTACT_ACTIONS: ReadonlySet<ActionKind> = new Set<ActionKind>([
  'request_new_mandate',
  'send_payment_link',
  'request_instrument_update',
  'remind',
]);
