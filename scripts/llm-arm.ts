/**
 * Run the language-model policy over a subset, and compare it with the rest.
 *
 * Rate-limited to stay inside a free tier, cached to disk so the answers are
 * committed and the comparison is replayable without a key. The result is
 * written to `data/llm-arm.json` and drawn into the report alongside the other
 * three policies.
 *
 *   GROQ_API_KEY=... npm run llm-arm
 *   RECORDS=60 npm run llm-arm
 *
 * The subset is the first N records of the same seeded batch, so every policy
 * is scored on identical records. N is reported wherever the number is.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { generateBatch } from '../lib/generate.js';
import { runRecord, runRecordAsync, costOf, type RunResult } from '../lib/run.js';
import { decide } from '../lib/llmagent.js';
import { defaultProvider } from '../lib/llm.js';

const SEED = Number(process.env['SEED'] ?? 4242);
const COUNT = Number(process.env['COUNT'] ?? 400);
const N = Number(process.env['RECORDS'] ?? 60);
/** 30 requests a minute on the free tier; leave headroom. */
const GAP_MS = Number(process.env['GAP_MS'] ?? 2200);

const provider = defaultProvider();

/**
 * A transcript, not a request cache.
 *
 * The per-request cache in `llm.ts` cannot replay an agent's trajectory, and
 * finding that out cost an afternoon. If a single call fails mid-run -- a rate
 * limit, a timeout -- nothing is cached for it, the decision degrades to a
 * wait, and every request after it in that record is different. One miss forks
 * the whole path and the replay quietly becomes a fresh run.
 *
 * So the sequence of decisions per record is written out and replayed
 * directly. That is what makes this arm reproducible by somebody with no key,
 * which is the only way the number in the report means anything to them.
 */
type Traj = Record<string, { kind: string | null; because: string }[]>;
const TRAJ_PATH = 'data/llm-traj.json';
let traj: Traj = {};
if (existsSync(TRAJ_PATH) && process.env['FRESH'] !== '1') {
  try { traj = JSON.parse(readFileSync(TRAJ_PATH, 'utf8')) as Traj; } catch { traj = {}; }
}
const recorded: Traj = {};
const batch = generateBatch({ seed: SEED, count: COUNT });
const subset = batch.records.slice(0, N);

const rs = (p: number) => '₹' + Math.round(p / 100).toLocaleString('en-IN');
const pc = (x: number) => (x * 100).toFixed(1) + '%';

function summarise(rows: RunResult[]) {
  let rec = 0, val = 0, recVal = 0, spend = 0, alien = 0, alienVal = 0, refused = 0, acts = 0;
  for (const r of rows) {
    val += r.amountPaise;
    if (r.recovered) { rec++; recVal += r.amountPaise; }
    spend += costOf(r.entries);
    if (r.alienated) { alien++; alienVal += r.amountPaise; }
    refused += r.entries.filter((e) => e.status === 'refused').length;
    acts += r.entries.filter((e) => e.status === 'executed').length;
  }
  return {
    n: rows.length,
    recovered: rec,
    rateByCount: rec / rows.length,
    rateByValue: recVal / val,
    atRisk: val,
    recoveredValue: recVal,
    spend, alienated: alien, alienatedValue: alienVal, refused, actions: acts,
  };
}

console.log('provider: ' + provider.name);
console.log('records:  ' + N + ' of ' + COUNT + ' (seed ' + SEED + ')');
console.log('');

// The three synchronous policies, on exactly the same records.
const control = subset.map((r) => runRecord(r, 'control', SEED));
const planner = subset.map((r) => runRecord(r, 'planner', SEED));
const greedy = subset.map((r) => runRecord(r, 'greedy', SEED));

// The model.
const llm: RunResult[] = [];
const mix: Record<string, number> = {};
let calls = 0;
const started = subset.length;
let replayed = 0;
for (let i = 0; i < subset.length; i++) {
  const rec = subset[i]!;
  const id = rec.observable.id;
  const prior = traj[id];
  const seq: { kind: string | null; because: string }[] = [];
  let step = 0;

  const out = await runRecordAsync(rec, 'planner', SEED, 'treatment', async (s) => {
    calls++;
    let c;
    if (prior && step < prior.length) {
      const p = prior[step]!;
      c = { kind: p.kind as never, because: p.because, audit: {} };
      replayed++;
    } else {
      c = await decide(s, provider);
      // Only sleep when the call actually went out. A cache hit touched no
      // remote quota and throttling it turns a free replay into a long one.
      if (!provider.name.startsWith('stub') && !provider.lastWasCached) {
        await new Promise((r) => setTimeout(r, GAP_MS));
      }
    }
    step++;
    seq.push({ kind: c.kind, because: c.because });
    const label = c.kind ?? 'wait';
    mix[label] = (mix[label] ?? 0) + 1;
    return c;
  });
  recorded[id] = seq;
  llm.push({ ...out, policy: 'planner' });
  if ((i + 1) % 5 === 0 || i === subset.length - 1) {
    process.stdout.write('\r  ' + (i + 1) + '/' + started + ' records, ' + calls + ' decisions');
  }
}
console.log('\n');

const rows = [
  { policy: 'control', s: summarise(control) },
  { policy: 'planner', s: summarise(planner) },
  { policy: 'greedy', s: summarise(greedy) },
  { policy: 'llm_agent', s: summarise(llm) },
];

const controlRate = summarise(control).rateByValue;
console.log('  policy       recovered   by value      spent   walked   refused   net caused');
for (const { policy, s } of rows) {
  const net = s.recoveredValue - controlRate * s.atRisk - s.spend - s.alienatedValue;
  console.log(
    '  ' + policy.padEnd(12) +
    pc(s.rateByCount).padStart(9) +
    pc(s.rateByValue).padStart(11) +
    rs(s.spend).padStart(11) +
    String(s.alienated).padStart(9) +
    String(s.refused).padStart(10) +
    (net >= 0 ? rs(net) : '−' + rs(-net)).padStart(13),
  );
}

mkdirSync('data', { recursive: true });
writeFileSync(
  'data/llm-arm.json',
  JSON.stringify({
    seed: SEED, records: N, provider: provider.name, decisions: calls,
    mix: Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([action, n]) => ({ action, n })),
    rows: rows.map(({ policy, s }) => ({
      policy,
      ...s,
      netCaused: s.recoveredValue - controlRate * s.atRisk - s.spend - s.alienatedValue,
    })),
  }, null, 2) + '\n',
);

// The transcript. Written second and deliberately not conditional on anything,
// because the previous version claimed in its output that it had written this
// file while never doing so — a log line is not evidence that work happened.
writeFileSync(TRAJ_PATH, JSON.stringify(recorded, null, 2) + '\n');

console.log('');
console.log('  what it chose, across ' + calls + ' decisions');
for (const [k, v] of Object.entries(mix).sort((a, b) => b[1] - a[1])) {
  console.log('    ' + k.padEnd(28) + String(v).padStart(5) + '  ' + ((v / calls) * 100).toFixed(1) + '%');
}
console.log('');
console.log('  ' + calls + ' decisions total, ' + replayed + ' replayed from the transcript');
console.log('  written to data/llm-arm.json and data/llm-traj.json');
console.log('');
if (provider.name.startsWith('stub')) {
  console.log('  No key was set, so the "llm_agent" row is the offline stub and');
  console.log('  compares nothing. Set GROQ_API_KEY to score a real model.');
}
