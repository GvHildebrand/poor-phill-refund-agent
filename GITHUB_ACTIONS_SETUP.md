# Running Poor Phill 24/7 on GitHub Actions

Once this works, your laptop can be off. He wakes every two hours, reads new mail, replies or escalates, and commits the audit trail back to your repo.

Do the local setup first — `npm run auth`, `npm run doctor`, `npm run check` — and confirm `npm run dry-run` produces an email you'd be happy to send. This guide assumes that already works.

---

## Step 0 — make your fork private, and un-ignore your case

This is the part people get wrong, so it's first.

Scheduled runs only make sense if **state persists between them**. State lives in `data/`, and your case lives in `case.config.json` — both are gitignored by default, because a fork of a public repo is public and those files contain your correspondence, your amounts, and possibly your payout details.

So:

1. **Make the repo private.** GitHub → your fork → Settings → General → Danger Zone → *Change visibility*. Confirm with `git remote -v` that you're pushing where you think you are.
2. **Then** delete these two lines from `.gitignore`:
   ```
   case.config.json
   data/*
   ```

If you'd rather not commit your case config even to a private repo, leave that line and pass it as a secret instead — Step 3 covers it.

> Publishing your case correspondence to a public repo is not recoverable. Git history keeps it even after you delete the files. Check the visibility before your first push.

---

## Step 1 — push

```bash
git add -A
git commit -m "My case"
git push
```

---

## Step 2 — encode your credentials

GitHub secrets hold text, so binary and multi-line files are base64'd first.

**macOS**

```bash
base64 -i credentials.json        | pbcopy   # → CREDENTIALS_JSON_B64
base64 -i credentials/token.json  | pbcopy   # → TOKEN_JSON_B64
```

**Linux**

```bash
base64 -w0 credentials.json
base64 -w0 credentials/token.json
```

Run one at a time and paste each into the matching secret before moving on.

---

## Step 3 — add the secrets

**Settings → Secrets and variables → Actions → New repository secret.**

| Secret | Value |
|---|---|
| `ANTHROPIC_API_KEY` | Your key from [console.anthropic.com](https://console.anthropic.com) |
| `CREDENTIALS_JSON_B64` | base64 of `credentials.json` |
| `TOKEN_JSON_B64` | base64 of `credentials/token.json` |
| `CASE_CONFIG_B64` | *Only if you kept `case.config.json` gitignored* — base64 of it |

---

## Step 4 — test without sending anything

The scheduled trigger ships **commented out**, so nothing runs until you turn it on. Until then the workflow only runs when you press the button.

**Actions → Poor Phill — Refund Agent → Run workflow.** Tick **"Draft and guard-check without sending"**, then run.

If setup is incomplete the run stops cleanly and the Summary tab lists what is missing — no red X, no failure email.

The log should show it loading your config, finding your emails, and drafting — with nothing sent. Fix anything that looks wrong before running for real.

Then run it again with the box unticked.

---

## Step 5 — turn the schedule on

Once a real run has worked, edit `.github/workflows/agent.yml` and uncomment the two schedule lines:

```yaml
on:
  schedule:
    - cron: '0 */2 * * *'
  workflow_dispatch:
```

Commit and push. He now runs every two hours on his own.

---

## Step 6 — confirm state persists

After a real run:

- `data/state.json` shows an updated `lastContactDate` and the right `currentStage`
- a new commit from "Poor Phill" appears with a UTC timestamp
- the run's **Summary** tab shows the status output

If commits aren't appearing, he restarts from the same point every two hours and the schedule does nothing. Usually that means `data/` is still gitignored — back to Step 0.

---

## Watching him

| | |
|---|---|
| Every run | Actions → the run → **Summary** |
| Full history | `git log --oneline data/` |
| What he's been doing | `data/wiki/log.md` |
| Case chronology | `data/wiki/case-timeline.md` |
| Locally | `git pull && npm run status` |

Pause: **Actions → the workflow → ⋯ → Disable workflow.**

---

## Troubleshooting

**"No case.config.json and no CASE_CONFIG_B64 secret"**
Either un-ignore the file and commit it (private repo), or add the secret. If you added it, check it wasn't pasted with a line break — use `base64 -w0` on Linux.

**"base64: invalid input"**
The secret is truncated. Re-copy; these strings are long and terminals sometimes wrap.

**Gmail authorisation keeps expiring**
An OAuth client left in **Testing** in Google Cloud Console issues refresh tokens that die after seven days. Publish the app (Console → OAuth consent screen → **Publish app**), re-run `npm run auth`, update `TOKEN_JSON_B64`. Publishing a client you only use yourself doesn't require Google verification.

**Push fails**
Actions uses the built-in `GITHUB_TOKEN` with `contents: write`, already set in the workflow. If you added branch protection on `main`, exempt the workflow or point it at another branch.

**Nothing is being found**
Run `npm run check` locally. If it matches no emails, `policy.searchKeywords` don't appear in your real thread. Use reference numbers, not words.

**Two runs collided**
The workflow rebases before pushing. If `data/state.json` conflicts, `git pull`, resolve by hand — the more advanced stage is usually right — commit, push.

---

## Cost

A few cents per cycle when there's mail to handle, near zero when there isn't — quiet cycles make one Gmail call and no model call. At twelve cycles a day, expect single-digit dollars a month for an active case.

To slow it down, edit the cron in `.github/workflows/agent.yml`. Every six hours (`0 */6 * * *`) is plenty for a dispute measured in weeks.
