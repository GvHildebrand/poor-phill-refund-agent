import cron from 'node-cron';
import { getGmailClient } from './gmail/auth';
import { fetchCaseEmails, pollInbox, extractContactEmails, markRead } from './gmail/monitor';
import { sendEmail } from './gmail/sender';
import {
  loadState,
  saveState,
  recordSend,
  recordReply,
  advanceStage,
  daysSince,
  markProcessed,
  normalizeAddress,
} from './state/manager';
import { AgentState, ParsedEmail } from './state/types';
import { isWikiInitialized, readIndex, readTimeline, readBehavior, readTactics } from './wiki/reader';
import {
  seedWikiFromEmails,
  appendOperationLog,
  appendTacticEntry,
  appendTimelineEvent,
  updateTacticResponse,
  lintWiki,
} from './wiki/writer';
import { shouldEscalate, getEscalationAction, bestAddressFor } from './agent/escalation';
import { draftEmail, analyzeIncomingEmail } from './agent/drafter';
import {
  measureProgress,
  recordMeasurement,
  recordEscalationApplied,
  ratchetAllowsEscalation,
  IncomingAnalysis,
} from './agent/ratchet';
import { critiqueDraft } from './agent/breaker';
import { screenInboundEmail, detectSuccess } from './agent/screening';
import { initRepo, commit } from './git';
import { GuardError, enforceNoSkipEscalation } from './guards';
import { CASE, CRON_SCHEDULE, AGENT_NAME } from './config';
import { partyForAddress } from './case/load';

const args = process.argv.slice(2);
const MODE = args.find((a) => a.startsWith('--'))?.replace('--', '') || 'start';
const DRY_RUN = args.includes('--dry-run') || process.env.DRY_RUN === 'true';

const log = (msg: string) => console.log(`[${AGENT_NAME}] ${msg}`);
const warn = (msg: string) => console.warn(`[${AGENT_NAME}] ${msg}`);
const today = () => new Date().toISOString().split('T')[0];

function banner(): void {
  const c = CASE.config;
  console.log(`\n=== ${AGENT_NAME} — Refund Agent ===`);
  console.log(`Case: ${c.claim.title}`);
  console.log(`${c.claim.reference.label} ${c.claim.reference.value} | ${c.claim.amount.currency} ${c.claim.amount.value}`);
  if (DRY_RUN) console.log('MODE: DRY RUN — no email will be sent.');
  console.log('=====================================\n');
}

/**
 * First run indexes the whole case history and builds the wiki. Later runs skip
 * it: a full index is one API call per message, and re-reading a year of mail
 * every two hours bought nothing that `pollInbox` does not already give us.
 */
async function initializeAgent(
  gmail: Awaited<ReturnType<typeof getGmailClient>>,
  options: { forceReindex?: boolean } = {}
): Promise<AgentState> {
  initRepo();
  let state = loadState();

  const needsIndex = options.forceReindex || !state.initialized || !state.wikiInitialized;
  if (!needsIndex) {
    log(`Already initialised (Stage ${state.currentStage}). Skipping full re-index.`);
    return state;
  }

  log('Indexing case history (one-time; this may take a minute)...');
  const allEmails = await fetchCaseEmails(gmail);
  log(`Found ${allEmails.length} emails matching the case search.`);

  if (allEmails.length === 0) {
    warn(
      'No emails matched. Check policy.searchKeywords in case.config.json — ' +
      'they must appear in the real correspondence.'
    );
  }

  const learned = extractContactEmails(allEmails);
  state.contactEmails = learned;
  log('Contacts learned from real threads:');
  for (const party of CASE.config.parties) {
    const seeds = party.seedEmails || [];
    const found = learned[party.id] || [];
    console.log(
      `  ${party.name}: ${found.join(', ') || '(none found)'}` +
        (seeds.length ? ` [config seeds: ${seeds.join(', ')}]` : '')
    );
  }

  if (!isWikiInitialized() || !state.wikiInitialized) {
    if (allEmails.length > 0) {
      await seedWikiFromEmails(allEmails);
      state.wikiInitialized = true;
    } else {
      warn('Skipping wiki seed — no emails to learn from.');
    }
  }

  // Most recent thread and Message-ID per party, so replies thread properly.
  for (const email of allEmails) {
    const partyId = partyForAddress(CASE, email.from);
    if (partyId) {
      state.threadIds[partyId] = email.threadId;
      state.lastMessageIds[partyId] = email.messageId;
    }
  }

  state.initialized = true;
  saveState(state);
  commit(`Init: ${allEmails.length} emails indexed, wiki ${state.wikiInitialized ? 'seeded' : 'skipped'}`);

  return state;
}

/** Handle one inbound email. Returns the updated state. */
async function handleInbound(
  gmail: Awaited<ReturnType<typeof getGmailClient>>,
  email: ParsedEmail,
  state: AgentState,
  cycleIncoming: { email: ParsedEmail; analysis: IncomingAnalysis }[]
): Promise<{ state: AgentState; stop: boolean }> {
  log(`New email from ${email.from} | ${email.subject}`);
  appendOperationLog(`Received from ${email.from}: "${email.subject}"`);

  if (detectSuccess(email)) {
    log('SUCCESS SIGNAL DETECTED. Stopping.');
    appendOperationLog('SUCCESS SIGNAL detected. Agent stopped — refund confirmed.');
    appendTimelineEvent(today(), `Success signal received from ${email.from}. Case closed.`);
    const next = markProcessed({ ...state, refundConfirmed: true }, email.id);
    saveState(next);
    commit('REFUND CONFIRMED — case closed, agent stopped');
    return { state: next, stop: true };
  }

  // Screen before classifying: a lookalike is not a reply, and nothing in it
  // should reach the drafter's context.
  const screen = screenInboundEmail(email);
  if (screen.suspicious) {
    warn(`SUSPICIOUS inbound from ${email.from}: ${screen.reasons.join('; ')}`);
    appendOperationLog(
      `SUSPICIOUS inbound from ${email.from} — not engaging (no link followed, no reply sent). ` +
        `Reasons: ${screen.reasons.join('; ')}. Links: ${screen.links.join(', ') || '(none)'}`
    );
    appendTimelineEvent(
      today(),
      `Received SUSPICIOUS email from ${email.from} — flagged, not engaged (${screen.reasons.join('; ')})`
    );
    const next = markProcessed(state, email.id);
    saveState(next);
    commit(`Flagged suspicious inbound from ${email.from.slice(0, 40)}`);
    return { state: next, stop: false }; // deliberately not counted as movement
  }

  const analysis = await analyzeIncomingEmail(email);
  log(`Classified: ${analysis.intent} — ${analysis.summary}`);
  appendOperationLog(`Classified ${email.from} as ${analysis.intent}. ${analysis.summary}`);

  cycleIncoming.push({ email, analysis });

  if (analysis.intent === 'auto-reply') {
    log('Auto-reply — recording, not responding.');
    const next = markProcessed(state, email.id);
    saveState(next);
    return { state: next, stop: false };
  }

  appendTimelineEvent(
    new Date(email.date).toISOString().split('T')[0],
    `Received from ${email.from}: "${email.subject}"`
  );
  if (state.lastContactDate) {
    updateTacticResponse(state.lastContactDate, `${analysis.intent}: ${analysis.summary}`);
  }

  let next = recordReply(state, email.from, new Date(email.date).toISOString().split('T')[0]);
  next = markProcessed(next, email.id);
  saveState(next);
  commit(
    `Received from ${email.from.slice(0, 40)}: "${email.subject.slice(0, 60)}" — ${analysis.intent}`
  );

  // Reply.
  const replyTo = normalizeAddress(email.from);
  const partyId = partyForAddress(CASE, email.from);
  const partyName = partyId ? CASE.partyById[partyId].name : email.from;

  try {
    const draft = await draftEmail({
      stage: next.currentStage,
      stageDefinition: CASE.stageByNumber[next.currentStage] || null,
      recipientEmails: [replyTo],
      recipientNames: [partyName],
      includePayoutDetails:
        analysis.intent === 'requesting-info' || analysis.intent === 'positive',
      incomingEmail: email,
    });

    const critique = await critiqueDraft({
      to: [replyTo],
      cc: [],
      subject: draft.subject,
      body: draft.body,
      objective: next.objective,
    });

    if (critique.fatal) {
      warn(`Breaker blocked reply: ${critique.issues.join('; ')}`);
      appendOperationLog(`Breaker blocked reply to ${replyTo}: ${critique.issues.join('; ')}`);
      saveState(next);
      return { state: next, stop: false };
    }
    if (critique.issues.length) {
      appendOperationLog(`Breaker notes on reply to ${replyTo}: ${critique.issues.join('; ')}`);
    }

    const { threadId: sentThreadId } = await sendEmail(gmail, {
      to: [replyTo],
      cc: [],
      subject: draft.subject,
      body: draft.body,
      stage: next.currentStage,
      state: next,
      threadId: (partyId && next.threadIds[partyId]) || email.threadId,
      inReplyTo: email.messageId,
      references: email.messageId,
      dryRun: DRY_RUN,
    });

    if (DRY_RUN) return { state: next, stop: false };

    if (partyId) next.threadIds[partyId] = sentThreadId;
    next = recordSend(next, partyId || 'unknown', [replyTo]);

    appendTacticEntry({
      date: today(),
      stage: next.currentStage,
      to: [replyTo],
      subject: draft.subject,
      keyFramings: draft.keyFramings,
    });
    appendOperationLog(`Replied to ${replyTo} (Stage ${next.currentStage}): "${draft.subject}"`);
    saveState(next);
    commit(`Sent reply (Stage ${next.currentStage}) to ${replyTo}: "${draft.subject}"`);
  } catch (err) {
    if (err instanceof GuardError) {
      warn(`Guard blocked reply: ${err.message}`);
      appendOperationLog(`Guard blocked reply: ${err.message}`);
      saveState(next);
    } else {
      throw err;
    }
  }

  return { state: next, stop: false };
}

async function runEscalation(
  gmail: Awaited<ReturnType<typeof getGmailClient>>,
  state: AgentState
): Promise<AgentState> {
  let next = state;

  const ratchet = ratchetAllowsEscalation(next);
  if (!ratchet.allowed) {
    if (!next.escalationHeld) {
      next.escalationHeld = true;
      warn(`Ratchet HOLD: ${ratchet.reason}`);
      appendOperationLog(`Escalation HELD by Ratchet. ${ratchet.reason}`);
      appendTimelineEvent(today(), `${AGENT_NAME} held escalation (Ratchet): ${ratchet.reason}`);
      saveState(next);
      commit(
        `Ratchet: escalation held at Stage ${next.currentStage} — ` +
          `${next.objective.noMovementStreak} rounds, no movement`
      );
    } else {
      log('Escalation still held by Ratchet. Monitoring inbound only.');
    }
    return next;
  }

  const action = getEscalationAction(next);
  if (!action) {
    log('No escalation action available (no reachable address for the next stage).');
    appendOperationLog('Escalation skipped: no reachable address for the next stage.');
    return next;
  }

  enforceNoSkipEscalation(next.currentStage, action.newStage);
  log(`Escalating Stage ${next.currentStage} → ${action.newStage} (${action.stageDefinition.name})`);

  try {
    const draft = await draftEmail({
      stage: action.newStage,
      stageDefinition: action.stageDefinition,
      recipientEmails: action.to,
      recipientNames: action.toNames,
      includePayoutDetails: Boolean(action.stageDefinition.includePayoutDetails),
    });
    draft.subject = action.subject;

    const critique = await critiqueDraft({
      to: action.to,
      cc: action.cc,
      subject: draft.subject,
      body: draft.body,
      objective: next.objective,
    });

    if (critique.fatal) {
      next.escalationHeld = true;
      warn(`Breaker blocked escalation: ${critique.issues.join('; ')}`);
      appendOperationLog(
        `Breaker blocked Stage ${action.newStage} escalation: ${critique.issues.join('; ')}`
      );
      appendTimelineEvent(
        today(),
        `Breaker blocked Stage ${action.newStage} escalation: ${critique.issues.join('; ')}`
      );
      saveState(next);
      commit(`Breaker blocked Stage ${action.newStage} — ${critique.issues[0] || 'fatal flaw'}`);
      return next;
    }
    if (critique.issues.length) {
      appendOperationLog(`Breaker notes on Stage ${action.newStage}: ${critique.issues.join('; ')}`);
    }

    const { threadId: sentThreadId } = await sendEmail(gmail, {
      to: action.to,
      cc: action.cc,
      subject: draft.subject,
      body: draft.body,
      stage: action.newStage,
      state: next,
      threadId: next.threadIds[action.primaryParty] || undefined,
      inReplyTo: next.lastMessageIds[action.primaryParty] || undefined,
      references: next.lastMessageIds[action.primaryParty] || undefined,
      dryRun: DRY_RUN,
    });

    if (DRY_RUN) return next;

    next.threadIds[action.primaryParty] = sentThreadId;
    next = advanceStage(next, action.newStage);
    next = recordSend(next, action.primaryParty, [...action.to, ...action.cc]);
    next = recordEscalationApplied(next); // counts against the objective until movement

    appendTacticEntry({
      date: today(),
      stage: action.newStage,
      to: action.to,
      subject: draft.subject,
      keyFramings: draft.keyFramings,
    });
    appendTimelineEvent(
      today(),
      `${AGENT_NAME} sent Stage ${action.newStage} (${action.stageDefinition.name}) to ${action.to.join(', ')}`
    );
    appendOperationLog(`Escalation sent: Stage ${action.newStage} to ${action.to.join(', ')}`);
    commit(`Escalation Stage ${action.newStage} → ${action.to.join(', ')}: "${draft.subject}"`);

    if (next.currentStage >= CASE.config.ladder.humanReviewFromStage - 1) {
      const nextStage = next.currentStage + 1;
      if (nextStage >= CASE.config.ladder.humanReviewFromStage) {
        next.awaitingHumanReview = true;
        log(`\nStage ${nextStage} requires human review. Autonomous escalation stops here.`);
        log('Review data/wiki/log.md, then clear awaitingHumanReview in data/state.json to continue.');
        appendOperationLog(`Reached the human-review threshold. ${AGENT_NAME} halted.`);
      }
    }

    saveState(next);
  } catch (err) {
    if (err instanceof GuardError) {
      warn(`Guard blocked escalation: ${err.message}`);
      appendOperationLog(`Guard blocked escalation: ${err.message}`);
    } else {
      throw err;
    }
  }

  return next;
}

async function runCycle(gmail: Awaited<ReturnType<typeof getGmailClient>>): Promise<void> {
  log(`Cycle started ${new Date().toISOString()}`);
  let state = loadState();

  if (state.refundConfirmed) {
    log('Refund confirmed. Nothing to do.');
    return;
  }
  if (state.awaitingHumanReview) {
    log('Awaiting human review. Halted.');
    return;
  }

  const cycleIncoming: { email: ParsedEmail; analysis: IncomingAnalysis }[] = [];

  // 1. Inbound
  const newEmails = await pollInbox(gmail);
  for (const email of newEmails) {
    if (state.processedMessageIds.includes(email.id)) continue;

    const result = await handleInbound(gmail, email, state, cycleIncoming);
    state = result.state;
    if (!DRY_RUN) await markRead(gmail, email.id);
    if (result.stop) return;
  }

  // 2. Measure movement — only meaningful when something actually arrived.
  if (cycleIncoming.length > 0) {
    const measurement = measureProgress(cycleIncoming);
    state = recordMeasurement(state, measurement, today());
    log(`Progress: ${measurement.moved ? 'MOVED' : 'no movement'} — ${measurement.why}`);
    appendOperationLog(
      `Progress: ${measurement.moved ? 'MOVED' : 'no movement'} — ${measurement.why}`
    );
    if (measurement.moved) {
      appendTimelineEvent(today(), `Objective movement: ${measurement.why}`);
    }
    saveState(state);
  }

  // 3. Escalate if they have gone quiet
  if (shouldEscalate(state)) {
    state = await runEscalation(gmail, state);
  }

  // 4. Weekly wiki lint
  if (daysSince(state.lastWikiLintDate) >= 7) {
    // Advance the date first: one API failure must not create a crash loop
    // where every subsequent run retries the same failing call.
    state.lastWikiLintDate = today();
    saveState(state);
    try {
      await lintWiki([readIndex(), readTimeline(), readBehavior(), readTactics()].join('\n\n'));
    } catch (err: any) {
      warn(`Wiki lint failed (non-fatal): ${err?.message?.slice(0, 120)}`);
    }
  }

  log(
    `Cycle complete. Stage ${state.currentStage} | ${daysSince(state.lastContactDate)} days since we last wrote.`
  );
}

function printStatus(): void {
  const state = loadState();
  const c = CASE.config;

  console.log(`\n=== ${AGENT_NAME} Status ===`);
  console.log(`Case: ${c.claim.title} (${c.caseId})`);
  console.log(`Stage: ${state.currentStage} — ${CASE.stageByNumber[state.currentStage]?.name || 'n/a'}`);
  console.log(`Human review from Stage: ${c.ladder.humanReviewFromStage}`);
  console.log(`Last sent: ${state.lastContactDate || 'never'} (${daysSince(state.lastContactDate)} days ago)`);
  console.log(`Last reply: ${state.lastReplyFrom || 'none'} on ${state.lastReplyDate || 'never'}`);
  console.log(`Refund confirmed: ${state.refundConfirmed}`);
  console.log(`Awaiting human review: ${state.awaitingHumanReview}`);
  console.log(
    `Next escalation in: ${Math.max(0, c.policy.escalationIntervalDays - daysSince(state.lastContactDate))} days`
  );

  console.log('\n--- Objective ---');
  console.log(`Metric: ${state.objective.metric}`);
  console.log(`Priority action: ${state.objective.priorityAction}`);
  console.log(`Last movement: ${state.objective.lastMovedDate || 'never'}`);
  console.log(
    `No-movement streak: ${state.objective.noMovementStreak} (ratchet holds at ${c.policy.noMovementLimit})`
  );
  console.log(`Escalation held: ${state.escalationHeld}`);

  const recent = state.objective.progressLog.slice(-3);
  if (recent.length) {
    console.log('Recent measurements:');
    recent.forEach((p) => console.log(`  [${p.date}] ${p.moved ? 'MOVED' : 'no move'} — ${p.observation}`));
  }

  console.log('\n--- Parties ---');
  for (const party of c.parties) {
    const best = bestAddressFor(state, party.id);
    console.log(`  ${party.name} (${party.role}): ${best || '(no usable address)'}`);
  }
  console.log('====================\n');
}

async function printCheck(gmail: Awaited<ReturnType<typeof getGmailClient>>): Promise<void> {
  console.log(`\n=== ${AGENT_NAME} Check (read-only) ===`);
  const allEmails = await fetchCaseEmails(gmail);
  console.log(`\nGmail search: ${CASE.searchQuery}`);
  console.log(`Matched ${allEmails.length} emails.\n`);

  const contacts = extractContactEmails(allEmails);
  console.log('Addresses found in real threads:');
  for (const party of CASE.config.parties) {
    console.log(`  ${party.name}: ${contacts[party.id]?.join(', ') || '(none)'}`);
  }

  console.log('\nLast 10 messages:');
  allEmails.slice(-10).forEach((e) => {
    const mine = e.from.toLowerCase().includes(CASE.config.claimant.email.toLowerCase());
    console.log(
      `  ${mine ? '→ SENT' : '← RECV'} [${new Date(e.date).toLocaleDateString()}] ` +
        `${e.from.slice(0, 40)} | ${e.subject.slice(0, 60)}`
    );
  });

  if (isWikiInitialized()) {
    console.log('\n--- Wiki index (first 500 chars) ---');
    console.log(readIndex().slice(0, 500));
  }
  console.log('\n=====================================\n');
}

async function main(): Promise<void> {
  try {
    if (MODE === 'status') {
      banner();
      printStatus();
      return;
    }

    banner();
    const gmail = await getGmailClient();

    if (MODE === 'check') {
      await printCheck(gmail);
      return;
    }

    await initializeAgent(gmail, { forceReindex: MODE === 'reindex' });
    if (MODE === 'reindex') {
      log('Re-index complete.');
      return;
    }

    log('Running first cycle...');
    await runCycle(gmail);

    if (process.env.GITHUB_ACTIONS === 'true') {
      log('Running in GitHub Actions — one cycle done. Exiting.');
      process.exit(0);
    }

    log(`Daemon started (cron: ${CRON_SCHEDULE}). "npm run status" any time.`);
    cron.schedule(CRON_SCHEDULE, async () => {
      try {
        await runCycle(await getGmailClient());
      } catch (err: any) {
        console.error(`[${AGENT_NAME}] Cycle failed:`, err?.message || err);
      }
    });
  } catch (err: any) {
    console.error(`[${AGENT_NAME}] Fatal:`, err?.message || err);
    if (err?.stack && process.env.DEBUG) console.error(err.stack);
    if (err?.status) console.error('HTTP status:', err.status);
    process.exit(1);
  }
}

main();
