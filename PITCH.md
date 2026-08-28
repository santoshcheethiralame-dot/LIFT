# Five minutes

A shot list and a script. Times are cumulative. Record the terminal and the
report; no slides.

Two rules for the recording. **Run the batch live** — a slide of results is not
a demo, and this one takes 26 seconds. And **say the unflattering numbers out
loud**; they are the strongest thing here, and a panel that has heard forty
pitches will notice they are the only ones being said.

## Before you press record

Do these first. None of them belong in the video.

- `npm install` — done, off camera.
- Run `npm run batch` once to warm Node, then clear the terminal. A cold first
  run is slower and you will be tempted to cut it.
- Open `report.html` in a second window, scrolled to the top, in **dark mode**.
  The charts were designed there first.
- Terminal font at 16pt or larger. A panel may watch this on a laptop.
- Close every notification. Do not record a Slack toast.
- Have this deep link on the clipboard — it is the record you open at 2:50:

      report.html#r-treatment-42000305

Record the terminal and the report. **No slides.** Nothing here needs one.

---

## 0:00 — 0:35 · The thing nobody subtracts

> Every dunning tool reports how much it recovered. None of them subtract the
> money that was arriving anyway.
>
> The published baseline for businesses running no dunning automation at all is
> twenty to thirty-one per cent. Stripe Smart Retries audits at twenty-five to
> thirty-five. So a large part of every recovery figure on the market is revenue
> that would have landed with nobody doing anything.
>
> This is a recovery agent that reports what it *caused*. It leaves a randomly
> chosen third of the population completely alone, and the difference between
> the arms is the only number it claims.
>
> Across thirty independent batches that difference is twenty-four point four
> percentage points, against a true value of twenty-five. The estimator is
> nearly unbiased, and one batch could never have shown you that.

*On screen: the README's opening block — the distribution first, the single
batch second.*

---

## 0:35 — 1:40 · Run it

*Type it. Let it run.*

```bash
npm test        # 127 tests, 15 seconds, no network, no key
npm run batch
```

> A hundred and twenty-seven tests, offline, no API key, no runtime dependencies.
>
> Four hundred failed subscription payments. A hundred and thirty-eight left
> alone; the rest worked by the agent.
>
> The untouched arm recovers twenty-nine per cent — that is the rail's own
> retries on days one, three and seven, which happen whether or not anybody
> builds anything. The agent gets fifty-seven.
>
> Lift: twenty-eight percentage points on this batch, with a confidence
> interval, because at four hundred records a point estimate on its own is a
> decoration.
>
> And I should say — this batch runs high. Twenty-eight against a thirty-batch
> mean of twenty-four, which is nearly a full standard deviation. I picked the
> seed before I had the stability run, and you should not have to take that on
> trust, so the README leads with the distribution and says so.
>
> Thirty-two per cent of gross recovery is unearned. That is the part a dunning
> invoice would still charge for.

---

## 1:20 — 2:10 · Is the estimator honest

*Switch to `report.html`. Top of the page.*

> Here is that same lift, and here is the point everything rests on. The
> interval is drawn, not written in a footnote — zero on the left, the estimate
> as the dot, and the black tick is the truth. You can see the estimate sits
> high and the interval still contains the truth.

*Scroll to the stability strip.*

> One batch proves nothing about an interval, so it runs thirty times. Each row
> is a batch: the bar is its 95% interval, the dot its estimate, the coloured
> tick what actually happened.
>
> Every tick is inside its bar. Thirty out of thirty.
>
> And that is *too good*, which I would rather say than put on a slide. At 95%
> nominal, a clean sweep of thirty happens about one time in five by chance — so
> it is consistent, but the mean width is twenty-three points. These intervals
> are conservative, not sharp.

*Point at the top row — the flagged one.*

> This is the row that earns the whole design. Estimate plus thirteen point
> seven. Truth plus twenty-three point seven. Ten points wrong — and the
> interval still catches it. A single number would have been quietly wrong and
> nobody would have known.

---

## 2:10 — 2:50 · The result I did not expect

*Scroll to the policy chart.*

> I added a third policy called greedy: retry every day, message every day,
> never stop. Not a straw man — it is what you get when the objective is
> "recover more" and nothing else is written down.
>
> Planner to the right, ninety-seven thousand. Greedy to the left, destroying
> seventy-one thousand.
>
> **The agent that maximises recovery recovers less.** Thirty-nine per cent
> against the planner's sixty-two. It burns all three NPCI retries by day four,
> before the blocking conditions have cleared, and chases people until they stop
> listening — and then nothing recovers them.

---

## 2:50 — 3:40 · Why it works, and the audit trail

> The biggest cause of a failed recurring debit is not a dead card. It is a thin
> balance — forty-four per cent — and that is not a permanent condition. It is a
> wait, and its length is a date the merchant does not have: the day the salary
> lands.
>
> But the merchant has *watched this customer's previous failures get paid*. So
> those dates become a posterior over their payday.

*Paste the deep link: `report.html#r-treatment-42000305`.*

> This customer has been paid on the 1st, three times. The agent knows their
> money lands on day nine. So it does nothing for eight days — and strikes on
> day eight and day nine. Recovered, two thousand rupees, on the day the balance
> arrived.
>
> Days one, three and seven — what the rail does on its own — miss this record
> completely.

*Point down the ledger rows.*

> And every row is the audit trail. What was proposed, whether it was allowed or
> refused, what it was worth against stopping, what the agent believed at that
> moment, and why. You can watch the belief decay and the expected value fall
> with it.

*Filter to greedy, open a row with a refusal.*

> Nine gates, ordinary code, no model near them. NPCI's retry budget. The
> non-peak Autopay windows. The RBI pre-debit notice. The Fair Practices Code
> contact hours. Every refusal names the rule and where it comes from.
>
> The planner trips almost none of them — which is exactly why greedy is in
> here. A gate that never refuses is untested, not proven safe.

---

## 3:20 — 4:00 · I gave the model a real turn

*Scroll to the LLM agent section.*

> Everything I have said so far claims the arithmetic beats a language model
> here. That was my judgement, asserted — and assertion is exactly what this
> project refuses to take from anybody else.
>
> So the model got a real turn. A typed tool surface, one decision a day, the
> same world, the same gates, the same records. I told it the constraints,
> because a comparison where one side does not know the rules measures the
> briefing.
>
> It came last. Sixteen per cent, below even the rail's fixed schedule.
>
> But look at *why*, because "the model is bad at this" is the lazy reading and
> it is not what happened.

*Point at the action mix.*

> It chose to wait ninety-two per cent of the time. Its reasons were things like
> "insufficient funds likely temporary, wait before using a retry" — which is
> the planner's own insight, arrived at independently. It knew what kind of
> thing was going on.
>
> What it could not do was turn that into a *date*. That needs the payday
> posterior and an expected-value comparison across twenty-one days and four
> budget states. So it waited, and waited, and hit the horizon still holding
> thirty-three of the hundred and eighty retries it had.
>
> And zero refusals. It never broke a rule. Perfectly well-behaved, and it never
> acted at the right moment.
>
> That is a better argument for this architecture than my opinion was: the model
> recognises well and times badly. Which is exactly why it reads customer
> replies here at ninety-seven per cent, and why a dynamic program keeps the
> schedule.
>
> One model, one prompt, sixty records, a free-tier model. Not proof that
> language models cannot plan. Evidence about this problem, briefed this way.

---

## 4:00 — 4:25 · Where the model is, and where it is not

> Diagnosis is a posterior over seven causes: seventy-two per cent accuracy
> held out, two point two per cent calibration error. Calibration is the point —
> the next step multiplies that probability by a rupee amount, and a number that
> is merely ranked correctly cannot be multiplied.
>
> The schedule is a dynamic program over three retries. Both were candidates for
> a language model. Both are better as arithmetic.
>
> The model gets two jobs. It writes the message — and an editor decides whether
> the draft may be sent. Six clauses; the strongest is that every digit in the
> message has to come from the amount I supplied, which catches invented
> deadlines, order numbers and balances in one rule.
>
> And it reads replies. I built a keyword matcher to compete with it, on
> thirty-nine hand-labelled English and Hinglish messages. The matcher gets
> seventy-seven per cent. The model gets ninety-seven.
>
> That is the one place in this system where a model beat the arithmetic, and I
> only know it because I built both and ran them. On the fourteen I marked hard
> it is ninety-three against sixty-four — "done", "ok 15 ko", "next month 3rd".
> A keyword list cannot reach those.
>
> One thing I will not claim: that better copy recovers more money. My simulated
> customer does not read — response is drawn from the cause, not the wording. So
> this project cannot measure that, and any number saying so would be an
> artefact of a probability I chose.

---

## 4:15 — 5:00 · What broke

Pick **two**. The mandate one is the strongest; pair it with either other.

> **The control arm was wrong for a day.** My first model had a field called
> `selfHealDay` — the day a record recovers on its own. That is not a thing. A
> cleared condition is not a recovered payment: the salary lands and nothing
> happens, because nobody re-presented the debit. Fixing that turned the control
> arm from silence into the rail's own schedule, and turned the project from a
> curiosity into a mechanism.

> **The same cost was counted twice.** The contact price was both what the
> planner charged itself and a line in the accounts, while alienated customers
> were reported separately. Splitting it moved the tuned optimum — and turned
> the free-contact case from merely poor into net negative.

> **A refactor quietly deleted the greedy policy.** I put a null check first;
> greedy has no planner, so it fell through into the control branch. Everything
> ran. Every number was plausible. One test caught it: the one that pinned an
> *effect* — "the gates refuse greedy repeatedly" — rather than an
> implementation.

> **Three planner tests failed and the agent was right every time.** The best
> one: it refused to hold a retry for a payday on the 30th after a failure on
> the 5th. That is twenty-five days out and the horizon closes at twenty-one. It
> knew the money could never arrive inside the window. That is now a test
> documenting a real limitation of a fixed horizon.

*Close on the limits section.*

> The limits are in the README rather than left for someone to find. It is a
> simulation. The prevalence table is fitted to hit a published band and that is
> the load-bearing assumption. Alienated customers are costed at one cycle each,
> which is a floor. And the Razorpay test-mode wiring is the next commit — the
> ledger is already shaped for it, and the decline codes are Razorpay's taxonomy
> rather than categories I invented.

---

## If asked in the panel

**"Why not an LLM for the diagnosis?"** Because I need to multiply the answer by
a rupee amount. A calibrated posterior can be checked against how often it is
right at seventy per cent; a model's stated confidence answers to nothing. The
calibration table is in the repo.

**"Isn't the simulation doing the work?"** Partly, and that is why the oracle
check is there. The world is fitted to reproduce a published benchmark, which is
declared. The estimator is the part designed to transfer, and it is validated
against a truth it does not get to see.

**"How would this work on real data?"** The hold-out arm is the whole design and
it works identically on a real population — that is the point of estimating lift
rather than computing it. What changes is that the oracle column disappears,
which is why the estimator was validated against it first.

**"Your model was fitted on the same generator it is tested on."** Held out by
seed, yes, which controls for sampling and nothing else. So `npm run drift`
moves the world instead: a customer base that revokes twice as often, a stickier
rail, a payroll calendar eleven days out, with the model file untouched. The
pattern is the interesting part — the lift is largest where the control arm is
weakest, and smallest where the payday mechanism has less to work with.

**"Why is your recovery rate lower than vendor X's?"** Because theirs is gross.
Mine is gross too, in one column, and it is sixty-one per cent. The other
columns are what is left after subtracting the control arm and the cost.
