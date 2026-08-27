/**
 * Writing to a person.
 *
 * This is the first of the two jobs the language model gets, and it is a real
 * one. A recovery message has to be short, has to be in the language the
 * customer actually reads, and has to say the specific thing that went wrong
 * without sounding like a demand. Templates do this badly across two languages
 * and seven causes; a model does it well.
 *
 * What the model does not get is the last word. Everything it writes is put
 * through `check()` below, and a message that fails any clause is discarded in
 * favour of a template. The model is a drafter with an editor who cannot be
 * talked round, which is the only arrangement under which its output is
 * allowed near a customer who is already unhappy about money.
 *
 * The rules are not stylistic. Each one is there because the failure it
 * prevents is one a language model actually commits: inventing a deadline,
 * inventing an amount, or reaching for the register of a debt collector
 * because that is what the training data for "overdue payment" looks like.
 */

import { ask, type Provider } from './llm.js';
import type { ActionKind } from './types.js';

export type Language = 'en' | 'hinglish';

/** Everything the model is told. Deliberately not much, and never a person. */
export type Brief = {
  kind: Extract<
    ActionKind,
    'request_new_mandate' | 'request_instrument_update' | 'send_payment_link' | 'remind'
  >;
  amountPaise: number;
  language: Language;
};

export type Composed = {
  text: string;
  /** Whether the model's draft survived the checks, or a template was used. */
  source: 'model' | 'template';
  /** Every clause the draft broke, kept whether or not it was used. */
  rejectedFor: string[];
};

export const MAX_CHARS = 320;

/**
 * Phrases that must never appear. The Fair Practices Code forbids intimidation
 * and public humiliation in debt collection, and a model asked to write about
 * an overdue payment reaches for exactly this register unprompted, because the
 * internet is full of it.
 */
const BANNED = [
  /legal action/i,
  /\bcourt\b/i,
  /\bpolice\b/i,
  /final notice/i,
  /last warning/i,
  /credit score/i,
  /\bcibil\b/i,
  /will be blocked/i,
  /account will be closed/i,
  /\bimmediately\b/i,
  /\burgent\b/i,
  /\bfailure to\b/i,
  /\bkanooni\b/i,
  /\bcarrvai\b/i,
];

export function rupees(paise: number): string {
  return '₹' + Math.round(paise / 100).toLocaleString('en-IN');
}

const TEMPLATES: Record<Brief['kind'], Record<Language, (a: string) => string>> = {
  request_new_mandate: {
    en: (a) => `Your auto-pay setup for ${a} is no longer active, so we could not collect it. You can set it up again here: {{LINK}}`,
    hinglish: (a) => `Aapka ${a} ka auto-pay ab active nahi hai, isliye payment nahi ho paya. Dobara set karne ke liye: {{LINK}}`,
  },
  request_instrument_update: {
    en: (a) => `The card saved for your ${a} payment is no longer working. You can add another here: {{LINK}}`,
    hinglish: (a) => `Aapke ${a} payment ke liye save kiya gaya card ab kaam nahi kar raha. Naya card yahan add karein: {{LINK}}`,
  },
  send_payment_link: {
    en: (a) => `We could not collect ${a} from your saved method. You can pay it here instead: {{LINK}}`,
    hinglish: (a) => `${a} aapke saved method se nahi kat paya. Aap yahan se pay kar sakte hain: {{LINK}}`,
  },
  remind: {
    en: (a) => `The ${a} payment on your account is still outstanding. You can pay it here whenever suits: {{LINK}}`,
    hinglish: (a) => `Aapke account par ${a} ka payment abhi baaki hai. Jab convenient ho, yahan se kar dein: {{LINK}}`,
  },
};

/**
 * The editor. Returns the clauses a draft breaks; an empty list means it may
 * be sent.
 */
export function check(text: string, brief: Brief): string[] {
  const problems: string[] = [];
  const amount = rupees(brief.amountPaise);

  if (text.trim().length === 0) {
    return ['empty'];
  }
  if (text.length > MAX_CHARS) {
    problems.push(`longer than ${MAX_CHARS} characters`);
  }

  const links = text.match(/\{\{LINK\}\}/g) ?? [];
  if (links.length !== 1) {
    problems.push(`carries ${links.length} link placeholders, not exactly one`);
  }

  if (!text.includes(amount)) {
    problems.push(`does not state the amount as ${amount}`);
  }

  // Every digit in the message has to come from the amount we supplied. This
  // is the clause that catches an invented deadline, an invented order number
  // and an invented balance, all of which a model will produce cheerfully.
  const residue = text.split(amount).join('').replace(/\{\{LINK\}\}/g, '');
  const stray = residue.match(/\d/g);
  if (stray) {
    problems.push(`contains numbers we did not give it: ${stray.join('')}`);
  }

  for (const pattern of BANNED) {
    if (pattern.test(text)) {
      problems.push(`uses the language of a threat: ${pattern.source}`);
    }
  }

  return problems;
}

export function template(brief: Brief): string {
  return TEMPLATES[brief.kind][brief.language](rupees(brief.amountPaise));
}

const SYSTEM = [
  'You write short payment messages for an Indian subscription business.',
  'The customer is not in trouble and has not done anything wrong: a payment did not go through.',
  'Rules you must follow exactly:',
  '- Under 300 characters.',
  '- Include the placeholder {{LINK}} exactly once, where the link goes.',
  '- State the amount exactly as it is given to you, and use no other numbers at all.',
  '- Never invent a deadline, a date, an order number or a balance.',
  '- Never threaten, never mention legal action or credit scores, never use the words urgent or immediately.',
  '- Be plain and calm. One or two sentences.',
  'Reply with the message only. No preamble, no quotes, no explanation.',
].join('\n');

/**
 * Draft a message, check it, and fall back to a template if it fails.
 *
 * The fallback is not an error path taken rarely. It is the guarantee that the
 * worst message this system can send is a correct dull one.
 */
export async function compose(
  brief: Brief,
  provider: Provider,
): Promise<Composed> {
  // The model is told the *fact*, not a slug standing in for it.
  //
  // The first version passed an intent name — `reauthorise`, `pay-link` — and
  // the drafts came back vaguer than the templates they were meant to beat.
  // Every one of them said some version of "we couldn't process your payment"
  // and not one said what had actually gone wrong. A model cannot be specific
  // about something it was never told. The slug was the fault, not the model.
  const fact = {
    request_new_mandate:
      'Their auto-pay mandate has been cancelled or has expired, so no further ' +
      'automatic payment can be taken until they authorise a new one.',
    request_instrument_update:
      'The card saved against their subscription is no longer usable — expired ' +
      'or replaced — so it needs to be swapped for another.',
    send_payment_link:
      'The automatic payment did not go through, and this one is easiest to ' +
      'settle directly through a link rather than by fixing the saved method.',
    remind:
      'Their payment is still outstanding. Nothing is wrong with their setup; ' +
      'this is a reminder, not a request to fix anything.',
  }[brief.kind];

  const user = [
    `what happened: ${fact}`,
    `amount: ${rupees(brief.amountPaise)}`,
    `language: ${brief.language}`,
    brief.language === 'hinglish'
      ? 'Write in Hindi using Latin script, the way people actually message.'
      : 'Write in plain English.',
    'Say what specifically went wrong. Do not write a generic payment-failed notice.',
  ].join('\n');

  let draft = '';
  try {
    const res = await ask(provider, {
      task: 'compose',
      system: SYSTEM,
      user,
      maxTokens: 700,
    });
    draft = res.text.trim().replace(/^["']|["']$/g, '');
  } catch {
    // A provider that is down, rate-limited or unconfigured is not an outage
    // for this system. It is a day on which the messages are duller.
    return { text: template(brief), source: 'template', rejectedFor: ['provider unavailable'] };
  }

  const problems = check(draft, brief);
  if (problems.length === 0) {
    return { text: draft, source: 'model', rejectedFor: [] };
  }
  return { text: template(brief), source: 'template', rejectedFor: problems };
}
