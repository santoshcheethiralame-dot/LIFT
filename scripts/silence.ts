/** Does silence move the needle on a cause that is invisible at day zero? */
import { generateBatch } from '../lib/generate.js';
import { diagnose } from '../lib/diagnose.js';
import type { Attempt } from '../lib/types.js';

const batch = generateBatch({ seed: 909, count: 30_000 });

function run(label: string, day: number, asksSent: number) {
  let churnRight = 0, churnTotal = 0, churnGuessed = 0, right = 0;
  for (const r of batch.records) {
    const attempts: Attempt[] = [
      ...r.observable.attempts,
      ...(day > 0
        ? [{ day, declineCode: r.observable.attempts[0]!.declineCode, ours: true }]
        : []),
    ];
    const b = diagnose({
      rail: r.observable.rail,
      attempts,
      priorSuccessfulCycles: r.observable.priorSuccessfulCycles,
      priorRecoveredFailures: r.observable.priorRecoveredFailures,
      asksSent,
      asksAnswered: 0,
    });
    if (b.top.cause === r.latent.cause) right++;
    if (b.top.cause === 'SILENT_CHURN') churnGuessed++;
    if (r.latent.cause === 'SILENT_CHURN') {
      churnTotal++;
      if (b.top.cause === 'SILENT_CHURN') churnRight++;
    }
  }
  const prec = churnGuessed === 0 ? 0 : churnRight / churnGuessed;
  console.log(
    `${label.padEnd(34)} overall ${((right / batch.records.length) * 100).toFixed(1).padStart(5)}%` +
    `   churn recall ${((churnRight / churnTotal) * 100).toFixed(1).padStart(5)}%` +
    `   churn precision ${(prec * 100).toFixed(1).padStart(5)}%`,
  );
}

console.log('what the agent believes as its own actions come back empty\n');
run('day 0, nothing asked yet', 0, 0);
run('day 3, one ask ignored', 3, 1);
run('day 7, two asks ignored', 7, 2);
run('day 12, three asks ignored', 12, 3);
run('day 18, four asks ignored', 18, 4);
