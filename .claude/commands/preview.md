---
description: Draft the next email and review it with the user before anything is sent
---

Run `npm run dry-run`. It drafts the next email, clears every guardrail, prints it, and sends nothing.

Then show the user the draft and give them a short, honest read on it. Things worth checking:

- **Is it aimed at the party who can actually do the thing being asked?** The most common failure mode is a well-written email to someone with no power to act.
- **Is there one clear ask?** An email with three requests gets answered on the easiest one.
- **Does every factual claim trace back to `claim.facts`?** If it asserts something not in that list, say so — that is a real problem, not a style note.
- **Is the tone proportionate to the stage?** Early rungs should be easy to say yes to.
- **Would the user be comfortable having sent this under their own name?** They are about to have.

If a guard blocked the send, explain what tripped and why that guard exists — `docs/LESSONS.md` has the story behind each one. Fix the cause, never the guard.

If the draft is good, tell the user the exact command to send it (`npm start`) and let them run it. Do not run it for them unless they explicitly ask you to send.
