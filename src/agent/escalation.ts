/**
 * The escalation ladder. Which rung the agent is on, whether it may climb, and
 * who the next email goes to — all read from the case config. No party names or
 * jurisdiction assumptions live here.
 */

import { AgentState } from '../state/types';
import { daysSince, normalizeAddress } from '../state/manager';
import { CASE } from '../config';
import { resolveTargets } from '../case/load';
import { isNoReplyAddress } from '../guards';
import { LadderStage } from '../case/schema';

export interface EscalationAction {
  newStage: number;
  stageDefinition: LadderStage;
  to: string[];
  cc: string[];
  toNames: string[];
  /** Party id the thread should be tracked under. */
  primaryParty: string;
  subject: string;
}

export function shouldEscalate(state: AgentState): boolean {
  if (!state.initialized) return false;
  if (state.awaitingHumanReview) return false;
  if (state.refundConfirmed) return false;
  if (state.currentStage >= CASE.config.ladder.humanReviewFromStage) return false;

  const quietDays = daysSince(state.lastContactDate);
  const noReplySinceOurLastEmail =
    !state.lastReplyDate ||
    (state.lastContactDate !== null &&
      new Date(state.lastReplyDate) < new Date(state.lastContactDate));

  return quietDays >= CASE.config.policy.escalationIntervalDays && noReplySinceOurLastEmail;
}

/**
 * Pick the address to use for a party: learned addresses first (they came from
 * real threads, so somebody there actually replies), then configured seeds.
 * `preferredAddressPattern` wins when several are known.
 */
export function bestAddressFor(state: AgentState, partyId: string): string | null {
  const party = CASE.partyById[partyId];
  if (!party) return null;

  const dead = new Set((CASE.config.policy.knownDeadAddresses || []).map((a) => a.toLowerCase()));
  const candidates = [
    ...(state.contactEmails[partyId] || []),
    ...(party.seedEmails || []),
  ]
    .map(normalizeAddress)
    .filter((a) => a && !dead.has(a) && !isNoReplyAddress(a));

  if (!candidates.length) return null;

  if (party.preferredAddressPattern) {
    const re = new RegExp(party.preferredAddressPattern, 'i');
    const preferred = candidates.find((a) => re.test(a));
    if (preferred) return preferred;
  }
  return candidates[0];
}

function fillTemplate(template: string): string {
  const c = CASE.config;
  return template
    .replace(/\{reference\}/g, c.claim.reference.value)
    .replace(/\{referenceLabel\}/g, c.claim.reference.label)
    .replace(/\{title\}/g, c.claim.title)
    .replace(/\{amount\}/g, `${c.claim.amount.currency} ${c.claim.amount.value}`);
}

export function getEscalationAction(state: AgentState): EscalationAction | null {
  if (!shouldEscalate(state)) return null;

  const newStage = state.currentStage + 1;
  const stageDefinition = CASE.stageByNumber[newStage];
  if (!stageDefinition) return null;

  const toParties = resolveTargets(CASE, stageDefinition.to);
  const ccParties = resolveTargets(CASE, stageDefinition.cc || []);

  const to = toParties.map((id) => bestAddressFor(state, id)).filter((a): a is string => !!a);
  const cc = ccParties
    .map((id) => bestAddressFor(state, id))
    .filter((a): a is string => !!a && !to.includes(a));

  if (!to.length) return null;

  const primaryParty = toParties.find((id) => bestAddressFor(state, id)) || toParties[0];

  return {
    newStage,
    stageDefinition,
    to,
    cc,
    toNames: toParties.map((id) => CASE.partyById[id]?.name || id),
    primaryParty,
    subject: fillTemplate(stageDefinition.subject),
  };
}

/** Subject line for a reply, or for an escalation if no inbound subject exists. */
export function buildSubject(stage: number, incomingSubject?: string): string {
  if (incomingSubject) {
    return incomingSubject.startsWith('Re:') ? incomingSubject : `Re: ${incomingSubject}`;
  }
  const definition = CASE.stageByNumber[stage];
  if (definition) return fillTemplate(definition.subject);
  return fillTemplate('{title} — {referenceLabel} {reference}');
}
