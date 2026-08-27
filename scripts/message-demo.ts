/**
 * What the model writes, what the editor says about it, and what actually
 * gets sent.
 *
 * Note what this script does *not* do: feed back into the batch. The measured
 * lift in `npm run batch` is produced with templates, and the reason is worth
 * being blunt about.
 *
 * The simulated customer does not read. Whether they respond is drawn from the
 * cause of their failure, not from the wording of the message. So this project
 * *cannot* measure whether a better-written message recovers more money, and
 * any number it produced claiming to would be an artefact of a probability I
 * chose. The model earns its place here on two things that can be checked --
 * that its drafts survive the editor, and that it reads replies better than a
 * keyword matcher -- and on nothing else.
 */

import { compose, check, template, type Brief } from '../lib/message.js';
import { defaultProvider } from '../lib/llm.js';

const provider = defaultProvider();

const BRIEFS: Brief[] = [
  { kind: 'request_new_mandate', amountPaise: 49900, language: 'en' },
  { kind: 'request_new_mandate', amountPaise: 49900, language: 'hinglish' },
  { kind: 'request_instrument_update', amountPaise: 199900, language: 'en' },
  { kind: 'request_instrument_update', amountPaise: 199900, language: 'hinglish' },
  { kind: 'send_payment_link', amountPaise: 9900, language: 'hinglish' },
  { kind: 'remind', amountPaise: 2999900, language: 'en' },
];

console.log('drafting messages  (provider: ' + provider.name + ')');
console.log('');

let used = 0;
for (const b of BRIEFS) {
  const out = await compose(b, provider);
  console.log(b.kind + '  ' + b.language + '  ' + (b.amountPaise / 100).toFixed(0));
  console.log('  template  ' + template(b));
  console.log('  sent      [' + out.source + '] ' + out.text);
  if (out.rejectedFor.length) {
    console.log('  rejected  ' + out.rejectedFor.join('; '));
  }
  console.log('');
  if (out.source === 'model') used++;
}

console.log(used + ' of ' + BRIEFS.length + ' drafts survived the editor.');
console.log('');

console.log('what the editor refuses, on drafts written to fail');
const b: Brief = { kind: 'send_payment_link', amountPaise: 49900, language: 'en' };
const BAD = [
  'Your ₹499 payment failed. Pay within 3 days to avoid legal action: {{LINK}}',
  'URGENT: ₹499 overdue. Your credit score may be affected. {{LINK}}',
  'You owe ₹1,299 on order 88213. {{LINK}}',
  'Please pay ₹499.',
  'Pay ₹499 here {{LINK}} or here {{LINK}}',
];
for (const draft of BAD) {
  console.log('  "' + draft + '"');
  for (const problem of check(draft, b)) console.log('     x ' + problem);
}
