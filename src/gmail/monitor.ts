import { gmail_v1 } from 'googleapis';
import { ParsedEmail, ContactEmails } from '../state/types';
import { CASE } from '../config';
import { partyForAddress } from '../case/load';
import { isNoReplyAddress } from '../guards';

function getHeader(headers: gmail_v1.Schema$MessagePartHeader[], name: string): string {
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
}

function decodeBody(part: gmail_v1.Schema$MessagePart): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return Buffer.from(part.body.data, 'base64').toString('utf-8');
  }
  if (part.parts) {
    for (const p of part.parts) {
      const text = decodeBody(p);
      if (text) return text;
    }
  }
  // Fall back to HTML stripped of tags — better than treating the mail as empty.
  if (part.mimeType === 'text/html' && part.body?.data) {
    return Buffer.from(part.body.data, 'base64')
      .toString('utf-8')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}

function parseMessage(id: string, full: gmail_v1.Schema$Message): ParsedEmail {
  const headers = full.payload?.headers || [];
  return {
    id,
    threadId: full.threadId || '',
    from: getHeader(headers, 'From'),
    to: getHeader(headers, 'To'),
    cc: getHeader(headers, 'Cc'),
    subject: getHeader(headers, 'Subject'),
    date: getHeader(headers, 'Date'),
    body: decodeBody(full.payload || {}),
    messageId: getHeader(headers, 'Message-ID'),
  };
}

/**
 * Fetch every message matching the case search.
 *
 * This is one API call per message, so it is only worth doing when seeding the
 * knowledge base. Routine cycles use `pollInbox`, which touches only what is new.
 */
export async function fetchCaseEmails(
  gmail: gmail_v1.Gmail,
  options: { maxMessages?: number } = {}
): Promise<ParsedEmail[]> {
  const cap = options.maxMessages ?? 300;
  const results: ParsedEmail[] = [];
  let pageToken: string | undefined;

  do {
    const res = await gmail.users.messages.list({
      userId: 'me',
      q: CASE.searchQuery,
      maxResults: 100,
      pageToken,
    });

    const messages = res.data.messages || [];
    pageToken = res.data.nextPageToken || undefined;

    for (const msg of messages) {
      if (!msg.id) continue;
      if (results.length >= cap) {
        pageToken = undefined;
        break;
      }
      const full = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
      results.push(parseMessage(msg.id, full.data));
    }
  } while (pageToken);

  results.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return results;
}

/**
 * New inbound mail from case parties.
 *
 * Uses a fixed lookback window rather than "since we last wrote". Anchoring the
 * window to our own last send meant a reply that arrived before our most recent
 * outbound could fall outside the query and be missed forever; the dedup list
 * makes an overlapping window free.
 */
export async function pollInbox(
  gmail: gmail_v1.Gmail,
  options: { lookbackDays?: number } = {}
): Promise<ParsedEmail[]> {
  const lookbackDays = options.lookbackDays ?? 30;
  const after = Math.floor((Date.now() - lookbackDays * 86_400_000) / 1000);
  const query = `(${CASE.searchQuery}) after:${after} in:inbox`;

  const res = await gmail.users.messages.list({ userId: 'me', q: query, maxResults: 50 });
  const messages = res.data.messages || [];
  const results: ParsedEmail[] = [];

  for (const msg of messages) {
    if (!msg.id) continue;

    const full = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
    const email = parseMessage(msg.id, full.data);

    // Auto-acknowledgements and surveys must never trigger a reply.
    if (isNoReplyAddress(email.from)) continue;

    // Only mail from a party in this case is ours to act on.
    if (!partyForAddress(CASE, email.from)) continue;

    results.push(email);
  }

  results.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return results;
}

/** Mark handled mail as read, so the human's inbox reflects what the agent saw. */
export async function markRead(gmail: gmail_v1.Gmail, messageId: string): Promise<void> {
  try {
    await gmail.users.messages.modify({
      userId: 'me',
      id: messageId,
      requestBody: { removeLabelIds: ['UNREAD'] },
    });
  } catch {
    // Non-fatal: failing to clear a label must never stop a cycle.
  }
}

/**
 * Learn real addresses from thread headers. Addresses that appear in genuine
 * correspondence beat anything written into a config by hand.
 */
export function extractContactEmails(emails: ParsedEmail[]): ContactEmails {
  const contacts: ContactEmails = Object.fromEntries(
    CASE.config.parties.map((p) => [p.id, [] as string[]])
  );

  for (const email of emails) {
    const addresses = [email.from, email.to, email.cc]
      .join(',')
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);

    for (const addr of addresses) {
      if (isNoReplyAddress(addr)) continue;

      const partyId = partyForAddress(CASE, addr);
      if (!partyId) continue;

      const clean = addr.replace(/.*</, '').replace(/>.*/, '').trim().toLowerCase();
      if (clean && !contacts[partyId].includes(clean)) {
        contacts[partyId].push(clean);
      }
    }
  }

  return contacts;
}
