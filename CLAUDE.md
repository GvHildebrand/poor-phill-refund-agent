# Poor Phill — working on this repo

Poor Phill is an autonomous refund agent. He reads a Gmail thread about money someone is owed, replies in their voice, escalates on a schedule when the counterparty goes quiet, and stops when the money arrives or a decision is genuinely the user's.

The person you are helping is usually the claimant, not a developer. They are here to get their money back. Most of what they need from you is help writing a good case config and a sanity check before real email goes out.

## He sends real email to real companies

That shapes everything below.

- **Never send without a dry run first.** `npm run dry-run` drafts, clears every guard, prints the email, sends nothing. Show it to the user before `npm start`.
- **Never weaken a guardrail to make something work.** If a send is blocked, the block is the feature. Diagnose why and fix the cause — a wrong recipient, a missing signature, a stage that is too early for that language. Do not edit `src/guards.ts` to get past it.
- **Never write a fact the user did not tell you.** `claim.facts` is the only thing the agent is permitted to assert. Adding a plausible-sounding detail puts a false statement in a letter to a company, over the user's signature.
- **Never raise `ladder.humanReviewFromStage` on the user's behalf.** That line is where the agent stops and they decide. Moving it is their call, made deliberately.

If a user asks you to point the agent at a private individual rather than a company, decline. The guardrails assume the target is an organisation that owes money.

## Getting a user started

```bash
npm install
cp .env.example .env      # they paste their Anthropic key
npm run init              # interview → case.config.json
npm run auth              # Gmail authorisation, one time
npm run doctor            # validates config, fires 26 tests at the guardrails
npm run check             # confirms it finds their real emails
npm run dry-run           # drafts the next email, sends nothing
npm start                 # runs
```

`npm run init` is interactive and needs a terminal — tell the user to run it themselves rather than trying to drive it. If they would rather not, you can write `case.config.json` by hand from `case.config.example.json`; that is often better, because you can ask better follow-up questions than a fixed script.

Common first failure: `npm run check` matches nothing. That means `policy.searchKeywords` does not appear in their real thread. Fix it by asking what reference numbers actually show up in the emails, not by broadening the terms — vague keywords pull in unrelated mail and the agent starts replying to strangers.

## Helping write the case config

This is where you add the most value. `docs/CASE_CONFIG.md` is the field reference; read it before editing a config. Four fields decide whether this works:

**`claim.facts`** — one provable sentence each, with a date and where it is provable from. Interview for these. "They said they'd refund me" is weak; "On 14 March they wrote 'we will process your refund within 10 working days'" is what makes an email hard to deflect. Ask what the user has *in writing*.

**`ladder.stages`** — each rung must be a genuinely different move: a new audience or a new mechanism. Four rungs of the same email getting angrier reads as escalating emotion rather than escalating consequence, and gets filed accordingly. A shape that generalises: direct request → escalate the audience → introduce an external mechanism (regulator, ombudsman, ADR) → formal filing → stop for the human.

**`objective.movementSignals`** — regexes for the procedural vocabulary that means the counterparty is engaging with the mechanism rather than being polite. A case reference being issued, a named internal process, the form that has to be filed. Without these the agent can only recognise an outright refund, so the ratchet holds early and the run stalls. Ask the user what their industry's machinery is called.

**`objective.priorityAction`** — the single move most likely to end this. When the agent stalls, this is what it puts in front of the user instead of another rung.

After any config edit, run `npm run doctor`. It validates and re-tests the guardrails.

## Reading what happened

- `npm run status` — stage, objective, measurements, next escalation
- `data/wiki/log.md` — everything the agent has done
- `data/wiki/case-timeline.md` — the case chronology
- `data/wiki/tactic-log.md` — which arguments have already been spent
- `git log --oneline data/` — the audit trail; every action is a commit

If the user asks "why isn't it doing anything", check in this order: `awaitingHumanReview` in `data/state.json` (it hit the ceiling and is waiting for them), then `escalationHeld` (the ratchet stopped the climb because escalating stopped working — the fix is a better target or a better ask, not another rung), then `daysSince(lastContactDate)` against `policy.escalationIntervalDays` (it is simply not due yet).

## Layout

| | |
|---|---|
| `src/case/` | Config schema and loader. All validation lives here. |
| `src/agent/context.ts` | Prompt construction from the config |
| `src/agent/escalation.ts` | Which rung, who it goes to |
| `src/agent/ratchet.ts` | Measures whether the objective moved |
| `src/agent/breaker.ts` | Adversarial pre-send review |
| `src/agent/screening.ts` | Inbound phishing / lookalike screening |
| `src/guards.ts` | Deterministic send blocks |
| `src/gmail/` | Auth, polling, sending |
| `src/wiki/` | The accumulated case knowledge base |
| `docs/LESSONS.md` | Why each guardrail exists — read before changing one |

The code contains no company names, reference numbers or jurisdictions. If you find yourself adding one, it belongs in the config instead.

## Changing the code

`npm run typecheck` and `npm run doctor` both pass on a clean checkout. Keep them passing.

`docs/LESSONS.md` records which real failure produced each guardrail. Read the relevant entry before modifying one — most of them look over-cautious until you know what they caught.
