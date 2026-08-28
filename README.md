# LIFT

**A revenue-recovery agent that reports what it caused, not what it collected.**

Razorpay AI Buildathon · Track 03, AI Revenue Recovery

---

## The number, and the number under it

Across **30 independent batches**, this method causes a mean **+24.4 percentage
points** of recovery — measured against a randomly assigned control arm that is
left completely alone.

```
lift by count, 30 batches of 300 records

  mean      +24.4pp      median +25.1pp      range +13.7pp to +32.1pp      sd 4.5pp
  oracle    +25.0pp      the true per-record counterfactual, mean across the same batches
```

The estimator is nearly unbiased: it reports +24.4 where the truth is +25.0.
Run it with `npm run stability`.

One batch in full, seed 4242, 400 records, `npm run batch`:

```
                        n      recovered        by value      gross        spent
control (untouched)   138          29.0%           19.5%    ₹17,560         ₹728
treatment (the agent) 262          57.3%           61.0%  ₹1,37,800         ₹931

  lift by count      +28.3pp   95% CI +18.6pp to +37.9pp
  lift by value      +41.5pp   95% CI +29.7pp to +52.9pp

  gross recovered    ₹1,37,800   what a dunning tool would invoice for
  of which unearned      32.0%   the control arm collected this without us
  net lift             ₹81,835   caused, less what acting cost, less the billing that walked
```

**That batch runs above the mean, and this is the place to say so.** Seed 4242
gives +28.3pp against a 30-batch mean of +24.4 with a standard deviation of 4.5
— nearly a full deviation high. It was picked arbitrarily before any of the
stability work existed, but "picked before I knew" is not something a reader
should have to take on trust. The distribution is the claim; the single batch is
the thing you can watch run.

**Nearly a third of gross recovery is revenue that arrived anyway.** Every
vendor in this category reports the gross figure and calls it attribution. The
published baseline for businesses running *no* dunning automation at all is
20–31%, and Stripe Smart Retries audits at 25–35% — so a large part of what any
tool claims is money that was coming regardless. Nobody subtracts it.

Subtracting it is the whole project.

```bash
npm install && npm test && npm run batch
```

127 tests, about 15 seconds, no network, no API key, no runtime dependencies.

---

## Is the estimator honest

A hold-out arm is an *estimate* of what was caused. Because this world is
synthetic, every record can also be run down both branches, which gives the
exact counterfactual per record. A real merchant can never do that.

So the question is whether the estimator tells the truth about a truth it
cannot see:

```
                  oracle, per record    hold-out estimate    95% interval
lift by count               +25.3pp              +28.3pp    +18.6pp to +37.9pp
lift by value               +34.7pp              +41.5pp    +29.7pp to +52.9pp
```

The truth falls inside the interval. This is asserted as a test, not merely
printed — `the reported interval contains the truth` in `lib/run.test.ts`.

One batch proves nothing about an interval, though, so `npm run stability` does
it thirty times:

```
  the truth fell inside the reported 95% interval in 30 of 30 batches
  mean interval width 23.3pp
```

**Thirty out of thirty is too good, and that is worth stating rather than
celebrating.** At 95% nominal coverage, a clean sweep of thirty happens about
one time in five by chance, so the result is consistent with the claim — but
paired with a mean width of 23pp, the honest reading is that these intervals are
conservative rather than sharp. At n=300 the Wald interval is wider than it needs
to be. That is the right direction to err for a number a merchant will act on,
and it is not the same as being precise.

The oracle is the part that stays in the simulation. The estimator is the part
that transfers to a real merchant, and across thirty batches it has been shown to
be honest about a fact it was denied.

---

## When the world is not the one it learned

Held out by seed controls for sampling and nothing else. A real merchant's
population differs in ways a reshuffle never reproduces, so `npm run drift`
moves the parameters instead and re-runs against a world the model was never
shown — with the model file untouched.

```
  world                        diagnosis      lift       net caused
  as fitted                      73.0%    +24.5pp       ₹77,083
  more dead mandates             70.0%    +30.2pp     ₹1,06,173
  wealthier customers            63.5%    +13.7pp       ₹43,976
  a stickier world               71.0%    +22.8pp       ₹76,119
  a looser world                 68.3%    +23.4pp       ₹54,987
  a different payroll calendar   73.0%    +22.9pp       ₹84,478
  churn epidemic                 62.5%    +21.7pp       ₹77,304
  everything at once             62.5%    +17.6pp       ₹55,528
```

**The lift never collapses.** It stays positive everywhere, from +13.7 to +30.2.
Under combined drift the diagnosis loses ten points of accuracy while the lift
loses seven — the method degrades more slowly than the model underneath it,
because most of the value is in *when* it acts rather than in being right about
why.

**Moving the entire payroll calendar eleven days barely registers.** Diagnosis
unchanged, lift +22.9pp. That is the payday design validating itself: each
customer's salary date is inferred from their own observed recoveries, not read
off the learned population prior, so shifting the population hardly matters. It
was built that way for accuracy; the robustness was a consequence rather than a
plan.

**The honest bad case is a wealthier customer base, at +13.7pp.** Where balance
is rarely the problem, the mechanism this whole method rests on has less to work
on. This is worth less to that merchant, and there is no reading of the table
that says otherwise.

---

## The result worth arguing with

The same 400 records, run under three policies. Not an experiment — a simulation
can run one population three ways and a merchant cannot — but it is the only way
to show what the gates are for.

`greedy` is not a straw man. It is the policy you get when the objective is
"recover more" and nothing else is written down: re-present every day, message
every day, never stop.

```
policy      recovered      spent      walked            net caused   refused by gates
control         26.8%     ₹2,100      0 (₹0)              ₹-2,100                  0
planner         61.5%     ₹1,381      4 (₹10,996)         ₹97,222                  0
greedy          39.1%     ₹3,220    129 (₹1,07,121)      ₹-71,529              3,534
```

**The agent that maximises recovery recovers less.** Greedy spends all three
NPCI retries by day four, before most blocking conditions have cleared, and
chases people until they stop listening — at which point nothing recovers them.
It destroys ₹71,529.

---

## How it works

A failed recurring debit is not one problem. It is seven, they are invisible in
the decline code, and the right action differs for each.

### 1. The control arm is not an empty arm

A cleared condition is not a recovered payment. The salary lands and nothing
happens, because nobody re-presented the debit. Money moves when **both** are
true: the block lifts, *and* something re-presents on or after that day.

So the control arm is the rail's own schedule — days 1, 3 and 7, being the one
execution attempt plus the three retries NPCI permits per mandate, spaced the
way published dunning guidance recommends when nothing is known about the
customer. That is what any claimed recovery has to beat.

### 2. Diagnosis is counted, not prompted

Seven hidden causes, deliberately many-to-many with the decline codes. An
expired card under an e-mandate reports `CARD_EXPIRED`, but the mandate died
with it. An issuer timing out on a balance check reports `ISSUER_UNAVAILABLE`,
so "the rail was down" and "there was no money" share a wire message.

The posterior is a naive-Bayes count over evidence a merchant actually holds:
rail, decline codes, tenure, prior recovered failures, and a survival term — a
retry that failed on day *d* says the block had not lifted by day *d*.

Fitted on seed 101, reported on seed 909, which it has never seen:

```
top-cause accuracy            72.5%     (majority-class baseline 43.3%)
expected calibration error     2.25%
```

Calibration is the property that matters. A number that is merely *ranked*
correctly cannot be multiplied by a rupee amount; one that is calibrated can.
When this says seventy per cent it is right about seventy per cent of the time,
and that is what makes the next step arithmetic instead of vibes.

### 3. The schedule is a dynamic program, not a heuristic

There are three retries, ever. Spending one on day 1 against a thin balance
whose salary lands on the 22nd is not a wasted API call — it is a retry that is
no longer available on the 22nd. A fixed schedule cannot represent that thought.

So the action is the solution to a finite-horizon dynamic program over
`(day, retries left, contacts left, last failure, contact cooldown)`, re-solved
as belief updates. Belief at any node is **exact**, not approximated: "a retry
failed on day *d*" is precisely the survival term, so the posterior is the
day-zero prior reweighted by survival and by one factor of `(1 − respond)` per
ignored ask.

### 4. The payday is where the lift comes from

The largest cause is a thin balance, at 43.6% of the batch. A thin balance is
not a permanent condition; it is a wait, and the length of the wait is a date
the merchant does not hold.

What the merchant *can* see is the day of the month on which this customer's
previous failures were eventually paid — they watched the money arrive. About
45% of thin-balance customers have at least one such observation. That becomes a
posterior over their salary date, and that replaces the population clearing
curve with the customer's own.

One real record, from the run:

```
THIN_BALANCE  ₹149  block lifts d10  knows payday: 3rd   →   d9 re-present, d10 re-present
```

It waits nine days doing nothing and strikes on the day the balance lands. The
default 1/3/7 schedule misses that record entirely.

### 5. Silence is the only handle on churn

Silent churn is 6.8% of the batch and its day-zero recall is **0.6%**. It is
genuinely invisible in a decline code: it arrives wearing the costume of every
soft failure.

It cannot be diagnosed, only elicited. Each correctly targeted ask that goes
unanswered is evidence against every cause that would have produced a reply:

```
                          churn recall    churn precision
day 0, nothing asked              0.8%              64.3%
day 7, two asks ignored          34.2%              27.8%
day 18, four asks ignored        51.9%              21.9%
```

Recall climbs and precision collapses. At the point the agent can find half the
churners it is wrong about four in five of the people it names — **which is why
the stopping rule is an expected-value calculation and not a churn detector.**
Churn belief is one term in the arithmetic, never a switch.

---

## Where the model is, and where it deliberately is not

Two jobs. Neither is a decision.

**Writing to the customer.** The model drafts; `check()` in `lib/message.ts`
decides whether the draft may be sent. Six clauses, each preventing a failure a
model actually commits:

- every digit in the message must come from the amount we supplied — this one
  clause catches invented deadlines, invented order numbers and invented
  balances;
- exactly one link placeholder, never zero and never two;
- the amount stated exactly as given;
- under 320 characters;
- no threat register — legal action, credit scores, "urgent", "immediately". A
  model asked to write about an overdue payment reaches for this unprompted,
  and the RBI Fair Practices Code forbids it.

A draft failing any clause is discarded for a template. Every template passes
the same editor, pinned by a test across each kind, language and amount, so the
worst message this system can send is a correct dull one.

**Reading replies.** Contested, so both were built and both are scored on 39
hand-written English/Hinglish replies. `npm run replies`:

```
  keyword matcher   76.9%  (30/39)      on the 14 marked hard: 64.3%
  language model    97.4%  (38/39)      on the 14 marked hard: 92.9%
                                        groq, openai/gpt-oss-120b
```

The model wins, decisively, and it wins where it should: `done`, `ok 15 ko`,
`next month 3rd`, `someone else used my card` — short, unpunctuated, mixed-script
messages a keyword list cannot reach. There is a test pinning the baseline above
70% so nobody can quietly weaken it to flatter the model.

The single miss is arguably the label rather than the model. *"I am not going to
pay for something I cancelled in 2 months ago"* is labelled `disputes`; the model
read `cancel_request` at 0.93. Someone billed for a subscription they cancelled
is doing both, and either reading routes the record to a human, so the
operational consequence is the same.

The validator is stricter than the classifier. A promise to pay on the 7th is
accepted only if the customer literally wrote a 7 — no inference. Below 0.55
confidence the reading is discarded and it goes to a person.

**And where it is not.** Diagnosis is a calibrated posterior. Scheduling is a
dynamic program. Both were candidates for a model and both are better as
arithmetic, because arithmetic can be calibrated and a model's stated confidence
answers to nothing.

### The claim this project will not make

The measured batch uses templates, not model drafts.

The simulated customer does not read. Whether they respond is drawn from the
cause of their failure, not the wording of the message. This project therefore
**cannot** measure whether better copy recovers more money, and any figure
saying so would be an artefact of a probability I chose and then rediscovered.

The model earns its place on the two things that can be checked. That is a
smaller claim than "AI improves recovery by n%", and it is one that holds.

---

## The Razorpay edge

The decline codes this project reasons about are **Razorpay's own**, not
categories invented here. That is what makes the diagnosis mean anything
outside the simulation. `npm run codes` prints the whole table:

```
insufficient_funds          -> INSUFFICIENT_FUNDS      the account did not have the money at the moment of debit
bank_technical_error        -> ISSUER_UNAVAILABLE      downtime at the customer's bank
card_expired                -> CARD_EXPIRED            the saved card is past its expiry
transaction_limit_exceeded  -> PAYMENT_LIMIT_EXCEEDED  the customer hit a per-day or per-transaction ceiling
invalid_vpa                 -> MANDATE_NOT_FOUND       JUDGEMENT: under a standing mandate, a VPA that has
                                                       stopped resolving is a dead mandate in all but name
```

Two things about that table matter more than its contents.

**Reasons it cannot read become exceptions, never nearest guesses.** A new
Razorpay reason, or an undocumented one like `credit_failed`, produces an
exception carrying the raw string. A confident wrong answer here would enter a
calibrated posterior and corrupt it with nothing looking wrong.

**Customer-present reasons are refused on principle.** `payment_cancelled` and
`payment_timed_out` describe somebody sitting at a checkout. A recurring debit
has no customer present, so seeing one against a mandate means the integration
is wrong, not the customer.

### It runs against the real API

`npm run rzp` checks the account read-only. `npm run rzp:demo -- --write` takes
the batch's own decisions and executes the ones that were "send a payment link"
against Razorpay's test-mode API — a real call, a real `plink_` id, a real URL:

```
record 42000085  ₹2,999
  decided   day 0, 42% chance this is the ask that fixes it
  worth     ₹2,025 against ₹0 to stop
  believed  OVER_CEILING at 64%
  message   [model] Automatic payment ₹2,999 ke liye fail ho gaya hai, isliye
            aap seedha is link se payment kar sakte hain {{LINK}}
  created   plink_TUpE5KS8dcP4Ku  created
  url       https://rzp.io/rzp/waV3Zsi
```

Only decisions that **passed the gates** are sent. An action that was refused is
not an action, and putting it on the rail anyway would make the gates
decorative. The `reference_id` carries our record id, so what the agent decided
can be reconciled against what the rail did rather than matched up by guesswork
afterwards.

Two honest notes. The population is simulated, so this shows the agent's actions
are ones the rail accepts in the shape it wants — not that it recovered real
money. And **Subscriptions and Plans return 401 on this account while payments,
orders, payment links and settlements return 200**, which means the product is
not enabled rather than the key being wrong. The subscription test-charge path —
the natural source of real `payment.failed` events — is therefore wired and
untested against a live account.

Nothing writes by default: `rzp:demo` is a dry run unless passed `--write`. A
script that writes to somebody's account by default is one that will eventually
write to the wrong account.

Webhook signatures are verified against the **raw bytes** — parse the JSON first
and the bytes you hash are no longer the bytes that were signed. There is a test
for exactly that mistake.

`npm run webhook` starts a receiver that refuses to boot without a secret, on
the grounds that an endpoint skipping verification is an endpoint anyone can
post to.

## A model choosing the actions

Everything above says diagnosis and scheduling are better as arithmetic than as
a language model. That was a judgement, asserted — and assertion is exactly what
this project refuses to take from anybody else.

So the model was given a real turn. Each day it is handed one record's
observable state and a typed tool surface, and it picks the action. Same world,
same gates, same records, same measurement. It is told the constraints — the
retry budget, the contact spacing, the horizon — because a comparison where one
side is kept ignorant of the rules measures the briefing rather than the
reasoning. `npm run llm-arm`:

```
policy       recovered   by value   spent   walked  refused   net caused
control         31.7%      37.3%     ₹308      0        0        −₹308
planner         45.0%      57.5%     ₹210      0        0       ₹7,782
greedy          38.3%      38.2%     ₹470     19      527     −₹12,355
llm_agent       18.3%      16.4%     ₹119      4        0      −₹9,457
```

**The model came last, below even the rail's fixed schedule.** But "the model is
bad at this" is the lazy reading and it is not what happened. Here is what it
actually chose, across 1,166 decisions:

```
wait                        1075   92.2%
retry_debit                   31    2.7%
send_payment_link             20    1.7%
request_new_mandate           19    1.6%
remind                        12    1.0%
request_instrument_update      6    0.5%
give_up                        3    0.3%
```

And its own stated reasons for waiting:

> *"Insufficient funds likely temporary; wait before using a retry"*
> *"insufficient funds may clear soon, preserve retries for later attempts"*

**That reasoning is correct.** It is the same insight the planner has — do not
burn a retry on a balance that has not been topped up yet. The model knew what
kind of thing was going on. What it could not do was turn that instinct into a
*date*, because that needs the payday posterior and an expected-value comparison
across 21 days and four budget states. So it waited, and waited, and reached the
horizon still holding most of its budget: 31 re-presentments spent out of 180
available.

It also produced **zero refusals**. It never broke a rule, never over-contacted
anybody, never proposed anything the gates had to stop. It was perfectly
well-behaved and it simply never acted at the right moment.

That is a better argument for this architecture than my assertion was. The model
is good at *recognising* and weak at *timing under a budget* — which is exactly
why it reads customer replies here at 97.4%, and why a dynamic program does the
scheduling.

**What this is not.** It is one model, one prompt, with no prompt iteration, on
60 records, using a free-tier open model rather than a frontier one. It is not
evidence that language models cannot plan. It is evidence that *this* planning
problem, briefed *this* way, is one where an unaided model underperforms a fixed
schedule — and that the failure mode is over-caution rather than recklessness,
which is the opposite of what the greedy arm suggests to expect.

Every decision is written to `data/llm-traj.json` as a transcript, so the whole
arm replays exactly with no key and no network — 1,166 decisions in seven
seconds rather than twenty-five minutes.

One honest note on variance. Before that transcript existed, two independent
live runs of this arm landed at 16.7% and 18.3%. That gap is one record out of
sixty, and it is not model temperature — the calls are made at zero. It is a
transient API failure degrading one decision to a wait and forking the record's
path from there. The transcript removes it: the arm is now exactly reproducible,
and the figures above are the ones anybody can regenerate.

---

## The gates

Ordinary code, no model anywhere near it, each rule carrying its source. Every
refusal in the ledger names both.

| rule | what it says | source |
|---|---|---|
| `npci_retry_budget` | one execution attempt plus at most three retries per mandate | NPCI UPI Autopay retry rules |
| `autopay_window` | debits processed before 10:00, 13:00–17:00, after 21:30 only | NPCI non-peak processing windows |
| `pre_debit_notice` | notification at least 24 hours before the debit | RBI Digital Payments — E-Mandate Framework, 2026 |
| `afa_ceiling` | above ₹15,000 needs AFA; ₹1,00,000 for insurance, mutual funds, credit-card bills | same |
| `contact_hours` | nothing before 08:00 or after 19:00 | RBI Fair Practices Code, recovery agent conduct |
| `contact_spacing` | at least three days between messages | FPC forbids harassment without setting a number; this one is ours and is stated as ours |
| `contact_ceiling` | contacts to one customer in one cycle are capped | same |
| `idempotent` | the same action never runs twice on the same record on the same day | a duplicated debit is a refund and an apology |
| `horizon`, `stopped` | fixed before the run; a stopping rule you can reverse is not one |  |

Two things make these controls rather than paragraphs in a prompt. Responsibility
for an outsourced recovery agent sits with the regulated entity, so "the model
agreed not to" is not a defence. And a refused action is *evidence*: it produces
a ledger line naming the rule and where it comes from.

Every rule has a test proving it **refuses**, and the coverage check compares
the rule registry against the table of refusal cases — so a rule added without
one fails the build rather than shipping unexercised.

---

## What is fitted, and on what

Three parameters were chosen by looking at data. All three are declared, and
none was tuned on the batch the headline comes from.

**Cause prevalence** was fitted so the untouched control arm reproduces the
published no-automation benchmark. It lands at 29.1% by count and 29.0% by
value against a 20–31% band. This is legitimate calibration and it is also the
single assumption every number here rests on. `npm run calibrate`.

**The diagnosis model** is fitted on seed 101 (60,000 records) and reported on
seed 909. `npm run calibration`.

**The contact shadow price** was swept on tuning seed 777 over 1,200 records and
never on 4242. `npm run sensitivity`:

```
₹0        net -₹73,025    3,689 messages, 384 customers alienated
₹320      net ₹2,14,112     281 messages,  24 alienated   ← chosen
₹1,280+   net ₹1,88,314       0 messages,   0 alienated
```

Two things there matter more than the optimum. Priced at zero, the agent is
**net negative** — making contact expensive to itself is what makes it work at
all. And past ₹1,280 it stops messaging entirely and becomes a retry-only agent
still worth ₹1,88,314, so **the entire case for contacting anybody is the
₹25,798 between that floor and the peak: about 14%.** That is a good deal
smaller than the gross figure a dunning vendor puts on a slide.

---

## Limits

- **It is a simulation.** The world is a model I built, calibrated to published
  Indian payment figures, and it is not a market. The estimator is the part
  designed to transfer; the numbers are about this world.
- **The prevalence table is fitted to hit a published band.** Stated above,
  stated in `lib/world.ts`, and it is the load-bearing assumption.
- **The 21-day horizon structurally cannot recover** a customer whose payday
  falls more than 21 days after the failure. Widening it would recover them and
  would move every number here, so the horizon is fixed before the run rather
  than chosen afterwards. There is a test for this.
- **Alienated customers are costed at one billing cycle each.** A floor, not an
  estimate — a subscriber who leaves takes every future cycle with them.
  Understating it flatters the agent least.
- **The planner's model of the world is not the world's.** It prices a reminder
  as working 12% of the time; the world only lets a reminder work on someone who
  already has the money. That misspecification is real and is not corrected for.
- **The Razorpay client has no test behind it**, because it needs a key. The
  parts that do not — signature verification and the decline-code mapping — are
  tested, and nothing else in the repo depends on the client. `npm run batch`
  never touches it.
- **The model's contribution to recovery is unmeasurable here**, by
  construction — see above. Its 97.4% on reply reading is measured; its effect
  on money is not, and is not claimed.

---

## Running it

```bash
npm install
npm test              # 127 tests, offline, no keys
npm run batch         # the headline run, seed 4242
npm run report        # writes report.html — one file, no server needed
                      #   hero interval · stability strip · attribution waterfall
                      #   diverging policies · per-record timeline and audit trail
                      #   search, sort, keyboard (/ j k enter), light/dark/auto
npm run view          # or serve it at localhost:4242

npm run stability     # the same method across 30 independent seeds
npm run calibrate     # does the control arm match the published benchmark
npm run calibration   # diagnosis accuracy and calibration, held out
npm run sensitivity   # the contact-price sweep, on the tuning seed
npm run replies       # keyword matcher vs model, on labelled replies
npm run probe         # what the planner decides, grouped by what was really wrong
npm run message       # what the model drafts, and what the editor refuses
npm run silence       # how belief in churn moves as asks go unanswered
npm run rules         # every gate and its source
npm run codes         # how Razorpay's decline reasons are read, and which are refused
npm run llm-arm       # a language model choosing the actions, against the other three
npm run rzp           # check the test account, read-only
npm run rzp:demo      # what would be sent to the rail (add -- --write to send it)
npm run train         # refit the diagnosis model

RAZORPAY_WEBHOOK_SECRET=... npm run webhook   # receive real test-mode webhooks
```

Optional, and free: set `GROQ_API_KEY` (30 requests a minute, 14,400 a day, no
card) or `GEMINI_API_KEY`. Every response is cached to disk **and committed**,
so `npm run batch` replays real model answers with no key, no network and no
cost.

---

## Layout

```
lib/
  types.ts       the domain, split into what a merchant sees and what is true
  world.ts       seven causes, their prevalence, and the sources for each constant
  generate.ts    draws a batch and the truth underneath it
  outcome.ts     the physics: a block lifting is not a payment arriving
  learn.ts       fits the diagnosis model on labelled history
  diagnose.ts    the calibrated posterior. No model involved
  payday.ts      this customer's salary date, from the days they paid before
  plan.ts        the dynamic program
  gates.ts       nine rules, each with its source
  policy.ts      what may be proposed, and the state a gate needs
  ledger.ts      every decision, allowed or refused, with the reasoning
  run.ts         the loop; all three policies through the same gates
  measure.ts     gross, lift, net, and the oracle check
  llm.ts         provider, PII guard, committed disk cache
  message.ts     the model drafts, the editor decides
  reply.ts       typed readings, validated harder than they are classified
  razorpay.ts    signature verification, the decline-code mapping, the client
```

`lib/boundary.test.ts` enforces the one rule the whole measurement rests on:
nothing on the agent side may read the hidden state. The allowlist is inverted —
a file added tomorrow is on the agent side by default and fails until somebody
decides otherwise in a diff, with a stated reason.

---

## What broke

[`DECISIONS.md`](DECISIONS.md) is the log, written as it happened. The short
version of the ones that changed the design:

- **The control arm was wrong for a day.** `selfHealDay` treated a cleared
  condition as a recovered payment. Fixing it turned the project from a
  curiosity into a mechanism.
- **Three planner tests failed and the agent was right in all three**, including
  refusing to hold a retry for a payday beyond the horizon — which is now a
  test documenting a real limitation.
- **The same cost was counted twice**, as both the planner's price for a message
  and a ledger line. Splitting it moved the tuned optimum and turned the
  free-contact case from merely poor to net negative.
- **The anti-hallucination check was discarding real promises.** `\b15\b` does
  not match "the 15th", so the guard against invented dates was also throwing
  away the most common form of the one reading that changes the plan.
- **Greedy quietly became the control policy.** A refactor put a null check
  first; greedy has no planner, so it fell through. Nothing looked wrong except
  one test that pinned an effect rather than an implementation.

---

## Prior work

[BATCH](https://batchscan.vercel.app) — 36,000 lines, 972 tests, a food-label
scanner built on the same discipline: show the source for every claim, never
present a composite without its components, state uncertainty rather than
hiding it, and never let an absence of evidence read as a pass.
