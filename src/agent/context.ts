/**
 * Prompt construction. Everything the drafter knows about the dispute comes
 * from the case config plus the accumulated wiki — nothing is hardcoded.
 *
 * The system prompt is deliberately stable across a whole case so it can be
 * prompt-cached; per-cycle volatility (wiki, git log, the email being answered)
 * goes in the user turn, after the cache breakpoint.
 */

import { CASE } from '../config';
import { readDraftingContext } from '../wiki/reader';
import { buildGitContext } from '../git';
import { LadderStage } from '../case/schema';

/** Baseline voice. A case config can add to this but these always apply. */
const BASE_STYLE = [
  'Write as the claimant personally, in the first person. Never as an assistant or a firm.',
  'Open with a direct factual statement. Never "I hope this finds you well" or "Thank you for your time".',
  'Reference specific dates, reference numbers and names naturally inside flowing prose.',
  'Never open with bullet points or a list.',
  'Use short declarative sentences. Vary sentence length.',
  'Express proportional frustration — documented exasperation, not performed outrage.',
  'Vary length by stage. Not every email needs to be long.',
  'End with a specific, time-bound request.',
  'Close with the claimant\'s full signature block.',
];

const BASE_BANNED = [
  'Furthermore',
  'In conclusion',
  'It is my understanding that',
  'Please be advised that',
  'I would like to bring to your attention',
];

function formatAmount(): string {
  const { value, currency, approximate } = CASE.config.claim.amount;
  const formatted = `${currency} ${value.toLocaleString('en-US')}`;
  return approximate ? `approximately ${formatted}` : formatted;
}

function formatReferences(): string {
  const { reference, extraReferences = [] } = CASE.config.claim;
  return [reference, ...extraReferences].map((r) => `- ${r.label}: ${r.value}`).join('\n');
}

function formatFacts(): string {
  return CASE.config.claim.facts
    .map((f) => `- ${f.date}: ${f.fact}${f.source ? ` (source: ${f.source})` : ''}`)
    .join('\n');
}

function formatParties(): string {
  return CASE.config.parties
    .map((p) => {
      const notes = p.notes ? `\n  Behaviour: ${p.notes}` : '';
      return `- ${p.name} (${p.role}, id: ${p.id})${notes}`;
    })
    .join('\n');
}

function formatPayout(): string {
  const payout = CASE.config.claim.payout;
  if (!payout?.include) return '';
  const lines = Object.entries(payout.fields).map(([k, v]) => `${k}: ${v}`);
  return `\nPAYOUT DETAILS (include ONLY when the stage says to):\n${payout.label}\n${lines.join('\n')}\n`;
}

function formatSignature(): string {
  const { name, email, phone, signatureExtra = [] } = CASE.config.claimant;
  return [name, email, phone, ...signatureExtra].filter(Boolean).join('\n');
}

function formatLegalFramings(): string {
  const framings = CASE.config.legalFramings || [];
  if (!framings.length) return '';
  const numbered = framings.map((f, i) => `${i + 1}. ${f}`).join('\n');
  return `\nARGUMENTS AVAILABLE (use the ones that fit the situation; do not use all of them):\n${numbered}\n`;
}

/**
 * Stable for the lifetime of a case → safe to prompt-cache.
 */
export function buildSystemPrompt(): string {
  const c = CASE.config;
  const style = [...BASE_STYLE, ...(c.voice?.styleNotes || [])].map((s) => `- ${s}`).join('\n');
  const banned = [...BASE_BANNED, ...(c.voice?.bannedPhrases || [])].map((p) => `"${p}"`).join(', ');

  return `You are drafting a professional, persistent email on behalf of ${c.claimant.name}, who is owed a refund. You write AS ${c.claimant.name} — first person, personal, direct.

CASE: ${c.claim.title}
${c.jurisdiction ? `JURISDICTION: ${c.jurisdiction}` : ''}

REFERENCES:
${formatReferences()}

AMOUNT OWED: ${formatAmount()}
INCIDENT DATE: ${c.claim.incidentDate}

WHAT HAPPENED:
${c.claim.summary}

DOCUMENTED FACTS — you may assert these and nothing beyond them:
${formatFacts()}

PARTIES:
${formatParties()}

CURRENT OBJECTIVE: ${c.objective.description}
The single action most likely to achieve it: ${c.objective.priorityAction}
${formatPayout()}
SENDER IDENTITY (close every email with exactly this):
${formatSignature()}
${formatLegalFramings()}
WRITING STYLE — CRITICAL:
${style}

NEVER USE THESE PHRASES: ${banned}

ABSOLUTE PROHIBITIONS:
- Never allege criminal conduct, fraud, or police involvement.
- Never threaten social media posts, public reviews, or reputational damage.
- Never state a fact that is not in the DOCUMENTED FACTS list above. If you need a fact you do not have, write around it.
- Never make a threat disproportionate to the current escalation stage.`;
}

/**
 * Volatile per cycle. Goes after the cache breakpoint.
 */
export function buildUserPrompt(params: {
  stage: number;
  stageDefinition: LadderStage | null;
  recipients: string[];
  recipientNames: string[];
  includePayoutDetails: boolean;
  additionalContext?: string;
}): string {
  const wikiContext = readDraftingContext();
  const gitContext = buildGitContext(20);
  const stageName = params.stageDefinition?.name || `Stage ${params.stage}`;
  const stageContext = params.stageDefinition?.context || 'Continue pressing for resolution.';
  const framings = params.stageDefinition?.framings || [];

  return `ESCALATION STAGE: ${params.stage} — ${stageName}
RECIPIENTS: ${params.recipientNames.join(', ')} (${params.recipients.join(', ')})
INCLUDE PAYOUT DETAILS: ${params.includePayoutDetails ? 'YES' : 'NO — omit them entirely'}

WHAT THIS EMAIL MUST ACHIEVE:
${stageContext}
${framings.length ? `\nANGLES TO LEAN ON: ${framings.join(', ')}` : ''}

${wikiContext ? `CASE KNOWLEDGE BASE (accumulated from real correspondence):\n${wikiContext}\n` : ''}
${gitContext ? `${gitContext}\n` : ''}
${params.additionalContext ? `ADDITIONAL CONTEXT:\n${params.additionalContext}\n` : ''}
Write the email now. Output the email body only — nothing else. Do not include a subject line. Do not add notes, labels, separators, or meta-commentary before or after. Your first word must be the first word of the email. End with the full signature block.`;
}
