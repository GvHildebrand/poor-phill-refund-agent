# What the first case taught

Poor Phill was built for one dispute: a five-passenger flight booking, rescheduled by the airline, refunded by nobody. Roughly USD 900, thirteen months, two companies, one regulator. The airline confirmed in writing — twice — that a refund was permitted, and then required the travel agent to file a form. The travel agent said the airline owed the money. Neither moved.

That case is still open. It is not a trophy. It is the reason almost every guardrail in this repo exists, because each one is a mistake the agent made first.

This document exists so the next person does not have to relearn any of it.

---

## 1. Sending more email is not progress

**What happened.** The agent climbed from Stage 5 to Stage 7 in three weeks — a formal complaint, a regulator enforcement request, then a chargeback notice. Every rung was drafted well, addressed correctly and sent on schedule. None of them moved anything, because the blocker was a procedural form only the travel agent could file. Pressure was never the missing ingredient, and the chargeback notice went out to a party that had already conceded the point in writing.

**Why it happened.** The agent measured its own activity. A stage counter that only increments will always report progress.

**What it became.** [`src/agent/ratchet.ts`](../src/agent/ratchet.ts). The objective is a first-class object, separate from the stage counter. Movement is measured on what *arrives*, never on what is sent. After `noMovementLimit` escalations with nothing measured, the climb stops and the outstanding priority action is surfaced to a human instead.

**The generalised rule.** An escalation ladder needs a stop condition that is not "ran out of rungs".

---

## 2. Real progress has a vocabulary

**What happened.** For months the replies were courteous and completely empty. Then one used a specific term — the name of the internal form that had to be filed. That was the first genuine movement in the entire case, and it was tonally indistinguishable from every brush-off before it.

**What it became.** `objective.movementSignals` in the case config, matched in [`ratchet.ts`](../src/agent/ratchet.ts). Regexes for the procedural vocabulary that means the counterparty is engaging with the mechanism: a case reference being issued, a named process starting, a form being mentioned.

**The generalised rule.** Tone is not a progress signal. Jargon is. When they start naming their own internal machinery, something is actually happening — write those terms into your config before you start.

---

## 3. A dispute worth money attracts predators

**What happened.** A reply that looked like the travel agent's support desk arrived: right tone, plausible signature, and a shortened link on a lookalike domain — a `.ng` address dressed up as the brand. It ignored the actual request. Had the agent treated it as a reply, it would have counted a phishing attempt as engagement and quoted a hostile link back into the thread.

**What it became.** [`src/agent/screening.ts`](../src/agent/screening.ts). Every inbound message is screened before it is classified or shown to the drafter. Shorteners, non-HTTPS links, unknown domains, and hosts that name-drop a party without being that party are flagged; flagged mail is logged, committed, and never engaged with. It deliberately does **not** count as movement.

**The generalised rule.** Screen before you classify. An autonomous agent that follows links is an autonomous agent that can be steered by anyone who can email it.

---

## 4. The wrong mailbox is the same as no mailbox

**What happened.** Every counterparty had a general support queue that auto-acknowledged and did nothing, and a regulator-facing desk that answered like a human. Months went into the first one.

**What it became.** Two things. Addresses are learned from real thread headers rather than guessed ([`monitor.ts`](../src/gmail/monitor.ts)) — an address that has actually replied to you beats one you copied off a website. And `preferredAddressPattern` on a party lets the config say *which* mailbox wins when several are known.

**The generalised rule.** Find the desk that answers. It is rarely the one on the contact page.

---

## 5. Dead addresses stay dead

**What happened.** A regulator was folded into another agency mid-case. Its consumer mailbox bounced silently for weeks while the agent kept cc-ing it, believing a regulator was watching.

**What it became.** `policy.knownDeadAddresses`, hard-blocked in [`guards.ts`](../src/guards.ts) and treated as a fatal flaw by the Breaker. No send containing one goes out.

**The generalised rule.** A cc that bounces is worse than no cc: it produces the *feeling* of oversight with none of the fact.

---

## 6. A well-written email to the wrong party is still a failure

**What happened.** The near-misses were never bad prose. They were fluent, correct, well-argued emails aimed at someone who could not do the thing being asked — or who had already agreed and was waiting on somebody else.

**Why deterministic guards could not catch it.** Every mechanical check passed. Whitelist, rate limit, signature, stage — all green. The flaw was one of judgement.

**What it became.** [`src/agent/breaker.ts`](../src/agent/breaker.ts). One adversarial pass before every send, briefed only to find the fatal flaw: wrong party, an ask the recipient cannot perform, a claim contradicting the case record, a threat aimed at someone who already conceded. It fails open — a broken reviewer must never block a legitimate send.

**The generalised rule.** Rules catch mechanical errors. Only a skeptical reader catches strategic ones.

---

## 7. Auto-replies are not replies

**What happened.** A regulator's automated satisfaction survey was classified as a response. The case counter reset, the escalation clock restarted, and the agent politely replied to a robot.

**What it became.** No-reply sender detection in [`guards.ts`](../src/guards.ts), an explicit `auto-reply` class in [`drafter.ts`](../src/agent/drafter.ts), and an outbound block on no-reply addresses. Auto-replies are logged and marked processed; they never trigger a response and never reset the clock.

**The generalised rule.** "We received your message" is the absence of an answer.

---

## 8. The same mailbox in two spellings is two mailboxes

**What happened.** The rate limiter keyed on the raw address string. `OD_mavportal@…` and `od_mavportal@…` were the same human, and the same-day cap silently let both through.

**What it became.** `normalizeAddress()` in [`state/manager.ts`](../src/state/manager.ts). Everything that keys on an address — rate limits, dedup, party routing, dead-address checks — normalises first.

**The generalised rule.** Every safety limit keyed on a string needs one canonical form, or it is not a limit.

---

## 9. Nine months of context does not fit in a prompt

**What happened.** By month nine the case had dozens of threads across four parties, contradictory statements months apart, and a procedural history no single email could carry.

**What it became.** The wiki: [`data/wiki/`](../data/wiki), written by [`wiki/writer.ts`](../src/wiki/writer.ts). Timeline, party behaviour, legal framework, tactic log. Read before every draft, updated after every action. The tactic log matters most — it records which arguments were already used, which is how you notice a ladder repeating itself in different words.

**The generalised rule.** A long-running agent needs external memory that grows with the case, not a context window that resets every cycle.

---

## 10. If it is not in git, it did not happen

**What happened.** The single most useful artefact turned out to be `git log` — every email sent and received, every escalation held, every suspicious message flagged, each a timestamped commit. When the regulator asked what had been tried, the answer already existed.

**What it became.** [`src/git.ts`](../src/git.ts). Every meaningful action commits. The agent also reads its own recent log back as drafting context, so it can see what it already tried.

**The generalised rule.** For a dispute, the audit trail *is* the product. The refund is downstream of being able to prove the history.

---

## 11. The claimant must stay in the loop at the sharp end

**What happened.** A chargeback notice — a step with real financial and relationship consequences — was drafted and sent autonomously, at a moment when the case record did not support it.

**What it became.** `ladder.humanReviewFromStage`, enforced in [`guards.ts`](../src/guards.ts) and [`escalation.ts`](../src/agent/escalation.ts). Reaching that rung halts the agent entirely. Inbound monitoring continues; sending does not.

**The generalised rule.** Automate the persistence. Keep the irreversible decisions.

---

## What actually moved the case

Worth stating plainly, because it is the least intuitive lesson here.

Thirteen months of correctly-escalated pressure moved nothing. What produced the first real movement was a single email that asked for **exactly one thing** — file this specific form — sent to the **one party able to do it**, copying the party who had already approved it. No timeline recap. No grievance. No threat. One ask, one audience, one mechanism.

That is why `objective.priorityAction` exists as a required field, why every stage's `context` is written as "what must this email achieve", and why the Ratchet surfaces the priority action rather than another rung when it stalls.

Persistence gets you heard. Precision gets you paid.
