/**
 * What to do next, and why, in rupees.
 *
 * The retry schedule here is not a heuristic and not a model's opinion. It is
 * the solution to a small finite-horizon dynamic program, re-solved every time
 * the agent is asked to act, over the state that actually constrains it:
 *
 *     (day, retries left, contacts left, day of last failure, day of last contact)
 *
 * Four things make that tractable and, more importantly, honest.
 *
 * **Belief is an exact function of the state, not an approximation.** A retry
 * that fails on day d says the condition had not cleared by day d, which is
 * precisely the survival term. So the posterior at any node of the tree is the
 * day-zero posterior reweighted by survival at `lastFailure` and by
 * `(1 - respond)` for each ask that went unanswered. Nothing is frozen.
 *
 * **Spending a retry has an opportunity cost the arithmetic can see.** There
 * are three, ever. Using one on day 1 against a thin balance whose salary
 * lands on the 30th is not a wasted API call, it is a retry that is no longer
 * available on the 30th. A fixed schedule cannot represent that thought, which
 * is most of what the control arm is missing.
 *
 * **The wait is customer-specific where the evidence allows.** For a thin
 * balance the clearing curve is not the population's, it is this customer's,
 * inferred from the days their past failures were paid. See `payday.ts`.
 *
 * **Everything costs something.** Contact, re-presentment, and simply keeping
 * a record open are all charged, at declared rates, against the same ledger as
 * the recovery. An agent whose actions are free never stops.
 */

import { HORIZON_DAYS, type ActionKind, type Cause } from './types.js';
import type { CauseModel } from './learn.js';
import { loadModel } from './diagnose.js';
import { toppedUpBy } from './payday.js';

/**
 * What the planner charges *itself* for one more message.
 *
 * This is a shadow price, not an accounting line. The real cost of over-
 * contacting is customers walking, and that is measured directly, in the
 * customers who walked. Charging both would count the same harm twice.
 * Nothing in the ledger uses this number; only the planner's own arithmetic
 * does, which is exactly what a shadow price is for.
 *
 * Chosen by sweeping it on tuning seed 777 over 1,200 records and taking the
 * value that maximised net caused revenue. It is never tuned on the seed the
 * headline is reported from; fitting a policy parameter to the batch you then
 * report is the exact failure this project exists to argue against. Run
 * `npm run sensitivity` to see the sweep.
 *
 * Two things in that sweep matter more than the optimum.
 *
 * At zero, the agent sends 3,689 messages, alienates 384 customers, recovers
 * *less* than it does here, and is net negative: it destroys value. Making
 * contact expensive to itself is what makes it work at all.
 *
 * Past about ₹1,280 it stops messaging entirely and becomes a retry-only
 * agent, which is still worth ₹1,88,314. So the entire case for messaging
 * anybody is the ₹25,798 between that floor and the peak -- around 14%. That
 * is the honest size of the thing, and it is a good deal smaller than the
 * gross recovery figure a dunning vendor would put on a slide.
 */
export const CONTACT_SHADOW_PRICE_PAISE = 32_000;

/**
 * What things actually cost to do, as a merchant would book them. Small, real,
 * and entirely separate from the shadow price above: a WhatsApp message costs
 * about a rupee to send whatever it does to the relationship.
 */
export const RETRY_COST_PAISE = 200;
export const SEND_COST_PAISE = 100;

/**
 * What it costs to keep a record open for another day: the monitoring, the
 * customer sitting in a dunning state, the finance team carrying it as an
 * exception. Small, and the reason a hopeless record is eventually closed
 * rather than chased to the horizon for a rounding error of expected value.
 */
export const CARRY_COST_PAISE_PER_DAY = 100;

/**
 * Minimum days between two messages to the same person. The Fair Practices
 * Code forbids harassment without defining it numerically, so somebody has to
 * pick a number; this is ours, and it is enforced as a gate rather than left
 * to the planner's judgment.
 */
export const CONTACT_SPACING_DAYS = 3;

/** Money today beats money in three weeks, mildly. Breaks ties toward acting. */
export const DAILY_DISCOUNT = 0.995;

/** Days between a correctly targeted ask and the money arriving, on average. */
export const ASK_SETTLE_DAYS = 2;

/**
 * Which ask actually addresses which cause. The agent's model of the world,
 * written down where it can be argued with rather than buried in a prompt. An
 * ask aimed at the wrong cause is not merely useless: it spends a contact and
 * teaches the customer that the messages are noise.
 */
export const ASK_FOR: Partial<Record<Cause, ActionKind>> = {
  MANDATE_DEAD: 'request_new_mandate',
  NEEDS_CUSTOMER_ACTION: 'request_instrument_update',
  OVER_CEILING: 'send_payment_link',
  ISSUER_RISK_BLOCK: 'send_payment_link',
  // A thin balance is not something the customer can be asked to fix by
  // re-authorising anything. The most a message does is prompt a manual
  // payment, which is what `remind` is.
  THIN_BALANCE: 'remind',
};

/** How often a reminder produces a manual payment from someone who can pay. */
const REMIND_RESPONSE = 0.12;

const ASK_KINDS: readonly ActionKind[] = [
  'request_new_mandate',
  'request_instrument_update',
  'send_payment_link',
  'remind',
];

/** Sentinel for "this customer has not been contacted yet". */
export const NEVER = -99;

export type PlanInput = {
  amountPaise: number;
  /** Posterior at day zero, before any of this agent's own actions. */
  prior: Record<Cause, number>;
  /** Day of the month the original debit failed. Sets the payday countdown. */
  failureDayOfMonth: number;
  /** Days of the month this customer's past failures were eventually paid. */
  observedRecoveryDays: readonly number[];
  /**
   * What one more message is charged at. Defaults to the declared constant;
   * overridable so the sensitivity of every headline number to it can be swept
   * rather than asserted.
   */
  contactCostPaise?: number;
  day: number;
  retriesLeft: number;
  contactsLeft: number;
  contactBudget: number;
  lastFailureDay: number;
  lastContactDay: number;
};

export type Decision = {
  kind: ActionKind | 'wait';
  /** Expected value of following this policy from here, in paise. */
  expectedValuePaise: number;
  /** What stopping is worth. Always zero, and printed anyway. */
  stopValuePaise: number;
  /** The belief this decision was taken under. */
  belief: Record<Cause, number>;
  /** One sentence for the audit trail, assembled from the arithmetic. */
  because: string;
};

type Curves = {
  /** P(still blocked at day d), per cause, this customer. */
  survival: Record<string, number[]>;
  respond: Record<string, number>;
  causes: Cause[];
};

/**
 * Survival curves for this specific record. Identical to the population's for
 * every cause except a thin balance, where the customer's own history of
 * paydays replaces it.
 */
function curvesFor(input: PlanInput, model: CauseModel): Curves {
  const survival: Record<string, number[]> = {};
  for (const cause of model.causes) {
    survival[cause] = model.survivalGivenCause[cause] ?? [];
  }

  const toppedUp = toppedUpBy(
    input.failureDayOfMonth,
    input.observedRecoveryDays,
    HORIZON_DAYS,
    model,
  );
  survival['THIN_BALANCE'] = toppedUp.map((p) => Math.max(1e-6, 1 - p));

  return {
    survival,
    respond: model.respondGivenCause ?? {},
    causes: model.causes,
  };
}

function survivalAt(curves: Curves, cause: string, day: number): number {
  const s = curves.survival[cause] ?? [];
  if (s.length === 0) return 1e-9;
  return s[Math.min(Math.max(day, 0), s.length - 1)] ?? 1e-9;
}

/** Belief at a node: day-zero prior, reweighted by what has already failed. */
function beliefAt(
  input: PlanInput,
  curves: Curves,
  lastFailureDay: number,
  asksIgnored: number,
): Record<Cause, number> {
  const out = {} as Record<Cause, number>;
  let total = 0;
  for (const cause of curves.causes) {
    const respond = curves.respond[cause] ?? 0.3;
    const w =
      (input.prior[cause] ?? 0) *
      survivalAt(curves, cause, lastFailureDay) *
      Math.pow(1 - respond, asksIgnored);
    out[cause] = w;
    total += w;
  }
  if (total <= 0) return input.prior;
  for (const cause of curves.causes) out[cause] = out[cause]! / total;
  return out;
}

/** P(the block clears in (lastFailure, day] | not cleared by lastFailure). */
function clearsBy(
  belief: Record<Cause, number>,
  curves: Curves,
  lastFailureDay: number,
  day: number,
): number {
  let p = 0;
  for (const cause of curves.causes) {
    const s0 = survivalAt(curves, cause, lastFailureDay);
    const s1 = survivalAt(curves, cause, day);
    if (s0 <= 0) continue;
    p += (belief[cause] ?? 0) * Math.max(0, (s0 - s1) / s0);
  }
  return p;
}

/** P(this ask is answered), which requires it to be aimed at the right cause. */
function askSuccess(
  belief: Record<Cause, number>,
  curves: Curves,
  kind: ActionKind,
): number {
  let p = 0;
  for (const cause of curves.causes) {
    if (ASK_FOR[cause] !== kind) continue;
    const respond =
      kind === 'remind' ? REMIND_RESPONSE : curves.respond[cause] ?? 0;
    p += (belief[cause] ?? 0) * respond;
  }
  return p;
}

/** The part of a plan that does not change from day to day. */
export type PlanContext = Omit<
  PlanInput,
  'day' | 'retriesLeft' | 'contactsLeft' | 'lastFailureDay' | 'lastContactDay'
>;

/** The part that does. */
export type PlanState = Pick<
  PlanInput,
  'day' | 'retriesLeft' | 'contactsLeft' | 'lastFailureDay' | 'lastContactDay'
>;

/**
 * Solve the tree once for a record and hand back something that can be asked
 * for a decision on any day.
 *
 * The value function does not depend on which day you happen to be standing
 * on, only on the state, so one memo serves the whole record. Rebuilding it
 * every morning was correct and cost about a hundred times what it needed to.
 */
export function makePlanner(
  context: PlanContext,
  model = loadModel(),
): (state: PlanState) => Decision {
  const input = { ...context, day: 0, retriesLeft: 0, contactsLeft: 0, lastFailureDay: 0, lastContactDay: NEVER } as PlanInput;
  const curves = curvesFor(input, model);
  const memo = new Map<string, number>();
  const A = context.amountPaise;
  const contactCost = context.contactCostPaise ?? CONTACT_SHADOW_PRICE_PAISE;

  /**
   * `cooldown` is days remaining before another message is allowed, 0 to 3.
   *
   * The day of the last contact only ever mattered through that comparison,
   * and carrying the raw day multiplied the state space by five for no
   * information. This is the same policy, computed in a fifth of the time.
   */
  const value = (
    day: number,
    retries: number,
    contacts: number,
    lastFail: number,
    cooldown: number,
  ): number => {
    if (day >= HORIZON_DAYS) return 0;
    const key = day + '|' + retries + '|' + contacts + '|' + lastFail + '|' + cooldown;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;

    const asksIgnored = context.contactBudget - contacts;
    const belief = beliefAt(input, curves, lastFail, asksIgnored);

    // Stopping is always available and always worth nothing. Every other
    // branch has to beat zero to be taken, which is the stopping rule.
    let best = 0;

    const cooler = cooldown > 0 ? cooldown - 1 : 0;

    // Waiting keeps every option open and is not free: the record stays open.
    best = Math.max(
      best,
      DAILY_DISCOUNT * value(day + 1, retries, contacts, lastFail, cooler) -
        CARRY_COST_PAISE_PER_DAY,
    );

    if (retries > 0) {
      const p = clearsBy(belief, curves, lastFail, day);
      const win = p * A;
      const lose = (1 - p) * value(day + 1, retries - 1, contacts, day, cooler);
      best = Math.max(best, DAILY_DISCOUNT * (win + lose) - RETRY_COST_PAISE);
    }

    if (contacts > 0 && cooldown === 0) {
      for (const kind of ASK_KINDS) {
        const q = askSuccess(belief, curves, kind);
        const win = q * A * Math.pow(DAILY_DISCOUNT, ASK_SETTLE_DAYS);
        const lose =
          (1 - q) *
          value(day + 1, retries, contacts - 1, lastFail, CONTACT_SPACING_DAYS - 1);
        best = Math.max(best, DAILY_DISCOUNT * (win + lose) - contactCost);
      }
    }

    memo.set(key, best);
    return best;
  };

  return (state: PlanState): Decision => decide(state);

  function decide(state: PlanState): Decision {
  const { day, retriesLeft, contactsLeft, lastFailureDay, lastContactDay } = state;
  const asksIgnored = context.contactBudget - contactsLeft;
  const belief = beliefAt(input, curves, lastFailureDay, asksIgnored);
  const cooldown =
    lastContactDay === NEVER
      ? 0
      : Math.max(0, CONTACT_SPACING_DAYS - (day - lastContactDay));
  const cooler = cooldown > 0 ? cooldown - 1 : 0;

  const options: { kind: ActionKind | 'wait'; ev: number; because: string }[] = [
    {
      kind: 'give_up',
      ev: 0,
      because: 'nothing available is worth more than closing the record',
    },
    {
      kind: 'wait',
      ev:
        DAILY_DISCOUNT *
          value(day + 1, retriesLeft, contactsLeft, lastFailureDay, cooler) -
        CARRY_COST_PAISE_PER_DAY,
      because: 'a retry held for later is worth more than a retry spent today',
    },
  ];

  if (retriesLeft > 0) {
    const p = clearsBy(belief, curves, lastFailureDay, day);
    options.push({
      kind: 'retry_debit',
      ev:
        DAILY_DISCOUNT *
          (p * A +
            (1 - p) *
              value(day + 1, retriesLeft - 1, contactsLeft, day, cooler)) -
        RETRY_COST_PAISE,
      because:
        (p * 100).toFixed(0) +
        '% chance the block has lifted since day ' +
        lastFailureDay,
    });
  }

  if (contactsLeft > 0 && cooldown === 0) {
    for (const kind of ASK_KINDS) {
      const q = askSuccess(belief, curves, kind);
      options.push({
        kind,
        ev:
          DAILY_DISCOUNT *
            (q * A * Math.pow(DAILY_DISCOUNT, ASK_SETTLE_DAYS) +
              (1 - q) *
                value(
                  day + 1,
                  retriesLeft,
                  contactsLeft - 1,
                  lastFailureDay,
                  CONTACT_SPACING_DAYS - 1,
                )) -
          contactCost,
        because: (q * 100).toFixed(0) + '% chance this is the ask that fixes it',
      });
    }
  }

  options.sort((a, b) => b.ev - a.ev);
  const chosen = options[0]!;

  return {
    kind: chosen.kind,
    expectedValuePaise: chosen.ev,
    stopValuePaise: 0,
    belief,
    because: chosen.because,
  };
  }
}

/**
 * One decision, solving the tree from scratch. Convenient for tests and for
 * reasoning about a single record; `makePlanner` is what the run loop uses.
 */
export function plan(input: PlanInput, model = loadModel()): Decision {
  const { day, retriesLeft, contactsLeft, lastFailureDay, lastContactDay, ...context } = input;
  return makePlanner(context, model)({
    day, retriesLeft, contactsLeft, lastFailureDay, lastContactDay,
  });
}
