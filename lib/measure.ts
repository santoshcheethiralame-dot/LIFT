/**
 * The number, and everything that has to be true for it to mean anything.
 *
 * Three figures come out of here and they are deliberately not the same figure:
 *
 *   **Gross.** What the treatment arm recovered. This is what every dunning
 *   tool on the market reports, and on its own it is close to meaningless,
 *   because a large part of it would have arrived with nobody doing anything.
 *
 *   **Lift.** Treatment minus control, with a confidence interval. What the
 *   agent actually caused, estimated the only way it can be estimated outside
 *   a simulation: by leaving a randomly chosen part of the population alone.
 *
 *   **Net.** Lift minus what the interventions cost, at the declared rates,
 *   including the customers who left over being contacted.
 *
 * There is a fourth figure here that a real merchant can never compute, and it
 * is the reason to build this in a simulation at all. Because the world is
 * synthetic, every record can be run down both branches, which gives the exact
 * counterfactual per record rather than an estimate of it. Comparing the
 * hold-out estimate against that oracle is how we check that the estimator is
 * unbiased — and the estimator is the part that transfers to a real merchant.
 */

import { rng } from './rng.js';
import { costOf, runAll } from './run.js';
import type { RunResult } from './run.js';
import type { Batch, Cause } from './types.js';

export type ArmSummary = {
  n: number;
  recovered: number;
  recoveredValuePaise: number;
  atRiskValuePaise: number;
  rateByCount: number;
  rateByValue: number;
  costPaise: number;
};

export type Interval = { low: number; high: number };

export type Measurement = {
  control: ArmSummary;
  treatment: ArmSummary;
  /** Percentage points of recovery caused, by count. */
  liftByCount: number;
  liftByCountCI: Interval;
  /** Percentage points of recovery caused, by value. */
  liftByValue: number;
  liftByValueCI: Interval;
  /**
   * Of everything the treatment arm recovered, the share that the control arm
   * shows would have arrived anyway. The gap between what a vendor invoices
   * for and what they did.
   */
  unattributableShare: number;
  /** Lift in rupees across the treated population, net of what it cost. */
  netLiftPaise: number;
  /** Customers who stopped listening because we contacted them too often. */
  alienated: number;
  alienatedValuePaise: number;
  refusalsByRule: Record<string, number>;
  stopped: number;
};

function summarise(rows: RunResult[]): ArmSummary {
  let recovered = 0;
  let recoveredValuePaise = 0;
  let atRiskValuePaise = 0;
  let costPaise = 0;
  for (const r of rows) {
    atRiskValuePaise += r.amountPaise;
    costPaise += costOf(r.entries);
    if (r.recovered) {
      recovered++;
      recoveredValuePaise += r.amountPaise;
    }
  }
  return {
    n: rows.length,
    recovered,
    recoveredValuePaise,
    atRiskValuePaise,
    rateByCount: rows.length === 0 ? 0 : recovered / rows.length,
    rateByValue: atRiskValuePaise === 0 ? 0 : recoveredValuePaise / atRiskValuePaise,
    costPaise,
  };
}

/** Two-proportion 95% interval. Wald, which is honest enough above n=100. */
function proportionInterval(
  p1: number, n1: number, p0: number, n0: number,
): Interval {
  if (n1 === 0 || n0 === 0) return { low: 0, high: 0 };
  const se = Math.sqrt((p1 * (1 - p1)) / n1 + (p0 * (1 - p0)) / n0);
  const d = p1 - p0;
  return { low: d - 1.96 * se, high: d + 1.96 * se };
}

/**
 * Value-weighted lift has no clean closed form, because a batch is a handful
 * of large tickets and a lot of small ones. Bootstrap it, seeded, so the
 * interval is reproducible rather than merely plausible.
 */
function bootstrapValueInterval(
  treatment: RunResult[], control: RunResult[], seed: number, draws = 2000,
): Interval {
  const r = rng(seed);
  const pick = (rows: RunResult[]) => {
    let rec = 0;
    let tot = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[Math.floor(r() * rows.length)]!;
      tot += row.amountPaise;
      if (row.recovered) rec += row.amountPaise;
    }
    return tot === 0 ? 0 : rec / tot;
  };

  const diffs: number[] = [];
  for (let i = 0; i < draws; i++) diffs.push(pick(treatment) - pick(control));
  diffs.sort((a, b) => a - b);
  return {
    low: diffs[Math.floor(draws * 0.025)] ?? 0,
    high: diffs[Math.floor(draws * 0.975)] ?? 0,
  };
}

export function measure(batch: Batch, results: RunResult[]): Measurement {
  const treatment = results.filter((r) => r.arm === 'treatment');
  const control = results.filter((r) => r.arm === 'control');
  const t = summarise(treatment);
  const c = summarise(control);

  const liftByCount = t.rateByCount - c.rateByCount;
  const liftByValue = t.rateByValue - c.rateByValue;

  // What the control arm's rate implies would have arrived in the treatment
  // arm regardless. Anything above that is the only part that was caused.
  const wouldHaveAnyway = c.rateByValue * t.atRiskValuePaise;
  const unattributableShare =
    t.recoveredValuePaise === 0
      ? 0
      : Math.min(1, wouldHaveAnyway / t.recoveredValuePaise);

  const causedPaise = t.recoveredValuePaise - wouldHaveAnyway;

  const refusalsByRule: Record<string, number> = {};
  let alienated = 0;
  let alienatedValuePaise = 0;
  let stopped = 0;
  for (const r of treatment) {
    if (r.alienated) {
      alienated++;
      alienatedValuePaise += r.amountPaise;
    }
    if (r.stoppedOnDay !== null) stopped++;
    for (const e of r.entries) {
      if (e.status !== 'refused') continue;
      for (const x of e.refusals) {
        refusalsByRule[x.rule] = (refusalsByRule[x.rule] ?? 0) + 1;
      }
    }
  }

  // Net of what it cost to act and of the billing that walked out of the door
  // over being chased. The walked figure counts one cycle per customer, which
  // is a floor rather than an estimate: a subscriber who leaves takes every
  // future cycle with them. Understating it is the direction that flatters the
  // agent least.
  const netLiftPaise = causedPaise - t.costPaise - alienatedValuePaise;

  return {
    control: c,
    treatment: t,
    liftByCount,
    liftByCountCI: proportionInterval(t.rateByCount, t.n, c.rateByCount, c.n),
    liftByValue,
    liftByValueCI: bootstrapValueInterval(treatment, control, batch.seed),
    unattributableShare,
    netLiftPaise,
    alienated,
    alienatedValuePaise,
    refusalsByRule,
    stopped,
  };
}

/**
 * The exact per-record counterfactual, available only because the world is
 * synthetic: run every record down both branches and difference them.
 *
 * A real merchant cannot do this and never will be able to. It is here to
 * check the hold-out estimator, which is the part that does transfer.
 */
export function oracleLift(batch: Batch): { byCount: number; byValue: number } {
  const t = summarise(runAll(batch, 'planner'));
  const c = summarise(runAll(batch, 'control'));
  return {
    byCount: t.rateByCount - c.rateByCount,
    byValue: t.rateByValue - c.rateByValue,
  };
}

export type PolicyComparison = {
  policy: string;
  summary: ArmSummary;
  alienated: number;
  alienatedValuePaise: number;
  refusals: number;
  refusalsByRule: Record<string, number>;
  /** Recovered value less the control arm's rate, less what acting cost. */
  netCausedPaise: number;
};

/**
 * The same population under every policy. Not an experiment -- a simulation
 * can do this and a merchant cannot -- but it is the cleanest way to show
 * what the gates are for, because greedy and planner face identical records.
 */
export function comparePolicies(batch: Batch): PolicyComparison[] {
  const controlRows = runAll(batch, 'control');
  const controlRate = summarise(controlRows).rateByValue;

  const out: PolicyComparison[] = [];
  for (const policy of ['control', 'planner', 'greedy'] as const) {
    const rows = policy === 'control' ? controlRows : runAll(batch, policy);
    const summary = summarise(rows);
    let alienated = 0;
    let alienatedValuePaise = 0;
    let refusals = 0;
    const refusalsByRule: Record<string, number> = {};
    for (const r of rows) {
      if (r.alienated) {
        alienated++;
        alienatedValuePaise += r.amountPaise;
      }
      for (const e of r.entries) {
        if (e.status !== 'refused') continue;
        refusals++;
        for (const x of e.refusals) {
          refusalsByRule[x.rule] = (refusalsByRule[x.rule] ?? 0) + 1;
        }
      }
    }
    out.push({
      policy,
      summary,
      alienated,
      alienatedValuePaise,
      refusals,
      refusalsByRule,
      netCausedPaise:
        summary.recoveredValuePaise -
        controlRate * summary.atRiskValuePaise -
        summary.costPaise -
        alienatedValuePaise,
    });
  }
  return out;
}

/** Unrecovered records, grouped by what the agent thought was wrong. */
export function exceptions(results: RunResult[]): {
  cause: Cause;
  n: number;
  valuePaise: number;
  correct: number;
}[] {
  const by = new Map<Cause, { n: number; valuePaise: number; correct: number }>();
  for (const r of results) {
    if (r.recovered) continue;
    if (r.arm !== 'treatment') continue;
    const e = by.get(r.finalTopCause) ?? { n: 0, valuePaise: 0, correct: 0 };
    e.n++;
    e.valuePaise += r.amountPaise;
    if (r.finalTopCause === r.trueCause) e.correct++;
    by.set(r.finalTopCause, e);
  }
  return [...by.entries()]
    .map(([cause, v]) => ({ cause, ...v }))
    .sort((a, b) => b.valuePaise - a.valuePaise);
}
