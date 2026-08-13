---
description: Work out why the agent is not sending anything, and what to do about it
---

Diagnose in this order and report what you find in plain language.

1. **`npm run doctor`** — config or setup broken?
2. **`data/state.json` → `refundConfirmed`** — it thinks it won. If that is wrong, a `successSignals` phrase is too loose; tighten it and clear the flag.
3. **`awaitingHumanReview`** — it reached the rung reserved for the user and stopped by design. Tell them what the next step would be and that it is their decision. Do not clear this for them.
4. **`escalationHeld`** — the ratchet stopped the climb because escalation stopped producing movement. This is the interesting case; see below.
5. **`lastContactDate` vs `policy.escalationIntervalDays`** — it may simply not be due yet. `npm run status` shows the countdown.
6. **`npm run check`** — if it matches no emails, `policy.searchKeywords` do not appear in the real thread. Ask what reference numbers are actually in the emails.
7. **Nothing measured as movement?** Look at `objective.progressLog` in `npm run status`. If replies are arriving but everything reads "no movement", `objective.movementSignals` is probably missing this industry's vocabulary.

**If the ratchet is holding**, resist the urge to add another rung. The hold means the ladder is not the problem — the target or the ask is. Work through it with the user:

- Who is *actually* able to release the money? Not who is responsible, who is able. Those differ more often than people expect.
- Is there a specific procedural step somebody has to take — a form, a code, an internal referral? If a reply has named one, that is the whole game.
- Would a single email asking for exactly that one thing, sent to exactly that one party, be different from what has already been tried?

Then update `objective.priorityAction`, and if the right target has changed, the ladder too. Getting the ask right beats getting louder — `docs/LESSONS.md` closes with why.
