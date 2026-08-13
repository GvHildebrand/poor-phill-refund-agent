/**
 * Sparring / Breaker — one adversarial pass whose only job is to find the FATAL
 * flaw in an email before it goes out.
 *
 * Case 1 lesson: the agent's worst moments were not badly written emails, they
 * were well-written emails sent to the wrong party — threatening a chargeback at
 * a counterparty who had already conceded, or demanding action from someone with
 * no ability to take it. Deterministic guards cannot catch that; a skeptical
 * reader can.
 *
 * The model pass fails OPEN. A broken reviewer must never block a legitimate
 * send — it only annotates.
 */

import { CASE, MODELS } from '../config';
import { AgentState } from '../state/types';
import { normalizeAddress } from '../state/manager';
import { completeJSON, objectSchema } from './llm';

export interface Critique {
  fatal: boolean;
  issues: string[];
}

/** Checks that never need a model — cheapest and most certain. */
function staticIssues(to: string[], cc: string[]): string[] {
  const issues: string[] = [];
  const all = [...to, ...cc].map(normalizeAddress);

  for (const dead of CASE.config.policy.knownDeadAddresses || []) {
    if (all.includes(dead.toLowerCase())) {
      issues.push(`Recipient list includes known-dead address "${dead}" (mailbox bounces).`);
    }
  }
  const duplicates = all.filter((a, i) => all.indexOf(a) !== i);
  if (duplicates.length) {
    issues.push(`Address appears in both To and Cc: ${[...new Set(duplicates)].join(', ')}.`);
  }
  return issues;
}

const CRITIQUE_SCHEMA = objectSchema(
  {
    fatal: { type: 'boolean' },
    issues: { type: 'array', items: { type: 'string' } },
  },
  ['fatal', 'issues']
);

const BREAKER_SYSTEM = `You are the Breaker: an adversarial reviewer for a refund-recovery agent. Your ONLY job is to find a FATAL flaw in an outgoing email before it is sent. Be skeptical.

Flag specifically:
(a) sending to, or threatening, a party who has already conceded the point or offered to help;
(b) contradicting our own documented record;
(c) addressing the wrong party for the action being requested;
(d) an ask the recipient cannot actually perform;
(e) a claim of fact that does not appear in the case record.

If there is no fatal flaw, say so honestly. Do not invent problems. "fatal" is true ONLY if sending this would clearly harm the case or waste the opportunity; minor notes go in "issues" with fatal false.`;

export async function critiqueDraft(params: {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  objective: AgentState['objective'];
}): Promise<Critique> {
  const hard = staticIssues(params.to, params.cc);
  if (hard.length > 0) return { fatal: true, issues: hard };

  const c = CASE.config;
  const partySummary = c.parties
    .map((p) => `- ${p.name} (${p.role}): ${p.notes || 'no notes'}`)
    .join('\n');

  try {
    const critique = await completeJSON<Critique>({
      model: MODELS.analysis,
      system: BREAKER_SYSTEM,
      maxTokens: 2000,
      schema: CRITIQUE_SCHEMA,
      effort: 'medium',
      prompt: `CASE: ${c.claim.title}
OBJECTIVE: ${params.objective.metric} — ${c.objective.description}
PRIORITY ACTION: ${params.objective.priorityAction}

PARTIES:
${partySummary}

DOCUMENTED FACTS (the only things we can assert):
${c.claim.facts.map((f) => `- ${f.date}: ${f.fact}`).join('\n')}

OUTGOING EMAIL
TO: ${params.to.join(', ')}
CC: ${params.cc.join(', ') || '(none)'}
SUBJECT: ${params.subject}
BODY:
${params.body.slice(0, 4000)}`,
    });

    return {
      fatal: Boolean(critique.fatal),
      issues: Array.isArray(critique.issues) ? critique.issues.map(String) : [],
    };
  } catch (err: any) {
    return {
      fatal: false,
      issues: [`Breaker unavailable (non-fatal): ${err?.message?.slice(0, 100)}`],
    };
  }
}
