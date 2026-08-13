/**
 * Hard guardrails. Every outbound email passes through `preflight`, which
 * throws rather than sends. These are deliberately dumb, deterministic checks —
 * the LLM is not consulted and cannot talk its way past them.
 */

import { CASE, AGENT_NAME } from './config';
import { AgentState } from './state/types';
import { normalizeAddress } from './state/manager';

/**
 * Baseline prohibitions that apply to every case regardless of config. A fork
 * can add to these but not remove them: they are the difference between a
 * persistent complaint and an actionable threat.
 */
const BASE_ALWAYS_PROHIBITED = [
  /\bcriminal\b/i,
  /\bpolice\b/i,
  /\bfraud\s*charge/i,
  /\bdefamation\b/i,
  /\bdefamatory\b/i,
  /\bsocial\s*media\b/i,
  /\bpublic\s*review\b/i,
  /\breputational\s*damage\b/i,
  /\bblackmail\b/i,
  /\bexpose\s+you\b/i,
];

/** Prohibited until the case reaches `policy.legalLanguageFromStage`. */
const BASE_PRE_LEGAL_PROHIBITED = [
  /\blawsuit\b/i,
  /\bsue\s+you\b/i,
  /\bsmall\s*claims\s*court\b/i,
  /\blegal\s*action\b/i,
];

function compile(patterns: string[] | undefined): RegExp[] {
  return (patterns || []).map((p) => new RegExp(p, 'i'));
}

const ALWAYS_PROHIBITED = [
  ...BASE_ALWAYS_PROHIBITED,
  ...compile(CASE.config.policy.prohibitedAlways),
];

const PRE_LEGAL_PROHIBITED = [
  ...BASE_PRE_LEGAL_PROHIBITED,
  ...compile(CASE.config.policy.prohibitedBeforeLegalStage),
];

export class GuardError extends Error {
  constructor(message: string) {
    super(`[GUARD BLOCKED] ${message}`);
    this.name = 'GuardError';
  }
}

export function enforceWhitelist(recipients: string[]): void {
  for (const email of recipients) {
    const domain = (normalizeAddress(email).split('@')[1] || '');
    const allowed = CASE.allowedDomains.some((d) => domain === d || domain.endsWith('.' + d));
    if (!allowed) {
      throw new GuardError(
        `Recipient "${email}" has domain "${domain}", which belongs to no party in this case. ` +
        `Allowed: ${CASE.allowedDomains.join(', ')}`
      );
    }
  }
}

export function enforceRateLimit(recipients: string[], rateLimits: AgentState['rateLimits']): void {
  const today = new Date().toISOString().split('T')[0];
  const perDay = CASE.config.policy.maxEmailsPerAddressPerDay;

  for (const email of recipients) {
    const key = normalizeAddress(email);
    if (rateLimits[key] === today && perDay <= 1) {
      throw new GuardError(
        `Rate limit: already emailed "${key}" today (${today}). ` +
        `Max ${perDay} per address per day.`
      );
    }
  }
}

export function enforceProhibitedLanguage(body: string, stage: number): void {
  for (const pattern of ALWAYS_PROHIBITED) {
    if (pattern.test(body)) {
      throw new GuardError(`Body contains always-prohibited language matching ${pattern}.`);
    }
  }
  if (stage < CASE.config.policy.legalLanguageFromStage) {
    for (const pattern of PRE_LEGAL_PROHIBITED) {
      if (pattern.test(body)) {
        throw new GuardError(
          `Body contains legal-remedy language matching ${pattern} at Stage ${stage}. ` +
          `Permitted from Stage ${CASE.config.policy.legalLanguageFromStage}.`
        );
      }
    }
  }
}

/**
 * An unsigned email reads as a mailmerge and gets binned. The claimant's name
 * and address must survive whatever the model wrote.
 */
export function enforceSignature(body: string): void {
  const { name, email } = CASE.config.claimant;
  if (!body.includes(name) || !body.toLowerCase().includes(email.toLowerCase())) {
    throw new GuardError(
      `Body is missing the required signature. It must contain "${name}" and "${email}".`
    );
  }
}

export function enforceStageMax(stage: number): void {
  const limit = CASE.config.ladder.humanReviewFromStage;
  if (stage >= limit) {
    throw new GuardError(
      `Stage ${stage} is at or beyond the human-review threshold (${limit}). ` +
      `${AGENT_NAME} does not send this autonomously.`
    );
  }
}

export function enforceNoSkipEscalation(currentStage: number, newStage: number): void {
  if (newStage > currentStage + 1) {
    throw new GuardError(
      `Cannot jump from Stage ${currentStage} to Stage ${newStage}. Stages advance one at a time.`
    );
  }
}

const NO_REPLY_PATTERNS = [
  /\bnoreply\b/i,
  /\bno[-_.]reply\b/i,
  /\bdonotreply\b/i,
  /\bdo[-_.]not[-_.]reply\b/i,
  /\bmailer[-_.]daemon\b/i,
  /\bpostmaster\b/i,
  /\bbounces?\b/i,
];

export function isNoReplyAddress(email: string): boolean {
  const localPart = normalizeAddress(email).split('@')[0] || '';
  return NO_REPLY_PATTERNS.some((p) => p.test(localPart));
}

export function enforceNoReply(recipients: string[]): void {
  for (const email of recipients) {
    if (isNoReplyAddress(email)) {
      throw new GuardError(`Recipient "${email}" is a no-reply address. Sending there is blocked.`);
    }
  }
}

/** Addresses proven to bounce never get another attempt. */
export function enforceNotDead(recipients: string[]): void {
  const dead = (CASE.config.policy.knownDeadAddresses || []).map((a) => a.toLowerCase());
  for (const email of recipients) {
    const key = normalizeAddress(email);
    if (dead.includes(key)) {
      throw new GuardError(`Recipient "${key}" is on the known-dead list (mailbox bounces).`);
    }
  }
}

export interface PreflightParams {
  to: string[];
  cc: string[];
  body: string;
  stage: number;
  rateLimits: AgentState['rateLimits'];
}

export function preflight(params: PreflightParams): void {
  const all = [...params.to, ...params.cc];
  if (all.length === 0) {
    throw new GuardError('No recipients resolved for this send.');
  }
  enforceNoReply(all);        // cheapest and most damaging to get wrong
  enforceNotDead(all);
  enforceWhitelist(all);
  enforceRateLimit(all, params.rateLimits);
  enforceProhibitedLanguage(params.body, params.stage);
  enforceSignature(params.body);
  enforceStageMax(params.stage);
}
