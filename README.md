# Poor Phill

> An autonomous agent that spent 13 months chasing a $900 airline refund two companies kept passing between them — politely, on a schedule, with hard guardrails so it never harasses, never threatens, and never asserts a fact you didn't give it.

**An autonomous refund agent you run from Claude Code.**

You are owed money. A company is quietly counting on you giving up — most people do, which is exactly why the tactic works. Poor Phill doesn't. He reads the email thread, replies in your voice, escalates on a schedule when they go quiet, and stops when the money arrives or when a decision is genuinely yours to make.

He was built for one real dispute: a flight refund that two companies spent thirteen months passing between them. Everything that case taught — including the things he got wrong — is in [`docs/LESSONS.md`](docs/LESSONS.md) and in the guardrails.

---

## Start here

Fork this repo, open it in [Claude Code](https://claude.com/claude-code), and say:

```
/new-case
```

Claude interviews you about your dispute — what you're owed, what went wrong, what you have in writing, who's involved — and writes your case config. Then:

```
/review-case     honest critique of whether your setup will work
/preview         draft the next email; nothing is sent
/why-stuck       diagnose when nothing seems to be happening
```

Everything is also available as plain commands if you'd rather not use Claude Code — see the table below.

### Before the first run

```bash
npm install
cp .env.example .env      # add your Anthropic key from console.anthropic.com
npm run auth              # authorise Gmail, once
npm run doctor            # validates config, fires 26 tests at the guardrails
npm run check             # confirms he finds your real emails
npm run dry-run           # drafts the next email — sends nothing
npm start                 # go
```

You need Node 22+, a Gmail account (the one the dispute is already in), and an Anthropic API key.

---

## What he does

Every two hours:

1. **Reads** new mail from the parties in your case.
2. **Screens** it — a lookalike link or spoofed sender is flagged, never followed, never counted as a reply.
3. **Classifies** it — engagement, deflection, stalling, or an auto-reply?
4. **Measures** whether the objective moved. Movement is judged on what *arrives*, never on what he sends.
5. **Replies** in your voice, grounded only in facts you documented.
6. **Escalates** one rung if they've gone quiet — but only while escalation is still working.
7. **Commits everything to git.** `git log` is a complete, timestamped audit trail.

He stops on his own in three situations: the money is confirmed, the ladder reaches a rung you reserved for yourself, or escalation has stopped producing movement and pressing harder would just be noise.

---

## Your case, in one file

The code contains no company names, no jurisdictions and no assumptions about what you're owed for. `case.config.json` describes your dispute:

```jsonc
{
  "claimant": { "name": "…", "email": "…" },
  "claim":    { "title": "…", "reference": {…}, "amount": {…}, "facts": [ … ] },
  "parties":  [ { "id": "seller", "role": "merchant", "domains": ["…"] }, … ],
  "objective":{ "metric": "…", "priorityAction": "…", "movementSignals": [ … ] },
  "ladder":   { "startStage": 1, "humanReviewFromStage": 5, "stages": [ … ] },
  "policy":   { "escalationIntervalDays": 14, "noMovementLimit": 2, … }
}
```

Full reference: [`docs/CASE_CONFIG.md`](docs/CASE_CONFIG.md). Worked example: [`case.config.example.json`](case.config.example.json).

Four fields do most of the work:

- **`claim.facts`** — he may assert these and nothing else. This is what stops him inventing a helpful detail.
- **`ladder.stages`** — each rung must be a genuinely different *move*: a new audience or a new mechanism. Not the same email louder.
- **`objective.movementSignals`** — the procedural vocabulary that means they're engaging with the mechanism. A case reference being issued. A named process starting. This is how he tells progress from politeness.
- **`ladder.humanReviewFromStage`** — where he stops and hands you the decision. Keep the irreversible rungs on your side of that line.

---

## Guardrails

An agent that emails real companies on your behalf needs limits it can't argue its way past. Every outbound message clears all of these; any failure blocks the send.

| Guard | Prevents |
|---|---|
| Recipient whitelist | Mail to anyone outside the domains in your config |
| No-reply / dead-address block | Arguing with a robot, or a mailbox that bounces |
| Rate limit | More than one email per address per day |
| Prohibited language | Criminal accusations, defamation, threats about reviews or social media |
| Stage-gated legal language | Legal-remedy language before the rung you allowed it |
| Signature enforcement | An unsigned email that reads as a mailmerge |
| Human-review ceiling | Autonomous sending past the rung you reserved |
| No stage skipping | Jumping from a first request to a final notice |

Two more sit above the deterministic checks:

- **The Breaker** — an adversarial pass whose only job is to find the fatal flaw before sending: wrong party, an ask the recipient can't perform, a claim contradicting your own record. It fails open; a broken reviewer must never block a legitimate send.
- **The Ratchet** — if escalations stop producing measurable movement, it stops the climb and surfaces the outstanding action instead. [The lesson behind it.](docs/LESSONS.md)

`npm run doctor` fires hostile input at every one of these and reports what got through.

---

## Commands

| Command | Does |
|---|---|
| `npm run init` | Build `case.config.json` from a terminal interview (or use `/new-case`) |
| `npm run auth` | Authorise Gmail, once |
| `npm run doctor` | Validate the config and test every guardrail |
| `npm run check` | Read-only: what he can see, who he found |
| `npm run status` | Stage, objective, measurements, next escalation |
| `npm run dry-run` | Draft and guard-check the next email; send nothing |
| `npm start` | Run — one cycle in CI, a daemon locally |
| `npm run reindex` | Rebuild the knowledge base from scratch |

---

## Running him 24/7

He can live in GitHub Actions and run without your laptop on. See [`GITHUB_ACTIONS_SETUP.md`](GITHUB_ACTIONS_SETUP.md).

One thing to know first: **state has to persist between runs**, which means committing `data/`. This repo gitignores `data/` and `case.config.json` by default, because a fork of a public repo is public. If you want the scheduled version, make your fork **private** first and un-ignore them. For local use, leave both ignored.

---

## Known rough edges

**Gmail authorisation expires after 7 days** if your OAuth client is left in *Testing* in Google Cloud Console — that's a Google policy, not a bug here. Publish the app (Console → OAuth consent screen → **Publish app**) and tokens become long-lived. Publishing a client you only use yourself doesn't require verification.

**Setting up the Google Cloud OAuth client is the heaviest step** by some distance. IMAP + SMTP with a Gmail app password would remove it entirely — no Cloud project, no consent screen, no expiry. That's the most valuable contribution anyone could make to this repo.

---

## What this is not

- **Not a lawyer.** He writes persistent, factual, well-sourced consumer correspondence. He does not give legal advice, and he won't threaten litigation before a rung you explicitly unlock.
- **Not a service.** He runs on your machine or in your own repo, under your own Gmail authorisation and your own API key. Nobody else holds your mailbox token or your case data.
- **Not a pressure campaign.** One email per address per day, no mention of reviews or social media, no accusing anyone of a crime. Persistence is the point; harassment is a bug.
- **Not unsupervised at the sharp end.** Chargebacks, formal filings, anything with a cost or a deadline stops for you.

---

## Documentation

| | |
|---|---|
| [`docs/CASE_CONFIG.md`](docs/CASE_CONFIG.md) | Every config field, and how to write a ladder that works |
| [`docs/LESSONS.md`](docs/LESSONS.md) | What the first case taught, and which code each lesson became |
| [`GITHUB_ACTIONS_SETUP.md`](GITHUB_ACTIONS_SETUP.md) | Running him 24/7 |
| [`CLAUDE.md`](CLAUDE.md) | How Claude Code should work in this repo |

---

## Licence

MIT. It's your money. Go and get it.
