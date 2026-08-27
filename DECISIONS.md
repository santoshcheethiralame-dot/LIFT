# Decisions

Dated, as they happened. Kept because the application asks "what broke, and how
you got out", and an answer assembled afterwards reads like one.

---

## 2026-08-27 — Track 03, and the one thing that is ours

Razorpay already ships a Subscription Recovery Agent, an Abandoned Cart
Conversion Agent, a Dispute Auto-Responder, a Cashflow Forecaster, RTO Shield
and a Receivables Agent that places voice calls. Agent Studio is built on the
Claude Agent SDK and launched with all of it. Building "a recovery agent" is
building a worse copy of their roadmap for the team that wrote it.

What is not shipped, by them or by anyone else in the market: **honest
attribution**. Every dunning vendor reports gross recovery. The published
baseline for businesses running *no* dunning automation at all is 20-31%, and
Stripe Smart Retries audits at 25-35% — so a large share of what any tool
claims is revenue that would have arrived anyway. Nobody subtracts it.

So: a randomised hold-out control arm, and a headline number that is lift.

## 2026-08-27 — The control arm is not an empty arm

First version of the world had `selfHealDay`: the day a record "recovers on its
own". Wrong, and wrong in a way that would have quietly inflated every number
built on top of it.

A cleared condition is not a recovered payment. The salary lands, and nothing
happens, because nobody re-presented the debit. Money moves when **both** are
true: the blocking condition has cleared, *and* something re-presents on or
after that day.

Which means the control arm is not "nothing happens". It is "the rail's own
retry schedule happens" — days 1, 3 and 7, which is the one execution attempt
plus three retries NPCI permits per mandate, spaced the way the published
dunning guidance recommends when nothing is known about the customer.

This changed the model from a curiosity into the actual mechanism. The agent's
lift now comes from somewhere specific and defensible:

- timing a re-presentment to a payday the default schedule misses entirely,
- not spending the retry budget on a mandate that is dead and cannot ever pay,
- switching rail where the issuer is blocking on risk,
- and leaving alone the customers who have already gone.

## 2026-08-27 — Two tests failed, and both were the model's fault

`soft declines are 80-90% of failures` failed at 78.8%. `no decline code
identifies its cause on its own` failed on `CARD_EXPIRED`, which mapped to
exactly one cause.

The second was the more serious. If a decline code names its cause, the whole
problem collapses into a lookup table and there is nothing for an agent to do.
Fixed by making the emissions genuinely many-to-many, and each overlap is a
real one rather than noise added to make it hard:

- a card e-mandate whose card expired reports `CARD_EXPIRED`, but the mandate
  died with it — treating it as "ask them to update the card" leaves it dead;
- a mandate that reached the end of its validity period reports `MANDATE_EXPIRED`
  identically to a revoked one, and is the opposite situation;
- an issuer that times out while checking a balance reports `ISSUER_UNAVAILABLE`,
  so "the rail was down" and "there was no money" share a wire message.

## 2026-08-27 — Calibration, declared rather than hidden

Control-arm recovery came out at 31.8%, just above the published band. The
lever moved was degraded-rail prevalence: one in six recurring failures being
issuer degradation is too high as a blended average, given UPI runs 92-96%
success with peak dips to 80-85%. Reduced it, and moved the difference to the
two causes that never self-recover, which the ~20 million monthly autopay
revocations support.

Now 29.6% by count and 29.0% by value. **This is a fitted parameter and it is
declared as one.** The prevalence table was tuned so the control arm reproduces
a published benchmark. That is legitimate calibration and it is also the single
assumption every number in this repository rests on.

## 2026-08-27 — The gates are code, and the boundary is a test

Nine rules, each with the source it comes from, each with a test that proves it
*refuses* rather than a test that proves it passes. A rule added without a
refusal test fails the suite: the coverage check compares the rule registry
against the table of refusal cases, so it cannot rot quietly.

Two of them are worth writing down because the convenient reading was
available and was wrong:

- **A plain reminder is not a pre-debit notice.** A notice has to say what is
  about to be debited; "you have a payment due" does not. Letting a reminder
  satisfy the 24-hour rule would have been one line and would have made the
  agent look better on every record.
- **A refused debit spends no retry budget.** Gating before the rail rather
  than after it is the entire reason refusing early is cheap. Three refused
  proposals leave all three NPCI retries available; three declined ones do not.

The boundary check is deliberately inverted. Files are forbidden from reading
the hidden state *unless named on an allowlist*, so a file added tomorrow is on
the agent side by default and fails until somebody decides otherwise in a diff.
Getting this backwards is how a lift figure quietly becomes a measurement of
nothing.

## 2026-08-27 — $0, and what that decides

Groq's free tier is 30 requests a minute and 14,400 a day with no card; the
Gemini free Flash tier is 250-1,500 a day. A batch run touches the model a few
hundred times and will be run many times over nine days, so Groq is primary and
Gemini is the fallback. Behind a provider interface with a deterministic stub,
because every test in this repository has to run offline with no key.

Responses are cached to disk by prompt hash. That is a cost measure and a
reproducibility measure at the same time: the demo run replays with no network
and no quota, which is what makes it a demo rather than a gamble.
