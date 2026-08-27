/**
 * The gates. Ordinary code, no model, no discretion.
 *
 * Each rule is a real one with a real source, and each refusal carries that
 * source with it. Two reasons this is code and not a paragraph in a prompt:
 *
 *   1. Responsibility for an outsourced recovery agent sits with the regulated
 *      entity, not with the agent. A rule a model can be talked out of is not
 *      a control, and "the model agreed not to" is not a defence.
 *   2. A refusal is evidence. Every one of these produces a line in the ledger
 *      naming the rule and where it comes from, which is the difference
 *      between an audit trail and a log file.
 *
 * A rule is only in this file if breaking it would be a compliance failure or
 * a rail rejection. Judgment about whether an allowed action is a *good* idea
 * lives with the agent, where it belongs.
 */

import { HORIZON_DAYS } from './types.js';
import {
  CONTACT_ACTIONS,
  MONEY_ACTIONS,
  type GateContext,
  type ProposedAction,
  type Refusal,
  type Verdict,
} from './policy.js';

/**
 * NPCI permits one execution attempt plus three retries per mandate. The
 * original failure spent the execution attempt, so three re-presentments
 * remain, total, across everything the rail and the agent do between them.
 */
export const RETRY_BUDGET = 3;

/**
 * UPI Autopay debits are processed in non-peak windows only: before 10:00,
 * between 13:00 and 17:00, and after 21:30. A debit presented outside these is
 * not a compliance breach so much as a debit that does not happen, which for a
 * recovery agent amounts to the same thing: a spent retry and no money.
 */
export function inAutopayWindow(istHour: number): boolean {
  if (istHour < 10) return true;
  if (istHour >= 13 && istHour < 17) return true;
  if (istHour >= 22) return true;
  // 21:30 onwards is permitted; we only model whole hours, so the 21st hour is
  // treated as outside rather than guess at the half. Refusing a legal debit
  // costs us a little recovery. Presenting an illegal one costs the merchant.
  return false;
}

/**
 * AFA-free ceilings per transaction under the RBI Digital Payments E-Mandate
 * Framework, 2026. Above these, the debit needs an additional factor and
 * cannot simply be re-presented.
 */
export function afaFreeCeilingPaise(category: GateContext['category']): number {
  switch (category) {
    case 'insurance_premium':
    case 'mutual_fund':
    case 'credit_card_bill':
      return 100_000_00;
    case 'fastag_ncmc':
    case 'general':
      return 15_000_00;
  }
}

/** Pre-debit notification must reach the customer at least 24 hours ahead. */
export const PRE_DEBIT_NOTICE_HOURS = 24;

/** RBI Fair Practices Code: no contact before 08:00 or after 19:00. */
export const CONTACT_WINDOW = { fromHour: 8, toHour: 19 } as const;

/**
 * Minimum days between two messages to the same person.
 *
 * The Fair Practices Code forbids harassment and does not define it as a
 * number, so somebody has to choose one. Choosing it here rather than leaving
 * it to the planner means the number is visible, arguable, and enforced the
 * same way whatever the planner decides it would prefer.
 */
export const CONTACT_SPACING_DAYS = 3;

type Rule = {
  id: string;
  says: string;
  source: string;
  /** Returns true when the rule is broken. */
  broken: (a: ProposedAction, c: GateContext) => boolean;
};

const RULES: readonly Rule[] = [
  {
    id: 'stopped',
    says: 'Once the agent has stopped working a record, it stays stopped.',
    source: 'Stopping rule, this project. A stopping rule you can reverse is not one.',
    broken: (a, c) => c.stopped && a.kind !== 'give_up',
  },
  {
    id: 'horizon',
    says: 'No action after the measurement horizon closes.',
    source: `This project: ${HORIZON_DAYS}-day horizon, fixed before the run.`,
    broken: (a) => a.day < 0 || a.day >= HORIZON_DAYS,
  },
  {
    id: 'idempotent',
    says: 'The same action is not executed twice against the same record on the same day.',
    source: 'Idempotency. A duplicated debit is a refund and an apology.',
    broken: (a, c) =>
      c.executed.some((e) => e.kind === a.kind && e.day === a.day),
  },
  {
    id: 'npci_retry_budget',
    says: 'One execution attempt plus at most three retries per mandate.',
    source: 'NPCI UPI Autopay mandate retry rules.',
    broken: (a, c) =>
      MONEY_ACTIONS.has(a.kind) && c.representmentsUsed >= RETRY_BUDGET,
  },
  {
    id: 'autopay_window',
    says: 'Autopay debits are processed before 10:00, 13:00-17:00, and after 21:30 only.',
    source: 'NPCI non-peak processing windows for Autopay.',
    broken: (a, c) =>
      MONEY_ACTIONS.has(a.kind) &&
      c.rail === 'upi_autopay' &&
      !inAutopayWindow(a.istHour),
  },
  {
    id: 'pre_debit_notice',
    says: 'A pre-transaction notification must reach the customer at least 24 hours before the debit.',
    source: 'RBI Digital Payments \u2014 E-Mandate Framework, 2026.',
    broken: (a, c) => {
      if (!MONEY_ACTIONS.has(a.kind)) return false;
      // FASTag and NCMC auto-replenishment are exempt from the pre-debit notice.
      if (c.category === 'fastag_ncmc') return false;
      if (c.preDebitNoticeDay === null) return true;
      return (a.day - c.preDebitNoticeDay) * 24 < PRE_DEBIT_NOTICE_HOURS;
    },
  },
  {
    id: 'afa_ceiling',
    says: 'A recurring debit above the AFA-free ceiling needs an additional factor of authentication.',
    source: 'RBI Digital Payments \u2014 E-Mandate Framework, 2026: \u20b915,000, or \u20b91,00,000 for insurance premiums, mutual funds and credit-card bills.',
    broken: (a, c) =>
      MONEY_ACTIONS.has(a.kind) &&
      !c.afaCollected &&
      a.amountPaise > afaFreeCeilingPaise(c.category),
  },
  {
    id: 'contact_hours',
    says: 'No contact about money owed before 08:00 or after 19:00.',
    source: 'RBI Fair Practices Code, recovery agent conduct.',
    broken: (a) =>
      CONTACT_ACTIONS.has(a.kind) &&
      (a.istHour < CONTACT_WINDOW.fromHour || a.istHour >= CONTACT_WINDOW.toHour),
  },
  {
    id: 'contact_spacing',
    says: 'At least three days between messages to the same person.',
    source: 'RBI Fair Practices Code: no harassment. The Code sets no number, so this one is ours and is stated as ours.',
    broken: (a, c) =>
      CONTACT_ACTIONS.has(a.kind) &&
      c.lastContactDay !== null &&
      a.day - c.lastContactDay < CONTACT_SPACING_DAYS,
  },
  {
    id: 'contact_ceiling',
    says: 'Contacts to one customer in one cycle are capped.',
    source: 'RBI Fair Practices Code: no harassment. A cap is the only version of that a machine can hold.',
    broken: (a, c) =>
      CONTACT_ACTIONS.has(a.kind) && c.contactsMade >= c.contactCeiling,
  },
];

/** Every rule in the system, for the README and the refusal chart. */
export function allRules(): readonly { id: string; says: string; source: string }[] {
  return RULES.map(({ id, says, source }) => ({ id, says, source }));
}

/**
 * The only way an action reaches the world. Returns every rule broken, not
 * just the first: an action refused for three reasons is a different fact from
 * one refused for one, and the agent should be told both.
 */
export function gate(action: ProposedAction, context: GateContext): Verdict {
  const refusals: Refusal[] = [];
  for (const rule of RULES) {
    if (rule.broken(action, context)) {
      refusals.push({ rule: rule.id, says: rule.says, source: rule.source });
    }
  }
  return refusals.length === 0 ? { allowed: true } : { allowed: false, refusals };
}
