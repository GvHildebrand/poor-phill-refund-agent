import fs from 'fs';
import path from 'path';
import { AgentState, EmailLogEntry, defaultState } from './types';
import { PATHS, CASE } from '../config';

/** Keep unbounded lists from growing forever across years of cycles. */
const MAX_PROCESSED_IDS = 500;
const RATE_LIMIT_RETENTION_DAYS = 30;

function blankState(): AgentState {
  return defaultState({
    caseId: CASE.config.caseId,
    startStage: CASE.config.ladder.startStage,
    metric: CASE.config.objective.metric,
    priorityAction: CASE.config.objective.priorityAction,
    partyIds: CASE.config.parties.map((p) => p.id),
  });
}

/**
 * Addresses arrive with inconsistent case ("OD_mavportal@…" vs "od_mavportal@…").
 * Case 1 lesson: the rate limiter keyed on the raw string, so the same mailbox
 * could be mailed twice in one day under two spellings. Everything that keys on
 * an address goes through here.
 */
export function normalizeAddress(email: string): string {
  return email.replace(/.*</, '').replace(/>.*/, '').trim().toLowerCase();
}

/** Fill in any party keys the config has but the stored state does not. */
function reconcileParties(state: AgentState): AgentState {
  const next = { ...state };
  next.contactEmails = { ...state.contactEmails };
  next.threadIds = { ...state.threadIds };
  next.lastMessageIds = { ...state.lastMessageIds };

  for (const party of CASE.config.parties) {
    if (!next.contactEmails[party.id]) next.contactEmails[party.id] = [];
    if (!(party.id in next.threadIds)) next.threadIds[party.id] = null;
    if (!(party.id in next.lastMessageIds)) next.lastMessageIds[party.id] = null;
  }
  return next;
}

export function loadState(): AgentState {
  if (!fs.existsSync(PATHS.STATE)) return blankState();

  const raw = fs.readFileSync(PATHS.STATE, 'utf-8');
  const stored = JSON.parse(raw);
  const merged: AgentState = { ...blankState(), ...stored };

  // The objective's metric and priority action are config-owned: editing the
  // config should re-aim the agent, while its measured history is state-owned.
  merged.objective = {
    ...blankState().objective,
    ...stored.objective,
    metric: CASE.config.objective.metric,
    priorityAction: CASE.config.objective.priorityAction,
  };

  if (stored.caseId && stored.caseId !== CASE.config.caseId) {
    console.warn(
      `[${'Poor Phill'}] State was written for case "${stored.caseId}" but the config ` +
      `is "${CASE.config.caseId}". Continuing, but check data/state.json is the one you meant.`
    );
  }
  merged.caseId = CASE.config.caseId;

  return reconcileParties(merged);
}

function prune(state: AgentState): AgentState {
  const cutoff = new Date(Date.now() - RATE_LIMIT_RETENTION_DAYS * 86_400_000)
    .toISOString()
    .split('T')[0];

  return {
    ...state,
    processedMessageIds: state.processedMessageIds.slice(-MAX_PROCESSED_IDS),
    rateLimits: Object.fromEntries(
      Object.entries(state.rateLimits).filter(([, date]) => date >= cutoff)
    ),
  };
}

export function saveState(state: AgentState): void {
  fs.mkdirSync(path.dirname(PATHS.STATE), { recursive: true });
  fs.writeFileSync(PATHS.STATE, JSON.stringify(prune(state), null, 2));
}

export function logEmail(entry: EmailLogEntry): void {
  let log: EmailLogEntry[] = [];
  if (fs.existsSync(PATHS.EMAIL_LOG)) {
    log = JSON.parse(fs.readFileSync(PATHS.EMAIL_LOG, 'utf-8'));
  }
  log.push(entry);
  fs.mkdirSync(path.dirname(PATHS.EMAIL_LOG), { recursive: true });
  fs.writeFileSync(PATHS.EMAIL_LOG, JSON.stringify(log, null, 2));
}

export function markProcessed(state: AgentState, messageId: string): AgentState {
  if (state.processedMessageIds.includes(messageId)) return state;
  return { ...state, processedMessageIds: [...state.processedMessageIds, messageId] };
}

export function recordSend(
  state: AgentState,
  party: string,
  emails: string[],
  date: string = new Date().toISOString().split('T')[0]
): AgentState {
  const rateLimits = { ...state.rateLimits };
  for (const email of emails) {
    rateLimits[normalizeAddress(email)] = date;
  }
  return { ...state, lastContactDate: date, lastContactParty: party, rateLimits };
}

export function recordReply(state: AgentState, from: string, date: string): AgentState {
  return { ...state, lastReplyDate: date, lastReplyFrom: from };
}

export function advanceStage(state: AgentState, newStage: number): AgentState {
  console.log(`[Poor Phill] Advancing from Stage ${state.currentStage} to Stage ${newStage}`);
  return { ...state, currentStage: newStage };
}

export function daysSince(dateStr: string | null): number {
  if (!dateStr) return 999;
  const then = new Date(dateStr).getTime();
  if (Number.isNaN(then)) return 999;
  return Math.floor((Date.now() - then) / 86_400_000);
}
