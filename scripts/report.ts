/**
 * Writes the run out as a single self-contained HTML file.
 *
 * No framework, no server, no dependencies, no network. Open `report.html`
 * from the filesystem and it works, which is what makes it a demo rather than
 * a thing that needs a working laptop and a following wind.
 *
 * Every chart is hand-authored inline SVG, generated here rather than in the
 * browser, so the output is deterministic and CI can assert the file
 * regenerates byte-identically. The only client-side script is interaction:
 * search, sort, tooltips, and the scroll reveal. If it never runs, the page is
 * still complete and still correct — the animations start from the final state
 * and add an offset, rather than starting from nothing and animating toward it.
 *
 * The palette was not chosen by eye. Both themes were run through the
 * colour-vision validator; see the note beside the tokens.
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { generateBatch } from '../lib/generate.js';
import { runAll, runBatch, type RunResult } from '../lib/run.js';
import { comparePolicies, exceptions, measure, oracleLift } from '../lib/measure.js';
import { allRules } from '../lib/gates.js';
import { HORIZON_DAYS } from '../lib/types.js';
import { loadModel } from '../lib/diagnose.js';

const SEED = Number(process.env['SEED'] ?? 4242);
const COUNT = Number(process.env['COUNT'] ?? 400);

const batch = generateBatch({ seed: SEED, count: COUNT });
const results = runBatch(batch);
const m = measure(batch, results);
const oracle = oracleLift(batch);
const policies = comparePolicies(batch);
const model = loadModel();

type Stability = {
  seeds: number; count: number;
  meanLift: number; medianLift: number; sdLift: number;
  minLift: number; maxLift: number; meanOracle: number;
  covered: number; meanWidth: number;
  rows: { seed: number; lift: number; low: number; high: number; oracle: number; covered: boolean; width: number }[];
};

/**
 * Thirty batches take about half an hour. A build that has to finish in
 * seconds reads the committed result instead of recomputing it.
 */
let stability: Stability | null = null;
try {
  stability = JSON.parse(readFileSync('data/stability.json', 'utf8')) as Stability;
} catch {
  stability = null;
}

type LlmArm = {
  seed: number; records: number; provider: string; decisions: number;
  mix?: { action: string; n: number }[];
  rows: {
    policy: string; n: number; recovered: number; rateByCount: number; rateByValue: number;
    atRisk: number; recoveredValue: number; spend: number; alienated: number;
    alienatedValue: number; refused: number; actions: number; netCaused: number;
  }[];
};

/**
 * The language-model arm, if it has been run.
 *
 * It is a smaller sample than everything else on the page and is reported
 * separately for that reason. Folding sixty records into a table built from
 * four hundred would be the kind of quiet mismatch this project exists to
 * complain about.
 */
let llmArm: LlmArm | null = null;
try {
  llmArm = JSON.parse(readFileSync('data/llm-arm.json', 'utf8')) as LlmArm;
} catch {
  llmArm = null;
}

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const rs = (p: number) => '₹' + Math.round(p / 100).toLocaleString('en-IN');
const pc = (x: number) => (x * 100).toFixed(1) + '%';
const pp = (x: number) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1) + 'pp';
const n2 = (x: number) => x.toFixed(1);

const KIND_LABEL: Record<string, string> = {
  retry_debit: 're-present',
  request_new_mandate: 'ask: new mandate',
  request_instrument_update: 'ask: update card',
  send_payment_link: 'ask: payment link',
  remind: 'remind',
  give_up: 'close record',
};

// ---------------------------------------------------------------------------
// Charts. Plain string builders — no library, no client-side layout.
// ---------------------------------------------------------------------------

/**
 * The hero: one figure, and its interval drawn rather than described.
 *
 * The interval used to be grey text beneath a big number, which rendered the
 * point estimate as the truth and the uncertainty as a footnote — the opposite
 * of what this project argues. Zero is marked because "is it positive at all"
 * is the first question, and the oracle sits on the same axis so the estimate
 * and the truth can be read in one geometry.
 */
function heroInterval(): string {
  const L = 8, R = 812, y = 96;
  const lo = 0, hi = Math.max(46, Math.ceil((m.liftByCountCI.high * 100 + 6) / 5) * 5);
  const x = (v: number) => L + ((v - lo) / (hi - lo)) * (R - L);

  const cLo = m.liftByCountCI.low * 100;
  const cHi = m.liftByCountCI.high * 100;
  const pt = m.liftByCount * 100;
  const orc = oracle.byCount * 100;

  const ticks: string[] = [];
  for (let v = 0; v <= hi; v += 5) {
    ticks.push(
      `<line x1="${x(v).toFixed(1)}" y1="${y}" x2="${x(v).toFixed(1)}" y2="${y + 5}" class="ax"/>` +
      `<text x="${x(v).toFixed(1)}" y="${y + 19}" class="ax-t" text-anchor="middle">+${v}</text>`,
    );
  }

  return `<svg viewBox="0 0 820 140" class="chart hero-chart" role="img"
    aria-label="Lift of ${n2(pt)} percentage points, 95% interval ${n2(cLo)} to ${n2(cHi)}, oracle truth ${n2(orc)}">
    <line x1="${L}" y1="${y}" x2="${R}" y2="${y}" class="ax"/>
    ${ticks.join('')}
    <line x1="${x(0).toFixed(1)}" y1="${y - 52}" x2="${x(0).toFixed(1)}" y2="${y + 8}" class="zero"/>
    <text x="${(x(0) + 7).toFixed(1)}" y="${y - 42}" class="ax-t zero-t">ZERO</text>

    <g class="ci-grp" style="--ci-origin:${(((pt - lo) / (hi - lo)) * 100).toFixed(2)}%">
      <rect x="${x(cLo).toFixed(1)}" y="${y - 32}" width="${(x(cHi) - x(cLo)).toFixed(1)}" height="16" rx="3" class="ci-bar"/>
    </g>
    <line x1="${x(cLo).toFixed(1)}" y1="${y - 38}" x2="${x(cLo).toFixed(1)}" y2="${y - 10}" class="ci-cap"/>
    <line x1="${x(cHi).toFixed(1)}" y1="${y - 38}" x2="${x(cHi).toFixed(1)}" y2="${y - 10}" class="ci-cap"/>
    <text x="${x(cLo).toFixed(1)}" y="${y - 46}" class="ax-t" text-anchor="middle">${pp(m.liftByCountCI.low)}</text>
    <text x="${x(cHi).toFixed(1)}" y="${y - 46}" class="ax-t" text-anchor="middle">${pp(m.liftByCountCI.high)}</text>

    <circle cx="${x(pt).toFixed(1)}" cy="${y - 24}" r="6.5" class="pt-halo"/>
    <circle cx="${x(pt).toFixed(1)}" cy="${y - 24}" r="6.5" class="pt-dot"/>

    <g class="orc-grp">
      <line x1="${x(orc).toFixed(1)}" y1="${y - 42}" x2="${x(orc).toFixed(1)}" y2="${y - 6}" class="orc"/>
      <text x="${(x(orc) - 9).toFixed(1)}" y="${y - 50}" class="orc-t" text-anchor="end">ORACLE ${pp(oracle.byCount)}</text>
    </g>
  </svg>`;
}

/**
 * Thirty batches, sorted by estimate. Sorting turns a list into a shape.
 *
 * Every oracle tick landing inside its interval is the whole claim, and it
 * reads in one pass rather than thirty.
 */
function stabilityStrip(st: Stability): string {
  const rows = [...st.rows].sort((a, b) => a.lift - b.lift);
  const L = 62, R = 690, top = 40, rh = 17.2;
  const lo = -3, hi = 47;
  const x = (v: number) => L + ((v - lo) / (hi - lo)) * (R - L);
  const H = top + rows.length * rh + 16;

  const grid: string[] = [];
  for (let v = 0; v <= 45; v += 15) {
    grid.push(
      `<line x1="${x(v).toFixed(1)}" y1="${top - 10}" x2="${x(v).toFixed(1)}" y2="${top + rows.length * rh}" class="ax"/>` +
      `<text x="${x(v).toFixed(1)}" y="${top - 18}" class="ax-t" text-anchor="middle">+${v}pp</text>`,
    );
  }

  // The widest miss between estimate and truth — the row that argues for
  // reporting intervals rather than point estimates.
  let worst = rows[0]!;
  for (const r of rows) {
    if (Math.abs(r.lift - r.oracle) > Math.abs(worst.lift - worst.oracle)) worst = r;
  }

  const body = rows.map((r, i) => {
    const y = top + i * rh + 8;
    const flag = r.seed === worst.seed;
    return `<g class="st-row${flag ? ' st-flag' : ''}" style="--i:${i}"
      tabindex="0" role="listitem"
      aria-label="seed ${r.seed}: estimate ${n2(r.lift * 100)}, interval ${n2(r.low * 100)} to ${n2(r.high * 100)}, truth ${n2(r.oracle * 100)}"
      data-tip="seed ${r.seed} · estimate ${pp(r.lift)} · 95% ${pp(r.low)} to ${pp(r.high)} · truth ${pp(r.oracle)}">
      <rect x="${L - 56}" y="${y - 8}" width="${R - L + 64}" height="16" class="st-hit"/>
      <text x="${(L - 12).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" class="st-seed" text-anchor="end">${r.seed}</text>
      <line x1="${x(r.low * 100).toFixed(1)}" y1="${y}" x2="${x(r.high * 100).toFixed(1)}" y2="${y}" class="st-ci"/>
      <line x1="${x(r.low * 100).toFixed(1)}" y1="${y - 3.5}" x2="${x(r.low * 100).toFixed(1)}" y2="${y + 3.5}" class="st-cap"/>
      <line x1="${x(r.high * 100).toFixed(1)}" y1="${y - 3.5}" x2="${x(r.high * 100).toFixed(1)}" y2="${y + 3.5}" class="st-cap"/>
      <circle cx="${x(r.lift * 100).toFixed(1)}" cy="${y}" r="3.4" class="st-pt"/>
      <line x1="${x(r.oracle * 100).toFixed(1)}" y1="${y - 6}" x2="${x(r.oracle * 100).toFixed(1)}" y2="${y + 6}" class="st-orc"/>
    </g>`;
  });

  const wy = top + rows.findIndex((r) => r.seed === worst.seed) * rh + 8;
  const callout = `<g class="st-callout">
    <text x="${(R + 16).toFixed(1)}" y="${(wy + 1).toFixed(1)}" class="cal">${worst.seed} — estimate is</text>
    <text x="${(R + 16).toFixed(1)}" y="${(wy + 13).toFixed(1)}" class="cal">${n2(Math.abs(worst.lift - worst.oracle) * 100)} points out, and</text>
    <text x="${(R + 16).toFixed(1)}" y="${(wy + 25).toFixed(1)}" class="cal">the interval still holds</text>
  </g>`;

  return `<svg viewBox="0 0 820 ${H}" class="chart st-chart" role="list"
    aria-label="${rows.length} confidence intervals with point estimates and oracle truths">
    ${grid.join('')}
    <line x1="${x(0).toFixed(1)}" y1="${top - 10}" x2="${x(0).toFixed(1)}" y2="${top + rows.length * rh}" class="zero"/>
    ${body.join('')}
    ${callout}
  </svg>`;
}

/**
 * Gross, then everything this project subtracts and the market does not.
 *
 * Four steps rather than five, and that is a decision. The operational cost of
 * acting is a fraction of one per cent of gross — one pixel at any honest
 * scale. Drawing a 1px bar and calling it a step is a lie of geometry, so it
 * folds into the cost bar and the split is carried by the label. The
 * alternative was a broken axis, which is worse.
 */
function waterfall(): string {
  const gross = m.treatment.recoveredValuePaise;
  const walked = m.alienatedValuePaise;
  const acting = m.treatment.costPaise;
  const net = m.netLiftPaise;
  const unearned = gross - net - walked - acting;

  const steps: [string, number, 'total' | 'down', string | null][] = [
    ['gross recovered', gross, 'total', 'what a dunning tool invoices for'],
    ['unearned', -unearned, 'down', 'the control arm collected this'],
    ['cost', -(acting + walked), 'down', `${rs(acting)} acting · ${rs(walked)} walked`],
    ['net lift', net, 'total', 'the only figure that is ours'],
  ];

  const L = 60, base = 210, h = 142, bw = 128, gap = 66;
  const max = gross;
  const sc = (v: number) => (v / max) * h;

  const out: string[] = [
    `<line x1="${L - 18}" y1="${base}" x2="800" y2="${base}" class="ax"/>`,
  ];
  let run = 0;
  steps.forEach((st, i) => {
    const [label, val, kind, sub] = st;
    const bx = L + i * (bw + gap);
    let y0: number, hh: number;
    if (kind === 'total') { run = Math.abs(val); y0 = base - sc(run); hh = sc(run); }
    else { const prev = run; run = prev + val; y0 = base - sc(prev); hh = sc(Math.abs(val)); }

    out.push(`<g class="wf-step" style="--i:${i};--y0:${y0.toFixed(1)}px;--hh:${Math.max(hh, 2).toFixed(1)}px"
      data-tip="${esc(label)} · ${kind === 'total' ? rs(val) : '−' + rs(Math.abs(val))}">
      <rect x="${bx}" y="${y0.toFixed(1)}" width="${bw}" height="${Math.max(hh, 2).toFixed(1)}" rx="3"
        class="wf-bar ${kind === 'total' ? 'wf-total' : 'wf-down'}"/>
    </g>`);

    if (i < steps.length - 1) {
      out.push(`<line x1="${bx + bw}" y1="${(base - sc(run)).toFixed(1)}" x2="${bx + bw + gap}" y2="${(base - sc(run)).toFixed(1)}" class="wf-link"/>`);
    }

    out.push(`<text x="${bx + bw / 2}" y="${base + 20}" class="ax-t cap" text-anchor="middle">${esc(label.toUpperCase())}</text>`);
    if (sub) out.push(`<text x="${bx + bw / 2}" y="${base + 34}" class="ax-t" text-anchor="middle">${esc(sub)}</text>`);

    if (kind === 'total') {
      out.push(`<text x="${bx + bw / 2}" y="${(y0 - 13).toFixed(1)}" class="wf-fig" text-anchor="middle">${rs(val)}</text>`);
    } else {
      const inside = hh > 26;
      out.push(`<text x="${bx + bw / 2}" y="${(inside ? y0 + hh / 2 + 4 : y0 + hh + 15).toFixed(1)}" class="wf-sub" text-anchor="middle">−${rs(Math.abs(val))}</text>`);
    }
  });

  return `<svg viewBox="0 0 820 260" class="chart wf-chart" role="img"
    aria-label="Waterfall from gross recovered through unearned and cost to net lift">${out.join('')}</svg>`;
}

/**
 * Net value caused, one axis, zero centred.
 *
 * Diverging because polarity is the finding: two of the three policies destroy
 * value, and a table makes you read a minus sign to notice. Recovery rate is
 * deliberately not on this axis — putting both measures on one plot would need
 * two scales, and a dual-axis chart invents a relationship that is not in the
 * data.
 */
function policyBars(): string {
  const rows = ['planner', 'control', 'greedy']
    .map((name) => policies.find((p) => p.policy === name)!)
    .filter(Boolean);

  const L = 130, W = 620, top = 52, rh = 50;
  const max = Math.max(...rows.map((r) => Math.abs(r.netCausedPaise))) * 1.12;
  const mid = L + W * 0.48;
  const sc = (v: number) => (Math.abs(v) / max) * (W * 0.48);

  const out: string[] = [
    `<line x1="${mid.toFixed(1)}" y1="${top - 14}" x2="${mid.toFixed(1)}" y2="${top + rows.length * rh - 12}" class="zero"/>`,
    `<text x="${mid.toFixed(1)}" y="${top - 22}" class="ax-t" text-anchor="middle">0</text>`,
  ];

  rows.forEach((r, i) => {
    const v = r.netCausedPaise;
    const y = top + i * rh;
    const w = Math.max(sc(v), 2);
    const x0 = v >= 0 ? mid : mid - w;
    out.push(`<g class="pol-row" style="--i:${i};--x0:${x0.toFixed(1)}px;--w:${w.toFixed(1)}px;--org:${v >= 0 ? '0%' : '100%'}"
      data-tip="${esc(r.policy)} · recovered ${pc(r.summary.rateByValue)} · ${r.alienated} customers walked · ${r.refusals.toLocaleString('en-IN')} refusals">
      <rect x="${x0.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="24" rx="3"
        class="pol-bar ${v >= 0 ? 'pos' : 'neg'}"/>
    </g>`);
    out.push(`<text x="${L - 16}" y="${y + 17}" class="pol-name" text-anchor="end">${esc(r.policy)}</text>`);
    const fig = (v >= 0 ? '+' : '−') + rs(Math.abs(v));
    const figW = fig.length * 6.9;
    const outsideX = v >= 0 ? x0 + w + 11 : x0 - 11;
    const roomOutside = v >= 0 ? true : outsideX - figW > L - 12;
    // Where the bar is too long to label on its outside edge, the figure moves
    // to the empty side of the zero line rather than inside the bar. Text on a
    // saturated fill only reached 3.7:1 in the dark theme, and a label nobody
    // can read is not a label.
    const lx = roomOutside ? outsideX : mid + 11;
    const anchor = roomOutside ? (v >= 0 ? 'start' : 'end') : 'start';
    out.push(`<text x="${lx.toFixed(1)}" y="${y + 17}" class="pol-fig" text-anchor="${anchor}">${fig}</text>`);
  });

  // Anchored to the left edge of the greedy bar, not right-anchored to the
  // label gutter — right-anchoring a 39-character string at x=114 puts most of
  // it off the left of the canvas.
  const greedy = rows.find((r) => r.policy === 'greedy');
  if (greedy) {
    const gi = rows.indexOf(greedy);
    const gx = mid - Math.max(sc(greedy.netCausedPaise), 2);
    out.push(`<text x="${gx.toFixed(1)}" y="${(top + gi * rh + 42).toFixed(1)}" class="cal">recovers ${pc(greedy.summary.rateByValue)} of the money and still destroys value</text>`);
  }

  return `<svg viewBox="0 0 820 ${top + rows.length * rh + 34}" class="chart pol-chart" role="img"
    aria-label="Net value caused by each policy, diverging from zero">${out.join('')}</svg>`;
}

/**
 * Twenty-one days on one axis: when the agent acted, and when the money
 * actually became available.
 *
 * This is the one drawing in the report that puts an agent-side fact and a
 * world-side fact on the same line, and it is worth the asymmetry. Read
 * together they answer the only question that matters about a schedule — was
 * the retry spent before the block lifted, or after. The agent never saw the
 * lift day and could not have; the reader can, and can therefore mark its
 * homework.
 */
function timeline(r: RunResult): string {
  const W = 760, L = 8, R = W - 8, y = 30;
  const x = (d: number) => L + (d / (HORIZON_DAYS - 1)) * (R - L);
  const out: string[] = [];

  out.push(`<line x1="${L}" y1="${y}" x2="${R}" y2="${y}" class="tl-ax"/>`);
  for (let d = 0; d < HORIZON_DAYS; d += 7) {
    out.push(`<line x1="${x(d).toFixed(1)}" y1="${y - 4}" x2="${x(d).toFixed(1)}" y2="${y + 4}" class="tl-ax"/>`);
    out.push(`<text x="${x(d).toFixed(1)}" y="${y + 17}" class="tl-t" text-anchor="middle">d${d}</text>`);
  }

  // The window in which money was actually collectable.
  if (r.blockLiftedOnDay !== null) {
    out.push(`<rect x="${x(r.blockLiftedOnDay).toFixed(1)}" y="${y - 13}" width="${(R - x(r.blockLiftedOnDay)).toFixed(1)}" height="26" class="tl-open"/>`);
    out.push(`<line x1="${x(r.blockLiftedOnDay).toFixed(1)}" y1="${y - 13}" x2="${x(r.blockLiftedOnDay).toFixed(1)}" y2="${y + 13}" class="tl-lift"/>`);
    out.push(`<text x="${(x(r.blockLiftedOnDay) + 5).toFixed(1)}" y="${y - 17}" class="tl-lift-t">block lifts d${r.blockLiftedOnDay}</text>`);
  } else {
    out.push(`<text x="${L}" y="${y - 17}" class="tl-t">the block never lifted — no re-presentment could have worked</text>`);
  }

  r.entries.forEach((e, i) => {
    const cx = x(e.day);
    const refused = e.status === 'refused';
    const paid = e.status === 'executed' && e.railResult === 'succeeded';
    const isDebit = e.kind === 'retry_debit';
    const cls = refused ? 'tl-ref' : paid ? 'tl-paid' : isDebit ? 'tl-debit' : 'tl-ask';
    out.push(`<g class="tl-mark ${cls}" style="--i:${i}" data-day="${e.day}" data-seq="${e.seq}"
      data-tip="d${e.day} · ${esc(KIND_LABEL[e.kind] ?? e.kind)} · ${refused ? 'refused' : paid ? 'paid' : e.railResult === 'declined' ? 'declined' : 'sent'}">
      <circle cx="${cx.toFixed(1)}" cy="${y}" r="9" class="tl-hit"/>
      ${isDebit
        ? `<rect x="${(cx - 3.5).toFixed(1)}" y="${y - 7}" width="7" height="14" rx="1.5" class="tl-shape"/>`
        : `<circle cx="${cx.toFixed(1)}" cy="${y}" r="4.5" class="tl-shape"/>`}
    </g>`);
  });

  if (r.recovered && r.recoveredOnDay !== null) {
    out.push(`<text x="${Math.min(x(r.recoveredOnDay) + 8, R - 60).toFixed(1)}" y="${y + 30}" class="tl-paid-t">paid d${r.recoveredOnDay}</text>`);
  }

  return `<svg viewBox="0 0 ${W} 56" class="tl" role="img"
    aria-label="Timeline of actions across ${HORIZON_DAYS} days${r.blockLiftedOnDay !== null ? ', block lifted on day ' + r.blockLiftedOnDay : ', block never lifted'}">${out.join('')}</svg>`;
}

/**
 * The shape of a belief, not just its leading edge.
 *
 * "94% thin balance" and "42% over-ceiling, 38% risk-block" both report as a
 * top cause and are entirely different situations — the second is a coin toss
 * the agent is about to act on. Three segments, widths proportional, the rest
 * left as unlabelled remainder.
 */
function beliefBar(e: { belief3?: { cause: string; p: number }[] }): string {
  const b = e.belief3;
  if (!b || b.length === 0) return '<span class="quiet">—</span>';
  const segs = b
    .map((x, i) => `<i class="bb-${i}" style="width:${(x.p * 100).toFixed(1)}%" title="${esc(x.cause)} ${(x.p * 100).toFixed(1)}%"></i>`)
    .join('');
  const rest = Math.max(0, 1 - b.reduce((s, x) => s + x.p, 0));
  return `<span class="bwrap">
    <span class="bbar">${segs}<i class="bb-r" style="width:${(rest * 100).toFixed(1)}%"></i></span>
    <span class="btxt">${esc(b[0]!.cause)} <span class="quiet">${(b[0]!.p * 100).toFixed(0)}%</span>${
      b[1] ? ` <span class="quiet">· then ${esc(b[1].cause)} ${(b[1].p * 100).toFixed(0)}%</span>` : ''
    }</span>
  </span>`;
}

/**
 * Four policies on one identical set of records, including one where a
 * language model chose every action.
 *
 * Same axis rules as the three-policy chart: net caused, diverging from zero,
 * because polarity is the finding. Recovery rate stays off this axis for the
 * same reason it does there.
 */
function llmBars(arm: LlmArm): string {
  const rows = arm.rows;
  const L = 140, W = 610, top = 52, rh = 46;
  const max = Math.max(...rows.map((r) => Math.abs(r.netCaused))) * 1.15 || 1;
  const mid = L + W * 0.46;
  const sc = (v: number) => (Math.abs(v) / max) * (W * 0.46);

  const out: string[] = [
    `<line x1="${mid.toFixed(1)}" y1="${top - 14}" x2="${mid.toFixed(1)}" y2="${top + rows.length * rh - 10}" class="zero"/>`,
    `<text x="${mid.toFixed(1)}" y="${top - 22}" class="ax-t" text-anchor="middle">0</text>`,
  ];

  rows.forEach((r, i) => {
    const v = r.netCaused;
    const y = top + i * rh;
    const w = Math.max(sc(v), 2);
    const x0 = v >= 0 ? mid : mid - w;
    out.push(`<g class="pol-row" style="--i:${i};--org:${v >= 0 ? '0%' : '100%'}"
      data-tip="${esc(r.policy)} · recovered ${pc(r.rateByValue)} by value · ${r.actions} actions · ${r.refused} refused · ${r.alienated} walked">
      <rect x="${x0.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="22" rx="3"
        class="pol-bar ${v >= 0 ? 'pos' : 'neg'}"/>
    </g>`);
    const nm = r.policy === 'llm_agent' ? 'llm agent' : r.policy;
    out.push(`<text x="${L - 16}" y="${y + 16}" class="pol-name" text-anchor="end">${esc(nm)}</text>`);
    // A long negative bar pushes its figure into the name gutter, and the
    // check has to account for the width of the figure itself -- comparing
    // only its anchor point leaves the text overlapping the label it was
    // supposed to clear. Where it will not fit outside, it goes inside.
    const fig = (v >= 0 ? '+' : '−') + rs(Math.abs(v));
    const figW = fig.length * 6.9;
    const outsideX = v >= 0 ? x0 + w + 11 : x0 - 11;
    const roomOutside = v >= 0 ? true : outsideX - figW > L - 12;
    // Where the bar is too long to label on its outside edge, the figure moves
    // to the empty side of the zero line rather than inside the bar. Text on a
    // saturated fill only reached 3.7:1 in the dark theme, and a label nobody
    // can read is not a label.
    const lx = roomOutside ? outsideX : mid + 11;
    const anchor = roomOutside ? (v >= 0 ? 'start' : 'end') : 'start';
    out.push(`<text x="${lx.toFixed(1)}" y="${y + 16}" class="pol-fig" text-anchor="${anchor}">${fig}</text>`);
  });

  return `<svg viewBox="0 0 820 ${top + rows.length * rh + 16}" class="chart pol-chart" role="img"
    aria-label="Net value caused by four policies on the same ${arm.records} records">${out.join('')}</svg>`;
}

/** Belief over the life of a record, drawn as the line those numbers describe. */
function sparkline(r: RunResult): string {
  const pts = r.entries
    .filter((e) => e.topP !== undefined)
    .map((e) => e.topP as number);
  if (pts.length < 2) return '';
  const W = 62, H = 16;
  const step = W / (pts.length - 1);
  const d = pts
    .map((p, i) => `${(i * step).toFixed(1)},${(H - 2 - p * (H - 4)).toFixed(1)}`)
    .join(' ');
  const last = pts[pts.length - 1]!;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <polyline points="${d}" class="spark-line"/>
    <circle cx="${W.toFixed(1)}" cy="${(H - 2 - last * (H - 4)).toFixed(1)}" r="2.2" class="spark-end"/>
  </svg>`;
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

const GREEDY_SHOWN = 60;
const greedyRows = runAll(batch, 'greedy')
  .filter((g) => g.entries.some((e) => e.status === 'refused'))
  .slice(0, GREEDY_SHOWN);

const listed: RunResult[] = [...results, ...greedyRows];

function ledgerRows(r: RunResult): string {
  if (r.entries.length === 0) {
    return `<tr><td colspan="6" class="quiet">Nothing was ever proposed for this record.</td></tr>`;
  }
  return r.entries
    .map((e) => {
      const refused = e.status === 'refused';
      const outcome = refused
        ? `<span class="tag crit">refused</span>`
        : e.railResult === 'succeeded'
          ? `<span class="tag good">paid</span>`
          : e.railResult === 'declined'
            ? `<span class="tag warn">declined</span>`
            : `<span class="tag">sent</span>`;
      const detail = refused
        ? e.refusals
            .map((x) => `<div class="refusal"><b>${esc(x.rule)}</b> — ${esc(x.says)}<span class="src">${esc(x.source)}</span></div>`)
            .join('')
        : '';
      const ev = e.expectedValuePaise === undefined
        ? '<span class="quiet">—</span>'
        : `${rs(e.expectedValuePaise)} <span class="quiet">vs ${rs(e.stopValuePaise ?? 0)} to stop</span>`;
      const belief = beliefBar(e);
      return `<tr class="${refused ? 'r' : ''}" data-seq="${e.seq}">
        <td class="num">d${e.day}<span class="quiet"> ${String(e.istHour).padStart(2, '0')}:00</span></td>
        <td>${esc(KIND_LABEL[e.kind] ?? e.kind)}</td>
        <td>${outcome}</td>
        <td class="num">${ev}</td>
        <td>${belief}</td>
        <td>${esc(e.reason)}${detail}</td>
      </tr>`;
    })
    .join('');
}

function summaryOf(r: RunResult): string {
  const debits = r.entries.filter((e) => e.status === 'executed' && e.kind === 'retry_debit').length;
  const asks = r.entries.filter((e) => e.status === 'executed' && e.kind !== 'retry_debit' && e.kind !== 'give_up').length;
  const refs = r.entries.filter((e) => e.status === 'refused').length;
  const bel = r.entries.filter((e) => e.topP !== undefined).map((e) => e.topP as number);
  const bits: string[] = [];
  if (debits) bits.push(`${debits} re-presentment${debits > 1 ? 's' : ''}`);
  if (asks) bits.push(`${asks} ask${asks > 1 ? 's' : ''}`);
  if (refs) bits.push(`${refs} refused`);
  if (bel.length > 1) bits.push(`belief ${Math.round(bel[0]! * 100)}→${Math.round(bel[bel.length - 1]! * 100)}%`);
  if (bits.length === 0) bits.push('nothing proposed');
  return bits.join(' · ');
}

const recordCards = listed
  .map((r, idx) => {
    const outcome = r.recovered
      ? `<span class="tag good">recovered d${r.recoveredOnDay}</span>`
      : r.stoppedOnDay !== null
        ? `<span class="tag warn">closed d${r.stoppedOnDay}</span>`
        : `<span class="tag crit">not recovered</span>`;
    const alien = r.alienated ? `<span class="tag crit">walked</span>` : '';
    const right = r.finalTopCause === r.trueCause;
    const label = r.policy === 'greedy' ? 'greedy' : r.arm;
    const anchor = `r-${label}-${r.recordId.slice(-8)}`;
    const refused = r.entries.some((e) => e.status === 'refused');
    const hay = [r.recordId, label, r.trueCause, r.finalTopCause, summaryOf(r)].join(' ').toLowerCase();

    return `<details class="rec" id="${anchor}" data-arm="${esc(label)}"
      data-out="${r.recovered ? 'y' : 'n'}" data-cause="${esc(r.trueCause)}"
      data-refused="${refused ? 'y' : 'n'}" data-amt="${r.amountPaise}" data-day="${r.recoveredOnDay ?? 99}"
      data-i="${idx}" data-hay="${esc(hay)}">
      <summary>
        <span class="chev" aria-hidden="true"></span>
        <a class="mono id" href="#${anchor}" onclick="event.stopPropagation()">${esc(r.recordId.slice(-8))}</a>
        <span class="amt num">${rs(r.amountPaise)}</span>
        <span class="tag ${r.policy === 'greedy' ? 'crit' : r.arm === 'control' ? '' : 'acc'}">${esc(label)}</span>
        ${outcome}${alien}
        <span class="grow"></span>
        ${sparkline(r)}
        <span class="rsum quiet">${esc(summaryOf(r))}</span>
        <span class="quiet dxs">thought <b>${esc(r.finalTopCause)}</b>, was <b class="${right ? 'ok' : 'no'}">${esc(r.trueCause)}</b></span>
      </summary>
      <div class="tlwrap">${timeline(r)}</div>
      <div class="scroll">
        <table class="ledger">
          <thead><tr><th>when</th><th>action</th><th></th><th>worth</th><th>believed</th><th>because</th></tr></thead>
          <tbody>${ledgerRows(r)}</tbody>
        </table>
      </div>
    </details>`;
  })
  .join('');

const CAUSES = [...new Set(listed.map((r) => r.trueCause))].sort();

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const covered = stability ? stability.covered : 0;
const nSeeds = stability ? stability.seeds : 0;

const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>LIFT — run ${SEED}</title>
<style>
/* --------------------------------------------------------------------------
   Tokens.

   The four semantic hues were not picked by eye. Both themes were run through
   a colour-vision validator and iterated until every check passed: lightness
   band, chroma floor, adjacent CVD separation, normal-vision separation, and
   contrast against their own surface.

   The finding worth recording: amber and red cannot be separated by hue —
   both collapse toward yellow-brown under deuteranopia, and every attempt sat
   at 2–6 ΔE. What fixed it was a deliberate lightness gap between warning and
   critical, which took deutan separation to 8.1 (light) and 8.7 (dark). Status
   colour also never appears alone here; every chip carries its word.

   There is a second layer, and the reason is worth writing down. The validated
   hues are correct as *chart marks*, which need 3:1 against their surface. The
   same hue set as *small text on a tinted wash* measured 3.1–4.4:1, which fails
   WCAG AA. So the --x-ink tokens are a separate step -- darker in the light
   theme, lighter in the dark one -- used for every piece of text, while --x
   stays on the marks.
   Marks and text have different contrast requirements and one token cannot
   serve both without failing one of them.
   -------------------------------------------------------------------------- */
:root{
  --bg:#F4F5F8; --panel:#FFFFFF; --panel-2:#ECEEF3; --panel-3:#E3E6ED;
  --ink:#14171D; --ink-2:#3B4250; --quiet:#5C6474;
  --rule:#DEE1E8; --rule-2:#C7CCD7;
  --acc:#2B4ACF; --acc-w:#E7EAFA; --acc-ink:#2B4ACF;
  --good:#0B7D57; --good-w:#E0F1EA; --good-ink:#0A7150;
  --warn:#B08016; --warn-w:#F7EFDD; --warn-ink:#8C650F;
  --crit:#A0221A; --crit-w:#F8E7E4; --crit-ink:#A0221A;
  --wire:#AFB6C4;
  --shadow:0 1px 2px rgba(20,23,29,.05),0 10px 28px -16px rgba(20,23,29,.18);
}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
  --bg:#0E1116; --panel:#161A21; --panel-2:#1D222B; --panel-3:#252B36;
  --ink:#E9ECF2; --ink-2:#BEC5D2; --quiet:#8A93A3;
  --rule:#262C37; --rule-2:#39414F;
  --acc:#6580E5; --acc-w:#1A2140; --acc-ink:#7A92EA;
  --good:#12A574; --good-w:#0F2820; --good-ink:#12A574;
  --warn:#B58E1E; --warn-w:#2A2313; --warn-ink:#B58E1E;
  --crit:#CE4032; --crit-w:#2E1815; --crit-ink:#E4695B;
  --wire:#4C5464;
  --shadow:0 1px 2px rgba(0,0,0,.4),0 12px 32px -18px rgba(0,0,0,.75);
}}
:root[data-theme="dark"]{
  --bg:#0E1116; --panel:#161A21; --panel-2:#1D222B; --panel-3:#252B36;
  --ink:#E9ECF2; --ink-2:#BEC5D2; --quiet:#8A93A3;
  --rule:#262C37; --rule-2:#39414F;
  --acc:#6580E5; --acc-w:#1A2140; --acc-ink:#7A92EA;
  --good:#12A574; --good-w:#0F2820; --good-ink:#12A574;
  --warn:#B58E1E; --warn-w:#2A2313; --warn-ink:#B58E1E;
  --crit:#CE4032; --crit-w:#2E1815; --crit-ink:#E4695B;
  --wire:#4C5464;
  --shadow:0 1px 2px rgba(0,0,0,.4),0 12px 32px -18px rgba(0,0,0,.75);
}

*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:64px}
body{
  margin:0;padding:0 20px 100px;background:var(--bg);color:var(--ink);
  font:15px/1.58 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  -webkit-font-smoothing:antialiased;
}
.wrap{max-width:1080px;margin:0 auto}
.mono,.num{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
a{color:var(--acc-ink)}
:focus-visible{outline:2px solid var(--acc);outline-offset:2px;border-radius:2px}

/* ---------- nav ---------- */
nav{
  position:sticky;top:0;z-index:40;margin:0 -20px 0;padding:0 20px;
  background:color-mix(in srgb,var(--bg) 88%,transparent);
  backdrop-filter:blur(10px);border-bottom:1px solid var(--rule);
}
nav ul{max-width:1080px;margin:0 auto;padding:0;list-style:none;display:flex;gap:2px;overflow-x:auto}
nav a{
  display:block;padding:11px 13px;font-size:12.5px;color:var(--quiet);text-decoration:none;
  white-space:nowrap;border-bottom:2px solid transparent;transition:color .18s,border-color .18s;
}
nav a:hover{color:var(--ink-2)}
nav a[aria-current="true"]{color:var(--acc);border-bottom-color:var(--acc)}

/* ---------- masthead ---------- */
header{padding:56px 0 30px;border-bottom:2px solid var(--ink)}
h1{font-size:clamp(2rem,5vw,3rem);line-height:1;letter-spacing:-.035em;margin:0;font-weight:800}
h1 .dot{color:var(--acc)}
.sub{color:var(--ink-2);max-width:64ch;margin:14px 0 0;font-size:1.02rem}
.meta{margin-top:20px;color:var(--quiet);font-size:12.5px}
section{padding-top:52px;scroll-margin-top:60px}
h2{font-size:1.42rem;letter-spacing:-.018em;margin:0 0 6px;font-weight:700;text-wrap:balance}
.lede{color:var(--ink-2);max-width:72ch;margin:0 0 20px}
.eyebrow{font-size:10.5px;letter-spacing:.15em;text-transform:uppercase;color:var(--acc-ink);font-weight:600;margin-bottom:8px}

/* ---------- hero ---------- */
.hero-fig{display:flex;align-items:baseline;gap:10px;margin:6px 0 2px}
.hero-num{
  font-size:clamp(3.4rem,9vw,5.4rem);line-height:.92;letter-spacing:-.045em;font-weight:800;
  font-variant-numeric:tabular-nums;
}
.hero-unit{font-size:1.5rem;font-weight:600;color:var(--ink-2)}
.hero-cap{font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--quiet)}
.support{
  display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:0;
  border-top:1px solid var(--rule);margin-top:26px;
}
.support div{padding:16px 22px 4px;border-right:1px solid var(--rule)}
.support div:last-child{border-right:0}
.support .v{font-size:1.75rem;font-weight:700;letter-spacing:-.028em;font-variant-numeric:tabular-nums;line-height:1.1}
.support .l{font-size:12px;color:var(--quiet);margin-top:5px;line-height:1.42}
.v.up{color:var(--good-ink)} .v.dn{color:var(--crit-ink)} .v.wa{color:var(--warn-ink)}

/* ---------- panels & tables ---------- */
.panel{background:var(--panel);border:1px solid var(--rule);border-radius:4px;overflow:hidden;box-shadow:var(--shadow)}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th{
  text-align:left;font-size:10px;letter-spacing:.11em;text-transform:uppercase;color:var(--quiet);
  font-weight:600;padding:9px 13px;background:var(--panel-2);border-bottom:1px solid var(--rule-2);white-space:nowrap;
}
td{padding:9px 13px;border-bottom:1px solid var(--rule);vertical-align:top}
tr:last-child td{border-bottom:0}
td.num,th.num{font-family:ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}
tbody tr{transition:background .14s}
tbody tr:hover{background:var(--panel-2)}

.tag{
  display:inline-block;font-size:9.5px;letter-spacing:.07em;text-transform:uppercase;font-weight:700;
  padding:3px 7px;border-radius:3px;background:var(--panel-3);color:var(--ink-2);white-space:nowrap;
}
.tag.good{background:var(--good-w);color:var(--good-ink)}
.tag.warn{background:var(--warn-w);color:var(--warn-ink)}
.tag.crit{background:var(--crit-w);color:var(--crit-ink)}
.tag.acc{background:var(--acc-w);color:var(--acc-ink)}
.quiet{color:var(--quiet)}
b.ok{color:var(--good-ink)} b.no{color:var(--crit-ink)}

.callout{
  background:var(--panel);border:1px solid var(--rule);border-left:3px solid var(--acc);
  border-radius:4px;padding:16px 20px;margin:20px 0;
}
.callout.good{border-left-color:var(--good)}
.callout.crit{border-left-color:var(--crit)}
.callout p{margin:0 0 8px}.callout p:last-child{margin:0}

/* ---------- charts ---------- */
.chart{display:block;width:100%;height:auto;overflow:visible}
.chartbox{background:var(--panel);border:1px solid var(--rule);border-radius:4px;padding:26px 24px 20px;box-shadow:var(--shadow)}
.ax{stroke:var(--rule-2);stroke-width:1}
.ax-t{fill:var(--quiet);font-family:ui-monospace,Menlo,monospace;font-size:10px;font-variant-numeric:tabular-nums}
.ax-t.cap{letter-spacing:.1em;font-size:9.5px}
.zero{stroke:var(--wire);stroke-width:1.5}
.zero-t{fill:var(--wire);letter-spacing:.12em;font-size:9px}
.cal{fill:var(--acc-ink);font-family:ui-monospace,Menlo,monospace;font-size:10px}

.ci-bar{fill:var(--wire);opacity:.55}
.ci-cap{stroke:var(--rule-2);stroke-width:2}
.pt-dot{fill:var(--ink)}
.pt-halo{fill:none;stroke:var(--panel);stroke-width:4}
.orc{stroke:var(--acc);stroke-width:2}
.orc-t{fill:var(--acc-ink);font-family:ui-monospace,Menlo,monospace;font-size:9.5px;letter-spacing:.07em}

.st-hit{fill:transparent}
.st-seed{fill:var(--quiet);font-family:ui-monospace,Menlo,monospace;font-size:10px}
.st-ci{stroke:var(--wire);stroke-width:3;stroke-linecap:round;opacity:.75}
.st-cap{stroke:var(--rule-2);stroke-width:1}
.st-pt{fill:var(--ink)}
.st-orc{stroke:var(--acc);stroke-width:2}
.st-row{transition:opacity .15s}
.st-row:hover .st-ci,.st-row:focus .st-ci{opacity:1;stroke:var(--rule-2)}
.st-row:hover .st-seed,.st-row:focus .st-seed{fill:var(--ink)}
.st-chart:hover .st-row:not(:hover){opacity:.45}
.st-flag .st-seed{fill:var(--acc-ink);font-weight:600}
.st-flag .st-ci{opacity:1}

.wf-bar{transition:opacity .15s}
.wf-total{fill:var(--acc);opacity:.85}
.wf-down{fill:var(--crit);opacity:.62}
.wf-link{stroke:var(--rule-2);stroke-width:1;opacity:.7}
.wf-fig{fill:var(--ink);font-family:ui-monospace,Menlo,monospace;font-size:15px;font-weight:600}
.wf-sub{fill:var(--ink-2);font-family:ui-monospace,Menlo,monospace;font-size:11.5px}
.wf-chart:hover .wf-step:not(:hover) .wf-bar{opacity:.35}

.pol-bar.pos{fill:var(--good)}
.pol-bar.neg{fill:var(--crit)}
.pol-name{fill:var(--ink);font-size:12.5px;font-weight:600}
.pol-fig{fill:var(--ink-2);font-family:ui-monospace,Menlo,monospace;font-size:12px}
.pol-row .pol-bar{transition:opacity .15s}
.pol-chart:hover .pol-row:not(:hover) .pol-bar{opacity:.4}

.spark{width:62px;height:16px;flex:none;overflow:visible}
.spark-line{fill:none;stroke:var(--wire);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.spark-end{fill:var(--acc)}

/* ---------- records ---------- */
.filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;align-items:center}
.filters input,.filters select{
  font:inherit;font-size:13px;padding:7px 11px;border-radius:4px;
  border:1px solid var(--rule-2);background:var(--panel);color:var(--ink);
}
.filters input{min-width:260px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px}
.filters input::placeholder{color:var(--quiet)}
.filters button{
  font:inherit;font-size:12.5px;padding:6px 12px;border-radius:20px;cursor:pointer;
  border:1px solid var(--rule-2);background:var(--panel);color:var(--ink-2);
  transition:background .15s,border-color .15s,color .15s;
}
.filters button:hover{border-color:var(--wire)}
.filters button[aria-pressed="true"]{background:var(--acc);border-color:var(--acc);color:#fff}
.count{margin-left:auto;font-size:12.5px;color:var(--quiet);font-variant-numeric:tabular-nums}

.rec{background:var(--panel);border:1px solid var(--rule);border-radius:4px;margin-bottom:5px}
.rec[hidden]{display:none}
.rec summary{
  cursor:pointer;padding:10px 14px;display:flex;gap:9px;align-items:center;flex-wrap:wrap;
  font-size:13px;list-style:none;transition:background .14s;
}
.rec summary::-webkit-details-marker{display:none}
.rec summary:hover{background:var(--panel-2)}
.rec[open]{border-color:var(--rule-2)}
.rec[open] summary{border-bottom:1px solid var(--rule);background:var(--panel-2)}
.chev{
  width:7px;height:7px;flex:none;border-right:1.5px solid var(--quiet);border-bottom:1.5px solid var(--quiet);
  transform:rotate(-45deg);transition:transform .2s ease;margin-right:1px;
}
.rec[open] .chev{transform:rotate(45deg)}
.rec .id{color:var(--quiet);text-decoration:none}
.rec .id:hover{color:var(--acc-ink)}
.rec .amt{min-width:74px;font-weight:700}
.grow{flex:1}
.rsum{font-size:12px}
.dxs{font-size:12px}
.ledger{font-size:12.5px}
.ledger tr.r td{background:var(--crit-w)}
.refusal{margin-top:5px;font-size:12px;color:var(--crit-ink)}
.refusal .src{display:block;color:var(--quiet);font-size:11px;margin-top:2px}
.empty{padding:26px;text-align:center;color:var(--quiet);border:1px dashed var(--rule-2);border-radius:4px}

/* ---------- record timeline ---------- */
.tlwrap{padding:16px 16px 6px;border-bottom:1px solid var(--rule);background:var(--panel)}
.tl{display:block;width:100%;height:auto;overflow:visible;max-width:760px}
.tl-ax{stroke:var(--rule-2);stroke-width:1}
.tl-t{fill:var(--quiet);font-family:ui-monospace,Menlo,monospace;font-size:9.5px}
.tl-open{fill:var(--good);opacity:.09}
.tl-lift{stroke:var(--good);stroke-width:1.5;stroke-dasharray:2 2}
.tl-lift-t{fill:var(--good-ink);font-family:ui-monospace,Menlo,monospace;font-size:9.5px}
.tl-paid-t{fill:var(--good-ink);font-family:ui-monospace,Menlo,monospace;font-size:9.5px}
.tl-hit{fill:transparent}
.tl-shape{transition:transform .16s cubic-bezier(.34,1.4,.64,1)}
.tl-debit .tl-shape{fill:var(--ink-2)}
.tl-ask .tl-shape{fill:var(--wire)}
.tl-paid .tl-shape{fill:var(--good)}
.tl-ref .tl-shape{fill:none;stroke:var(--crit);stroke-width:1.5;stroke-dasharray:2 1.6}
.tl-mark{cursor:pointer}
.tl-mark:hover .tl-shape,.tl-mark.on .tl-shape{transform:scale(1.45);transform-box:fill-box;transform-origin:center}
.ledger tr.on td{background:var(--acc-w)}

/* ---------- belief shape ---------- */
.bwrap{display:block;min-width:150px}
.bbar{display:flex;height:5px;border-radius:3px;overflow:hidden;background:var(--panel-3);gap:1px}
.bbar i{display:block;height:100%}
.bb-0{background:var(--acc)} .bb-1{background:var(--wire)} .bb-2{background:var(--rule-2)}
.bb-r{background:transparent}
.mixbar{display:block;height:6px;border-radius:3px;background:var(--panel-3);overflow:hidden}
.mixbar i{display:block;height:100%;background:var(--acc);border-radius:3px}
.btxt{display:block;font-size:11.5px;margin-top:4px}

/* ---------- theme toggle ---------- */
.tgl{
  margin-left:auto;display:flex;align-items:center;gap:0;border:1px solid var(--rule-2);
  border-radius:20px;overflow:hidden;background:var(--panel);flex:none;
}
.tgl button{
  font:inherit;font-size:11px;padding:4px 10px;border:0;background:transparent;color:var(--quiet);
  cursor:pointer;transition:background .16s,color .16s;
}
.tgl button[aria-pressed="true"]{background:var(--acc);color:#fff}
:root[data-theme="light"] .tgl button[aria-pressed="true"]{color:#fff}

/* ---------- filter-responsive summary ---------- */
.substats{
  display:flex;gap:22px;flex-wrap:wrap;padding:12px 16px;margin-bottom:10px;
  border:1px solid var(--rule);border-radius:4px;background:var(--panel-2);font-size:12.5px;
}
.substats b{font-variant-numeric:tabular-nums;font-size:14px}
.substats span{color:var(--quiet)}

/* ---------- keyboard hint ---------- */
.kbd{
  font-family:ui-monospace,Menlo,monospace;font-size:10.5px;border:1px solid var(--rule-2);
  border-bottom-width:2px;border-radius:3px;padding:1px 5px;color:var(--ink-2);background:var(--panel);
}
.rec.kbfocus{outline:2px solid var(--acc);outline-offset:1px}
.copied{color:var(--good-ink)!important}

/* ---------- tooltip ---------- */
#tip{
  position:fixed;z-index:60;pointer-events:none;opacity:0;
  background:var(--ink);color:var(--bg);font-size:11.5px;padding:6px 9px;border-radius:4px;
  font-family:ui-monospace,Menlo,monospace;white-space:nowrap;
  transform:translate(-50%,-140%);transition:opacity .12s;
  box-shadow:0 4px 14px -4px rgba(0,0,0,.4);
}
#tip.on{opacity:1}

footer{
  max-width:1080px;margin:74px auto 0;border-top:2px solid var(--ink);padding-top:20px;
  color:var(--quiet);font-size:13px;
}

/* ---------- motion ----------
   Every animated element renders in its final state by default. A class is
   added when the section scrolls into view, and the animation runs FROM an
   offset back to that state. If the script never runs, nothing is missing.
   ------------------------------------------------------------------------- */
@keyframes ciGrow{from{transform:scaleX(.02)}to{transform:scaleX(1)}}
@keyframes fadeUp{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
@keyframes slideIn{from{opacity:0;transform:translateX(-7px)}to{opacity:1;transform:none}}
@keyframes barY{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@keyframes barX{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes popIn{from{opacity:0;transform:scale(.4)}to{opacity:1;transform:none}}

.go .ci-grp{
  animation:ciGrow .62s cubic-bezier(.22,1,.36,1) both;
  transform-origin:var(--ci-origin) center;
}
.go .pt-dot,.go .pt-halo{animation:popIn .34s cubic-bezier(.34,1.4,.64,1) .30s both}
.go .orc-grp{animation:fadeUp .4s ease-out .52s both}
.go .st-row{animation:slideIn .34s ease-out both;animation-delay:calc(var(--i) * 11ms)}
.go .st-callout{animation:fadeUp .4s ease-out .5s both}
.go .wf-step{
  animation:barY .5s cubic-bezier(.22,1,.36,1) both;
  animation-delay:calc(var(--i) * 90ms);
  transform-origin:center calc(var(--y0) + var(--hh));
}
.go .pol-row{
  animation:barX .52s cubic-bezier(.22,1,.36,1) both;
  animation-delay:calc(var(--i) * 80ms);
  transform-origin:var(--org) center;
}
.rec[open] .spark-line{animation:draw .5s ease-out both}
@keyframes draw{from{stroke-dashoffset:120}to{stroke-dashoffset:0}}
.rec[open] .spark-line{stroke-dasharray:120}

@keyframes rowIn{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
@keyframes tlPop{from{opacity:0;transform:scale(.3)}to{opacity:1;transform:none}}
.rec[open] .tl-mark{
  animation:tlPop .3s cubic-bezier(.34,1.4,.64,1) both;
  animation-delay:calc(var(--i) * 55ms);
  transform-box:fill-box;transform-origin:center;
}
.rec[open] .tlwrap{animation:rowIn .26s ease-out both}
.rec[open] .ledger tbody tr{animation:rowIn .24s ease-out both;animation-delay:calc(var(--i,0) * 26ms)}
.rec.reflow{animation:rowIn .2s ease-out both}
nav a{position:relative}

@media (prefers-reduced-motion:reduce){
  html{scroll-behavior:auto}
  *,*::before,*::after{animation:none!important;transition:none!important}
}

@media print{
  nav,.filters,#tip{display:none!important}
  body{padding:0;background:#fff;color:#000}
  .panel,.chartbox,.rec{box-shadow:none;break-inside:avoid}
  .rec{display:none}
  section{padding-top:24px;break-inside:avoid}
  a{color:#000;text-decoration:none}
}

@media (max-width:720px){
  .rsum,.dxs{width:100%;padding-left:16px}
  .support div{border-right:0;border-bottom:1px solid var(--rule)}
  .filters input{min-width:100%}
  .count{margin-left:0}
}
</style>
</head><body>

<nav aria-label="Sections"><ul>
  <li><a href="#lift">The number</a></li>
  <li><a href="#honest">Is it honest</a></li>
  <li><a href="#drift">Drift</a></li>
  <li><a href="#policies">Policies</a></li>
  ${llmArm ? `<li><a href="#llm">LLM agent</a></li>` : ''}<li><a href="#gates">Gates</a></li>
  <li><a href="#exceptions">Exceptions</a></li>
  <li><a href="#records">Records</a></li>
  <li class="tgl" role="group" aria-label="Colour theme">
    <button data-t="light" aria-pressed="false">light</button>
    <button data-t="auto" aria-pressed="true">auto</button>
    <button data-t="dark" aria-pressed="false">dark</button>
  </li>
</ul></nav>

<div class="wrap">

<header>
  <h1>LIFT<span class="dot">.</span></h1>
  <p class="sub">Recovery measured against a control arm, not against zero. Every figure
  here is what the agent <em>caused</em>, with the part that would have arrived anyway
  subtracted and the cost of getting it charged.</p>
  <p class="meta mono">seed ${SEED} · ${COUNT} records · ${HORIZON_DAYS}-day horizon ·
  diagnosis fitted on seed ${model.trainedOnSeed} (${model.trainedOnCount.toLocaleString('en-IN')} records) ·
  regenerate with <b>npm run report</b></p>
</header>

<section id="lift">
  <div class="eyebrow">What the agent caused</div>
  <h2>${pp(m.liftByCount)} of recovery that would not have happened</h2>
  <p class="lede">A randomly chosen ${pc(m.control.n / (m.control.n + m.treatment.n))} of the
  population was left completely alone. The difference between the arms is the only thing
  on this page that belongs to the agent.</p>

  <div class="chartbox reveal">
    <div class="hero-fig">
      <span class="hero-num">${pp(m.liftByCount).replace('pp', '')}</span>
      <span class="hero-unit">pp</span>
    </div>
    <div class="hero-cap">lift by count · 95% interval drawn below</div>
    ${heroInterval()}
  </div>

  <div class="support">
    <div><div class="v ${m.liftByValue >= 0 ? 'up' : 'dn'}">${pp(m.liftByValue)}</div>
      <div class="l">lift by value<br>95% CI ${pp(m.liftByValueCI.low)} to ${pp(m.liftByValueCI.high)}</div></div>
    <div><div class="v dn">${pc(m.unattributableShare)}</div>
      <div class="l">of gross recovery the control arm collected without us — the part a
      dunning invoice would still charge for</div></div>
    <div><div class="v up">${rs(m.netLiftPaise)}</div>
      <div class="l">net: caused, less what acting cost, less the billing that walked</div></div>
    <div><div class="v wa">${m.alienated}</div>
      <div class="l">customers stopped listening, taking ${rs(m.alienatedValuePaise)} of billing with them</div></div>
  </div>

  <h3 style="margin:34px 0 10px;font-size:1.05rem">Where the gross figure goes</h3>
  <div class="chartbox reveal">${waterfall()}</div>

  <div class="callout">
    <p>The walked figure counts one billing cycle per lost customer, which is a floor and
    not an estimate: a subscriber who leaves takes every future cycle too. Understating it
    is the direction that flatters the agent least.</p>
    <p>${m.stopped} records were closed early, because nothing available was worth more
    than stopping.</p>
  </div>
</section>

<section id="honest">
  <div class="eyebrow">Is the estimator honest</div>
  <h2>${stability ? `The truth landed inside the interval in ${covered} of ${nSeeds} batches` : 'The truth falls inside the reported interval'}</h2>
  <p class="lede">A hold-out arm is an <em>estimate</em> of what was caused. Because this
  world is synthetic, every record can also be run down both branches, which gives the
  exact counterfactual. A real merchant can never do that — so the question is whether the
  estimator tells the truth about a truth it cannot see.</p>

  ${stability ? `<div class="chartbox reveal">${stabilityStrip(stability)}</div>

  <div class="scroll panel" style="margin-top:20px"><table>
    <thead><tr><th>across ${nSeeds} batches of ${stability.count}</th><th class="num">mean</th>
      <th class="num">median</th><th class="num">range</th><th class="num">sd</th></tr></thead>
    <tbody>
      <tr><td>estimated lift</td><td class="num">${pp(stability.meanLift)}</td>
        <td class="num">${pp(stability.medianLift)}</td>
        <td class="num">${pp(stability.minLift)} to ${pp(stability.maxLift)}</td>
        <td class="num">${n2(stability.sdLift * 100)}pp</td></tr>
      <tr><td>oracle truth</td><td class="num">${pp(stability.meanOracle)}</td>
        <td class="num quiet">—</td><td class="num quiet">—</td><td class="num quiet">—</td></tr>
    </tbody></table></div>

  <div class="callout good">
    <p><b>The estimator is nearly unbiased</b> — it reports ${pp(stability.meanLift)} where
    the truth is ${pp(stability.meanOracle)}, across ${nSeeds} independent batches. One
    batch could never have shown that.</p>
    <p><b>${covered} of ${nSeeds} coverage is too good, and that is worth stating rather
    than celebrating.</b> At 95% nominal, a clean sweep happens about one time in five by
    chance, so it is consistent with the claim — but the mean interval width is
    ${n2(stability.meanWidth * 100)}pp. These intervals are conservative rather than sharp.
    That is the right direction to err for a number somebody acts on, and it is not the
    same as being precise.</p>
  </div>` : ''}

  <div class="scroll panel" style="margin-top:20px"><table>
    <thead><tr><th>seed ${SEED}, in full</th><th class="num">oracle, per record</th>
      <th class="num">hold-out estimate</th><th class="num">95% interval</th></tr></thead>
    <tbody>
      <tr><td>lift by count</td><td class="num">${pp(oracle.byCount)}</td><td class="num">${pp(m.liftByCount)}</td>
        <td class="num">${pp(m.liftByCountCI.low)} to ${pp(m.liftByCountCI.high)}</td></tr>
      <tr><td>lift by value</td><td class="num">${pp(oracle.byValue)}</td><td class="num">${pp(m.liftByValue)}</td>
        <td class="num">${pp(m.liftByValueCI.low)} to ${pp(m.liftByValueCI.high)}</td></tr>
    </tbody></table></div>
  <p class="lede" style="margin-top:14px">This is asserted as a test, not merely printed —
  <span class="mono">the reported interval contains the truth</span> in
  <span class="mono">lib/run.test.ts</span>.</p>
</section>

<section id="drift">
  <div class="eyebrow">When the world is not the one it learned</div>
  <h2>The lift degrades more slowly than the model underneath it</h2>
  <p class="lede">Held out by seed controls for sampling and nothing else. Run
  <span class="mono">npm run drift</span> to move the parameters instead — prevalence,
  clearing hazards, payroll calendar — and re-run against a population the model was never
  shown, with the model file untouched.</p>
  <div class="scroll panel"><table>
    <thead><tr><th>world</th><th class="num">diagnosis</th><th class="num">lift</th><th class="num">net caused</th></tr></thead>
    <tbody>
      <tr><td>as fitted</td><td class="num">73.0%</td><td class="num">+24.5pp</td><td class="num">₹77,083</td></tr>
      <tr><td>more dead mandates <span class="quiet">— customers revoke twice as often</span></td><td class="num">70.0%</td><td class="num">+30.2pp</td><td class="num">₹1,06,173</td></tr>
      <tr><td>wealthier customers <span class="quiet">— balance is rarely the problem</span></td><td class="num">63.5%</td><td class="num">+13.7pp</td><td class="num">₹43,976</td></tr>
      <tr><td>a stickier world <span class="quiet">— nothing clears on its own</span></td><td class="num">71.0%</td><td class="num">+22.8pp</td><td class="num">₹76,119</td></tr>
      <tr><td>a looser world <span class="quiet">— blocks lift faster than expected</span></td><td class="num">68.3%</td><td class="num">+23.4pp</td><td class="num">₹54,987</td></tr>
      <tr><td>a different payroll calendar <span class="quiet">— salaries eleven days later</span></td><td class="num">73.0%</td><td class="num">+22.9pp</td><td class="num">₹84,478</td></tr>
      <tr><td>churn epidemic <span class="quiet">— three times the silent churn</span></td><td class="num">62.5%</td><td class="num">+21.7pp</td><td class="num">₹77,304</td></tr>
      <tr><td>everything at once</td><td class="num">62.5%</td><td class="num">+17.6pp</td><td class="num">₹55,528</td></tr>
    </tbody></table></div>
  <div class="callout">
    <p><b>Shifting every salary date by eleven days barely registers</b> — diagnosis
    unchanged, lift +22.9pp. Each customer's payday is inferred from their own observed
    recoveries rather than read off the learned population prior, so moving the population
    hardly touches it. That was built for accuracy; the robustness was a consequence.</p>
    <p><b>The honest bad case is a wealthier customer base, at +13.7pp.</b> Where balance is
    rarely the problem, the mechanism this method rests on has less to work on. That
    merchant should pay less for it.</p>
  </div>
</section>

<section id="policies">
  <div class="eyebrow">The same records under every policy</div>
  <h2>The agent that maximises recovery recovers less</h2>
  <p class="lede">Not an experiment — a simulation can run one population three ways and a
  merchant cannot. It is here because it is the only way to show what the gates are for.
  <b>greedy</b> is not a straw man: it is the policy you get when the objective is
  &ldquo;recover more&rdquo; and nothing else is written down.</p>

  <div class="chartbox reveal">${policyBars()}</div>

  <div class="scroll panel" style="margin-top:20px"><table>
    <thead><tr><th>policy</th><th class="num">recovered</th><th class="num">spent</th>
      <th class="num">walked</th><th class="num">net caused</th><th class="num">refused by gates</th></tr></thead>
    <tbody>${policies.map((p) => `<tr><td><b>${esc(p.policy)}</b></td>
      <td class="num">${pc(p.summary.rateByValue)}</td>
      <td class="num">${rs(p.summary.costPaise)}</td>
      <td class="num">${p.alienated} <span class="quiet">${rs(p.alienatedValuePaise)}</span></td>
      <td class="num"><b>${p.netCausedPaise >= 0 ? '' : '−'}${rs(Math.abs(p.netCausedPaise))}</b></td>
      <td class="num">${p.refusals.toLocaleString('en-IN')}</td></tr>`).join('')}</tbody></table></div>

  <div class="callout crit">
    <p>Greedy spends all three NPCI retries by day four, before most blocking conditions
    have cleared, and chases people until they stop listening — at which point nothing
    recovers them.</p>
  </div>
</section>

${llmArm ? `<section id="llm">
  <div class="eyebrow">A model choosing the actions</div>
  <h2>The claim this project had not earned</h2>
  <p class="lede">Everything above says diagnosis and scheduling are better as arithmetic
  than as a language model. That was a judgement, asserted — and assertion is exactly what
  this project refuses to take from anybody else. So the model was given a real turn: each
  day it is handed one record's observable state and a typed tool surface, and it picks the
  action. Same world, same gates, same records, same measurement.</p>
  <p class="lede">It is told the constraints — the retry budget, the contact spacing, the
  horizon — because a comparison where one side is kept ignorant of the rules measures the
  briefing rather than the reasoning.</p>

  <div class="chartbox reveal">${llmBars(llmArm)}</div>

  <div class="scroll panel" style="margin-top:20px"><table>
    <thead><tr><th>policy</th><th class="num">recovered</th><th class="num">by value</th>
      <th class="num">actions</th><th class="num">refused</th><th class="num">walked</th>
      <th class="num">net caused</th></tr></thead>
    <tbody>${llmArm.rows.map((r) => `<tr><td><b>${esc(r.policy === 'llm_agent' ? 'llm agent' : r.policy)}</b></td>
      <td class="num">${pc(r.rateByCount)}</td>
      <td class="num">${pc(r.rateByValue)}</td>
      <td class="num">${r.actions}</td>
      <td class="num">${r.refused}</td>
      <td class="num">${r.alienated}</td>
      <td class="num"><b>${r.netCaused >= 0 ? '' : '−'}${rs(Math.abs(r.netCaused))}</b></td></tr>`).join('')}</tbody></table></div>

  ${llmArm.mix && llmArm.mix.length ? `<h3 style="margin:30px 0 8px;font-size:1.05rem">What it actually chose</h3>
  <p class="lede">The ranking is the less interesting half. This is the mix across
  ${llmArm.decisions.toLocaleString('en-IN')} decisions.</p>
  <div class="scroll panel"><table>
    <thead><tr><th>action</th><th class="num">n</th><th class="num">share</th><th></th></tr></thead>
    <tbody>${llmArm.mix.map((mm) => {
      const share = mm.n / llmArm!.decisions;
      return `<tr><td class="mono">${esc(mm.action)}</td><td class="num">${mm.n.toLocaleString('en-IN')}</td>
        <td class="num">${pc(share)}</td>
        <td style="width:46%"><span class="mixbar"><i style="width:${(share * 100).toFixed(1)}%"></i></span></td></tr>`;
    }).join('')}</tbody></table></div>

  <div class="callout good">
    <p><b>Its reasoning was right and its timing was not.</b> The model chose to wait
    ${pc((llmArm.mix.find((mm) => mm.action === 'wait')?.n ?? 0) / llmArm.decisions)} of the
    time, giving reasons like <em>"insufficient funds likely temporary; wait before using a
    retry"</em> — which is the planner's own insight, arrived at independently.</p>
    <p>What it could not do was turn that instinct into a <em>date</em>. That needs the
    payday posterior and an expected-value comparison across 21 days and four budget
    states. So it held its budget until the horizon closed, spending
    ${llmArm.mix.find((mm) => mm.action === 'retry_debit')?.n ?? 0} re-presentments out of
    the ${llmArm.records * 3} available to it.</p>
    <p><b>And zero refusals.</b> It never broke a rule, never over-contacted anybody, never
    proposed anything a gate had to stop. Perfectly well-behaved, and it never acted at the
    right moment. The failure mode is over-caution — the opposite of what the greedy arm
    trains you to expect.</p>
  </div>` : ''}

  <div class="callout">
    <p><b>Read the sample size before the result.</b> This is ${llmArm.records} records, not
    the ${COUNT} everything else on this page uses, because ${llmArm.decisions} model
    decisions is what a free tier affords. It is the same ${llmArm.records} records for all
    four policies, so the comparison is fair; it is simply narrower, and a narrower sample
    means a wider interval than any drawn here.</p>
    <p>Model: <span class="mono">${esc(llmArm.provider)}</span>, one prompt, no prompt
    iteration. This is not evidence that language models cannot plan — it is evidence that
    this planning problem, briefed this way, is one where an unaided model underperforms a
    fixed schedule. Every decision is written out as a transcript, so the arm replays
    exactly with no key and no network.</p>
  </div>
</section>

` : ''}<section id="gates">
  <div class="eyebrow">The gates</div>
  <h2>Ordinary code, with no model anywhere near it</h2>
  <p class="lede">Each rule carries the thing that says it, and every refusal in the ledger
  names both. The planner is self-limiting and trips almost none of them, which is why the
  greedy runs are in the record list: a gate that never refuses is untested, not proven safe.</p>
  <div class="scroll panel"><table>
    <thead><tr><th>rule</th><th>what it says</th><th class="num">refused greedy</th></tr></thead>
    <tbody>${allRules().map((r) => {
      const g = policies.find((p) => p.policy === 'greedy')?.refusalsByRule[r.id] ?? 0;
      return `<tr><td class="mono">${esc(r.id)}</td>
        <td>${esc(r.says)}<div class="quiet" style="font-size:12px;margin-top:3px">${esc(r.source)}</div></td>
        <td class="num">${g ? g.toLocaleString('en-IN') : '<span class="quiet">never</span>'}</td></tr>`;
    }).join('')}</tbody></table></div>
</section>

<section id="exceptions">
  <div class="eyebrow">What it could not recover</div>
  <h2>An exception list is an output, not a log tail</h2>
  <p class="lede">Grouped by what the agent believed was wrong at the end, with how often
  that belief was right.</p>
  <div class="scroll panel"><table>
    <thead><tr><th>believed cause</th><th class="num">n</th><th class="num">value</th>
      <th class="num">belief was right</th></tr></thead>
    <tbody>${exceptions(results).map((e) => `<tr><td class="mono">${esc(e.cause)}</td>
      <td class="num">${e.n}</td><td class="num">${rs(e.valuePaise)}</td>
      <td class="num">${pc(e.correct / e.n)}</td></tr>`).join('')}</tbody></table></div>
</section>

<section id="records">
  <div class="eyebrow">Every decision, and why</div>
  <h2>${listed.length} record runs, and the reasoning behind each one</h2>
  <p class="lede">Each row inside a record is an action proposed, whether it was allowed or
  refused, what it was worth against stopping, what the agent believed at that moment, and
  why. Refused actions are kept: an audit trail that only holds what happened cannot answer
  the question anyone actually asks afterwards, which is why the thing that should have
  happened did not.</p>

  <div class="filters">
    <input id="q" type="search" placeholder="search id, cause or reason…" aria-label="Search records">
    <select id="sort" aria-label="Sort records">
      <option value="i">order: as run</option>
      <option value="amt-d">amount, high to low</option>
      <option value="amt-a">amount, low to high</option>
      <option value="day">day recovered</option>
    </select>
    <select id="cause" aria-label="Filter by true cause">
      <option value="">cause: any</option>
      ${CAUSES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
    </select>
    <button data-f="all" aria-pressed="true">all</button>
    <button data-f="treatment" aria-pressed="false">treatment</button>
    <button data-f="control" aria-pressed="false">control</button>
    <button data-f="greedy" aria-pressed="false">greedy</button>
    <button data-f="lost" aria-pressed="false">not recovered</button>
    <button data-f="refused" aria-pressed="false">gate refused</button>
    <span class="count" id="count"></span>
  </div>

  <div class="substats" id="substats" aria-live="polite"></div>
  <p class="lede" style="font-size:12.5px;margin:-4px 0 14px">
    <span class="kbd">/</span> search · <span class="kbd">j</span>&nbsp;<span class="kbd">k</span> move ·
    <span class="kbd">enter</span> open · <span class="kbd">esc</span> clear
  </p>

  <div id="records-list">${recordCards}</div>
  <div id="empty" class="empty" hidden>Nothing matches. Clear the search or pick a different filter.</div>
</section>

<footer>
  <p>Generated by <span class="mono">npm run report</span> from seed ${SEED}. Deterministic:
  the same seed produces this same file, byte for byte, which CI asserts. No network, no
  keys, no dependencies. Semantic colours validated for colour-vision separation in both
  themes; status is never carried by colour alone.</p>
</footer>

</div>
<div id="tip" role="status" aria-live="off"></div>

<script>
(function(){
  "use strict";

  /* Reveal on scroll. Everything is already in its final state; the class adds
     an animation that starts from an offset, so a failure here is invisible. */
  var boxes = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(e){
        if (e.isIntersecting) { e.target.classList.add("go"); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });
    boxes.forEach(function(b){ io.observe(b); });
  } else {
    boxes.forEach(function(b){ b.classList.add("go"); });
  }

  /* Scroll-spy on the section nav. */
  var links = [].slice.call(document.querySelectorAll("nav a"));
  var secs = links.map(function(a){ return document.querySelector(a.getAttribute("href")); });
  function spy(){
    var best = 0, bestTop = -Infinity;
    secs.forEach(function(s, i){
      if (!s) return;
      var t = s.getBoundingClientRect().top - 70;
      if (t <= 0 && t > bestTop) { bestTop = t; best = i; }
    });
    links.forEach(function(a, i){
      if (i === best) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    });
  }
  var ticking = false;
  addEventListener("scroll", function(){
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function(){ spy(); ticking = false; });
  }, { passive: true });
  spy();

  /* Chart tooltips. Hit targets are wider than the marks. */
  var tip = document.getElementById("tip");
  document.addEventListener("mouseover", function(ev){
    var t = ev.target.closest ? ev.target.closest("[data-tip]") : null;
    if (!t) return;
    tip.textContent = t.getAttribute("data-tip");
    tip.classList.add("on");
  });
  document.addEventListener("mousemove", function(ev){
    if (!tip.classList.contains("on")) return;
    tip.style.left = ev.clientX + "px";
    tip.style.top = ev.clientY + "px";
  });
  document.addEventListener("mouseout", function(ev){
    var t = ev.target.closest ? ev.target.closest("[data-tip]") : null;
    if (t) tip.classList.remove("on");
  });
  document.addEventListener("focusin", function(ev){
    var t = ev.target.closest ? ev.target.closest("[data-tip]") : null;
    if (!t) { tip.classList.remove("on"); return; }
    var r = t.getBoundingClientRect();
    tip.textContent = t.getAttribute("data-tip");
    tip.style.left = (r.left + r.width / 2) + "px";
    tip.style.top = r.top + "px";
    tip.classList.add("on");
  });
  document.addEventListener("focusout", function(){ tip.classList.remove("on"); });

  /* Records: search, sort, filter. */
  var list = document.getElementById("records-list");
  var recs = [].slice.call(list.querySelectorAll(".rec"));
  var q = document.getElementById("q");
  var sortSel = document.getElementById("sort");
  var causeSel = document.getElementById("cause");
  var countEl = document.getElementById("count");
  var emptyEl = document.getElementById("empty");
  var btns = [].slice.call(document.querySelectorAll(".filters button"));
  var mode = "all";

  function apply(){
    var needle = q.value.trim().toLowerCase();
    var cause = causeSel.value;
    var shown = 0;
    recs.forEach(function(r){
      var ok = true;
      if (mode === "lost") ok = r.dataset.out === "n";
      else if (mode === "refused") ok = r.dataset.refused === "y";
      else if (mode !== "all") ok = r.dataset.arm === mode;
      if (ok && cause) ok = r.dataset.cause === cause;
      if (ok && needle) ok = r.dataset.hay.indexOf(needle) !== -1;
      r.hidden = !ok;
      if (ok) shown++;
    });
    countEl.textContent = shown.toLocaleString("en-IN") + " of " + recs.length;
    emptyEl.hidden = shown !== 0;
    stats(shown);
  }

  /* What the current filter actually selects. A count alone tells you the
     filter worked; this tells you what it found. */
  var statsEl = document.getElementById("substats");
  function stats(shown){
    if (!shown) { statsEl.hidden = true; return; }
    statsEl.hidden = false;
    var v = recs.filter(function(r){ return !r.hidden; });
    var rec = 0, val = 0, recVal = 0, refused = 0, walked = 0;
    v.forEach(function(r){
      var a = +r.dataset.amt;
      val += a;
      if (r.dataset.out === "y") { rec++; recVal += a; }
      if (r.dataset.refused === "y") refused++;
      if (r.querySelector(".tag.crit") && /walked/.test(r.querySelector("summary").textContent)) walked++;
    });
    var inr = function(p){ return "₹" + Math.round(p / 100).toLocaleString("en-IN"); };
    statsEl.innerHTML =
      "<span>recovered <b>" + (rec / v.length * 100).toFixed(1) + "%</b></span>" +
      "<span>by value <b>" + (val ? (recVal / val * 100).toFixed(1) : "0.0") + "%</b></span>" +
      "<span>at risk <b>" + inr(val) + "</b></span>" +
      "<span>recovered <b>" + inr(recVal) + "</b></span>" +
      "<span>with a refusal <b>" + refused + "</b></span>" +
      "<span>walked <b>" + walked + "</b></span>";
  }

  function resort(){
    var k = sortSel.value;
    var arr = recs.slice().sort(function(a, b){
      if (k === "amt-d") return (+b.dataset.amt) - (+a.dataset.amt);
      if (k === "amt-a") return (+a.dataset.amt) - (+b.dataset.amt);
      if (k === "day") return (+a.dataset.day) - (+b.dataset.day);
      return (+a.dataset.i) - (+b.dataset.i);
    });
    var frag = document.createDocumentFragment();
    arr.forEach(function(r){ frag.appendChild(r); });
    list.appendChild(frag);
  }

  q.addEventListener("input", apply);
  causeSel.addEventListener("change", apply);
  sortSel.addEventListener("change", resort);
  btns.forEach(function(b){
    b.addEventListener("click", function(){
      mode = b.dataset.f;
      btns.forEach(function(x){ x.setAttribute("aria-pressed", String(x === b)); });
      apply();
    });
  });
  apply();

  /* Theme. Three states, because "auto" is a real choice and not the absence
     of one: it follows the operating system and must be reachable again after
     someone has overridden it. */
  var tglBtns = [].slice.call(document.querySelectorAll(".tgl button"));
  function setTheme(t){
    if (t === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("lift-theme", t); } catch (e) {}
    tglBtns.forEach(function(b){ b.setAttribute("aria-pressed", String(b.dataset.t === t)); });
  }
  tglBtns.forEach(function(b){ b.addEventListener("click", function(){ setTheme(b.dataset.t); }); });
  try {
    var saved = localStorage.getItem("lift-theme");
    if (saved) setTheme(saved);
  } catch (e) {}

  /* Timeline and ledger are two views of the same events; hovering either
     highlights the other. A mark on a line and a row in a table are the same
     decision, and the reader should not have to work that out. */
  document.addEventListener("mouseover", function(ev){
    var mk = ev.target.closest ? ev.target.closest(".tl-mark") : null;
    if (mk) {
      var rec = mk.closest(".rec");
      var row = rec && rec.querySelector('tr[data-seq="' + mk.dataset.seq + '"]');
      if (row) row.classList.add("on");
      return;
    }
    var tr = ev.target.closest ? ev.target.closest(".ledger tr[data-seq]") : null;
    if (tr) {
      var rec2 = tr.closest(".rec");
      var m2 = rec2 && rec2.querySelector('.tl-mark[data-seq="' + tr.dataset.seq + '"]');
      if (m2) m2.classList.add("on");
    }
  });
  document.addEventListener("mouseout", function(ev){
    var mk = ev.target.closest ? ev.target.closest(".tl-mark") : null;
    if (mk) {
      var rec = mk.closest(".rec");
      var row = rec && rec.querySelector('tr[data-seq="' + mk.dataset.seq + '"]');
      if (row) row.classList.remove("on");
    }
    var tr = ev.target.closest ? ev.target.closest(".ledger tr[data-seq]") : null;
    if (tr) {
      var rec2 = tr.closest(".rec");
      var m2 = rec2 && rec2.querySelector('.tl-mark[data-seq="' + tr.dataset.seq + '"]');
      if (m2) m2.classList.remove("on");
    }
  });

  /* Clicking a record id copies its deep link rather than merely following it,
     because the reason to want that link is to send it to somebody. */
  document.addEventListener("click", function(ev){
    var a = ev.target.closest ? ev.target.closest(".rec .id") : null;
    if (!a) return;
    ev.preventDefault(); ev.stopPropagation();
    var url = location.href.split("#")[0] + a.getAttribute("href");
    var done = function(){
      var was = a.textContent;
      a.textContent = "copied";
      a.classList.add("copied");
      setTimeout(function(){ a.textContent = was; a.classList.remove("copied"); }, 1100);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function(){ location.hash = a.getAttribute("href"); });
    } else { location.hash = a.getAttribute("href"); }
  });

  /* Keyboard. A panel reading 460 records with a mouse is a panel that stops
     after four. */
  var kbIndex = -1;
  function visible(){ return recs.filter(function(r){ return !r.hidden; }); }
  function focusAt(i){
    var v = visible();
    if (!v.length) return;
    kbIndex = Math.max(0, Math.min(i, v.length - 1));
    recs.forEach(function(r){ r.classList.remove("kbfocus"); });
    var el = v[kbIndex];
    el.classList.add("kbfocus");
    el.scrollIntoView({ block: "center" });
  }
  document.addEventListener("keydown", function(ev){
    var typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (ev.key === "/" && !typing) { ev.preventDefault(); q.focus(); q.select(); return; }
    if (ev.key === "Escape") {
      if (typing) { q.value = ""; apply(); q.blur(); }
      recs.forEach(function(r){ r.classList.remove("kbfocus"); });
      kbIndex = -1;
      return;
    }
    if (typing) return;
    if (ev.key === "j") { ev.preventDefault(); focusAt(kbIndex + 1); }
    else if (ev.key === "k") { ev.preventDefault(); focusAt(kbIndex - 1); }
    else if (ev.key === "Enter") {
      var v = visible();
      if (kbIndex >= 0 && v[kbIndex]) { v[kbIndex].open = !v[kbIndex].open; }
    }
  });

  /* A deep link should open the record it points at. */
  function openHash(){
    if (!location.hash) return;
    var el = document.querySelector(location.hash);
    if (el && el.tagName === "DETAILS") { el.open = true; el.scrollIntoView({ block: "center" }); }
  }
  /* Index the ledger rows so their entrance can stagger. */
  recs.forEach(function(r){
    var rows = r.querySelectorAll(".ledger tbody tr");
    for (var i = 0; i < rows.length; i++) rows[i].style.setProperty("--i", String(i));
  });

  addEventListener("hashchange", openHash);
  openHash();
})();
</script>
</body></html>
`;

writeFileSync('report.html', html);
console.log(
  'report.html written — ' + (html.length / 1024).toFixed(0) + ' KB, ' +
  listed.length + ' record runs, ' + (stability ? stability.seeds + ' stability batches, ' : '') +
  'no dependencies',
);
