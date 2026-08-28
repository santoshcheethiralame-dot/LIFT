# LIFT

### Every dunning tool tells you how much it recovered. None of them subtract the money that was arriving anyway.

A revenue-recovery agent that reports what it **caused** — measured against a
control arm that is left completely alone, with the cost of getting it charged
against the same ledger.

[![ci](https://github.com/santoshcheethiralame-dot/LIFT/actions/workflows/ci.yml/badge.svg)](https://github.com/santoshcheethiralame-dot/LIFT/actions)

**Razorpay AI Buildathon · Track 03, AI Revenue Recovery**

```bash
git clone https://github.com/santoshcheethiralame-dot/LIFT && cd LIFT
npm install && npm test && npm run batch
```

127 tests, ~15 seconds, **no network, no API key, zero runtime dependencies.**

---

## Contents

- [The claim](#the-claim) · [Why it is a claim and not a number](#why-it-is-a-claim-and-not-a-number)
- [How it works](#how-it-works) · [The boundary](#the-boundary) · [The physics](#the-physics) · [The pipeline](#the-pipeline)
- [Four policies](#four-policies-one-world) · [The model's turn](#the-models-turn)
- [Is the estimator honest](#is-the-estimator-honest) · [When the world changes](#when-the-world-is-not-the-one-it-learned)
- [Where the model is, and is not](#where-the-model-is-and-where-it-is-not)
- [The gates](#the-gates) · [The Razorpay edge](#the-razorpay-edge)
- [What is fitted](#what-is-fitted-and-on-what) · [Limits](#limits)
- [Usage](#usage) · [Layout](#layout) · [What broke](#what-broke)

---

## The claim

Across **30 independent batches**, this method causes a mean **+24.4 percentage
points** of recovery.

```
lift by count, 30 batches of 300 records

  mean      +24.4pp     median +25.1pp     range +13.7pp to +32.1pp     sd 4.6pp
  oracle    +24.9pp     the true per-record counterfactual, same batches
```

The estimator is nearly unbiased: it reports **+24.4** where the truth is
**+24.9**. `npm run stability`.

One batch in full — seed 4242, 400 records, `npm run batch`:

```
                        n      recovered      by value      gross        spent
control (untouched)   138          29.0%         19.5%    ₹17,560         ₹728
treatment (the agent) 262          57.3%         61.0%  ₹1,37,800         ₹931

  lift by count      +28.3pp   95% CI +18.6pp to +37.9pp
  lift by value      +41.5pp   95% CI +29.7pp to +52.9pp

  gross recovered    ₹1,37,800   what a dunning tool would invoice for
  of which unearned      32.0%   the control arm collected this without us
  net lift             ₹81,835   caused, less cost, less the billing that walked
```

**That batch runs above the mean, and this is the place to say so.** Seed 4242
gives +28.3pp against a 30-batch mean of +24.4 with a standard deviation of 4.6
— nearly a full deviation high. It was picked arbitrarily before the stability
work existed, but *"picked before I knew"* is not something a reader should have
to take on trust. The distribution is the claim; the single batch is the thing
you can watch run.

### Why it is a claim and not a number

The published baseline for businesses running **no** dunning automation at all
is 20–31%. Stripe Smart Retries audits at 25–35%. So a large share of every
recovery figure in this market is money that was coming regardless — and nobody
subtracts it.

Subtracting it is the whole project.

```mermaid
flowchart LR
    G["Gross recovered<br/>₹1,37,800"] --> U["− Unearned<br/>₹44,038"]
    U --> C["− Cost of acting<br/>₹931"]
    C --> W["− Billing that walked<br/>₹10,996"]
    W --> N["Net lift<br/>₹81,835"]

    style G fill:#2B4ACF,color:#fff
    style N fill:#0B7D57,color:#fff
    style U fill:#A0221A,color:#fff
    style C fill:#A0221A,color:#fff
    style W fill:#A0221A,color:#fff
```

---

## How it works

A failed recurring debit is not one problem. It is **seven**, they are invisible
in the decline code, and the right action differs for each.

| cause | share | clears alone | control recovers | what actually fixes it |
|---|---|---|---|---|
| `THIN_BALANCE` | 43.6% | 74.1% | 29.2% | a re-presentment timed to the salary |
| `RAIL_DEGRADED` | 13.3% | 100% | 100% | nothing — it fixes itself in hours |
| `MANDATE_DEAD` | 11.4% | 0% | 0% | asking for a fresh mandate |
| `ISSUER_RISK_BLOCK` | 11.5% | 34.4% | 15.2% | a different rail |
| `NEEDS_CUSTOMER_ACTION` | 7.8% | 21.3% | 8.9% | asking them to replace the instrument |
| `SILENT_CHURN` | 6.8% | 0% | 0% | nothing — contact costs goodwill |
| `OVER_CEILING` | 5.5% | 28.4% | 11.2% | a link carrying AFA |

Decline codes are deliberately **many-to-many** with causes, and every overlap
is a real one:

- a card e-mandate whose card expired reports `CARD_EXPIRED`, but the mandate
  died with it — treating it as "ask them to update the card" leaves it dead;
- a mandate at the end of its validity reports `MANDATE_EXPIRED` identically to
  a revoked one, and is the opposite situation;
- an issuer timing out on a balance check reports `ISSUER_UNAVAILABLE`, so *"the
  rail was down"* and *"there was no money"* share a wire message.

A test asserts no code maps to exactly one cause. If one did, the whole problem
would collapse into a lookup table.

### The boundary

Everything rests on keeping two things apart: what a merchant can **see**, and
what is **true**.

```mermaid
flowchart TB
    subgraph SIM["SIMULATOR SIDE — knows why the payment failed"]
        W["world.ts<br/>cause profiles"]
        G["generate.ts<br/>draws a batch + the truth"]
        O["outcome.ts<br/>a block lifting ≠ money"]
        L["learn.ts<br/>fits on labelled history"]
        R["run.ts<br/>resolves actions, answers<br/>only as a rail would"]
    end

    subgraph AG["AGENT SIDE — knows what a dashboard holds"]
        D["diagnose.ts<br/>posterior over causes"]
        P["payday.ts<br/>this customer's salary date"]
        PL["plan.ts<br/>the dynamic program"]
        GA["gates.ts<br/>nine rules, deterministic"]
        LE["ledger.ts<br/>every decision, with reasoning"]
    end

    L -->|"models/causes.json"| D
    R -->|"a decline code and a date"| D
    D --> PL
    P --> PL
    PL --> GA
    GA --> LE
    LE -->|"a proposal"| R
    R --> M["measure.ts<br/>gross · lift · net · oracle check"]
```

`lib/boundary.test.ts` enforces this, and the allowlist is **inverted**: a file
is forbidden from touching the hidden state *unless named*, with a stated
reason. A file added tomorrow is on the agent side by default and fails the
build until somebody decides otherwise in a diff. Getting that the other way
round is how a lift figure quietly becomes a measurement of nothing.

Training may see labels; inference may not. A merchant *does* eventually learn
why a payment failed, and fitting on that history is ordinary practice. What
leaves `learn.ts` is a JSON file of estimated probabilities, and that file is all
the agent ever reads.

### The physics

One rule holds the whole project up:

```mermaid
flowchart LR
    A["The block lifts<br/>(salary lands, issuer returns)"] --> C{"Both true?"}
    B["Something re-presents<br/>on or after that day"] --> C
    C -->|yes| M["Money moves"]
    C -->|no| X["Nothing happens"]

    style M fill:#0B7D57,color:#fff
    style X fill:#A0221A,color:#fff
```

**Both halves.** A cleared condition is not a recovered payment — the salary
lands and nothing happens, because nobody presented the debit.

That is why the control arm is **not silence**. It is the rail's own schedule:
days 1, 3 and 7, being one execution attempt plus the three retries NPCI
permits, spaced the way published guidance recommends when nothing is known.
That is what any claimed recovery has to beat.

`outcome.ts` and `run.ts` implement this twice, independently, and a test
asserts they agree.

### The pipeline

```mermaid
flowchart TD
    F["A payment fails"] --> DI["Diagnose<br/>naive Bayes over observable evidence"]
    DI --> PA["Payday posterior<br/>from this customer's past recoveries"]
    PA --> DP["Plan<br/>finite-horizon dynamic program"]
    DP --> Q{"Gates"}
    Q -->|refused| RJ["Ledger entry: refused<br/>rule + source recorded<br/>no budget spent"]
    Q -->|allowed| AC["Execute against the rail"]
    AC --> OB["Observe: declined, paid, delivered"]
    OB --> DI
    RJ --> DI
    DP -->|"nothing beats stopping"| ST["Close the record"]

    style Q fill:#B08016,color:#fff
    style RJ fill:#A0221A,color:#fff
    style ST fill:#3B4250,color:#fff
```

**1 · Diagnose — counted, not prompted.** A posterior over seven causes given
rail, decline codes, tenure, prior recovered failures, a survival term (a retry
that failed on day *d* says the block had not lifted by day *d*), and silence
(each correctly-targeted ask that goes unanswered).

Fitted on seed 101, reported on seed 909, never seen:

```
top-cause accuracy            72.5%     (majority-class baseline 43.3%)
expected calibration error     2.25%
```

Calibration is the property that matters. A number that is merely *ranked*
correctly cannot be multiplied by a rupee amount; a calibrated one can. That is
what makes the next step arithmetic instead of vibes.

**2 · The payday is where the lift comes from.** The largest cause is a thin
balance — and that is not a permanent condition, it is a *wait*, whose length is
a date the merchant does not hold.

But the merchant **has watched this customer's previous failures get paid**.
About 45% of thin-balance customers have at least one such observation. Those
dates become a posterior over their salary date, replacing the population
clearing curve with the customer's own.

```
₹1,999 · paid on the 1st, three times · block lifts d9 · agent acts d8, d9 · recovered d9
```

It waits **eight days doing nothing** and strikes on the day the money lands.
Days 1/3/7 miss that record entirely.

**3 · Plan — a dynamic program, not a heuristic.** There are three retries,
ever. Spending one on day 1 against a balance whose salary lands on the 22nd is
not a wasted API call — it is a retry that is no longer available on the 22nd.

Solved over `(day, retries left, contacts left, last failure, contact cooldown)`.
Belief at any node is **exact**, not approximated: "a retry failed on day *d*" is
precisely the survival term.

**4 · Silence is the only handle on churn.** Silent churn is 6.8% of the batch
and its day-zero recall is **0.6%** — genuinely invisible in a decline code.

| | churn recall | churn precision |
|---|---|---|
| day 0, nothing asked | 0.8% | 64.3% |
| day 7, two asks ignored | 34.2% | 27.8% |
| day 18, four asks ignored | 51.9% | 21.9% |

Recall climbs, precision collapses. At the point the agent can find half the
churners it is wrong about four in five of the people it names — **which is why
the stopping rule is an expected-value calculation and not a churn detector.**

---

## Four policies, one world

```mermaid
flowchart LR
    subgraph P["Policies"]
        C["control<br/>days 1, 3, 7<br/>nobody contacted"]
        PL["planner<br/>this project"]
        GR["greedy<br/>recover more,<br/>nothing else"]
        LM["llm_agent<br/>a model picks<br/>each action"]
    end
    P --> GT["The same gates"]
    GT --> WD["The same world"]
    WD --> ME["The same measurement"]

    style GR fill:#A0221A,color:#fff
    style PL fill:#0B7D57,color:#fff
```

`greedy` is not a straw man. It is the policy you get when the objective is
"recover more" and nothing else is written down: re-present every day, message
every day, never stop.

**400 records:**

```
policy      recovered      spent      walked            net caused   refused by gates
control         26.8%     ₹2,100      0 (₹0)              ₹-2,100                  0
planner         61.5%     ₹1,381      4 (₹10,996)         ₹97,222                  0
greedy          39.1%     ₹3,220    129 (₹1,07,121)      ₹-71,529              3,534
```

> **The agent that maximises recovery recovers less.** Greedy spends all three
> NPCI retries by day four, before most blocking conditions have cleared, and
> chases people until they stop listening — at which point nothing recovers them.
> It destroys ₹71,529.

### The model's turn

Everything above says diagnosis and scheduling are better as arithmetic than as
a language model. That was a judgement, **asserted** — and assertion is exactly
what this project refuses to take from anybody else.

So the model got a real turn. Each day it is handed one record's observable
state and a typed tool surface, and it picks the action. Same world, same gates,
same records, same measurement. It is *told the constraints* — retry budget,
contact spacing, horizon — because a comparison where one side is kept ignorant
of the rules measures the briefing rather than the reasoning. `npm run llm-arm`:

```
policy       recovered   by value   spent   walked  refused   net caused
control         31.7%      37.3%     ₹308      0        0        −₹308
planner         45.0%      57.5%     ₹210      0        0       ₹7,782
greedy          38.3%      38.2%     ₹470     19      527     −₹12,355
llm_agent       18.3%      16.4%     ₹119      4        0       −₹9,457
```

**The model came last — below even the rail's fixed schedule.** But *"the model
is bad at this"* is the lazy reading, and it is not what happened. Here is what
it actually chose across 1,166 decisions:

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

**That reasoning is correct.** It is the planner's own insight, arrived at
independently. The model knew *what kind of thing* was going on. What it could
not do was turn that instinct into a **date** — that needs the payday posterior
and an expected-value comparison across 21 days and four budget states. So it
waited, and waited, and reached the horizon having spent 31 re-presentments out
of the 180 available to it.

It also produced **zero refusals**. It never broke a rule, never over-contacted
anybody, never proposed anything the gates had to stop. Perfectly well-behaved —
and it never acted at the right moment.

That is a better argument for this architecture than my assertion was: the model
is strong at *recognising* and weak at *timing under a budget*, which is exactly
why it reads customer replies here at 97.4% and why a dynamic program keeps the
schedule.

**What this is not.** One model, one prompt, no prompt iteration, 60 records, a
free-tier open model rather than a frontier one. Not evidence that language
models cannot plan. Evidence that *this* planning problem, briefed *this* way, is
one where an unaided model underperforms a fixed schedule — and that the failure
mode is **over-caution**, the opposite of what the greedy arm trains you to
expect.

Every decision is written to `data/llm-traj.json` as a transcript, so the arm
replays exactly with no key and no network — 1,166 decisions in seven seconds
rather than twenty-five minutes.

*One honest note on variance.* Before that transcript existed, two independent
live runs landed at 16.7% and 18.3% — one record in sixty. Not model
temperature, which is zero: a transient API failure degrades one decision to a
wait and forks the record's path from there. **A live run of a tool-calling agent
against a rate-limited endpoint is not reproducible by default.** The transcript
removes it, and the figures above are the ones anybody can regenerate.

---

## Is the estimator honest

A hold-out arm is an *estimate* of what was caused. Because this world is
synthetic, every record can also be run down **both** branches, giving the exact
counterfactual. A real merchant can never do that — so the question is whether
the estimator tells the truth about a truth it cannot see.

```
                  oracle, per record    hold-out estimate    95% interval
lift by count               +25.3pp              +28.3pp    +18.6pp to +37.9pp
lift by value               +34.7pp              +41.5pp    +29.7pp to +52.9pp
```

One batch proves nothing about an interval, so `npm run stability` does it
thirty times:

```
  the truth fell inside the reported 95% interval in 30 of 30 batches
  mean interval width 23.3pp
```

**Thirty out of thirty is too good, and that is worth stating rather than
celebrating.** At 95% nominal, a clean sweep of thirty happens about one time in
five by chance — so it is consistent with the claim. But paired with a mean
width of 23pp, the honest reading is that these intervals are **conservative
rather than sharp**. At n=300 the Wald interval is wider than it needs to be.
That is the right direction to err for a number somebody acts on, and it is not
the same as being precise.

The oracle stays in the simulation. The estimator is the part that transfers to
a real merchant, and across thirty batches it has been shown honest about a fact
it was denied. Asserted as a test — `the reported interval contains the truth` in
`lib/run.test.ts` — not merely printed.

---

## When the world is not the one it learned

Held out by *seed* controls for sampling and nothing else. `npm run drift` moves
the parameters instead — prevalence, clearing hazards, payroll calendar — and
re-runs against a population the model was never shown, **with the model file
untouched**.

| world | diagnosis | lift | net caused |
|---|---|---|---|
| as fitted | 73.0% | +24.5pp | ₹77,083 |
| more dead mandates — customers revoke twice as often | 70.0% | +30.2pp | ₹1,06,173 |
| wealthier customers — balance is rarely the problem | 63.5% | **+13.7pp** | ₹43,976 |
| a stickier world — nothing clears on its own | 71.0% | +22.8pp | ₹76,119 |
| a looser world — blocks lift faster than expected | 68.3% | +23.4pp | ₹54,987 |
| a different payroll calendar — salaries 11 days later | 73.0% | +22.9pp | ₹84,478 |
| churn epidemic — three times the silent churn | 62.5% | +21.7pp | ₹77,304 |
| everything at once | 62.5% | +17.6pp | ₹55,528 |

**The lift never collapses.** Under combined drift the diagnosis loses ten points
of accuracy while the lift loses seven — the method degrades more slowly than the
model underneath it, because most of the value is in *when* it acts rather than
in being right about why.

**Shifting the whole payroll calendar by eleven days barely registers.** Each
customer's payday is inferred from their own observed recoveries, not read off
the learned population prior. Built for accuracy; the robustness was a
consequence.

**The honest bad case is a wealthier customer base, at +13.7pp.** Where balance
is rarely the problem, the mechanism this rests on has less to work on. That
merchant should pay less for it.

---

## Where the model is, and where it is not

```mermaid
flowchart TD
    F["Failed payment"] --> D["diagnose.ts<br/>counted · calibrated"]
    D --> P["plan.ts<br/>dynamic program"]
    P --> G["gates.ts<br/>deterministic rules"]
    G --> A["Re-present"]
    G --> M["message.ts"]
    M -.->|"MODEL DRAFTS"| E["check() — the editor decides"]
    E --> S["Send"]
    S --> RP["reply.ts"]
    RP -.->|"MODEL READS"| V["validate() — the validator decides"]

    style D fill:#3B4250,color:#fff
    style P fill:#3B4250,color:#fff
    style G fill:#3B4250,color:#fff
    style M fill:#2B4ACF,color:#fff
    style RP fill:#2B4ACF,color:#fff
```

The model touches **text at the edges** and never the decision in the middle.

**Writing.** The model drafts; `check()` decides whether it may be sent. Six
clauses, each preventing a failure a model actually commits:

- **every digit in the message must come from the amount we supplied** — one
  clause that catches invented deadlines, order numbers and balances;
- exactly one link placeholder, never zero and never two;
- the amount stated exactly as given;
- under 320 characters;
- no threat register — legal action, credit scores, "urgent", "immediately". A
  model asked to write about an overdue payment reaches for this unprompted, and
  the RBI Fair Practices Code forbids it.

A failing draft is discarded for a template, and every template passes the same
editor — tested across each kind, language and amount — so the worst message
this system can send is a correct dull one.

**Reading.** Contested, so both were built and scored on 39 hand-written
English/Hinglish replies. `npm run replies`:

```
  keyword matcher   76.9%  (30/39)      on the 14 marked hard: 64.3%
  language model    97.4%  (38/39)      on the 14 marked hard: 92.9%
```

The model wins decisively, and where it should: `done`, `ok 15 ko`,
`next month 3rd`, `someone else used my card`. A test pins the baseline above
70% so nobody can quietly weaken it to flatter the model.

The single miss is arguably the label. *"I am not going to pay for something I
cancelled in 2 months ago"* is labelled `disputes`; the model read
`cancel_request` at 0.93. Someone billed for a subscription they cancelled is
doing both, and either reading routes to a human.

The validator is stricter than the classifier: a promise to pay on the 7th is
accepted only if the customer literally wrote a 7. Below 0.55 confidence the
reading is discarded and it goes to a person.

### The claim this project will not make

The measured batch uses **templates**, not model drafts.

The simulated customer does not read. Whether they respond is drawn from the
*cause* of their failure, not the wording. This project therefore **cannot**
measure whether better copy recovers more money, and any figure saying so would
be an artefact of a probability I chose and then rediscovered.

That is a smaller claim than "AI improves recovery by n%", and it is one that
holds.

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
| `contact_spacing` | at least three days between messages | the Code forbids harassment without setting a number; this one is ours and is stated as ours |
| `contact_ceiling` | contacts to one customer in one cycle are capped | same |
| `idempotent` | the same action never runs twice on the same record on the same day | a duplicated debit is a refund and an apology |
| `horizon`, `stopped` | fixed before the run | a stopping rule you can reverse is not one |

Two things make these **controls** rather than paragraphs in a prompt.
Responsibility for an outsourced recovery agent sits with the regulated entity,
so *"the model agreed not to"* is not a defence. And a refused action is
**evidence**: it produces a ledger line naming the rule and where it comes from.

Every rule has a test proving it **refuses**, and a coverage test compares the
rule registry against the table of refusal cases — so a rule added without one
fails the build rather than shipping unexercised.

> A refused debit spends **no** retry budget. Gating before the rail rather than
> after it is the entire reason refusing early is cheap.

---

## The Razorpay edge

The decline codes this project reasons about are **Razorpay's own**, not
categories invented here. `npm run codes`:

```
insufficient_funds          -> INSUFFICIENT_FUNDS      the account had no money at the moment of debit
bank_technical_error        -> ISSUER_UNAVAILABLE      downtime at the customer's bank
card_expired                -> CARD_EXPIRED            the saved card is past its expiry
transaction_limit_exceeded  -> PAYMENT_LIMIT_EXCEEDED  a per-day or per-transaction ceiling
invalid_vpa                 -> MANDATE_NOT_FOUND       JUDGEMENT: under a standing mandate, a VPA that
                                                       stopped resolving is a dead mandate in all but name
```

**A reason it cannot read becomes an exception, never a nearest guess.** A new
Razorpay reason, or an undocumented one like `credit_failed`, produces an
exception carrying the raw string. A confident wrong answer here would enter a
calibrated posterior and corrupt it with nothing looking wrong.

**Customer-present reasons are refused on principle.** `payment_cancelled` and
`payment_timed_out` describe somebody at a checkout. A recurring debit has no
customer present, so seeing one against a mandate means the integration is
wrong, not the customer.

**It runs against the real API.** `npm run rzp:demo -- --write` takes the batch's
own decisions and executes the payment-link ones against test mode:

```
record 42000085  ₹2,999
  decided   day 0, 42% chance this is the ask that fixes it
  believed  OVER_CEILING at 64%
  created   plink_TUpE5KS8dcP4Ku
  url       https://rzp.io/rzp/waV3Zsi
```

Only decisions that **passed the gates** are sent — an action that was refused is
not an action, and putting it on the rail anyway would make the gates
decorative. The `reference_id` carries our record id so the two ledgers
reconcile rather than being matched by guesswork.

Webhook signatures are verified against the **raw bytes**; parse the JSON first
and the bytes you hash are no longer the bytes that were signed. There is a test
for exactly that mistake. `npm run webhook` refuses to boot without a secret, on
the grounds that an endpoint skipping verification is an endpoint anyone can post
to.

*Two honest notes.* The population is simulated, so this shows the agent's
actions are ones the rail accepts in the shape it wants — not that it recovered
real money. And **Subscriptions and Plans return 401 on this account** while
payments, orders, payment links and settlements return 200, which means the
product is not enabled rather than the key being wrong; the subscription
test-charge path is therefore wired and untested live.

---

## What is fitted, and on what

Three parameters were chosen by looking at data. All three are declared, and
none was tuned on the batch the headline comes from.

**Cause prevalence** was fitted so the untouched control arm reproduces the
published no-automation benchmark. It lands at 29.1% by count and 29.0% by value
against a 20–31% band. Legitimate calibration — and the single assumption every
number here rests on. `npm run calibrate`.

**The diagnosis model** is fitted on seed 101 (60,000 records) and reported on
seed 909. `npm run calibration`.

**The contact shadow price** was swept on tuning seed 777 over 1,200 records and
never on 4242. `npm run sensitivity`:

```
₹0        net -₹73,025    3,689 messages, 384 customers alienated
₹320      net ₹2,14,112     281 messages,  24 alienated   ← chosen
₹1,280+   net ₹1,88,314       0 messages,   0 alienated
```

Two things there matter more than the optimum. Priced at zero the agent is **net
negative** — making contact expensive to itself is what makes it work at all.
And past ₹1,280 it stops messaging entirely and becomes a retry-only agent still
worth ₹1,88,314, so **the entire case for contacting anybody is the ₹25,798
between that floor and the peak: about 14%.** A good deal smaller than the gross
figure a dunning vendor puts on a slide.

---

## Limits

- **It is a simulation.** The world is a model calibrated to published Indian
  payment figures, and it is not a market. The *estimator* is the part designed
  to transfer; the numbers are about this world.
- **The prevalence table is fitted to hit a published band.** Stated above,
  stated in `lib/world.ts`, and it is the load-bearing assumption.
- **The 21-day horizon structurally cannot recover** a customer whose payday
  falls more than 21 days after the failure. Widening it would recover them and
  move every number here, so the horizon is fixed before the run rather than
  chosen afterwards. There is a test for this.
- **Alienated customers are costed at one billing cycle each** — a floor, not an
  estimate. A subscriber who leaves takes every future cycle with them, and
  understating it flatters the agent least.
- **The planner's model of the world is not the world's.** It prices a reminder
  as working 12% of the time; the world only lets a reminder work on someone who
  already has the money. That misspecification is real and uncorrected.
- **The Razorpay client has no test behind it**, because it needs a key. The
  parts that do not — signature verification, the decline-code mapping — are
  tested, and nothing else depends on the client.
- **The model's contribution to recovery is unmeasurable here**, by construction.
  Its 97.4% on reply reading is measured; its effect on money is not, and is not
  claimed.

---

## Usage

```bash
npm install
npm test              # 127 tests, offline, no keys
npm run batch         # the headline run, seed 4242
npm run report        # writes report.html — one file, no server needed
npm run view          # or serve it at localhost:4242
```

**The evidence commands** — each one produces a number quoted above:

```bash
npm run stability     # 30 independent seeds; interval coverage
npm run calibrate     # does the control arm match the published benchmark
npm run calibration   # diagnosis accuracy and calibration, held out
npm run drift         # eight worlds the model was never fitted on
npm run sensitivity   # the contact-price sweep, on the tuning seed
npm run llm-arm       # a language model choosing the actions
npm run replies       # keyword matcher vs model, on labelled replies
npm run probe         # what the planner decides, grouped by what was really wrong
npm run silence       # how belief in churn moves as asks go unanswered
npm run message       # what the model drafts, and what the editor refuses
npm run rules         # every gate and its source
npm run codes         # how Razorpay's decline reasons are read, and which are refused
npm run train         # refit the diagnosis model
```

**Against a real Razorpay test account:**

```bash
npm run rzp                       # check the account, read-only
npm run rzp:demo                  # what would be sent to the rail
npm run rzp:demo -- --write       # actually create the test-mode links
RAZORPAY_WEBHOOK_SECRET=... npm run webhook
```

**Keys are optional and free.** Copy `.env.local.example` to `.env.local`:

- `GROQ_API_KEY` — free, no card, 30 requests/minute
- `GEMINI_API_KEY` — fallback
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` — test mode only; the client
  **refuses to start** on a live key

Every model response is cached to disk **and committed**, so everything above
replays with no key, no network and no cost.

**The report** is a single self-contained HTML file — no framework, no server,
no dependencies. It carries the hero interval, the stability strip, the
attribution waterfall, the diverging policy bars, a 21-day timeline per record,
and the full audit trail. Search, sort, filter, deep links, keyboard (`/` `j`
`k` `enter`), light/dark/auto.

---

## Layout

```
lib/
  types.ts       the domain, split into what a merchant sees and what is true
  world.ts       seven causes, prevalence, and the source for each constant
  generate.ts    draws a batch and the truth underneath it
  outcome.ts     the physics: a block lifting is not a payment arriving
  learn.ts       fits the diagnosis model on labelled history
  diagnose.ts    the calibrated posterior — no model involved
  payday.ts      this customer's salary date, from the days they paid before
  plan.ts        the dynamic program
  gates.ts       nine rules, each with its source
  policy.ts      what may be proposed, and the state a gate needs
  ledger.ts      every decision, allowed or refused, with the reasoning
  run.ts         the loop as a coroutine; four policies, one set of physics
  measure.ts     gross, lift, net, and the oracle check
  llm.ts         provider, PII guard, committed disk cache
  llmagent.ts    a model choosing actions from a typed tool surface
  message.ts     the model drafts, the editor decides
  reply.ts       typed readings, validated harder than they are classified
  razorpay.ts    signature verification, decline-code mapping, the client
```

Four policies share the world — three synchronous, one that must be awaited. The
loop is a **generator**: it yields when it needs a decision and resumes when
handed one. `runRecord` feeds it directly; `runRecordAsync` awaits first. One
implementation of the physics, two ways of deciding — which is the only reason
four policies can appear in the same table.

Deeper detail in [ARCHITECTURE.md](ARCHITECTURE.md).

---

## What broke

[`DECISIONS.md`](DECISIONS.md) is the log, written as it happened. The ones that
changed the design:

- **The control arm was wrong for a day.** `selfHealDay` treated a cleared
  condition as a recovered payment. Fixing it turned the control arm from
  silence into the rail's own schedule, and the project from a curiosity into a
  mechanism.
- **Three planner tests failed and the agent was right in all three** — including
  refusing to hold a retry for a payday beyond the horizon, which is now a test
  documenting a real limitation.
- **The same cost was counted twice**, as both the planner's price for a message
  and a ledger line. Splitting it moved the tuned optimum and turned the
  free-contact case from merely poor into net negative.
- **The anti-hallucination check was discarding real promises.** `\b15\b` does
  not match "the 15th", so the guard against invented dates was also throwing
  away the commonest form of the one reading that changes the plan.
- **Greedy quietly became the control policy.** A refactor put a null check
  first; greedy has no planner, so it fell through. Everything ran and every
  number was plausible. One test caught it — the one that pinned an *effect*
  rather than an implementation.
- **The cache served a truncation for ever.** The key omitted `maxTokens`, so an
  empty response recorded under a 120-token cap was replayed as a valid answer
  under a 700-token one. Empty responses are now never cached at all.
- **A request cache cannot replay an agent trajectory.** One failed call is never
  cached, that decision degrades to a wait, and every request after it forks —
  so the "replay" silently becomes a fresh run. Found by timing: a cached replay
  of five records still took ninety-five seconds.
- **A log line is a claim about work, not proof of it.** Twice a success message
  stood in for evidence — a heredoc that reported success and left `run.ts`
  untouched, and a script that printed "written to data/llm-traj.json" while
  never writing it.

---

## Prior work

[BATCH](https://batchscan.vercel.app) — 36,000 lines, 972 tests, a food-label
scanner built on the same discipline: show the source for every claim, never
present a composite without its components, state uncertainty rather than hiding
it, and never let an absence of evidence read as a pass.

---

<sub>MIT licensed. Built for the Razorpay AI Buildathon, 2026.</sub>
