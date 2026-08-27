/**
 * Keyword matcher against language model, on the same labelled replies.
 *
 * Run with no key and this scores the offline stub, which is itself a keyword
 * matcher, so the two columns come out close and the honest conclusion is that
 * no model was tested. Set GROQ_API_KEY and it scores the real thing, and the
 * answers are written into the committed cache so this becomes reproducible
 * for everyone afterwards, keys or not.
 */

import { defaultProvider } from '../lib/llm.js';
import { baseline, readReply, type Reading } from '../lib/reply.js';
import { REPLIES } from '../lib/replies.fixtures.js';

const provider = defaultProvider();

function correct(got: Reading, want: { kind: string; day?: number }): boolean {
  if (got.kind !== want.kind) return false;
  if (want.kind !== 'promise_to_pay') return true;
  return got.kind === 'promise_to_pay' && got.onDayOfMonth === want.day;
}

let baseRight = 0;
let modelRight = 0;
const disagreements: string[] = [];

for (const f of REPLIES) {
  const b = baseline(f.text);
  const m = await readReply(f.text, provider);
  const bOk = correct(b, f);
  const mOk = correct(m, f);
  if (bOk) baseRight++;
  if (mOk) modelRight++;
  if (bOk !== mOk) {
    disagreements.push(
      (mOk ? '  model' : '  keyword') +
        ' only: "' + f.text + '"\n' +
        '      wanted ' + f.kind + (f.day ? ' (' + f.day + ')' : '') +
        ', keyword said ' + b.kind + ', model said ' + m.kind +
        (f.hard ? '\n      hard because: ' + f.hard : ''),
    );
  }
}

const n = REPLIES.length;
console.log('reading customer replies  (' + n + ' hand-labelled, provider: ' + provider.name + ')');
console.log('');
console.log('  keyword matcher   ' + ((baseRight / n) * 100).toFixed(1) + '%  (' + baseRight + '/' + n + ')');
console.log('  language model    ' + ((modelRight / n) * 100).toFixed(1) + '%  (' + modelRight + '/' + n + ')');
console.log('');

if (provider.name.startsWith('stub')) {
  console.log('  No key was set, so the "model" column is the offline stub, which is');
  console.log('  itself a keyword matcher. This run compares nothing. Set GROQ_API_KEY');
  console.log('  to score a real model; its answers are then cached into the repo.');
  console.log('');
}

if (disagreements.length) {
  console.log('where they differ');
  for (const d of disagreements) console.log(d);
  console.log('');
}

const hard = REPLIES.filter((f) => f.hard);
let hardBase = 0;
let hardModel = 0;
for (const f of hard) {
  if (correct(baseline(f.text), f)) hardBase++;
  if (correct(await readReply(f.text, provider), f)) hardModel++;
}
console.log('on the ' + hard.length + ' marked hard');
console.log('  keyword matcher   ' + ((hardBase / hard.length) * 100).toFixed(1) + '%');
console.log('  language model    ' + ((hardModel / hard.length) * 100).toFixed(1) + '%');
