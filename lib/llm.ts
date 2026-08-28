/**
 * The language model, kept on a short lead.
 *
 * It gets two jobs in this system and neither of them is a decision. It writes
 * the message to a person, and it reads what the person writes back. What to
 * do about any of that is settled by `plan.ts` and `gates.ts`, which are
 * arithmetic and rules and cannot be argued with.
 *
 * Three properties this module is built for:
 *
 * **It runs with no key.** The default provider is a deterministic stub, so
 * every test in this repository passes offline. A submission that only works
 * if somebody's billing is in order is not a working submission.
 *
 * **Its answers are committed.** Every response is cached to disk by a hash of
 * the exact request, and the cache is in the repository. `npm run batch`
 * replays the real model's real answers with no key, no network and no cost.
 * The recorded outputs are evidence rather than a promise.
 *
 * **It never sees a person.** No name, no phone number, no customer id and no
 * record id crosses this boundary. What goes out is a shape: an amount, a
 * reason, a language. `redact()` is enforced by a test, not by care.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = join(HERE, '..', 'cache', 'llm');

export type LlmRequest = {
  /** What the model is for, in this call. */
  task: string;
  system: string;
  user: string;
  maxTokens: number;
};

export type LlmResponse = {
  text: string;
  provider: string;
  cached: boolean;
};

export type Provider = {
  name: string;
  complete(req: LlmRequest): Promise<string>;
  /**
   * Whether the last answer came off disk.
   *
   * Callers that rate-limit themselves need this: sleeping two seconds after a
   * cache hit turns a free replay into a twenty-minute one, and the throttle
   * exists to protect a remote quota that was never touched.
   */
  lastWasCached?: boolean;
};

/** Things that must never reach a model provider. Checked, not trusted. */
const FORBIDDEN = [
  /\bcust_[a-z0-9]+/i,
  /\batr_[a-z0-9]+/i,
  /\+?91[\s-]?\d{10}\b/,
  /\b\d{10}\b/,
  /[\w.+-]+@[\w-]+\.[\w.]+/,
];

/**
 * Throws rather than sanitising. A redactor that quietly fixes its input
 * teaches the callers upstream that they can be careless, and the next field
 * added is the one it does not know about.
 */
export function assertNoPii(text: string): void {
  for (const pattern of FORBIDDEN) {
    const hit = text.match(pattern);
    if (hit) {
      throw new Error(
        `refusing to send this to a model provider: it contains "${hit[0]}"`,
      );
    }
  }
}

/**
 * The key covers `maxTokens`, and that was learned the hard way.
 *
 * It originally did not, on the reasoning that a token budget is a knob rather
 * than part of the question. It is not. A reasoning model that runs out
 * mid-thought returns an empty string, so a response recorded under a
 * 120-token cap was replayed as a valid answer under a 700-token one, and
 * every later run served the truncation instead of re-asking. The symptom
 * surfaced a long way downstream: a message silently falling back to a
 * template with the reason "empty", well after the cap had been raised.
 */
function keyFor(req: LlmRequest, providerName: string): string {
  return createHash('sha256')
    .update(
      providerName + ' ' + req.task + ' ' + req.maxTokens + ' ' + req.system + ' ' + req.user,
    )
    .digest('hex')
    .slice(0, 32);
}

/**
 * A provider that answers from disk where it can, and records what it learns
 * where it cannot. Deliberately writes the request alongside the response, so
 * a cache entry can be read and argued with rather than merely trusted.
 */
export function cached(provider: Provider, dir = CACHE_DIR): Provider {
  const wrapper: Provider = {
    name: provider.name,
    lastWasCached: false,
    async complete(req: LlmRequest): Promise<string> {
      const path = join(dir, keyFor(req, provider.name) + '.json');
      if (existsSync(path)) {
        const entry = JSON.parse(readFileSync(path, 'utf8')) as { response: string };
        wrapper.lastWasCached = true;
        return entry.response;
      }
      wrapper.lastWasCached = false;
      const response = await provider.complete(req);
      // An empty answer is a failure -- a truncated reasoning model, a refused
      // generation -- and caching it makes that failure permanent and silent.
      // Better to pay for the call again than to serve a lie for ever.
      if (response.trim() === '') return response;
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path,
        JSON.stringify({ provider: provider.name, request: req, response }, null, 2) + '\n',
      );
      return response;
    },
  };
  return wrapper;
}

/**
 * The offline provider. Not a mock that returns a fixed string: it produces a
 * deterministic answer derived from the request, so tests exercise the parsing
 * and validation around it rather than a constant.
 */
export function stubProvider(): Provider {
  return {
    name: 'stub',
    async complete(req: LlmRequest): Promise<string> {
      if (req.task === 'compose') return stubCompose(req.user);
      if (req.task === 'read-reply') return stubReadReply(req.user);
      if (req.task === 'choose-action') return stubChooseAction(req.user);
      return '';
    },
  };
}

function stubCompose(user: string): string {
  const amount = /₹[\d,]+/.exec(user)?.[0] ?? '₹0';
  const hinglish = /language: hinglish/.test(user);
  if (/mandate has been cancelled/.test(user)) {
    return hinglish
      ? `Aapka ${amount} ka auto-pay mandate band ho gaya hai. Dobara set karne ke liye: {{LINK}}`
      : `Your auto-pay mandate for ${amount} has stopped. You can set it up again here: {{LINK}}`;
  }
  if (/card saved against their subscription/.test(user)) {
    return hinglish
      ? `Aapka card expire ho gaya hai, isliye ${amount} nahi kata. Naya card add karein: {{LINK}}`
      : `Your card has expired, so the ${amount} payment did not go through. Add a new one here: {{LINK}}`;
  }
  if (/settle directly through a link/.test(user)) {
    return hinglish
      ? `${amount} ka payment nahi ho paya. Aap yahan se kar sakte hain: {{LINK}}`
      : `We could not collect ${amount}. You can pay here: {{LINK}}`;
  }
  return hinglish
    ? `${amount} ka payment abhi tak nahi hua hai. Yahan se pay karein: {{LINK}}`
    : `The ${amount} payment is still outstanding. You can pay here: {{LINK}}`;
}

/**
 * Enough of a policy to exercise the loop offline: re-present on the days the
 * rail would, ask once where the codes look like a dead mandate, otherwise
 * hold. It is not a model, and the comparison script says so in as many words.
 * It exists so somebody cloning this repository without a key can still run
 * every path in it.
 */
function stubChooseAction(user: string): string {
  const num = (re: RegExp) => Number(re.exec(user)?.[1] ?? 0);
  const day = num(/day: (\d+)/);
  const retries = num(/retries left: (\d+)/);
  const contacts = num(/contacts left: (\d+)/);
  const dead = /MANDATE_NOT_FOUND|MANDATE_EXPIRED/.test(user);
  const pick = (action: string, why: string) => JSON.stringify({ action, why });

  if (dead && contacts > 0 && day === 0) {
    return pick('request_new_mandate', 'the codes say the mandate is gone');
  }
  if (retries > 0 && (day === 1 || day === 3 || day === 7)) {
    return pick('retry_debit', 'the schedule the rail would have used');
  }
  if (day === 12 && contacts > 0) {
    return pick('send_payment_link', 'nothing else has worked');
  }
  return pick('wait', 'holding the budget');
}

function stubReadReply(user: string): string {
  // Mirrors what a competent model returns, so the validation path is
  // exercised. Accuracy of the stub itself is reported, and is not a claim
  // about any real model.
  const text = user.toLowerCase();
  const day = /\b(\d{1,2})(st|nd|rd|th)?\b/.exec(text)?.[1];
  if (/paid|kar diya|ho gaya|done/.test(text)) {
    return JSON.stringify({ kind: 'already_paid', confidence: 0.8 });
  }
  if (/cancel|band|stop|nahi chahiye/.test(text)) {
    return JSON.stringify({ kind: 'cancel_request', confidence: 0.8 });
  }
  if (/salary|tarikh|date|karunga|kar dunga|will pay|by the/.test(text) && day) {
    return JSON.stringify({
      kind: 'promise_to_pay',
      onDayOfMonth: Number(day),
      confidence: 0.7,
    });
  }
  if (/\?|kyun|why|kaise|what/.test(text)) {
    return JSON.stringify({ kind: 'question', confidence: 0.6 });
  }
  return JSON.stringify({ kind: 'unclear', confidence: 0.3 });
}

/**
 * Groq. Free tier, no card, 30 requests a minute.
 *
 * The default is a reasoning model, which matters for the token budget: it
 * spends most of its allowance thinking and returns an empty string if the cap
 * cuts it off mid-thought. That failure is silent and looks exactly like a
 * model that had nothing to say, which is why the callers ask for far more
 * headroom than the answers need.
 */
export function groqProvider(
  apiKey: string,
  model = process.env['GROQ_MODEL'] ?? 'openai/gpt-oss-120b',
): Provider {
  return {
    name: 'groq:' + model,
    async complete(req: LlmRequest): Promise<string> {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + apiKey,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: req.maxTokens,
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: req.user },
          ],
        }),
      });
      if (!res.ok) throw new Error('groq ' + res.status + ': ' + (await res.text()));
      const body = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      return body.choices?.[0]?.message?.content ?? '';
    },
  };
}

/** Gemini. The fallback, because its free daily allowance is much smaller. */
export function geminiProvider(apiKey: string, model = 'gemini-2.5-flash'): Provider {
  return {
    name: 'gemini:' + model,
    async complete(req: LlmRequest): Promise<string> {
      const url =
        'https://generativelanguage.googleapis.com/v1beta/models/' +
        model +
        ':generateContent?key=' +
        encodeURIComponent(apiKey);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: 'user', parts: [{ text: req.user }] }],
          generationConfig: { temperature: 0, maxOutputTokens: req.maxTokens },
        }),
      });
      if (!res.ok) throw new Error('gemini ' + res.status + ': ' + (await res.text()));
      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      return body.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    },
  };
}

/**
 * Whatever is available, cheapest first, stub last. The stub is not a failure
 * mode: it is what the repository runs on by default, and everything built on
 * top has to work with it.
 */
export function defaultProvider(): Provider {
  const groq = process.env['GROQ_API_KEY'];
  if (groq) return cached(groqProvider(groq));
  const gemini = process.env['GEMINI_API_KEY'];
  if (gemini) return cached(geminiProvider(gemini));
  return cached(stubProvider());
}

/** One call, with the PII check in front of it where it cannot be skipped. */
export async function ask(provider: Provider, req: LlmRequest): Promise<LlmResponse> {
  assertNoPii(req.user);
  assertNoPii(req.system);
  const text = await provider.complete(req);
  return { text, provider: provider.name, cached: false };
}
