/**
 * Run a batch and report it. This is the deliverable; everything else supports
 * it. No network, no keys, one seed, same numbers every time.
 */

import { generateBatch } from '../lib/generate.js';
import { runBatch } from '../lib/run.js';
import { comparePolicies, exceptions, measure, oracleLift } from '../lib/measure.js';
import { allRules } from '../lib/gates.js';

const SEED = Number(process.env['SEED'] ?? 4242);
const COUNT = Number(process.env['COUNT'] ?? 400);

const rupees = (p: number) =>
  '₹' + Math.round(p / 100).toLocaleString('en-IN');
const pct = (x: number) => (x * 100).toFixed(1) + '%';
const pp = (x: number) => (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + 'pp';

const batch = generateBatch({ seed: SEED, count: COUNT });
const results = runBatch(batch);
const m = measure(batch, results);

console.log('LIFT  seed ' + SEED + ', ' + COUNT + ' records at risk, 21-day horizon');
console.log('='.repeat(72));
console.log('');
console.log('                        n      recovered        by value      spent');
console.log(
  'control (untouched)  ' + String(m.control.n).padStart(4) +
  pct(m.control.rateByCount).padStart(15) +
  pct(m.control.rateByValue).padStart(16) +
  rupees(m.control.costPaise).padStart(11),
);
console.log(
  'treatment (agent)    ' + String(m.treatment.n).padStart(4) +
  pct(m.treatment.rateByCount).padStart(15) +
  pct(m.treatment.rateByValue).padStart(16) +
  rupees(m.treatment.costPaise).padStart(11),
);
console.log('');

console.log('WHAT THE AGENT CAUSED');
console.log(
  '  lift by count      ' + pp(m.liftByCount) +
  '   95% CI ' + pp(m.liftByCountCI.low) + ' to ' + pp(m.liftByCountCI.high),
);
console.log(
  '  lift by value      ' + pp(m.liftByValue) +
  '   95% CI ' + pp(m.liftByValueCI.low) + ' to ' + pp(m.liftByValueCI.high),
);
console.log('');
console.log(
  '  gross recovered    ' + rupees(m.treatment.recoveredValuePaise) +
  '   <- what a dunning tool would invoice for',
);
console.log(
  '  of which unearned  ' + pct(m.unattributableShare) +
  '   <- the control arm got this without us',
);
console.log(
  '  cost of acting     ' + rupees(m.treatment.costPaise),
);
console.log(
  '  net lift           ' + rupees(m.netLiftPaise) +
  '   <- the only figure that is ours',
);
console.log('');

console.log('WHAT IT COST BEYOND MONEY');
console.log(
  '  customers alienated  ' + m.alienated + ' of ' + m.treatment.n +
  '  (' + rupees(m.alienatedValuePaise) + ' of future billing walked)',
);
console.log('  records closed early ' + m.stopped + ' (stopping rule fired)');
console.log('');

console.log('THE SAME RECORDS UNDER EVERY POLICY');
console.log('  Not an experiment. A simulation can run one population three ways');
console.log('  and a merchant cannot, so this is here to show what the gates are for.');
console.log('');
console.log('  policy      recovered    spent   alienated        net caused   refused');
for (const p of comparePolicies(batch)) {
  console.log(
    '  ' + p.policy.padEnd(10) +
    pct(p.summary.rateByValue).padStart(9) +
    rupees(p.summary.costPaise).padStart(9) +
    (String(p.alienated) + ' (' + rupees(p.alienatedValuePaise) + ')').padStart(16) +
    rupees(p.netCausedPaise).padStart(14) +
    String(p.refusals).padStart(10),
  );
}
console.log('');
const greedy = comparePolicies(batch).find((p) => p.policy === 'greedy');
if (greedy) {
  console.log('  what the gates refused the greedy agent');
  for (const [rule, n] of Object.entries(greedy.refusalsByRule).sort((a, b) => b[1] - a[1])) {
    console.log('    ' + rule.padEnd(22) + String(n).padStart(6));
  }
  console.log('');
}

console.log('GATES THAT REFUSED THE PLANNER');
const ruleIds = allRules().map((r) => r.id);
const fired = ruleIds.filter((id) => (m.refusalsByRule[id] ?? 0) > 0);
if (fired.length === 0) console.log('  none');
for (const id of fired) {
  console.log('  ' + id.padEnd(22) + String(m.refusalsByRule[id]).padStart(5));
}
const quiet = ruleIds.filter((id) => !(m.refusalsByRule[id] ?? 0));
if (quiet.length) {
  console.log('  never fired: ' + quiet.join(', '));
  console.log('  (a gate that never refuses is untested by this batch, not proven safe)');
}
console.log('');

console.log('WHAT IT COULD NOT RECOVER, AND WHAT IT THOUGHT WAS WRONG');
console.log('  believed cause          n      value    diagnosis was right');
for (const e of exceptions(results)) {
  console.log(
    '  ' + e.cause.padEnd(22) + String(e.n).padStart(4) +
    rupees(e.valuePaise).padStart(11) +
    (pct(e.correct / e.n) + ' of the time').padStart(24),
  );
}
console.log('');

if (process.env['ORACLE'] !== '0') {
  const o = oracleLift(batch);
  console.log('IS THE ESTIMATOR HONEST');
  console.log('  Every record run down both branches, which only a simulation can do.');
  console.log('  The hold-out estimate is what a real merchant could compute instead.');
  console.log('');
  console.log(
    '  oracle lift by count   ' + pp(o.byCount) +
    '      hold-out estimate ' + pp(m.liftByCount),
  );
  console.log(
    '  oracle lift by value   ' + pp(o.byValue) +
    '      hold-out estimate ' + pp(m.liftByValue),
  );
  const inside =
    o.byCount >= m.liftByCountCI.low && o.byCount <= m.liftByCountCI.high;
  console.log('');
  console.log(
    '  the truth ' + (inside ? 'falls inside' : 'falls OUTSIDE') +
    ' the interval the estimator reported',
  );
}
