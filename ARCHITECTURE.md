# Architecture

The shape of this system follows from one requirement: **the number it reports
has to be checkable by someone who does not trust it.** Everything below is
downstream of that.

---

## The boundary

There are two sides, and the entire measurement depends on keeping them apart.

```
   SIMULATOR SIDE                            AGENT SIDE
   knows why the payment failed              knows what a merchant dashboard holds

   world.ts     cause profiles
   generate.ts  draws a batch + the truth
   outcome.ts   a block lifting ≠ money      ──►  diagnose.ts   posterior over causes
   learn.ts     fits on labelled history          payday.ts     this customer's salary date
                     │                            plan.ts       the dynamic program
                     │  models/causes.json        gates.ts      nine rules, deterministic
                     └──────────────────────►     policy.ts     what may be proposed
                                                  ledger.ts     every decision, with reasoning
   run.ts   drives both, answers the agent        message.ts    drafting, and the editor
            only in what a rail would say         reply.ts      reading, validated hard
                     │
                     ▼
   measure.ts   gross · lift · net · the oracle check
```

`lib/boundary.test.ts` enforces this. The allowlist is **inverted**: files are
forbidden from touching the hidden state unless named, with a stated reason. A
file added tomorrow is on the agent side by default and fails the build until
somebody decides otherwise in a diff. Getting that the other way round is how a
lift figure quietly becomes a measurement of nothing.

Five files are exempt and each says why: `types.ts` declares the truth,
`generate.ts` writes it, `world.ts` parameterises it, `outcome.ts` resolves it,
`learn.ts` fits on it, `run.ts` is the world.

Training is allowed to see labels; inference is not. A merchant does eventually
find out why a payment failed, and fitting on that history is ordinary practice.
What leaves `learn.ts` is a JSON file of estimated probabilities, and that file
is all the agent ever reads.

---

## The world

Seven hidden causes. Every constant in `world.ts` carries the published figure
it was set against, or an explicit note that it is a guess.

| cause | share | clears alone | control recovers | what actually fixes it |
|---|---|---|---|---|
| `THIN_BALANCE` | 43.6% | 74.1% | 29.2% | a re-presentment timed to the salary |
| `RAIL_DEGRADED` | 13.3% | 100% | 100% | nothing; it fixes itself in hours |
| `MANDATE_DEAD` | 11.4% | 0% | 0% | asking for a fresh mandate |
| `ISSUER_RISK_BLOCK` | 11.5% | 34.4% | 15.2% | a different rail |
| `NEEDS_CUSTOMER_ACTION` | 7.8% | 21.3% | 8.9% | asking them to replace the instrument |
| `SILENT_CHURN` | 6.8% | 0% | 0% | nothing; contact costs goodwill |
| `OVER_CEILING` | 5.5% | 28.4% | 11.2% | a link carrying AFA |

Two calibration targets the table is fitted to, both pinned by tests:

1. **Soft declines are 80–90% of subscription failures.** The causes that
   present as retryable sum into that band.
2. **No-automation recovery runs 20–31%.** The control arm *is* that
   population, so it must land in the band. It lands at 29.1% by count.

Decline codes are deliberately many-to-many with causes, and every overlap is a
real one rather than noise added to make it hard:

- a card e-mandate whose card expired reports `CARD_EXPIRED`, but the mandate
  died with it — reading it as "ask them to update the card" leaves it dead;
- a mandate at the end of its validity reports `MANDATE_EXPIRED` identically to
  a revoked one, and is the opposite situation;
- an issuer timing out on a balance check reports `ISSUER_UNAVAILABLE`, so "the
  rail was down" and "there was no money" share a wire message.

A test asserts no code maps to exactly one cause. If one did, the problem would
collapse into a lookup table.

---

## The physics

```
recovery = the block has lifted  AND  something re-presented on or after that day
```

Both halves. This is the single most consequential line in the system. A
cleared condition is not a recovered payment — the salary lands and nothing
happens, because nobody presented the debit.

It is why the control arm is not silence but **the rail's own schedule**: days
1, 3 and 7, being one execution attempt plus the three retries NPCI permits,
spaced the way published guidance recommends when nothing is known.

`outcome.ts` and `run.ts` implement this twice, independently, and a test
asserts they agree. If they ever diverge, the calibration test and the run loop
are measuring different worlds.

---

## The agent, in three steps

### Diagnose — `diagnose.ts`

Naive Bayes over observable evidence:

```
log P(cause) = log prior[rail][cause]
             + Σ log P(code | cause)          distinct codes only
             + log P(tenure bucket | cause)
             + log P(prior failure | cause)
             + log P(still blocked at last failure | cause)     the survival term
             + Σ log P(no reply | cause)      one per ignored ask
```

Distinct codes only, because three retries against a dead mandate return the
same code three times for one underlying reason, and multiplying it in three
times manufactures confidence out of a single fact.

The survival term is what makes belief sharpen over the horizon. A failure on
day five all but rules out a degraded rail, which clears in hours.

Held out on a seed never trained on: **72.5% top-cause accuracy** against a
43.3% majority baseline, **2.25% expected calibration error**.

Calibration is not a nicety here. The next step multiplies this probability by a
rupee amount, and a number that is merely ranked correctly cannot be multiplied.

### Plan — `plan.ts`

A finite-horizon dynamic program over

```
(day, retries left, contacts left, last failure day, contact cooldown)
```

Actions: wait · re-present · one of four asks · stop. Stopping is always
available and always worth zero, so every other branch has to beat zero — that
*is* the stopping rule.

Three properties make it tractable and honest:

**Belief at any node is exact.** "A retry failed on day *d*" is precisely the
survival term, so the posterior anywhere in the tree is the day-zero prior
reweighted by survival at `lastFailure` and by `(1 − respond)` per ignored ask.
Nothing is frozen or approximated.

**The retry budget has a visible opportunity cost.** Three retries, ever.
Spending one early forecloses a better-timed one later, and the arithmetic can
see that.

**Everything is priced.** Re-presenting (₹2), sending (₹1), and carrying a
record open (₹1/day) are booked costs. The contact *shadow price* (₹320) is
what the planner charges itself and appears nowhere in the accounts — the real
harm from over-contacting is measured where it happens, in customers who left.
Charging both would count the same harm twice.

Solved once per record and queried each day. `cooldown` replaces the raw
last-contact day because only `day − lastContact ≥ 3` ever mattered, which cut
the state space fivefold.

### The loop, as a coroutine — `run.ts`

Four policies now run against the world: the rail's fixed schedule, the
planner, a greedy one, and a language model choosing its own actions. Three are
synchronous and one has to be awaited.

The usual way out of that is two copies of the loop, which drift. Instead the
loop is a generator: it **yields** when it needs a decision and **resumes** when
it is handed one. `runRecord` feeds it directly; `runRecordAsync` awaits first.
One implementation of what happens to a record, two ways of deciding — which is
the only reason four policies can appear in the same table.

What it yields is a `Situation`: the observable half plus the budgets, and
nothing else. A policy that wants more than that is a policy that has left the
boundary.

The refactor was verified the only way that means anything: the full suite still
passes and `report.html` regenerates byte-for-byte identical to the build from
before it.

### Act — `ledger.ts` and `gates.ts`

One door. A proposal becomes a ledger entry marked executed, or one marked
refused. There is no third outcome.

Counters move on execution, not on proposal — so a refused debit spends no
retry budget, which is the entire reason gating before the rail is cheaper than
being declined after it.

Every entry carries the arithmetic: what the action was worth, what stopping was
worth, the leading hypothesis and its weight, and the stated reason. Refusals
carry the rule and its source. An audit trail that holds only what happened
cannot answer the question anyone actually asks afterwards.

---

## Where the model sits

```
       failed payment
             │
             ▼
        diagnose.ts     ── counted, calibrated, no model
             │
             ▼
          plan.ts       ── dynamic program, no model
             │
             ▼
         gates.ts       ── deterministic rules, no model
             │
      ┌──────┴──────┐
      ▼             ▼
  re-present     message.ts  ◄── MODEL DRAFTS, editor decides
                     │
                     ▼
                 reply.ts    ◄── MODEL READS, validator decides
```

The model touches text at the edges and never the decision in the middle.

**`message.ts`** — six clauses a draft must pass. The strongest is that every
digit in the message must come from the amount supplied, which catches invented
deadlines, order numbers and balances in one rule. Failure falls back to a
template, and every template passes the same editor (tested across each kind,
language and amount), so the worst output is a correct dull one.

**`reply.ts`** — typed readings, validated harder than classified. A promised
day is accepted only if it literally appears in the message. Below 0.55
confidence the reading is discarded and it escalates to a person, because
chasing someone who already paid is worse than ten seconds of attention.

Measured against the keyword baseline on 39 labelled replies: **97.4% against
76.9%**, and 92.9% against 64.3% on the fourteen marked hard. This is the one
place in the system where a model beat the arithmetic, and it was decided by
running both rather than by preferring one.

**`llm.ts`** — provider interface, three backends (deterministic stub, Groq,
Gemini), a PII guard that throws rather than sanitises, and a disk cache keyed
by request hash that is **committed to the repository**. The recorded answers
are evidence rather than a promise.

---

## Testing

127 tests, ~15 seconds, offline. Three kinds:

**Property tests** — the retry budget can never be exceeded by any policy;
nothing recovers before its block lifts; every executed action is settled with
what the rail said; a run is reproducible from the seed alone.

**Calibration tests** — the control arm reproduces a published benchmark;
diagnosis calibration error stays under 3%; the soft-decline share stays in the
80–90% band; the keyword baseline stays above 70% so it cannot be quietly
weakened to flatter the model.

**Refusal tests** — one per gate, proving it *refuses*. A coverage test
compares the rule registry against the table of refusal cases, so a rule added
without one fails the build.

And one test that is the whole argument: `the reported interval contains the
truth` compares the hold-out estimate against the per-record oracle.

Two lessons paid for during the build. A test that pins an **effect** catches
causes you did not think of — `the greedy policy is stopped by the gates,
repeatedly` was written to protect the gates and instead caught the greedy
policy silently becoming the control policy. And when a test fails, the agent
may be right: three planner tests failed and the assertion was wrong all three
times.

---

## Not built, and why

**Razorpay test-mode wiring.** The ledger is shaped for it: `settle()` takes
what the rail said, and the decline codes are Razorpay's own taxonomy rather
than categories I invented. Test-mode subscriptions expose an explicit test
charge that lets you choose failure, which is the natural source of real
`payment.failed` webhooks. This is the next commit, not a redesign.

**Overdue B2B receivables.** The track brief covers them and the gate regime
differs — Section 43B(h) gives the chase real teeth, and the Fair Practices
Code applies in full. The types are open for it. Doing it thinly would have
bought a bullet point at the cost of the measurement.

**A live dashboard.** The deliverable is a batch result, and `report.html` is
one self-contained file with no server and no dependencies. Adding a framework
to draw six tables would have ended the repo's zero-dependency property for a
worse demo.

**Copy A/B testing.** Deliberately impossible here — the simulated customer does
not read. See the README.
