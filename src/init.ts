/**
 * `npm run init` — build a case.config.json.
 *
 * You supply the things that must be exact (names, amounts, reference numbers,
 * dates). Claude drafts the things that are judgement calls (who the parties
 * are, what the escalation ladder should look like, which arguments apply in
 * your jurisdiction) from your description of what happened. The result is
 * validated by the same loader the agent uses, so a config that writes
 * successfully is a config that runs.
 *
 * Nothing here sends email. Review the file before starting the agent.
 */

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import dotenv from 'dotenv';
import Anthropic from '@anthropic-ai/sdk';

dotenv.config();

const OUT_PATH = path.join(process.cwd(), 'case.config.json');
const MODEL = process.env.INIT_MODEL || 'claude-opus-5';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q: string): Promise<string> =>
  new Promise((resolve) => rl.question(q, (a) => resolve(a.trim())));

async function askRequired(q: string): Promise<string> {
  for (;;) {
    const answer = await ask(q);
    if (answer) return answer;
    console.log('  (required)');
  }
}

/** Read lines until a blank one. Used for anything longer than a phrase. */
async function askParagraph(prompt: string): Promise<string> {
  console.log(`${prompt}\n(Write as much as you like. Press Enter twice when done.)`);
  const lines: string[] = [];
  for (;;) {
    const line = await ask('  ');
    if (!line && lines.length) break;
    if (line) lines.push(line);
  }
  return lines.join(' ');
}

async function askList(prompt: string): Promise<string[]> {
  console.log(`${prompt}\n(One per line. Press Enter twice when done.)`);
  const items: string[] = [];
  for (;;) {
    const line = await ask('  - ');
    if (!line) break;
    items.push(line);
  }
  return items;
}

/**
 * The half of the config Claude drafts. The claimant's own details and the hard
 * numbers are never generated — those come from the interview verbatim.
 */
const GENERATED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['jurisdiction', 'parties', 'objective', 'ladder', 'policy', 'legalFramings', 'facts'],
  properties: {
    jurisdiction: { type: 'string' },
    facts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'fact'],
        properties: {
          date: { type: 'string' },
          fact: { type: 'string' },
          source: { type: 'string' },
        },
      },
    },
    parties: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'role', 'domains', 'notes'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          role: { type: 'string', enum: ['merchant', 'agent', 'regulator', 'payment', 'other'] },
          domains: { type: 'array', items: { type: 'string' } },
          seedEmails: { type: 'array', items: { type: 'string' } },
          notes: { type: 'string' },
        },
      },
    },
    objective: {
      type: 'object',
      additionalProperties: false,
      required: ['metric', 'description', 'priorityAction', 'movementSignals', 'successSignals'],
      properties: {
        metric: { type: 'string' },
        description: { type: 'string' },
        priorityAction: { type: 'string' },
        movementSignals: { type: 'array', items: { type: 'string' } },
        successSignals: { type: 'array', items: { type: 'string' } },
      },
    },
    ladder: {
      type: 'object',
      additionalProperties: false,
      required: ['startStage', 'humanReviewFromStage', 'stages'],
      properties: {
        startStage: { type: 'integer' },
        humanReviewFromStage: { type: 'integer' },
        stages: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['stage', 'name', 'to', 'subject', 'context', 'framings'],
            properties: {
              stage: { type: 'integer' },
              name: { type: 'string' },
              to: { type: 'array', items: { type: 'string' } },
              cc: { type: 'array', items: { type: 'string' } },
              subject: { type: 'string' },
              context: { type: 'string' },
              framings: { type: 'array', items: { type: 'string' } },
              includePayoutDetails: { type: 'boolean' },
            },
          },
        },
      },
    },
    policy: {
      type: 'object',
      additionalProperties: false,
      required: ['escalationIntervalDays', 'legalLanguageFromStage', 'searchKeywords'],
      properties: {
        escalationIntervalDays: { type: 'integer' },
        legalLanguageFromStage: { type: 'integer' },
        searchKeywords: { type: 'array', items: { type: 'string' } },
        knownDeadAddresses: { type: 'array', items: { type: 'string' } },
      },
    },
    legalFramings: { type: 'array', items: { type: 'string' } },
  },
} as const;

const SYSTEM = `You design case configurations for Poor Phill, an autonomous refund-recovery agent that sends real email on a real person's behalf.

You are given a plain-language account of a dispute. Produce the structured half of the configuration.

Rules that matter:
- Parties: one entry per organisation involved. Use the real email domain (e.g. "booking.com"). "merchant" took the money, "agent" is an intermediary that sold it, "regulator" is an ombudsman or authority, "payment" is a card issuer or bank. Party ids must be lowercase letters, digits or underscores. Only include a regulator if one plausibly has jurisdiction; do not invent an authority.
- Ladder: 3 to 5 stages, contiguous and ascending, starting at startStage. Each stage must be a genuinely different move — a new audience or a new mechanism — never "the same email, angrier". humanReviewFromStage must be one past the last stage you define, so the irreversible steps (chargeback, litigation, formal filings with cost consequences) stop for a human.
- The lowest stages get the softest language and no legal threats. legalLanguageFromStage should be the stage where a regulator or formal remedy first enters.
- movementSignals: regexes matching the procedural vocabulary that would show the counterparty engaging with the mechanism rather than deflecting (a reference code being issued, a case being opened, a named process starting). These are how the agent tells real progress from polite noise.
- successSignals: literal phrases a company writes when the money is actually going out.
- facts: extract only what the account states as documented. Do not embellish, and do not assert anything the person did not say. If a date is vague, use YYYY-MM.
- searchKeywords: the reference numbers and case ids that would appear in the real email thread.
- legalFramings: the strongest arguments available in the stated jurisdiction, most persuasive first, in plain language.

Write the stage "context" fields as instructions to a drafter: what this specific email must achieve and why now. Be concrete about the single ask.`;

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

async function main(): Promise<void> {
  console.log('\n=== Poor Phill — case setup ===\n');
  console.log('This builds your case.config.json. It sends no email.\n');

  if (fs.existsSync(OUT_PATH)) {
    const overwrite = await ask(`case.config.json already exists. Overwrite? (y/N) `);
    if (overwrite.toLowerCase() !== 'y') {
      console.log('Left the existing config alone.');
      rl.close();
      return;
    }
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('\nANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.');
    rl.close();
    process.exit(1);
  }

  console.log('--- About you ---');
  const name = await askRequired('Your full name (as it should appear on the emails): ');
  const email = await askRequired('The Gmail address the agent will send from: ');
  const phone = await ask('Phone number (optional, appears in the signature): ');

  console.log('\n--- The claim ---');
  const title = await askRequired('One line: what is the refund for? ');
  const refLabel = await askRequired('What kind of reference number identifies it? (e.g. Order number, PNR, Policy number): ');
  const refValue = await askRequired(`${refLabel}: `);
  const currency = (await askRequired('Currency code (e.g. GBP, USD, EUR): ')).toUpperCase();
  const amountRaw = await askRequired(`Amount owed in ${currency}: `);
  const amount = Number(amountRaw.replace(/[^0-9.]/g, ''));
  const incidentDate = await askRequired('Date it went wrong (YYYY-MM-DD): ');

  console.log('');
  const summary = await askParagraph(
    '--- What happened? ---\n' +
      'Tell the story: who you paid, what went wrong, what each company has said, and where it stands now.\n' +
      'Include dates and anything you have in writing. This is the single most important input.'
  );

  console.log('');
  const otherRefs = await askList(
    '--- Other reference numbers ---\n' +
      'Any other identifiers that appear in the emails (tracking numbers, case ids, ticket numbers).\n' +
      'Format: "Label: value"'
  );

  console.log('');
  const knownEmails = await askList(
    '--- Known email addresses ---\n' +
      'Any addresses you already correspond with. The agent also learns them from your real threads.'
  );

  console.log('');
  const wantsPayout = (await ask('Should the agent include your payout details when asking for payment? (y/N) ')).toLowerCase() === 'y';
  const payoutFields: Record<string, string> = {};
  if (wantsPayout) {
    console.log('Enter payout details as "Label: value" lines (e.g. "IBAN: GB12...").');
    for (const line of await askList('')) {
      const [k, ...rest] = line.split(':');
      if (k && rest.length) payoutFields[k.trim()] = rest.join(':').trim();
    }
  }

  console.log('\nDrafting your case configuration...\n');

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'high', format: { type: 'json_schema', schema: GENERATED_SCHEMA as any } },
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: [
      {
        role: 'user',
        content: `CLAIM: ${title}
${refLabel}: ${refValue}
AMOUNT: ${currency} ${amount}
INCIDENT DATE: ${incidentDate}
OTHER REFERENCES: ${otherRefs.join('; ') || '(none given)'}
KNOWN EMAIL ADDRESSES: ${knownEmails.join(', ') || '(none given)'}

WHAT HAPPENED, IN THE CLAIMANT'S WORDS:
${summary}`,
      },
    ],
  });

  if (response.stop_reason === 'refusal') {
    console.error('The model declined to draft this configuration. Write case.config.json by hand from case.config.example.json.');
    rl.close();
    process.exit(1);
  }

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  const generated = JSON.parse(text);

  const config = {
    version: 1,
    caseId: slugify(title) || 'my-refund-case',
    jurisdiction: generated.jurisdiction,
    claimant: { name, email, ...(phone ? { phone } : {}) },
    claim: {
      title,
      reference: { label: refLabel, value: refValue },
      extraReferences: otherRefs
        .map((r) => {
          const [label, ...rest] = r.split(':');
          return rest.length ? { label: label.trim(), value: rest.join(':').trim() } : null;
        })
        .filter(Boolean),
      amount: { value: amount, currency, approximate: false },
      incidentDate,
      summary,
      facts: generated.facts,
      ...(wantsPayout && Object.keys(payoutFields).length
        ? { payout: { include: true, label: 'Payout details', fields: payoutFields } }
        : {}),
    },
    parties: generated.parties,
    objective: generated.objective,
    ladder: generated.ladder,
    policy: {
      escalationIntervalDays: generated.policy.escalationIntervalDays,
      noMovementLimit: 2,
      maxEmailsPerAddressPerDay: 1,
      legalLanguageFromStage: generated.policy.legalLanguageFromStage,
      knownDeadAddresses: generated.policy.knownDeadAddresses || [],
      searchKeywords: generated.policy.searchKeywords,
    },
    legalFramings: generated.legalFramings,
    models: { effort: 'medium' },
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(config, null, 2) + '\n');

  // Validate through the real loader so a bad draft fails here, not mid-send.
  process.env.CASE_CONFIG_PATH = OUT_PATH;
  const { resolveCase } = await import('./case/load');
  let resolved;
  try {
    resolved = resolveCase();
  } catch (err: any) {
    console.error('\nThe generated config did not validate:\n');
    console.error(err.message);
    console.error(`\nIt was still written to ${OUT_PATH} so you can fix it by hand.`);
    rl.close();
    process.exit(1);
  }

  console.log(`Wrote ${OUT_PATH}\n`);
  console.log('--- Review this before starting the agent ---\n');
  console.log(`Case:        ${config.claim.title}`);
  console.log(`Jurisdiction: ${config.jurisdiction}`);
  console.log(`Objective:   ${config.objective.description}`);
  console.log(`Priority:    ${config.objective.priorityAction}`);
  console.log('\nParties:');
  for (const p of resolved.config.parties) {
    console.log(`  ${p.name} (${p.role}) — ${p.domains.join(', ')}`);
  }
  console.log('\nEscalation ladder:');
  for (const s of resolved.config.ladder.stages) {
    console.log(`  ${s.stage}. ${s.name} → ${s.to.join(', ')}`);
  }
  console.log(`  ${resolved.config.ladder.humanReviewFromStage}+ → stops for your approval`);
  console.log(`\nGmail search: ${resolved.searchQuery}`);
  console.log('\nNext:');
  console.log('  1. Open case.config.json and correct anything wrong — especially the domains and the facts.');
  console.log('  2. npm run auth      (authorise Gmail)');
  console.log('  3. npm run check     (confirm it finds your real emails)');
  console.log('  4. npm run dry-run   (draft the next email without sending it)');
  console.log('  5. npm start         (go)\n');

  rl.close();
}

main().catch((err) => {
  console.error('\nSetup failed:', err?.message || err);
  rl.close();
  process.exit(1);
});
