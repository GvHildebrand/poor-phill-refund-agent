import { gmail_v1 } from 'googleapis';
import { CASE, AGENT_NAME } from '../config';
import { preflight, PreflightParams } from '../guards';
import { AgentState, EmailLogEntry } from '../state/types';
import { logEmail } from '../state/manager';

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** RFC 2047 for any header value that is not plain ASCII. */
function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf-8').toString('base64')}?=`;
}

/**
 * Build the raw RFC 5322 message.
 *
 * The body is base64 with a matching Content-Transfer-Encoding header. The
 * original build declared `quoted-printable` while sending raw 8-bit text, so
 * any "=" in the body (and every accented character in a name) was liable to be
 * mangled by the receiving client — on legal correspondence, quoting a mangled
 * reference number is a real cost.
 */
function buildRawMessage(params: {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string;
}): string {
  const { name, email } = CASE.config.claimant;

  const headers: string[] = [
    `From: ${encodeHeader(name)} <${email}>`,
    `To: ${params.to.join(', ')}`,
  ];
  if (params.cc.length > 0) headers.push(`Cc: ${params.cc.join(', ')}`);

  headers.push(`Subject: ${encodeHeader(params.subject)}`);
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset=UTF-8');
  headers.push('Content-Transfer-Encoding: base64');

  if (params.inReplyTo) headers.push(`In-Reply-To: ${params.inReplyTo}`);
  if (params.references) headers.push(`References: ${params.references}`);

  // base64 bodies must be wrapped at 76 characters.
  const encodedBody = Buffer.from(params.body, 'utf-8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n');

  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${encodedBody}`).toString('base64url');
}

export interface SendParams {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  stage: number;
  state: AgentState;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  /** Preview only: run every guard, build the message, send nothing. */
  dryRun?: boolean;
}

export async function sendEmail(
  gmail: gmail_v1.Gmail,
  params: SendParams
): Promise<{ gmailMessageId: string; threadId: string }> {
  const preflightParams: PreflightParams = {
    to: params.to,
    cc: params.cc,
    body: params.body,
    stage: params.stage,
    rateLimits: params.state.rateLimits,
  };
  preflight(preflightParams); // throws GuardError on any violation

  const raw = buildRawMessage({
    to: params.to,
    cc: params.cc,
    subject: params.subject,
    body: params.body,
    inReplyTo: params.inReplyTo,
    references: params.references,
  });

  if (params.dryRun) {
    console.log(`[${AGENT_NAME}] DRY RUN — passed all guards, not sending.`);
    console.log(`  To: ${params.to.join(', ')}`);
    console.log(`  Cc: ${params.cc.join(', ') || '(none)'}`);
    console.log(`  Subject: ${params.subject}\n`);
    console.log(params.body);
    return { gmailMessageId: 'dry-run', threadId: params.threadId || '' };
  }

  const requestBody: gmail_v1.Schema$Message = { raw };
  if (params.threadId) requestBody.threadId = params.threadId;

  const result = await gmail.users.messages.send({ userId: 'me', requestBody });

  const gmailMessageId = result.data.id || generateId();
  const threadId = result.data.threadId || params.threadId || '';

  const entry: EmailLogEntry = {
    id: generateId(),
    sentAt: new Date().toISOString(),
    to: params.to,
    cc: params.cc,
    subject: params.subject,
    body: params.body,
    stage: params.stage,
    threadId,
    gmailMessageId,
  };
  logEmail(entry);

  console.log(
    `[${AGENT_NAME}] Sent (Stage ${params.stage}) to ${params.to.join(', ')} | id ${gmailMessageId}`
  );

  return { gmailMessageId, threadId };
}
