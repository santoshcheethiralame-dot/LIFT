/**
 * The loop. Both arms, through the same gates, over the same world.
 *
 * The control arm is not a formula applied afterwards. It is the same code
 * path running a fixed policy — days 1, 3 and 7, no messages — so that when
 * the two arms are compared, the only difference between them is the decision
 * being made. Everything else, including the gates and the ledger, is shared.
 *
 * This file resolves actions against the hidden state, which is why it is on
 * the exemption list. The agent it drives never sees any of it: `askAgent`
 * below is handed exactly what a merchant's own dashboard would hold, and gets
 * back a proposal that has to survive the gates like anything else.
 */

import { diagnose } from './diagnose.js';
import { Runner } from './ledger.js';
import { NEVER, makePlanner, ASK_FOR, SEND_COST_PAISE, RETRY_COST_PAISE } from './plan.js';
import type { Decision, PlanState } from './plan.js';
import { rng } from './rng.js';
import { DEFAULT_RETRY_DAYS } from './world.js';
import type { GateContext, MandateCategory, ProposedAction } from './policy.js';
import type { LedgerEntry } from './ledger.js';
import {
  HORIZON_DAYS,
  type ActionKind,
  type Arm,
  type Attempt,
  type Batch,
  type Cause,
  type Record_,
} from './types.js';

/** Contacts allowed against one customer in one billing cycle. */
export const CONTACT_BUDGET = 4;

/**
 * Three policies, one world, one set of gates.
 *
 *   `control` is the rail on its own: days 1, 3 and 7, nobody contacted.
 *   `planner` is this project.
 *   `greedy`  is the thing most people would build first, and the reason the
 *             gates exist. It wants recovery and nothing else: re-present
 *             every day, message every day, never stop. It is not a straw man
 *             -- it is the policy you get when the objective is "recover more"
 *             and no other term is written down.
 *
 * Greedy is run through exactly the same gates as everything else, which is
 * how the refusal counts stop being hypothetical.
 */
export type Policy = 'control' | 'planner' | 'greedy';

/** Hours chosen so a correct action is never refused for being badly timed. */
const DEBIT_HOUR = 9;
const CONTACT_HOUR = 11;

export type RunResult = {
  recordId: string;
  arm: Arm;
  policy: Policy;
  amountPaise: number;
  recovered: boolean;
  recoveredOnDay: number | null;
  via: 'representment' | 'customer_action' | null;
  /** Contacts that pushed this customer past the point of goodwill. */
  alienated: boolean;
  entries: LedgerEntry[];
  /** Day the agent closed the record, if it did. */
  stoppedOnDay: number | null;
  /** What the agent believed at the end. Reporting only, never an input. */
  finalTopCause: Cause;
  finalTopP: number;
  /** The truth, for scoring. Never visible to anything that decides. */
  trueCause: Cause;
  /**
   * The day the blocking condition actually lifted, or null if it never did.
   *
   * Reporting only, and it is the most useful thing the report can draw: laid
   * against the days the agent acted, it shows at a glance whether a retry
   * landed after the money arrived or was spent before it. The agent has no
   * access to this and never did.
   */
  blockLiftedOnDay: number | null;
};

function categoryFor(amountPaise: number): MandateCategory {
  // Nothing in the batch is an insurance premium or a mutual fund, so every
  // record sits under the general AFA-free ceiling. Kept as a function so the
  // higher ceilings are wired rather than hypothetical.
  void amountPaise;
  return 'general';
}

function freshContext(r: Record_): GateContext {
  return {
    recordId: r.observable.id,
    rail: r.observable.rail,
    category: categoryFor(r.observable.amountPaise),
    // The original execution attempt is already spent; three retries remain.
    representmentsUsed: 0,
    contactsMade: 0,
    contactCeiling: CONTACT_BUDGET,
    lastContactDay: null,
    // The mandate's pre-debit notification went out before the original due
    // date and covers this cycle's debit. A fresh mandate taken out mid-cycle
    // does not inherit it, which is what makes the rule bite later.
    preDebitNoticeDay: -1,
    afaCollected: false,
    stopped: false,
    executed: [],
  };
}

/**
 * The world's answer to an action. Reads the truth; returns only what a rail
 * or a customer would actually reveal.
 */
type WorldState = {
  /** Set to null when the customer walks over being chased. */
  clearsDay: number | null;
  alienated: boolean;
  contactsSeen: number;
};

function resolveDebit(w: WorldState, day: number): boolean {
  return w.clearsDay !== null && day >= w.clearsDay;
}

function resolveAsk(
  w: WorldState,
  r: Record_,
  kind: ActionKind,
  day: number,
  draw: () => number,
): number | null {
  if (w.alienated) return null;

  const correct = ASK_FOR[r.latent.cause] === kind;
  if (!correct) return null;

  if (kind === 'remind') {
    // A reminder cannot conjure a balance. It only works on someone who
    // already has the money and has not got round to paying, which is a
    // narrower population than the planner's model of it assumes.
    if (!resolveDebit(w, day)) return null;
    if (draw() > 0.12) return null;
  } else if (draw() > r.latent.rescueProbability) {
    return null;
  }

  const arrives = day + r.latent.responseDelayDays;
  return arrives < HORIZON_DAYS ? arrives : null;
}

/**
 * What a decider is handed each day.
 *
 * Deliberately the observable half only, plus the budgets. A policy that wants
 * more than this is a policy that has left the boundary.
 */
export type Situation = {
  day: number;
  daysLeft: number;
  amountPaise: number;
  rail: Record_['observable']['rail'];
  attempts: readonly Attempt[];
  priorSuccessfulCycles: number;
  priorRecoveredFailures: number;
  priorRecoveryDaysOfMonth: readonly number[];
  failureDayOfMonth: number;
  retriesLeft: number;
  contactsLeft: number;
  lastFailureDay: number;
  lastContactDay: number;
  /** The gate state, for policies that plan against their own budgets. */
  runner: Runner;
};

/**
 * The world, as a coroutine.
 *
 * Every policy here -- the rail's fixed schedule, the planner, the greedy one,
 * and a language model choosing its own actions -- has to run against exactly
 * the same physics, or comparing them means nothing. A language model has to
 * be awaited and the others do not, and the usual way out of that is two
 * copies of the loop which quietly drift apart.
 *
 * So the loop yields when it needs a decision and resumes when it is given
 * one. The synchronous driver feeds it directly; the asynchronous one awaits
 * first. One implementation of what happens to a record, two ways of deciding.
 */
export function* recordMachine(
  r: Record_,
  policy: Policy,
  seed: number,
  arm: Arm,
): Generator<Situation, RunResult, Chosen> {
  const draw = rng(seed ^ hash(r.observable.id));
  const runner = new Runner(freshContext(r));
  const world: WorldState = {
    clearsDay: r.latent.conditionClearsDay,
    alienated: false,
    contactsSeen: 0,
  };

  const attempts: Attempt[] = [...r.observable.attempts];
  const failureDayOfMonth = new Date(
    r.observable.firstFailureIsoDate + 'T00:00:00Z',
  ).getUTCDate();

  let recoveredOnDay: number | null = null;
  let via: RunResult['via'] = null;
  let pendingArrival: number | null = null;
  let stoppedOnDay: number | null = null;
  let lastFailureDay = 0;
  let lastContactDay = NEVER;

  for (let day = 0; day < HORIZON_DAYS && recoveredOnDay === null; day++) {
    if (pendingArrival !== null && day >= pendingArrival) {
      recoveredOnDay = pendingArrival;
      via = 'customer_action';
      break;
    }

    const st = runner.state;
    const decision: Chosen = yield {
      day,
      daysLeft: HORIZON_DAYS - day,
      amountPaise: r.observable.amountPaise,
      rail: r.observable.rail,
      attempts,
      priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
      priorRecoveredFailures: r.observable.priorRecoveredFailures,
      priorRecoveryDaysOfMonth: r.observable.priorRecoveryDaysOfMonth,
      failureDayOfMonth,
      retriesLeft: Math.max(0, 3 - st.representmentsUsed),
      contactsLeft: Math.max(0, CONTACT_BUDGET - st.contactsMade),
      lastFailureDay,
      lastContactDay,
      runner,
    };

    const kind = decision.kind;
    if (kind === null) continue;

    const why =
      policy === 'control'
        ? "the rail's own schedule, whatever is actually wrong"
        : policy === 'greedy'
          ? 'recover more; there is no other term in the objective'
          : decision.because;

    if (kind === 'give_up') {
      runner.propose({
        ...action(r, 'give_up', day, CONTACT_HOUR, why),
        ...decision.audit,
      });
      stoppedOnDay = day;
      break;
    }

    const isDebit = kind === 'retry_debit';
    const entry = runner.propose({
      ...action(r, kind, day, isDebit ? DEBIT_HOUR : CONTACT_HOUR, why),
      ...decision.audit,
    });

    if (entry.status === 'refused') continue;

    if (isDebit) {
      if (resolveDebit(world, day)) {
        runner.settle(entry.seq, 'succeeded', null);
        recoveredOnDay = day;
        via = 'representment';
        break;
      }
      const code = attempts[0]!.declineCode;
      runner.settle(entry.seq, 'declined', code);
      attempts.push({ day, declineCode: code, ours: true });
      lastFailureDay = day;
    } else {
      runner.settle(entry.seq, 'delivered', null);
      lastContactDay = day;
      world.contactsSeen++;
      // Chasing has a cost that lands on the world, not only on the ledger.
      // Past what this customer will tolerate, they are gone, and no later
      // action reaches them.
      if (world.contactsSeen > r.latent.contactTolerance) {
        world.alienated = true;
        world.clearsDay = null;
      }
      const arrives = resolveAsk(world, r, kind, day, draw);
      if (arrives !== null) pendingArrival = arrives;
    }
  }

  if (recoveredOnDay === null && pendingArrival !== null && pendingArrival < HORIZON_DAYS) {
    recoveredOnDay = pendingArrival;
    via = 'customer_action';
  }

  const final = diagnose({
    rail: r.observable.rail,
    attempts,
    priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
    priorRecoveredFailures: r.observable.priorRecoveredFailures,
    asksSent: runner.state.contactsMade,
    asksAnswered: via === 'customer_action' ? 1 : 0,
  });

  return {
    recordId: r.observable.id,
    arm,
    policy,
    amountPaise: r.observable.amountPaise,
    recovered: recoveredOnDay !== null,
    recoveredOnDay,
    via,
    alienated: world.alienated,
    entries: runner.entries,
    stoppedOnDay,
    finalTopCause: final.top.cause,
    finalTopP: final.top.p,
    trueCause: r.latent.cause,
    blockLiftedOnDay: r.latent.conditionClearsDay,
  };
}

/** The day-zero posterior the planner is built around. */
function priorFor(r: Record_) {
  return diagnose({
    rail: r.observable.rail,
    attempts: r.observable.attempts,
    priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
    priorRecoveredFailures: r.observable.priorRecoveredFailures,
  }).posterior;
}

/** One record, one arm, all the way to the horizon. */
export function runRecord(
  r: Record_,
  policy: Policy,
  seed: number,
  arm: Arm = policy === 'control' ? 'control' : 'treatment',
  contactCostPaise?: number,
): RunResult {
  const failureDayOfMonth = new Date(
    r.observable.firstFailureIsoDate + 'T00:00:00Z',
  ).getUTCDate();

  // Solved once per record and queried each day. The value function depends on
  // the state, not on which morning you ask.
  const planner =
    policy === 'planner'
      ? makePlanner({
          amountPaise: r.observable.amountPaise,
          prior: priorFor(r),
          failureDayOfMonth,
          observedRecoveryDays: r.observable.priorRecoveryDaysOfMonth,
          contactBudget: CONTACT_BUDGET,
          ...(contactCostPaise === undefined ? {} : { contactCostPaise }),
        })
      : null;

  const g = recordMachine(r, policy, seed, arm);
  let step = g.next();
  while (!step.done) {
    step = g.next(
      chooseAction(policy, planner, {
        day: step.value.day,
        runner: step.value.runner,
        lastFailureDay: step.value.lastFailureDay,
        lastContactDay: step.value.lastContactDay,
      }),
    );
  }
  return step.value;
}

/**
 * The same machine, driven by something that has to be awaited.
 *
 * This is what a language model choosing its own actions runs through. Same
 * physics, same gates, same records as everything else -- which is the only
 * reason its number is allowed to sit in the same table.
 */
export async function runRecordAsync(
  r: Record_,
  policy: Policy,
  seed: number,
  arm: Arm,
  decide: (s: Situation) => Promise<Chosen>,
): Promise<RunResult> {
  const g = recordMachine(r, policy, seed, arm);
  let step = g.next();
  while (!step.done) {
    step = g.next(await decide(step.value));
  }
  return step.value;
}

type ChoiceContext = {
  day: number;
  runner: Runner;
  lastFailureDay: number;
  lastContactDay: number;
};

/**
 * The control arm's policy, written out in full so it is visible rather than
 * implied: re-present on days 1, 3 and 7, contact nobody, never stop early.
 * This is what the rail does on its own and what every claimed recovery has to
 * beat before it counts as anything.
 */
type Chosen = {
  kind: ActionKind | null;
  because: string;
  /** Fields copied onto the ledger entry, so the reasoning is stored with it. */
  audit: {
    expectedValuePaise?: number;
    stopValuePaise?: number;
    topCause?: string;
    topP?: number;
    belief3?: { cause: string; p: number }[];
  };
};

const NO_AUDIT: Chosen['audit'] = {};

function chooseAction(
  policy: Policy,
  planner: ((state: PlanState) => Decision) | null,
  c: ChoiceContext,
): Chosen {
  // Greedy has no planner, so this order matters: checking for a null planner
  // first quietly turned the greedy policy into the control policy, and the
  // refusal counts went to zero without anything else looking wrong.
  if (policy === 'greedy') {
    // Alternate: press the rail, then press the customer, then press the rail.
    // No belief, no budget, no stopping. Everything that stops it is a gate.
    return {
      kind: c.day % 2 === 0 ? 'retry_debit' : 'send_payment_link',
      because: 'recover more',
      audit: NO_AUDIT,
    };
  }

  if (policy === 'control' || planner === null) {
    return {
      kind: DEFAULT_RETRY_DAYS.includes(c.day) ? 'retry_debit' : null,
      because: 'the fixed schedule, whatever is actually wrong',
      audit: NO_AUDIT,
    };
  }

  const state = c.runner.state;
  const decision = planner({
    day: c.day,
    retriesLeft: Math.max(0, 3 - state.representmentsUsed),
    contactsLeft: Math.max(0, CONTACT_BUDGET - state.contactsMade),
    lastFailureDay: c.lastFailureDay,
    lastContactDay: c.lastContactDay,
  });

  const ranked = Object.entries(decision.belief)
    .map(([cause, p]) => ({ cause, p: Number(p.toFixed(4)) }))
    .sort((a, b) => b.p - a.p);
  const top = ranked[0] ?? { cause: '', p: 0 };

  return {
    kind: decision.kind === 'wait' ? null : decision.kind,
    because: decision.because,
    audit: {
      expectedValuePaise: Math.round(decision.expectedValuePaise),
      stopValuePaise: decision.stopValuePaise,
      topCause: top.cause,
      topP: top.p,
      belief3: ranked.slice(0, 3),
    },
  };
}

function action(
  r: Record_,
  kind: ActionKind,
  day: number,
  istHour: number,
  reason: string,
): ProposedAction {
  return {
    recordId: r.observable.id,
    kind,
    day,
    istHour,
    channel: kind === 'retry_debit' || kind === 'give_up' ? 'none' : 'whatsapp',
    amountPaise: r.observable.amountPaise,
    reason,
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * What an arm actually spent, as a merchant would book it: rail attempts and
 * messages sent. The damage done by sending too many of them is not in here,
 * because it is reported separately as the customers who walked.
 */
export function costOf(entries: readonly LedgerEntry[]): number {
  let total = 0;
  for (const e of entries) {
    if (e.status !== 'executed') continue;
    if (e.kind === 'retry_debit') total += RETRY_COST_PAISE;
    else if (e.kind !== 'give_up') total += SEND_COST_PAISE;
  }
  return total;
}

export function runBatch(batch: Batch): RunResult[] {
  return batch.records.map((r) => {
    const arm = batch.arms.get(r.observable.id) ?? 'treatment';
    return runRecord(r, arm === 'control' ? 'control' : 'planner', batch.seed, arm);
  });
}

/** Every record under one policy, for comparing policies rather than arms. */
export function runAll(
  batch: Batch,
  policy: Policy,
  contactCostPaise?: number,
): RunResult[] {
  return batch.records.map((r) =>
    runRecord(
      r,
      policy,
      batch.seed,
      policy === 'control' ? 'control' : 'treatment',
      contactCostPaise,
    ),
  );
}
