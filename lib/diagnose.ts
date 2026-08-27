/**
 * What is probably wrong, given only what a merchant can see.
 *
 * This is the piece a lot of people would hand to a language model, and it is
 * the clearest case in the project for not doing that. The question is a
 * posterior over seven discrete causes given four pieces of weak evidence, on
 * a problem with abundant labelled history. That is a job for counting.
 *
 * Counting is also the only version that can be *calibrated*. When this says
 * 70% it is checkable against how often it is right at 70%, and the check is
 * in `diagnose.test.ts`. A model asked the same question returns a number that
 * sounds like a probability and answers to nothing.
 *
 * The language model is used later, in two narrow places where it is genuinely
 * better than anything else available: writing to a person, and reading what
 * they write back.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { tenureBucket, type CauseModel } from './learn.js';
import type { Attempt, Cause, Rail } from './types.js';

const HERE = dirname(fileURLToPath(import.meta.url));

let cached: CauseModel | null = null;

export function loadModel(path?: string): CauseModel {
  if (!path && cached) return cached;
  const p = path ?? join(HERE, '..', 'models', 'causes.json');
  const model = JSON.parse(readFileSync(p, 'utf8')) as CauseModel;
  if (!path) cached = model;
  return model;
}

/** Everything the agent may condition on. All of it observable. */
export type Evidence = {
  rail: Rail;
  /** Every presentment so far, ours and the rail's. All of them failed. */
  attempts: readonly Attempt[];
  priorSuccessfulCycles: number;
  priorRecoveredFailures: number;
  /** Asks that were correctly targeted at the leading hypothesis at the time. */
  asksSent?: number;
  /** How many of those the customer acted on. */
  asksAnswered?: number;
};

export type Belief = {
  /** Posterior over causes, summing to one. */
  posterior: Record<Cause, number>;
  /** The most probable cause, and how probable. */
  top: { cause: Cause; p: number };
  /**
   * Shannon entropy in bits, 0 when certain and log2(7) ~ 2.81 when the
   * evidence has said nothing. Carried because an agent that acts identically
   * whether it knows or is guessing is not reasoning, and the exception list
   * needs to be able to say "we could not tell" as a first-class outcome.
   */
  entropyBits: number;
};

export function diagnose(evidence: Evidence, model = loadModel()): Belief {
  const logs = new Map<Cause, number>();

  // Distinct codes only. Naive Bayes treats each observation as independent,
  // and three retries against a dead mandate return the same code three times
  // for one underlying reason. Multiplying it in three times would manufacture
  // confidence out of a single fact.
  const codes = new Set(evidence.attempts.map((a) => a.declineCode));

  // A presentment that failed on day d says the condition had not cleared by
  // day d. Take the latest one: it subsumes the earlier ones.
  const lastFailureDay = evidence.attempts.reduce((m, a) => (a.day > m ? a.day : m), 0);
  const bucket = tenureBucket(evidence.priorSuccessfulCycles);

  for (const cause of model.causes) {
    let lp = Math.log(model.priorByRail[evidence.rail][cause] ?? 1e-9);

    for (const code of codes) {
      lp += Math.log(model.codeGivenCause[cause]?.[code] ?? 1e-9);
    }

    lp += Math.log(model.tenureGivenCause[cause]?.[bucket] ?? 1e-9);

    const pf = model.priorFailureGivenCause[cause] ?? 0.5;
    lp += Math.log(evidence.priorRecoveredFailures > 0 ? pf : 1 - pf);

    const survival = model.survivalGivenCause[cause];
    const s = survival?.[Math.min(lastFailureDay, (survival?.length ?? 1) - 1)] ?? 1e-9;
    lp += Math.log(s);

    // Silence is evidence. Each correctly targeted ask that went unanswered is
    // one more observation against every cause that would have produced a
    // response, and the only thing that ever moves silent churn off the floor.
    const sent = evidence.asksSent ?? 0;
    if (sent > 0) {
      const answered = evidence.asksAnswered ?? 0;
      const respond = model.respondGivenCause?.[cause] ?? 0.3;
      lp += answered * Math.log(respond);
      lp += (sent - answered) * Math.log(1 - respond);
    }

    logs.set(cause, lp);
  }

  // Softmax in log space, so a long horizon does not underflow to zeros.
  let max = -Infinity;
  for (const lp of logs.values()) if (lp > max) max = lp;
  let total = 0;
  const exp = new Map<Cause, number>();
  for (const [cause, lp] of logs) {
    const e = Math.exp(lp - max);
    exp.set(cause, e);
    total += e;
  }

  const posterior = {} as Record<Cause, number>;
  let top: { cause: Cause; p: number } = { cause: model.causes[0]!, p: 0 };
  let entropy = 0;
  for (const [cause, e] of exp) {
    const p = e / total;
    posterior[cause] = p;
    if (p > top.p) top = { cause, p };
    if (p > 0) entropy -= p * Math.log2(p);
  }

  return { posterior, top, entropyBits: entropy };
}
