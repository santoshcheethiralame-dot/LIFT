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

## 2026-08-27 — The planner is a dynamic program, not a prompt

The obvious shape for this project is an LLM that looks at a failed payment and
decides what to do. That is the wrong tool twice over.

Diagnosis is a posterior over seven discrete causes given four weak signals, on
a problem with abundant labelled history. It is a counting problem, and
counting is the only version that can be *calibrated*: held out on a seed the
model never saw, top-cause accuracy is 73.2% against a 43.3% majority-class
baseline, with an expected calibration error of 1.98%. When it says seventy per
cent it is right about seventy per cent of the time, which is the property that
lets the number be multiplied by a rupee amount. A model asked the same
question returns something that sounds like a probability and answers to
nothing.

Choosing the action is a decision problem with a hard budget: three retries,
ever. It is solved as a finite-horizon dynamic program over
`(day, retries left, contacts left, last failure, last contact)`. Belief at any
node is exact rather than approximated, because "a retry failed on day d" is
precisely the survival term, so the posterior is the day-zero prior reweighted
by survival and by one factor of `(1 - respond)` per ignored ask.

The language model gets the two jobs it is actually better at than anything
else available: writing the message to a person, and reading what they write
back. Both narrow, both cached, both with a template fallback.

## 2026-08-27 — The payday is the mechanism

The largest cause in the batch is a thin balance, at 43%. A thin balance is not
a permanent condition, it is a wait, and the length of the wait is set by a
date the merchant does not hold.

What the merchant *can* see is the day of the month on which this customer's
previous failures were eventually paid, because they watched the money arrive.
About 45% of thin-balance customers have at least one such observation. That
turns into a posterior over their salary date, and the salary date turns into a
customer-specific clearing curve that replaces the population one.

Concretely: a customer who fails on the 5th and has twice been paid on the 3rd
is nineteen days from their money. The default schedule spends all three
retries in the first week and gets none of it. The agent waits nine days doing
nothing and strikes on the day the balance lands. That gap is the lift, and it
is not available to anything that retries on a fixed schedule.

## 2026-08-27 — Three tests failed and the agent was right in all three

Worth recording because the instinct is to trust the test.

**"It spent a retry in week one when the salary was three weeks out."** Six per
cent of the prior sat on causes that clear within hours. A retry costs two
rupees and had a one-in-a-hundred shot at a thousand. Probing once and holding
the rest is correct; the assertion of zero was too strong.

**"It messaged a customer about an issuer outage."** Only after the early
retries failed. A rail still failing on day five was never a two-hour outage,
and the survival term had already moved the belief elsewhere. What it must not
do is message while the outage is still the leading explanation, and it does
not.

**"It refused to hold a retry for a payday on the 30th."** The failure was on
the 5th. That is twenty-five days out and the horizon closes at twenty-one. No
re-presentment inside the window could ever have landed.

That last one is a genuine limitation and it is now a test that says so: a
merchant measuring recovery over three weeks structurally cannot recover the
customers who failed just after their salary arrived. Widening the horizon
would recover them and would also move every number in this repository, so the
horizon is fixed before the run and declared rather than tuned afterwards.

## 2026-08-27 — The greedy arm, and why the gates needed one

The first full batch ran clean and reported that **not one gate had ever
fired**. That is not reassuring, it is a hole. The planner is self-limiting: it
tracks its own budgets, so it never proposes anything illegal, and a gate that
never refuses is untested rather than proven safe.

So there is now a third policy. `greedy` is not a straw man — it is the policy
you get when the objective is "recover more" and nothing else is written down.
Re-present every day, message every day, never stop. Same world, same gates,
same ledger.

The result is the most useful thing this project has to say:

    policy      recovered    spent    alienated       net caused   refused
    control       26.8%     ₹2,100     0 (₹0)          ₹-2,100         0
    planner       61.5%     ₹1,381     4 (₹10,996)     ₹97,222         0
    greedy        39.1%     ₹3,220   129 (₹1,07,121)  ₹-71,529      3534

**The agent that maximises recovery recovers less.** Greedy burns all three
NPCI retries by day four, before most blocking conditions have cleared, and
chases people until they stop listening — at which point they cannot be
recovered by anything. It ends up destroying ₹71,529 of value. The gates
refused it 3,534 times, and the refusal counts are now a real column rather
than a row of zeroes.

## 2026-08-27 — The same cost was being counted twice

The contact price was doing two jobs and should only have done one. It was the
planner's internal price for a message *and* a line in the ledger, while the
customers who walked over being contacted were also being reported. That is the
same harm charged twice.

Split: `SEND_COST_PAISE` is what a message costs to send (about a rupee, real,
booked). `CONTACT_SHADOW_PRICE_PAISE` is what the planner charges itself, and
appears nowhere in the accounts. The damage is measured where it actually
happens, in customers who left.

Correcting it changed the answer. Under the old double-counted objective the
sweep peaked around ₹160; under the correct one it peaks at ₹320, and the
left-hand end went from merely poor to **net negative**: an agent that treats
contact as free destroys ₹73,025.

The walked figure counts one billing cycle per lost customer. That is a floor
rather than an estimate — a subscriber who leaves takes every future cycle with
them — and understating it is the direction that flatters the agent least.

## 2026-08-27 — What messaging is actually worth

Swept on tuning seed 777, never on the seed the headline comes from.

    ₹0        net -₹73,025     3,689 messages, 384 customers alienated
    ₹320      net ₹2,14,112      281 messages, 24 alienated   <- chosen
    ₹1,280+   net ₹1,88,314        0 messages, 0 alienated

Past ₹1,280 the agent stops messaging altogether and becomes retry-only, which
is still worth ₹1,88,314. So the entire case for contacting anyone is the
₹25,798 between that floor and the peak: about 14%.

Worth saying plainly, because it is the opposite of how this category is sold.
Most of the recoverable money is recovered by re-presenting at the right
moment. The messaging is a modest addition that is easy to turn into a
liability, and at any price below about ₹20 it is one.

## 2026-08-27 — The model writes and reads. It does not decide.

Two jobs, both narrow, both with code that can overrule the output.

**Writing.** A recovery message has to be short, in the language the customer
actually reads, and specific about what went wrong without sounding like a
demand. Templates do that badly across two languages and seven causes. So the
model drafts, and `check()` decides whether the draft may be sent. Six clauses,
each there because the failure it prevents is one a model actually commits:

- every digit in the message must come from the amount we supplied, which is
  what catches an invented deadline, an invented order number and an invented
  balance;
- exactly one link placeholder, never zero and never two;
- the amount stated exactly as given;
- under 320 characters;
- no threat register — legal action, credit scores, "urgent", "immediately".
  A model asked to write about an overdue payment reaches for this unprompted,
  because that is what the internet's writing on the subject looks like, and
  the Fair Practices Code forbids it.

A draft that fails any clause is discarded for a template. The templates all
pass the same check, pinned by a test across every kind, language and amount,
so the worst message this system can send is a correct dull one.

**Reading.** Contested, so both were built. A keyword matcher scores 76.9% on
39 hand-written replies; the model is scored on the same set by `npm run
replies`, and whichever wins is what runs. Deciding that by measurement rather
than by taste is the point of building both.

The validator is stricter than the classifier. A promise to pay on the 7th is
only accepted if the customer literally wrote a 7 — no inference, no
approximation. A model that names a day nobody said has manufactured a
commitment, and the agent would then stand down for three days on the strength
of it. Below a confidence of 0.55 the reading is discarded and it goes to a
person, because chasing someone who already paid is worse than ten seconds of
somebody's attention.

## 2026-08-27 — The number this project will not report

The messages in the measured batch are templates, not model drafts. This is
deliberate and it costs us the more impressive claim.

The simulated customer does not read. Whether they respond is drawn from the
cause of their failure, not from the wording of the message. So this project
**cannot** measure whether better copy recovers more money, and any figure it
produced saying so would be an artefact of a probability I chose and then
discovered.

The model earns its place on the two things that can actually be checked: its
drafts survive an editor that refuses six specific failure modes, and it reads
replies against a labelled set with a keyword baseline next to it. That is a
smaller claim than "AI improves recovery by n%", and it is one that holds.

## 2026-08-27 — The check that was throwing away real promises

Writing the test for the anti-hallucination rule found the rule was broken.

The check asserts that a day the model reports must literally appear in the
customer's message, and it used a word boundary: `\b15\b`. That does not match
"the 15th", because a letter follows the digits and there is no boundary
between them. So the guard against invented dates was also silently discarding
every genuine promise written the ordinary English way — the most common form
of the single reading that changes the plan.

Now `appearsIn()`, with the ordinal suffixes, and a test that also pins the
other direction: 15 must not be found inside 150.

## 2026-08-27 — The audit trail had to hold the reasoning, not just the actions

The ledger recorded what was done. The track's bar is "show the audit trail",
and a list of actions is a log, not an audit trail. So every entry now carries
the arithmetic behind it: what the action was worth, what stopping instead was
worth, what the leading hypothesis was at that moment and how strongly it was
held.

One record reads, in full:

    d12  re-present  DECLINED  ₹108 vs ₹0 to stop  THIN_BALANCE 94.6%  42% chance the block has lifted since day 0
    d18  re-present  DECLINED  ₹90  vs ₹0 to stop  THIN_BALANCE 90.8%  55% chance the block has lifted since day 12
    d20  re-present  DECLINED  ₹24  vs ₹0 to stop  THIN_BALANCE 79.4%  18% chance the block has lifted since day 18

You can watch the belief decay and the expected value fall with it. That is a
thing somebody can disagree with six months later, which is the difference.

## 2026-08-27 — Greedy had quietly become the control policy

Refactoring `chooseAction` to return the reasoning alongside the action put the
null-planner check first. Greedy has no planner — only the planner policy
builds one — so greedy fell through into the control branch and started running
the fixed schedule.

Nothing looked wrong. The batch ran, the numbers were plausible, every other
test passed. The only signal was `the greedy policy is stopped by the gates,
repeatedly` going from 3,534 refusals to zero.

That test was written to make sure the gates kept working. It caught the
opposite thing: the gates were fine and the policy being gated had evaporated.
Worth remembering that a test pinning an *effect* catches causes you did not
think of, and one pinning an implementation catches nothing.

## 2026-08-27 — The report is one file with nothing under it

`npm run report` writes a single self-contained `report.html`: no framework, no
server, no dependencies, no network, and it opens from the filesystem. The repo
has zero runtime dependencies and adding a UI framework to draw six tables
would have been the moment that stopped being true.

It carries the greedy runs alongside the two arms of the experiment. Without
them the audit trail never shows a gate actually stopping anything, because the
planner tracks its own budgets and trips almost nothing — and a refusal nobody
can point at is a claim rather than a control.

## 2026-08-27 — The headline seed was a lucky one

Everything in this repository reported a single batch, seed 4242, at +28.3pp.
That invites exactly the right question — did you pick that seed — and the only
answer worth giving is the distribution, so `npm run stability` runs thirty
independent batches.

    mean      +24.4pp     median +25.1pp     range +13.7 to +32.1     sd 4.5pp
    oracle    +25.0pp     the true counterfactual, same batches

Two findings, and the second one is against me.

**The estimator is nearly unbiased.** +24.4 reported against +25.0 true, across
thirty batches. That is the property the whole design exists for, and one batch
could never have shown it.

**Seed 4242 runs nearly a full standard deviation above the mean.** I picked it
arbitrarily, before any of this existed. But "picked before I knew" is not
something a reader should have to take on trust, so the README now leads with
the distribution and states plainly that the demo batch sits above it. The
single batch is the thing you can watch run; it is not the claim.

Seed 1049 is the one to point at in the pitch: the estimate is +13.7pp and the
truth is +23.7pp. Ten points wrong, and the interval still catches it. That is
the argument for reporting intervals rather than point estimates, made by the
data instead of by me.

## 2026-08-27 — Thirty out of thirty is too good

Interval coverage came out at 30/30 against a nominal 95%. The instinct is to
put that in a slide. The honest reading is different.

A clean sweep of thirty at 95% nominal happens about one time in five by
chance, so it is consistent with the claim rather than evidence against it. But
the mean interval width is 23 percentage points. At n=300 the Wald interval is
simply wider than it needs to be, and an interval that always contains the truth
because it contains almost everything is not precision.

Being conservative is the right direction to err for a number a merchant will
act on. It is not the same as being sharp, and the README says so.

## 2026-08-27 — Moving the world, not the seed

A held-out seed controls for sampling and for nothing else. The model is still
fitted on the same generator it is scored against, which is the objection a
panel should raise. So the parameters can now be moved — prevalence, clearing
hazards, payroll calendar — and everything re-run against a population the
model was never shown, with `models/causes.json` untouched.

The lift stays positive in all eight worlds, from +13.7pp to +30.2pp. Under
combined drift the diagnosis loses ten points and the lift loses seven, which
says most of the value is in *when* the agent acts rather than in being right
about why.

Two results worth more than the headline.

**Shifting every salary date by eleven days barely registers**: diagnosis
unchanged at 73.0%, lift +22.9pp. Each customer's payday is inferred from their
own observed recoveries rather than read off the learned population prior, so
moving the population hardly touches it. That was built for accuracy. The
robustness is a consequence I did not plan and would not have found without
moving the world.

**The worst case is a wealthier customer base, at +13.7pp.** Where balance is
rarely the problem, the mechanism this method rests on has less to work on. That
merchant should buy this for less, and the README says so rather than leaving it
to be discovered.

## 2026-08-27 — The model won the one contest it was entered in

With a key, `npm run replies` stopped scoring a stub and started scoring a
model. Groq's Llama models are gone as of this year; `openai/gpt-oss-120b` is
the strongest thing on the free tier.

    keyword matcher   76.9%  (30/39)      on the 14 marked hard: 64.3%
    language model    97.4%  (38/39)      on the 14 marked hard: 92.9%

Decisive, and decided by running both rather than by preferring one. It wins
exactly where it should: `done`, `ok 15 ko`, `next month 3rd`, `someone else
used my card` — short, unpunctuated, mixed-script, which is what a real reply
looks like and what a keyword list cannot reach.

The single miss is arguably my label. *"I am not going to pay for something I
cancelled in 2 months ago"* is labelled `disputes`; the model read
`cancel_request` at 0.93 confidence. Somebody billed for a subscription they
cancelled is doing both at once, and either reading sends the record to a human,
so nothing downstream differs. Left in the set with the disagreement recorded
rather than relabelled to make the score look better.

One deployment note worth keeping: the default is a reasoning model, and it
spends most of its token budget thinking. At the 120-token cap the callers
originally used, it returned an **empty string** rather than an error — a
silent failure that looks exactly like a model with nothing to say. The budgets
are now 700.

## 2026-08-27 — A slug is not a fact

The first drafts came back worse than the templates they were meant to beat.
Every one of them said a version of "we couldn't process your payment", and not
one said what had actually gone wrong.

The cause was in the prompt. It passed an intent name — `reauthorise`,
`pay-link`, `update-instrument` — and expected the model to know what those
meant. A model cannot be specific about something it was never told.

Replacing the slug with the fact in plain English fixed it outright:

    before   We couldn't process your payment of ₹499. Please update your
             payment details here: {{LINK}}

    after    Your auto-pay mandate for ₹499 has been cancelled or expired, so
             the payment could not be processed. Please authorize a new
             payment here: {{LINK}}

Worth recording because the instinct on reading the first output was that the
model was weak. It was not; it was uninformed, and by me.

## 2026-08-27 — The cache was serving a truncation, permanently

With the Razorpay demo running, one of three drafted messages fell back to a
template. The printed reason was `empty`: the model had returned nothing.

It had not. The cache key was built from provider, task, system and user — and
**not from `maxTokens`**. Earlier runs had used a 120-token cap, under which a
reasoning model spends its whole budget thinking and returns an empty string
rather than an error. That empty string was recorded. Raising the cap to 700
changed nothing, because the key was identical and the cache answered first.

A silent, permanent, self-inflicted wrong answer, surfacing a long way from its
cause — the symptom was a message quality problem and the fault was in the
cache.

Two fixes, and the second is the more important:

- `maxTokens` is part of the key. A budget is not a knob, it is part of the
  question.
- **An empty response is never cached at all.** It is a failure — a truncated
  model, a refused generation — and recording a failure makes it permanent.
  Paying for the call again is cheaper than serving a lie for ever.

The one poisoned entry was purged. Worth writing down because the instinct on
seeing `[template] ... rejected: empty` was that the model was weak, and the
model had never been asked.

## 2026-08-27 — Live against the rail, and what that does not prove

`npm run rzp:demo -- --write` takes the batch's own decisions and executes the
"send a payment link" ones against the real test-mode API. Real calls, real
`plink_` ids, real URLs.

Only decisions that passed the gates are sent, which matters: putting a refused
action on the rail anyway would make the gates decorative. The `reference_id`
carries our record id so the two ledgers can be reconciled rather than matched
by guesswork.

What it proves is narrow and worth saying precisely: the actions the agent
decides on are actions the rail accepts, in the shape it wants. It does not show
recovery of real money, because the population is simulated.

One finding from the account itself: **Subscriptions and Plans return 401 while
payments, orders, payment links and settlements return 200.** That is not a
credential problem — the same key works everywhere else — it is the product not
being enabled. Subscriptions were the intended source of real `payment.failed`
events via the test charge, so that path is written and remains untested against
a live account. Stated rather than left to be discovered.

## 2026-08-27 — The interval was the thesis and the fine print at once

The report argued at length that the interval matters more than the point
estimate, and then rendered the interval as 12px grey text under a large green
number. The design contradicted the argument.

It is now the hero: one figure, with the 95% interval drawn beneath it on an
axis, zero marked, the point marked, and the oracle truth as a tick on the same
line. You can see the estimate is high *and* that the interval still contains
the truth without reading a word. Three of the four old stat tiles dropped to a
supporting row at a third the weight, because four equal figures when the story
is one number is the commonest way a chart misses its point.

Three charts were added and each replaces something that was prose or a table:
the stability strip (thirty intervals, sorted, with every oracle tick visible
inside its interval), the attribution waterfall, and the policy comparison as
diverging bars — diverging because polarity *is* the finding and a table makes
you read a minus sign to notice.

## 2026-08-27 — Amber and red cannot be separated by hue

The palette was run through a colour-vision validator rather than chosen by
eye, and the first four attempts failed the same check: warning and critical sat
at 1.9–6.0 ΔE under deuteranopia. Both hues collapse toward yellow-brown, so no
amount of hue adjustment fixes it.

What fixed it was a deliberate **lightness** gap between the two — warning
lighter, critical darker — which took deutan separation to 8.1 in the light
theme and 8.7 in the dark. Every check passes in both:

    light   accent #2B4ACF   good #0B7D57   warn #B08016   crit #A0221A
    dark    accent #6580E5   good #12A574   warn #B58E1E   crit #CE4032

Then a second finding, from measuring rather than assuming. Those values are
correct as **chart marks**, which need 3:1 against their surface. The same
values as **small text on a tinted wash** measured 3.1–4.4:1, which fails WCAG
AA — four elements were failing, including every status chip. Marks and text
have different contrast requirements and one token cannot serve both. There is
now a separate `-ink` step for text, and a sweep of nineteen text/background
pairs passes in both themes.

The light secondary grey failed the same way at 4.05:1 and was darkened until it
did not.

## 2026-08-27 — Animations that are invisible when they fail

Every animated element renders in its final state by default. A class added by
an IntersectionObserver applies an animation that runs *from* an offset back to
that state. If the observer never fires — a hidden tab, no JS, an old browser —
nothing is missing, it is simply static.

That was not theoretical: the browser used to check this work reported
`visibilityState: hidden`, so neither `requestAnimationFrame` nor
`IntersectionObserver` ever fired. The page rendered correctly and unanimated,
which is exactly the intended fallback and is why it is built that way round.

`prefers-reduced-motion` kills all of it, and there is a print stylesheet
because somebody will export this to PDF.

## 2026-08-27 — The one drawing that mixes both sides of the boundary

Each record now opens onto a twenty-one day timeline: a mark for every action
the agent took, and a shaded region for the window in which the money was
actually collectable.

That second thing is world-side knowledge, and putting it on an agent-side view
is the only place in this project where the two are deliberately mixed. It earns
the exception, because read together they answer the only question that matters
about a schedule — was the retry spent *before* the block lifted, or after. The
agent never saw the lift day and could not have. The reader can, and can
therefore mark its homework rather than take the outcome on trust.

The timeline and the ledger are two views of the same events, so hovering
either highlights the other. A mark on a line and a row in a table are the same
decision and the reader should not have to work that out.

## 2026-08-27 — A top cause hides the shape of a belief

The ledger reported "THIN_BALANCE 94.6%". That is one number where there were
seven, and it flattens two completely different situations into the same
display: 94% on one cause is near-certainty, while 42% against 38% is a coin
toss the agent is about to act on regardless.

Ledger rows now carry the three heaviest hypotheses as a proportional bar with
the runner-up named. The cost is three numbers per entry; the gain is that an
agent acting on a near-tie looks different from one acting on a conviction.

## 2026-08-27 — Features that carry information, motion that shows a relationship

Added, and each earns its place by doing a job:

- **Theme control with three states.** Auto is a real choice rather than the
  absence of one, and must be reachable again after an override. Persisted.
- **Live subset statistics.** A count tells you the filter worked; these tell
  you what it found. Filtering to greedy shows 13.3% recovered against 43%
  overall — the headline result, visible by narrowing a list.
- **Keyboard.** `/` to search, `j`/`k` to move, `enter` to open, `esc` to clear.
  A panel reading 460 records with a mouse is a panel that stops after four.
- **Copy-link on the record id**, because the reason to want that link is to
  send it to somebody.

Motion is entrance-only and every piece of it shows a relationship: timeline
marks appear in the order the agent acted, ledger rows stagger in the same
sequence, the interval grows outward from its point estimate. Nothing loops,
nothing floats, nothing moves that is not explaining an order or a link.

Cost of all of it: 2.5 MB, 52,756 nodes, 722 ms to load, 7 ms to filter, 75 ms
to sort. Measured rather than assumed.

## 2026-08-28 — The model waited 92% of the time, and its reasoning was right

The project claimed diagnosis and scheduling are better as arithmetic than as a
language model, and had not earned it. So the model got a real turn: a typed
tool surface, one decision a day, the same world, the same gates, the same
records, and the constraints spelled out — because a comparison where one side
does not know the rules measures the briefing.

    control     31.7%   net   −₹308
    planner     45.0%   net  ₹7,782
    greedy      38.3%   net −₹12,355
    llm_agent   18.3%   net  −₹9,457

Last, below even the rail's fixed schedule. But the interesting part is not the
ranking, it is the mix. Across 1,166 decisions the model chose **wait 92.2% of
the time**, and spent 31 re-presentments out of the 180 available to it.

Its stated reasons are *correct*: "insufficient funds likely temporary; wait
before using a retry". That is the planner's own insight, arrived at
independently. What the model could not do was convert the instinct into a date
— that needs the payday posterior and an expected-value comparison across 21
days and four budget states — so it held its budget until the horizon closed.

Zero refusals. It never broke a rule, never over-contacted anyone, never
proposed anything a gate had to stop. Perfectly well-behaved, and it never acted
at the right moment.

This is a better argument for the architecture than the assertion it replaces:
the model recognises well and times badly, which is exactly why it reads replies
at 97.4% and why the dynamic program keeps the schedule. And the failure mode is
over-caution, which is the opposite of what the greedy arm trains you to expect.

Stated as limits rather than left to be found: one model, one prompt, no prompt
iteration, 60 records, a free-tier open model. Not evidence that language models
cannot plan.

## 2026-08-28 — A request cache cannot replay an agent trajectory

The per-request cache made every earlier LLM result replayable, so I assumed it
would do the same for an agent. It cannot, and the reason is worth keeping.

If one call fails mid-run — a rate limit, a timeout — nothing is written for it.
That decision degrades to a wait, the record's state diverges from the recorded
path, and every request after it is different. One miss forks the trajectory and
the replay silently becomes a fresh run. I found it by timing: a "cached" replay
of five records still took ninety-five seconds, which is not what a cache hit
costs.

A trajectory needs a transcript, not a request cache. The decision sequence per
record is now written to `data/llm-traj.json` and replayed directly, so the arm
reproduces exactly for somebody with no key — which is the only way that table
means anything to them.

Second, smaller fault found alongside it: the throttle slept after cache hits
too, against a remote quota those calls never touched. The comment claimed
otherwise, which is how it survived review.

## 2026-08-28 — The transcript, and what it exposed about the number

The replay works: 1,166 decisions in seven seconds instead of twenty-five
minutes, every one of them from the transcript rather than the network.

It also exposed something the request cache had been hiding. Two independent
live runs of this arm landed at 16.7% and 18.3% — a gap of exactly one record
out of sixty. The cause is the same forking problem: a transient API failure
degrades one decision to a wait, and the record's path diverges from there. Not
model temperature; the calls are made at temperature zero.

So the honest statement is two-part. The arm is *now* exactly reproducible, and
the published figures are the ones anybody can regenerate. But a live run of a
tool-calling agent against a rate-limited endpoint is not reproducible by
default, and anybody reporting one without pinning the trajectory is reporting a
number they cannot get back.

One more thing worth recording, because it is the same mistake twice. The script
printed "written to data/llm-traj.json" while never writing it — an earlier
patch had silently failed to apply and I read the log line instead of the
filesystem. That is the second time this session a success message stood in for
evidence; the first was a heredoc that reported success and left `run.ts`
untouched. A log line is a claim about work, not proof of it.
