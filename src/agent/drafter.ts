/**
 * Drafting outbound email, and classifying inbound email.
 */

import { CASE, MODELS } from '../config';
import { buildSystemPrompt, buildUserPrompt } from './context';
import { buildSubject } from './escalation';
import { ParsedEmail } from '../state/types';
import { LadderStage } from '../case/schema';
import { complete, completeJSON, objectSchema } from './llm';

/**
 * Patterns that mean the model echoed an instruction back instead of writing
 * email. Rare on current models, cheap to keep, and the failure it prevents
 * (sending "Here is the email body:" to a regulator) is not recoverable.
 */
const ARTIFACT_LINE_PATTERNS = [
  /subject is handled/i,
  /beginning with email body/i,
  /email body (directly|only)/i,
  /^-{3,}\s*$/,
  /^note:/i,
  /^output:/i,
  /^here is the email/i,
  /^as instructed/i,
  /^the email body/i,
];

function sanitizeBody(raw: string): string {
  const lines = raw.split('\n');
  let start = 0;
  while (start < lines.length && ARTIFACT_LINE_PATTERNS.some((p) => p.test(lines[start].trim()))) {
    start++;
  }
  return lines.slice(start).join('\n').trimStart();
}

export interface DraftParams {
  stage: number;
  stageDefinition: LadderStage | null;
  recipientEmails: string[];
  recipientNames: string[];
  includePayoutDetails: boolean;
  /** Set when replying to something they sent. */
  incomingEmail?: ParsedEmail;
  additionalContext?: string;
}

export interface DraftedEmail {
  subject: string;
  body: string;
  keyFramings: string[];
}

export async function draftEmail(params: DraftParams): Promise<DraftedEmail> {
  let additionalContext = params.additionalContext || '';

  if (params.incomingEmail) {
    additionalContext +=
      `\n\nYou are REPLYING to this message they sent:\n` +
      `FROM: ${params.incomingEmail.from}\n` +
      `DATE: ${params.incomingEmail.date}\n` +
      `SUBJECT: ${params.incomingEmail.subject}\n` +
      `BODY:\n${params.incomingEmail.body.slice(0, 2000)}`;
  }

  const raw = await complete({
    model: MODELS.drafting,
    system: buildSystemPrompt(),
    prompt: buildUserPrompt({
      stage: params.stage,
      stageDefinition: params.stageDefinition,
      recipients: params.recipientEmails,
      recipientNames: params.recipientNames,
      includePayoutDetails: params.includePayoutDetails,
      additionalContext,
    }),
    maxTokens: 8000,
  });

  const body = sanitizeBody(raw);

  // The tactic log records which angles were used so repeats are visible when
  // reviewing why a ladder stopped working.
  const keyFramings = params.stageDefinition?.framings?.length
    ? [...params.stageDefinition.framings]
    : ['general-demand'];

  return {
    subject: buildSubject(params.stage, params.incomingEmail?.subject),
    body,
    keyFramings,
  };
}

export type InboundIntent =
  | 'deflecting'
  | 'stalling'
  | 'positive'
  | 'requesting-info'
  | 'refusing'
  | 'auto-reply'
  | 'unknown';

export interface InboundAnalysis {
  intent: InboundIntent;
  summary: string;
  refundConfirmed: boolean;
  /** What they are asking us to do, if anything. Drives the reply. */
  askOfUs: string;
}

const ANALYSIS_SCHEMA = objectSchema(
  {
    intent: {
      type: 'string',
      enum: [
        'deflecting',
        'stalling',
        'positive',
        'requesting-info',
        'refusing',
        'auto-reply',
        'unknown',
      ],
    },
    summary: { type: 'string' },
    refundConfirmed: { type: 'boolean' },
    askOfUs: { type: 'string' },
  },
  ['intent', 'summary', 'refundConfirmed', 'askOfUs']
);

export async function analyzeIncomingEmail(email: ParsedEmail): Promise<InboundAnalysis> {
  const c = CASE.config;

  try {
    return await completeJSON<InboundAnalysis>({
      model: MODELS.analysis,
      maxTokens: 2000,
      schema: ANALYSIS_SCHEMA,
      effort: 'low',
      prompt: `Classify this email in the context of a refund dispute.

CASE: ${c.claim.title} (${c.claim.reference.label} ${c.claim.reference.value})
WHAT WE WANT: ${c.objective.description}

FROM: ${email.from}
SUBJECT: ${email.subject}
BODY:
${email.body.slice(0, 3000)}

Definitions:
- "deflecting"      they blame or redirect to another party
- "stalling"        asking for time or information without committing
- "positive"        they are processing, approving, or paying
- "requesting-info" they need something specific from us to proceed
- "refusing"        they are denying the claim
- "auto-reply"      automated acknowledgement, survey, out-of-office, ticket receipt
- "unknown"         unclear

summary: one sentence on what they actually said.
refundConfirmed: true only if the money is confirmed paid or in progress.
askOfUs: the specific thing they want from us, or "" if nothing.`,
    });
  } catch (err: any) {
    // A classifier outage must not stop the cycle: an unclassified email is
    // still logged and still counts as inbound.
    console.warn(`[Poor Phill] Inbound classification failed: ${err?.message?.slice(0, 120)}`);
    return {
      intent: 'unknown',
      summary: 'Could not classify this email (analysis unavailable).',
      refundConfirmed: false,
      askOfUs: '',
    };
  }
}
