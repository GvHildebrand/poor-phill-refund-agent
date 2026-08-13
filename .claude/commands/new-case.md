---
description: Interview the user about their refund dispute and write case.config.json
---

Help the user set up their refund case. They may not be technical — do not assume they know what a regex or a JSON field is.

**Interview first, write second.** Read `docs/CASE_CONFIG.md` before you start so you know what you are collecting.

Ask, conversationally and a few at a time rather than as a form:

1. **Who owes them money, and how much?** Get the exact amount and currency, and the reference number the company would recognise (order number, booking reference, policy number, ticket number).
2. **What happened?** Let them tell it their way. Follow up until you have a clear sequence with dates.
3. **What do they have in writing?** This is the important one. Every documented fact becomes an entry in `claim.facts`, and the agent may assert nothing beyond that list. Push gently for specifics: what exactly did the company say, on what date, in what medium. A quoted sentence from an email is worth more than a paraphrase of a phone call.
4. **Who else is involved?** An intermediary who sold it, a regulator or ombudsman with jurisdiction, the card issuer. Get their real email domains — check the company's website if unsure rather than guessing.
5. **What have they already tried, and what did each party say?** This becomes party `notes`, and it shapes every email addressed to them.
6. **Where are they, and where is the company?** Determines which consumer protections apply.
7. **Do they want payout details in the emails?** Optional. Some people would rather ask the company to request them.

Then write `case.config.json`. Things worth thinking about rather than filling in mechanically:

- **`ladder.stages`** — 3 to 5 rungs, each a genuinely different move: a new audience or a new mechanism, never the same email louder. Write each `context` as an instruction to a drafter: what must this specific email achieve, and what is the single ask.
- **`ladder.humanReviewFromStage`** — one past the last rung you define. Anything with a cost, a deadline or a legal consequence stops for the user.
- **`objective.movementSignals`** — the procedural vocabulary in this industry that would show the company engaging with the mechanism rather than being polite. Ask them what terms appear in the replies.
- **`objective.priorityAction`** — the single move most likely to end this.
- **`policy.searchKeywords`** — reference numbers that appear in the real thread and nowhere else. Never generic words.

Finally:

1. Run `npm run doctor` and fix anything it reports.
2. Walk the user through the ladder in plain language: "First he asks X directly. If they go quiet for N days, he escalates to Y. Then Z. After that he stops and asks you."
3. Tell them to run `npm run auth` then `npm run check`, and that `npm run check` matching zero emails means the search keywords are wrong.

Do not invent any fact the user did not tell you. If something is unclear, ask — a vague config produces vague, ignorable email.
