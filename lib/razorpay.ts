/**
 * The Razorpay edge.
 *
 * Three things live here, and only one of them needs a key.
 *
 * **Signature verification** is pure and is tested. A webhook that cannot be
 * verified is not a webhook, it is anyone on the internet with your URL.
 *
 * **Decline-code mapping** is pure and is tested, and is the part with actual
 * domain content in it. Razorpay's error reasons are the taxonomy this project
 * reads failures through — they were not invented here, which is the whole
 * reason the diagnosis transfers to a real merchant at all.
 *
 * **The client** needs a key and therefore is not tested. That is stated rather
 * than papered over: nothing else in this repository depends on it, and the
 * batch runs without it.
 *
 * Test mode matters more than it sounds. Razorpay's test-mode webhooks carry
 * the identical payload shape to live, and test-mode subscriptions expose an
 * explicit charge that lets you choose failure — which is a supply of real
 * `payment.failed` events with no money involved.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

import type { DeclineCode } from './types.js';

/** The header Razorpay signs its webhooks with. */
export const SIGNATURE_HEADER = 'x-razorpay-signature';

/**
 * HMAC-SHA256 over the **raw** body with the webhook secret as the key.
 *
 * Raw, and this is the part everyone gets wrong: parse the JSON first and the
 * bytes you hash are no longer the bytes that were signed. Key ordering,
 * whitespace and number formatting all move. The body must be verified before
 * it is anything other than a buffer.
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signature: string,
  secret: string,
): boolean {
  if (!signature || !secret) return false;

  const expected = createHmac('sha256', secret)
    .update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody)
    .digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  // Length has to match before the constant-time compare, and comparing the
  // lengths first is not a leak: the digest length is fixed and public.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Razorpay's error reasons, as returned, mapped to the codes this project
 * reasons about.
 *
 * Every entry carries why. Where the mapping is a judgement rather than a
 * translation it says so, because a mapping table is exactly the kind of file
 * that silently accumulates guesses.
 */
type Mapping = { code: DeclineCode; note: string };

const REASONS: Record<string, Mapping> = {
  // Balance. The single largest cause in this population.
  insufficient_funds: {
    code: 'INSUFFICIENT_FUNDS',
    note: 'the account did not have the money at the moment of debit',
  },

  // Rail degradation. Clears on its own, usually within hours.
  bank_technical_error: {
    code: 'ISSUER_UNAVAILABLE',
    note: "downtime at the customer's bank",
  },
  gateway_technical_error: {
    code: 'ISSUER_UNAVAILABLE',
    note: 'downtime at the partner bank or gateway',
  },
  vpa_resolution_failed: {
    code: 'ISSUER_UNAVAILABLE',
    note: 'the UPI ID could not be resolved; Razorpay classes this as technical',
  },

  // Issuer said no and did not say why.
  payment_declined: {
    code: 'DO_NOT_HONOUR',
    note: 'funds could not be debited; no reason given by the issuer',
  },
  card_declined: {
    code: 'DO_NOT_HONOUR',
    note: 'declined by the issuing bank',
  },
  payment_failed: {
    code: 'DO_NOT_HONOUR',
    note: 'bank declined and the issuer gave no specific reason',
  },
  payment_risk_check_failed: {
    code: 'DO_NOT_HONOUR',
    note: 'declined on risk rather than on funds',
  },

  // The instrument needs the customer to do something.
  card_expired: {
    code: 'CARD_EXPIRED',
    note: 'the saved card is past its expiry',
  },

  // Authentication.
  authentication_failed: {
    code: 'AUTHENTICATION_FAILED',
    note: 'wrong OTP, or the customer left before completing it',
  },
  incorrect_cvv: {
    code: 'AUTHENTICATION_FAILED',
    note: 'a wrong CVV is an authentication failure, not a declined card',
  },

  // Ceilings.
  transaction_limit_exceeded: {
    code: 'PAYMENT_LIMIT_EXCEEDED',
    note: 'the customer hit a per-day or per-transaction ceiling',
  },

  // A judgement, and flagged as one.
  invalid_vpa: {
    code: 'MANDATE_NOT_FOUND',
    note:
      'JUDGEMENT: for a one-off payment this means a mistyped UPI ID, but under ' +
      'a standing mandate the VPA the mandate points at has stopped resolving, ' +
      'which is a dead mandate in everything but name',
  },
};

/**
 * Reasons that are deliberately **not** mapped, with why.
 *
 * These describe a customer sitting in front of a checkout. A recurring debit
 * has no customer present, so seeing one of these against a mandate means
 * something about the integration is wrong, not something about the customer.
 * Guessing a cause here would put a confident wrong answer into a calibrated
 * posterior, which is worse than an exception.
 */
const NOT_APPLICABLE: Record<string, string> = {
  payment_cancelled: 'the customer cancelled; there is no customer in an auto-debit',
  payment_timed_out: 'the customer ran out of time; likewise',
  payment_collect_request_expired: 'a collect request expired; not a mandate debit',
  card_disabled_for_online_payments:
    'the card works but is switched off for online use; the customer must turn it back on',
  card_not_enrolled:
    'the card was never activated for online transactions, so no retry can ever succeed',
  debit_instrument_inactive:
    'the instrument is not activated for online use; only the customer can change that',
  debit_instrument_blocked:
    'blocked by the customer or their bank, which is a decision rather than a failure',
  credit_failed: 'undocumented by Razorpay; refusing to guess',
};

export type Mapped =
  | { known: true; code: DeclineCode; note: string }
  /**
   * Unmapped is a first-class outcome. A reason this project cannot read
   * becomes an exception with the raw string attached, never a nearest guess.
   */
  | { known: false; reason: string; note: string };

export function mapDeclineReason(reason: string | null | undefined): Mapped {
  if (!reason) {
    return { known: false, reason: '', note: 'no error reason on the payment' };
  }
  const key = reason.trim().toLowerCase();

  const hit = REASONS[key];
  if (hit) return { known: true, code: hit.code, note: hit.note };

  const na = NOT_APPLICABLE[key];
  if (na) return { known: false, reason: key, note: na };

  return {
    known: false,
    reason: key,
    note: 'not in the mapping table; Razorpay adds reasons and this one is new',
  };
}

/** Every reason this project can read, for the README and for a coverage test. */
export function mappedReasons(): string[] {
  return Object.keys(REASONS).sort();
}

/** Every reason deliberately refused, with the stated ground. */
export function refusedReasons(): { reason: string; note: string }[] {
  return Object.entries(NOT_APPLICABLE)
    .map(([reason, note]) => ({ reason, note }))
    .sort((a, b) => a.reason.localeCompare(b.reason));
}

// ---------------------------------------------------------------------------
// The client. Needs a key, and is therefore the one part of this repository
// with no test behind it. Said plainly rather than hidden: nothing else here
// depends on it, and `npm run batch` never touches it.
// ---------------------------------------------------------------------------

export type Credentials = { keyId: string; keySecret: string };

export function credentialsFromEnv(): Credentials | null {
  const keyId = process.env['RAZORPAY_KEY_ID'];
  const keySecret = process.env['RAZORPAY_KEY_SECRET'];
  if (!keyId || !keySecret) return null;
  if (!keyId.startsWith('rzp_test_')) {
    // A live key in a project that re-presents debits in a loop is a bad
    // afternoon. Refusing is cheap; the alternative is not.
    throw new Error(
      'RAZORPAY_KEY_ID is not a test key. This project only runs against test mode.',
    );
  }
  return { keyId, keySecret };
}

const BASE = 'https://api.razorpay.com/v1';

async function call<T>(
  creds: Credentials,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const auth = Buffer.from(creds.keyId + ':' + creds.keySecret).toString('base64');
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      authorization: 'Basic ' + auth,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error('razorpay ' + res.status + ' ' + path + ': ' + (await res.text()));
  }
  return (await res.json()) as T;
}

export type RzpPayment = {
  id: string;
  amount: number;
  currency: string;
  status: string;
  method: string;
  error_code?: string | null;
  error_description?: string | null;
  error_reason?: string | null;
  created_at: number;
};

export type RzpSubscription = {
  id: string;
  plan_id: string;
  status: string;
  paid_count: number;
  total_count: number;
  current_start?: number | null;
  charge_at?: number | null;
};

export const client = {
  fetchPayment: (c: Credentials, id: string) =>
    call<RzpPayment>(c, '/payments/' + encodeURIComponent(id)),

  fetchSubscription: (c: Credentials, id: string) =>
    call<RzpSubscription>(c, '/subscriptions/' + encodeURIComponent(id)),

  /** Failed payments on a subscription's invoices. The recovery work list. */
  fetchSubscriptionInvoices: (c: Credentials, id: string) =>
    call<{ items: { id: string; status: string; payment_id: string | null }[] }>(
      c,
      '/invoices?subscription_id=' + encodeURIComponent(id),
    ),

  /**
   * A payment link is how an ask becomes collectable. This is the only call
   * here that moves money, and in test mode it moves none.
   */
  createPaymentLink: (
    c: Credentials,
    body: { amount: number; currency: string; description: string; reference_id: string },
  ) =>
    call<{ id: string; short_url: string; status: string }>(c, '/payment_links', {
      method: 'POST',
      body: JSON.stringify({ ...body, accept_partial: false }),
    }),
};

/**
 * A `payment.failed` webhook, reduced to the one fact this project reads.
 *
 * The signature must already have been verified against the raw bytes. This
 * takes the parsed object because by the time you are here, verification has
 * happened or you have made a mistake.
 */
export function readPaymentFailed(payload: {
  payload?: { payment?: { entity?: RzpPayment } };
}): { paymentId: string; amountPaise: number; mapped: Mapped } | null {
  const p = payload?.payload?.payment?.entity;
  if (!p) return null;
  return {
    paymentId: p.id,
    amountPaise: p.amount,
    mapped: mapDeclineReason(p.error_reason ?? p.error_code ?? null),
  };
}
