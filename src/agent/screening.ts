/**
 * Defensive screening for inbound email.
 *
 * Case 1 lesson: a reply that looked like it came from the counterparty's
 * support desk pushed a shortened lookalike link (a `.ng` domain dressed up as
 * the real brand) and ignored the actual request. A dispute with a real
 * counterparty and a real sum of money attracts this. An autonomous agent must
 * never follow such a link, never quote it onward, and never count the message
 * as a substantive reply.
 *
 * Trusted hosts come from the case config: every party's own domains, plus any
 * extras the config names.
 */

import { ParsedEmail } from '../state/types';
import { CASE } from '../config';

/** Shorteners and redirectors — never trusted, whatever the case. */
const UNTRUSTED_HOST_PATTERNS = [
  /^bit\.ly$/i,
  /^tinyurl\./i,
  /^t\.co$/i,
  /^goo\.gl$/i,
  /^ow\.ly$/i,
  /^cutt\.ly$/i,
  /^rb\.gy$/i,
  /^is\.gd$/i,
  /^buff\.ly$/i,
  /^shorturl\./i,
  /^lnkd\.in$/i,
];

export interface Screening {
  suspicious: boolean;
  reasons: string[];
  links: string[];
}

const URL_RE = /https?:\/\/[^\s<>()"'\]]+/gi;

function hostOf(url: string): string {
  const m = url.match(/^https?:\/\/([^/:?#]+)/i);
  return (m ? m[1] : '').toLowerCase();
}

function isOfficial(host: string): boolean {
  return CASE.officialLinkDomains.some((d) => host === d || host.endsWith('.' + d));
}

/**
 * Brand-name-in-the-wrong-domain detection, derived from the config rather than
 * hardcoded. If a host contains a distinctive chunk of a party's real domain but
 * is not that party's domain, it is a lookalike.
 */
function brandTokens(): { token: string; party: string }[] {
  const tokens: { token: string; party: string }[] = [];
  for (const party of CASE.config.parties) {
    for (const domain of party.domains) {
      const label = domain.split('.')[0];
      if (label.length >= 5) tokens.push({ token: label, party: party.name });
    }
  }
  return tokens;
}

const BRAND_TOKENS = brandTokens();

export function screenInboundEmail(email: ParsedEmail): Screening {
  const reasons: string[] = [];
  const links = email.body.match(URL_RE) || [];

  for (const url of links) {
    const host = hostOf(url);
    if (!host) continue;

    const official = isOfficial(host);

    if (UNTRUSTED_HOST_PATTERNS.some((p) => p.test(host))) {
      reasons.push(`Untrusted shortener/redirector: ${host}`);
    } else if (!official) {
      reasons.push(`Link to non-official domain: ${host}`);
    }

    // A host that name-drops a party without being any party's real domain.
    // Only meaningful for hosts that are not already trusted — a party often
    // owns several domains sharing a brand token (example.com, example.co.uk),
    // and each is legitimate.
    if (!official) {
      for (const { token, party } of BRAND_TOKENS) {
        if (host.replace(/[^a-z0-9]/g, '').includes(token)) {
          reasons.push(`Lookalike ${party} domain: ${host}`);
          break;
        }
      }
    }

    if (/^http:\/\//i.test(url)) {
      reasons.push(`Non-HTTPS link: ${host}`);
    }
  }

  return { suspicious: reasons.length > 0, reasons: [...new Set(reasons)], links };
}

/** Success-signal detection, config-driven. A match stops the agent for good. */
export function detectSuccess(email: ParsedEmail): boolean {
  const text = `${email.subject} ${email.body}`.toLowerCase();
  return CASE.config.objective.successSignals.some((s) => text.includes(s.toLowerCase()));
}
