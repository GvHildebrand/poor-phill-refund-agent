# Case configuration reference

Everything specific to your dispute lives in `case.config.json`. The agent's code has no company names, no jurisdictions, and no assumptions about what you are owed for.

`npm run init` writes this file for you. This page is for when you want to correct or extend it — which you should, at least once, before letting the agent send anything.

The config is validated on every start. A missing or malformed field fails loudly at boot rather than halfway through a send.

---

## Top level

| Field | Required | What it is |
|---|---|---|
| `version` | ✅ | Always `1`. |
| `caseId` | ✅ | A slug. Appears in logs and warns you if state and config drift apart. |
| `jurisdiction` | | Free text, e.g. `"United Kingdom (Consumer Rights Act 2015)"`. Handed to the drafter. |
| `claimant` | ✅ | Who is owed the money. |
| `claim` | ✅ | What is owed and why. |
| `parties` | ✅ | Everyone involved. |
| `objective` | ✅ | What winning looks like, and how to recognise progress. |
| `ladder` | ✅ | The escalation sequence. |
| `policy` | ✅ | Limits and search terms. |
| `voice` | | Tone rules and banned phrases. |
| `models` | | Model and effort overrides. |
| `legalFramings` | | Arguments available to the drafter, strongest first. |

---

## `claimant`

```json
{
  "name": "Alex Doe",
  "email": "alex.doe@example.com",
  "phone": "+44 7700 900000",
  "signatureExtra": ["Order placed 3 March 2026"]
}
```

`email` must be the Gmail account you authorise. Every outgoing email is signed with `name` and `email`, and a draft missing either is blocked before it sends.

---

## `claim`

```json
{
  "title": "Refund for undelivered laptop — order NX-4471",
  "reference": { "label": "Order number", "value": "NX-4471" },
  "extraReferences": [{ "label": "Courier tracking", "value": "GB99188273" }],
  "amount": { "value": 1249, "currency": "GBP", "approximate": false },
  "incidentDate": "2026-03-03",
  "summary": "…",
  "facts": [ … ],
  "payout": { "include": true, "label": "Bank transfer", "fields": { "IBAN": "…" } }
}
```

**`summary`** is the single most important free-text field. Two to six sentences: who you paid, what went wrong, what each company has said, where it stands. Write it as you would explain it to a friend who asked why you are still annoyed.

**`facts`** is the agent's evidence base, and its limit. The system prompt states that he may assert these and nothing beyond them.

```json
{ "date": "2026-03-08", "fact": "The courier marked the parcel delivered, with a proof-of-delivery photo showing a front door that is not mine.", "source": "courier tracking page, screenshot" }
```

Each entry is one provable sentence. `date` may be `YYYY-MM-DD` or `YYYY-MM` — approximate is fine, invented is not. `source` should name where it is provable from; it never appears in an email, but it keeps you honest while writing.

Facts do more work than any other field. A vague list produces vague, ignorable email. A precise one produces email that is uncomfortable to deflect.

**`payout`** is only ever included in a stage that sets `includePayoutDetails: true`. If you would rather never put account details in email, set `include: false` and let the agent ask them to request the details instead.

---

## `parties`

One entry per organisation.

```json
{
  "id": "marketplace",
  "name": "Marketplace",
  "role": "agent",
  "domains": ["marketplace.example"],
  "seedEmails": ["resolution@marketplace.example"],
  "preferredAddressPattern": "resolution|escalations",
  "notes": "Routes everything to the seller. Has a published buyer-protection policy it has not applied here."
}
```

| Field | Notes |
|---|---|
| `id` | Lowercase letters, digits, underscores. **Used as a state key — do not rename after the agent has run.** |
| `role` | `merchant` took the money · `agent` sold it · `regulator` can apply pressure · `payment` is the chargeback route · `other` |
| `domains` | Their real email domains. Drives inbound routing, the outbound whitelist, and link screening. Subdomains match automatically. |
| `seedEmails` | Starting addresses. The agent also learns better ones from real threads. |
| `preferredAddressPattern` | Regex. When several mailboxes are known, the match wins. |
| `notes` | Free text, handed to the drafter and the Breaker. |

`notes` is worth writing properly. It is where you record how a party actually behaves — what they claim, what they ignore, which mailbox answers, where they have contradicted themselves. It shapes every email addressed to them.

`domains` is the safety boundary: the agent physically cannot email a domain that appears in no party. Get these right and a misrouted email is impossible rather than unlikely.

---

## `objective`

```json
{
  "metric": "refund_received",
  "description": "GBP 1,249 refunded to the original payment method.",
  "priorityAction": "Get the seller or marketplace to accept that the proof-of-delivery photo shows a different address.",
  "movementSignals": ["\\bproof of delivery\\b", "\\bbuyer protection\\b"],
  "successSignals": ["refund has been processed", "we have refunded"]
}
```

**`priorityAction`** is the single move most likely to end this. When the Ratchet stops the ladder, this is what it puts in front of you instead of another rung. Keep it specific and keep it updated — if the situation changes, this is the field to change first.

**`movementSignals`** are case-insensitive regexes for the procedural vocabulary that means they are engaging with the mechanism rather than being polite. A case reference being issued. A named internal process. The form that has to be filed. This is how the agent tells real progress from a pleasant brush-off — see [LESSONS.md §2](LESSONS.md).

**`successSignals`** are literal substrings, matched case-insensitively. A match stops the agent permanently, so make them specific: `"refund has been processed"`, not `"refund"`.

---

## `ladder`

```json
{
  "startStage": 1,
  "humanReviewFromStage": 5,
  "stages": [ … ]
}
```

`startStage` is where a fresh case begins. `humanReviewFromStage` is the first rung the agent will **not** send on its own; reaching it halts him. Stages must be contiguous and ascending.

Each stage:

```json
{
  "stage": 2,
  "name": "Escalate to the marketplace",
  "to": ["marketplace"],
  "cc": ["seller"],
  "subject": "Buyer protection claim — order {reference} not delivered",
  "context": "The seller has refused. Invoke the marketplace's own published buyer-protection policy and ask it to apply that policy. Keep the seller copied. Quote the refusal date.",
  "framings": ["buyer-protection-policy", "seller-refusal-on-record"],
  "includePayoutDetails": true
}
```

`to` and `cc` accept **party ids or roles**. Writing `"regulator"` addresses every party with that role, so a config works whether you have one regulator or three.

`subject` supports `{reference}`, `{referenceLabel}`, `{title}` and `{amount}`.

`context` is an instruction to the drafter: what must this specific email achieve, and why now. Be concrete about the single ask.

`framings` are recorded in the tactic log so you can see, months later, which arguments have already been spent.

### Writing a ladder that works

**Each rung must be a different move.** New audience, or new mechanism. The failure mode is four rungs that are the same email getting progressively angrier — which reads as escalating emotion rather than escalating consequence, and is ignored accordingly.

A shape that generalises well:

1. **Direct, friendly, specific.** State the facts and ask for the refund. No threats.
2. **Escalate the audience.** The intermediary, a complaints team, a named manager — someone whose job is unblocking.
3. **Introduce an external mechanism.** Regulator, ombudsman, ADR scheme. Usually the first rung where a legal framing is appropriate.
4. **Formal filing.** Neutral, factual, a record rather than a letter.
5. **Human review.** Chargeback, small claims, anything with a cost or a deadline.

Three to five rungs is right. Fewer and you exhaust the ladder before anyone has read anything; more and the rungs stop being distinguishable.

**Put `humanReviewFromStage` one past your last stage.** Everything with financial or legal consequence should stop for you.

---

## `policy`

```json
{
  "escalationIntervalDays": 14,
  "noMovementLimit": 2,
  "maxEmailsPerAddressPerDay": 1,
  "legalLanguageFromStage": 3,
  "knownDeadAddresses": ["old@defunct.example"],
  "extraOfficialLinkDomains": ["portal.example"],
  "searchKeywords": ["NX-4471", "GB99188273"]
}
```

| Field | Notes |
|---|---|
| `escalationIntervalDays` | Silence before climbing a rung. 7 for a fast-moving dispute, 14–21 where a regulator is involved and slow is normal. |
| `noMovementLimit` | Escalations with no measured movement before the Ratchet holds. `2` is the tested default. |
| `maxEmailsPerAddressPerDay` | Keep at `1`. |
| `legalLanguageFromStage` | Before this rung, words like *lawsuit* and *legal action* are blocked outright. |
| `knownDeadAddresses` | Bouncing mailboxes. Hard-blocked, and treated as fatal by the Breaker. |
| `extraOfficialLinkDomains` | Extra hosts that are safe to see in inbound links. Party domains are trusted automatically. |
| `searchKeywords` | **Gets this right or nothing works.** These are quoted and OR-joined into a Gmail search. Use reference numbers and case ids — strings that appear in the real thread and nowhere else. Run `npm run check` to see what they match. |

Some prohibitions cannot be configured away: criminal accusations, defamation, and threats about reviews or social media are blocked at every stage, in every case.

---

## `voice`

```json
{
  "styleNotes": ["Reference the proof-of-delivery mismatch whenever the delivery scan is raised."],
  "bannedPhrases": ["as I have said many times", "unacceptable"]
}
```

Added to a built-in baseline: first person, no "I hope this finds you well", no opening bullet lists, short declarative sentences, a specific time-bound ask, proportional frustration.

---

## `models`

```json
{ "drafting": "claude-opus-5", "analysis": "claude-opus-5", "synthesis": "claude-opus-5", "effort": "medium" }
```

All optional. Defaults are shown. `effort` accepts `low` · `medium` · `high` · `xhigh` · `max`; raise it if drafts feel shallow on a complex case, lower it to cut cost on a simple one.

---

## Multiple cases

One config per case. Run them from separate clones, or point at a different file:

```bash
CASE_CONFIG_PATH=./cases/laptop.json npm start
```

State lives in `data/`, so separate clones are the cleaner separation — each case keeps its own audit trail.

---

## Validation

The loader rejects a config that would be unsafe to run:

- unknown party ids or roles in a ladder stage
- non-contiguous stages
- `humanReviewFromStage` at or below `startStage`
- empty `facts` — the agent would have nothing it is permitted to assert
- empty `successSignals` — he could not recognise winning and would escalate forever
- invalid regexes in `movementSignals` or `preferredAddressPattern`
- `payout.include: true` with no fields

Test a config without sending anything:

```bash
npm run check     # what the Gmail search matches, who was found
npm run dry-run   # draft the next email, pass every guard, send nothing
```
