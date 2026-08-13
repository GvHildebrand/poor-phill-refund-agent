/**
 * The wiki is the agent's accumulated understanding of the case: what happened,
 * how each party behaves, what has already been tried. It is read before every
 * draft and written after every action, so the agent's context grows with the
 * dispute instead of resetting each cycle.
 */

import fs from 'fs';
import path from 'path';
import { PATHS, WIKI_FILES, CASE, MODELS, AGENT_NAME } from '../config';
import { ParsedEmail } from '../state/types';
import { complete } from '../agent/llm';

function wikiPath(filename: string): string {
  return path.join(PATHS.WIKI, filename);
}

export function appendToWikiFile(filename: string, content: string): void {
  fs.mkdirSync(PATHS.WIKI, { recursive: true });
  fs.appendFileSync(wikiPath(filename), '\n' + content);
}

export function writeWikiFile(filename: string, content: string): void {
  fs.mkdirSync(PATHS.WIKI, { recursive: true });
  fs.writeFileSync(wikiPath(filename), content);
}

export function appendOperationLog(entry: string): void {
  appendToWikiFile(WIKI_FILES.LOG, `\n[${new Date().toISOString()}] ${entry}`);
}

export function appendTacticEntry(params: {
  date: string;
  stage: number;
  to: string[];
  subject: string;
  keyFramings: string[];
  responseReceived?: string;
}): void {
  const entry = [
    `\n### ${params.date} — Stage ${params.stage}`,
    `**To:** ${params.to.join(', ')}`,
    `**Subject:** ${params.subject}`,
    `**Key framings used:** ${params.keyFramings.join(', ')}`,
    `**Response received:** ${params.responseReceived || '(pending)'}`,
  ].join('\n');
  appendToWikiFile(WIKI_FILES.TACTICS, entry);
}

export function appendTimelineEvent(date: string, event: string): void {
  appendToWikiFile(WIKI_FILES.TIMELINE, `\n- **${date}**: ${event}`);
}

export function updateTacticResponse(tacticDate: string, response: string): void {
  const p = wikiPath(WIKI_FILES.TACTICS);
  if (!fs.existsSync(p)) return;

  let content = fs.readFileSync(p, 'utf-8');
  const marker = `### ${tacticDate}`;
  if (!content.includes(marker)) return;

  content = content.replace(
    new RegExp(`(${marker}[\\s\\S]*?\\*\\*Response received:\\*\\*) \\(pending\\)`),
    `$1 ${response.replace(/\$/g, '$$$$')}`
  );
  fs.writeFileSync(p, content);
}

const SECTIONS: { tag: string; file: string; brief: string }[] = [
  {
    tag: 'INDEX',
    file: WIKI_FILES.INDEX,
    brief:
      'index.md — case summary, a key-facts table (references, amounts, dates, named contacts), current status, and a pointer to the other pages.',
  },
  {
    tag: 'TIMELINE',
    file: WIKI_FILES.TIMELINE,
    brief:
      'case-timeline.md — a dated chronological list of every event extracted from the emails. Format each line as "- **YYYY-MM-DD**: event".',
  },
  {
    tag: 'BEHAVIOR',
    file: WIKI_FILES.BEHAVIOR,
    brief:
      'party-behavior.md — per party: their core position, deflection tactics, observed response times, which mailbox actually replies, and any contradictions between what they said at different times.',
  },
  {
    tag: 'LEGAL',
    file: WIKI_FILES.LEGAL,
    brief:
      'legal-framework.md — the consumer-protection rules, regulator process and contract principles that apply in this jurisdiction, kept practical and specific to this claim.',
  },
  {
    tag: 'TACTICS',
    file: WIKI_FILES.TACTICS,
    brief:
      'tactic-log.md — every email the claimant already sent, reconstructed from history. Format each as "### YYYY-MM-DD — Stage [N]" then **To:**, **Key framings used:**, **Response received:**.',
  },
];

/** Build the knowledge base from real correspondence on first run. */
export async function seedWikiFromEmails(emails: ParsedEmail[]): Promise<void> {
  console.log(`[${AGENT_NAME}] Seeding wiki from ${emails.length} emails...`);
  fs.mkdirSync(PATHS.WIKI, { recursive: true });

  const c = CASE.config;
  const emailSummaries = emails
    .map(
      (e) =>
        `FROM: ${e.from}\nTO: ${e.to}\nDATE: ${e.date}\nSUBJECT: ${e.subject}\nBODY:\n${e.body.slice(0, 1200)}`
    )
    .join('\n\n---\n\n');

  const sectionSpec = SECTIONS.map(
    (s) => `---${s.tag}_START---\n[${s.brief}]\n---${s.tag}_END---`
  ).join('\n\n');

  const text = await complete({
    model: MODELS.synthesis,
    maxTokens: 16000,
    effort: 'high',
    prompt: `You are building a case knowledge base for ${AGENT_NAME}, an autonomous refund-recovery agent.

CASE: ${c.claim.title}
${c.claim.reference.label}: ${c.claim.reference.value}
AMOUNT: ${c.claim.amount.currency} ${c.claim.amount.value}
${c.jurisdiction ? `JURISDICTION: ${c.jurisdiction}` : ''}
PARTIES: ${c.parties.map((p) => `${p.name} (${p.role})`).join(', ')}

BACKGROUND FROM THE CLAIMANT:
${c.claim.summary}

KNOWN FACTS:
${c.claim.facts.map((f) => `- ${f.date}: ${f.fact}`).join('\n')}

Below is the real correspondence in this case, oldest first. Synthesise the pages below from it. Be specific: use the actual dates, names, mailbox addresses and reference numbers that appear. Where the emails contradict each other, say so explicitly — contradictions are the most useful thing in this file. Do not invent facts.

EMAILS:
${emailSummaries}

Output each page between its markers, exactly:

${sectionSpec}`,
  });

  function extractSection(tag: string): string {
    const start = text.indexOf(`---${tag}_START---`);
    const end = text.indexOf(`---${tag}_END---`);
    if (start === -1 || end === -1) return '';
    return text.slice(start + `---${tag}_START---`.length, end).trim();
  }

  for (const section of SECTIONS) {
    const content = extractSection(section.tag);
    if (content) {
      writeWikiFile(section.file, content);
      console.log(`[${AGENT_NAME}] Wiki: wrote ${section.file}`);
    } else {
      console.warn(`[${AGENT_NAME}] Wiki: no content produced for ${section.file}`);
    }
  }

  writeWikiFile(
    WIKI_FILES.LOG,
    `# ${AGENT_NAME} Operation Log — ${c.claim.title}\n\n` +
      `[${new Date().toISOString()}] Wiki initialised from ${emails.length} emails.\n`
  );

  console.log(`[${AGENT_NAME}] Wiki seeded.`);
}

/** Weekly consistency pass. Findings go to the log; pages are not auto-rewritten. */
export async function lintWiki(currentContent: string): Promise<void> {
  console.log(`[${AGENT_NAME}] Running weekly wiki lint...`);

  const result = await complete({
    model: MODELS.synthesis,
    maxTokens: 4000,
    effort: 'low',
    prompt: `Review this case knowledge base for internal contradictions, outdated status claims, and gaps that would weaken the next email.

Reply with "Wiki is consistent. No updates needed." if it is sound. Otherwise list the problems briefly, most important first, and give corrected text for the specific lines that are wrong. Be concise.

CURRENT WIKI:
${currentContent.slice(0, 60000)}`,
  });

  appendOperationLog(`Wiki lint: ${result.slice(0, 400)}`);
  console.log(`[${AGENT_NAME}] Wiki lint done.`);
}
