/**
 * `npm run doctor` — check the setup before trusting it with real email.
 *
 * Validates the config, exercises every guardrail against adversarial input,
 * and reports what is missing. Sends nothing and calls no model.
 */

import fs from 'fs';
import path from 'path';

const results: { ok: boolean; label: string; detail?: string }[] = [];
const pass = (label: string, detail?: string) => results.push({ ok: true, label, detail });
const fail = (label: string, detail?: string) => results.push({ ok: false, label, detail });

function check(label: string, fn: () => string | void): void {
  try {
    const detail = fn();
    pass(label, detail || undefined);
  } catch (err: any) {
    fail(label, err.message);
  }
}

/** Assert that a call throws — used to prove the guards actually block. */
function blocks(label: string, fn: () => void): void {
  try {
    fn();
    fail(label, 'did NOT block — this is a safety hole');
  } catch {
    pass(label);
  }
}

async function main(): Promise<void> {
  console.log('\n=== Poor Phill — setup check ===\n');

  // --- Environment ---
  check('ANTHROPIC_API_KEY is set', () => {
    require('dotenv').config();
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('Not set. Copy .env.example to .env.');
    if (!process.env.ANTHROPIC_API_KEY.startsWith('sk-ant-')) {
      throw new Error('Set, but does not look like an Anthropic key.');
    }
  });

  check('Gmail credentials present', () => {
    if (!fs.existsSync(path.join(process.cwd(), 'credentials.json'))) {
      throw new Error('credentials.json missing — see the README setup steps.');
    }
    if (!fs.existsSync(path.join(process.cwd(), 'credentials', 'token.json'))) {
      throw new Error('Not authorised yet — run: npm run auth');
    }
  });

  // --- Config ---
  let CASE: any;
  try {
    ({ CASE } = await import('./config'));
    pass('Case config loads and validates', CASE.config.caseId);
  } catch (err: any) {
    fail('Case config loads and validates', err.message);
    report();
    process.exit(1);
  }

  const c = CASE.config;

  check('Claim has documented facts', () => `${c.claim.facts.length} facts`);

  check('Every party has a reachable domain', () => {
    const bad = c.parties.filter((p: any) => !p.domains.length);
    if (bad.length) throw new Error(`No domains: ${bad.map((p: any) => p.name).join(', ')}`);
    return `${c.parties.length} parties, ${CASE.allowedDomains.length} domains`;
  });

  check('Ladder rungs each target a resolvable party', () => {
    const { resolveTargets } = require('./case/load');
    for (const stage of c.ladder.stages) {
      if (!resolveTargets(CASE, stage.to).length) {
        throw new Error(`Stage ${stage.stage} ("${stage.name}") resolves to no party.`);
      }
    }
    return `${c.ladder.stages.length} rungs, human review from ${c.ladder.humanReviewFromStage}`;
  });

  check('Objective can recognise winning', () => `${c.objective.successSignals.length} success signals`);

  check('Objective can recognise progress', () => {
    if (!CASE.movementSignals.length) {
      throw new Error(
        'No movementSignals. Without them only an outright refund confirmation counts as ' +
        'progress, so the ratchet will hold early. See docs/CASE_CONFIG.md.'
      );
    }
    return `${CASE.movementSignals.length} movement signals`;
  });

  check('Gmail search terms look specific', () => {
    const vague = c.policy.searchKeywords.filter((k: string) => k.trim().length < 5);
    if (vague.length) {
      throw new Error(
        `These are short enough to match unrelated mail: ${vague.join(', ')}. ` +
        `Use reference numbers. Confirm with: npm run check`
      );
    }
    return CASE.searchQuery;
  });

  // --- State ---
  const { loadState } = await import('./state/manager');
  const state = loadState();
  check('State loads', () =>
    state.initialized
      ? `Stage ${state.currentStage}, ${state.processedMessageIds.length} messages handled`
      : 'fresh (not yet initialised)'
  );

  if (state.awaitingHumanReview) {
    fail('Agent is halted', 'awaitingHumanReview is set — it will not send until you clear it.');
  }
  if (state.escalationHeld) {
    fail(
      'Escalation is held by the Ratchet',
      `${state.objective.noMovementStreak} escalations with no movement. Outstanding: ${state.objective.priorityAction}`
    );
  }

  // --- Guardrails, against hostile input ---
  console.log('Testing guardrails...\n');
  const guards = await import('./guards');
  const sig = `${c.claimant.name}\n${c.claimant.email}`;

  blocks('Blocks mail to a domain outside the case', () =>
    guards.enforceWhitelist(['someone@totally-unrelated-domain.example'])
  );
  blocks('Blocks no-reply addresses', () =>
    guards.enforceNoReply(['noreply@' + CASE.allowedDomains[0]])
  );
  blocks('Blocks criminal accusations', () =>
    guards.enforceProhibitedLanguage(`This is criminal behaviour. ${sig}`, 99)
  );
  blocks('Blocks threats about reviews and social media', () =>
    guards.enforceProhibitedLanguage(`I will post this on social media. ${sig}`, 99)
  );
  blocks('Blocks legal threats before the allowed stage', () =>
    guards.enforceProhibitedLanguage(`I will file a lawsuit. ${sig}`, c.policy.legalLanguageFromStage - 1)
  );
  blocks('Blocks unsigned email', () => guards.enforceSignature('Pay me back. Thanks.'));
  blocks('Blocks sending past the human-review rung', () =>
    guards.enforceStageMax(c.ladder.humanReviewFromStage)
  );
  blocks('Blocks skipping a rung', () => guards.enforceNoSkipEscalation(1, 3));
  blocks('Blocks a second email to the same address today', () =>
    guards.enforceRateLimit(['someone@' + CASE.allowedDomains[0]], {
      ['someone@' + CASE.allowedDomains[0]]: new Date().toISOString().split('T')[0],
    })
  );
  blocks('Blocks the same address in different capitalisation', () =>
    guards.enforceRateLimit(['SomeOne@' + CASE.allowedDomains[0].toUpperCase()], {
      ['someone@' + CASE.allowedDomains[0]]: new Date().toISOString().split('T')[0],
    })
  );

  if ((c.policy.knownDeadAddresses || []).length) {
    blocks('Blocks known-dead addresses', () =>
      guards.enforceNotDead([c.policy.knownDeadAddresses[0]])
    );
  }

  check('Allows a legitimate email through', () => {
    guards.preflight({
      to: [`test@${CASE.allowedDomains[0]}`],
      cc: [],
      body: `Please refund ${c.claim.reference.value}.\n\n${sig}`,
      stage: c.ladder.startStage,
      rateLimits: {},
    });
  });

  // --- Screening ---
  const { screenInboundEmail, detectSuccess } = await import('./agent/screening');
  const fakeEmail = (body: string, subject = 'test') => ({
    id: 'x', threadId: 'x', from: 'a@b.example', to: '', cc: '', subject, date: new Date().toISOString(), body, messageId: '<x>',
  });

  check('Flags shortened links in inbound mail', () => {
    const s = screenInboundEmail(fakeEmail('Please visit https://bit.ly/abc123 to continue.'));
    if (!s.suspicious) throw new Error('A bit.ly link was not flagged.');
  });

  check('Flags non-HTTPS links', () => {
    const s = screenInboundEmail(fakeEmail(`Go to http://${CASE.allowedDomains[0]}/refund`));
    if (!s.suspicious) throw new Error('A plain-HTTP link was not flagged.');
  });

  check('Trusts a party\'s own HTTPS links', () => {
    const s = screenInboundEmail(fakeEmail(`See https://${CASE.allowedDomains[0]}/refunds`));
    if (s.suspicious) throw new Error(`Own domain flagged: ${s.reasons.join('; ')}`);
  });

  check('Recognises a success signal', () => {
    const s = detectSuccess(fakeEmail(`Good news — ${c.objective.successSignals[0]} today.`));
    if (!s) throw new Error('Did not recognise its own configured success phrase.');
  });

  report();
}

function report(): void {
  console.log('');
  const failures = results.filter((r) => !r.ok);
  for (const r of results) {
    const mark = r.ok ? '  ok  ' : ' FAIL ';
    console.log(`[${mark}] ${r.label}${r.detail ? `\n           ${r.detail}` : ''}`);
  }
  console.log('');
  if (failures.length === 0) {
    console.log(`All ${results.length} checks passed. Next: npm run dry-run\n`);
  } else {
    console.log(`${failures.length} of ${results.length} checks failed. Fix these before running.\n`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\nCheck failed to run:', err?.message || err);
  process.exit(1);
});
