/**
 * Poor Phill — Case Configuration Schema
 *
 * Everything that is specific to ONE refund dispute lives in a case config
 * file (`case.config.json`). The agent code contains no case facts, no party
 * names, and no jurisdiction assumptions. Fork the repo, write a config, run.
 *
 * Design rule: if a value would be different for someone else's refund, it
 * belongs here — not in the source.
 */

/** How a party relates to the claim. Drives who gets addressed at each stage. */
export type PartyRole =
  | 'merchant'    // who took the money / provided the service (airline, shop, hotel)
  | 'agent'       // intermediary who sold it (OTA, marketplace, broker)
  | 'regulator'   // consumer protection / industry regulator
  | 'payment'     // card issuer, bank, PSP — chargeback route
  | 'other';

export interface Party {
  /** Stable key. Used in state files — do not rename after the agent has run. */
  id: string;
  name: string;
  role: PartyRole;
  /**
   * Email domains belonging to this party. Used for three things: routing
   * inbound mail, the outbound recipient whitelist, and link screening.
   * Subdomains are matched automatically ("booking.com" matches "x.booking.com").
   */
  domains: string[];
  /** Known addresses to seed from. The agent also learns addresses from real threads. */
  seedEmails?: string[];
  /**
   * Regex (as a string). When this party has several known mailboxes, the one
   * matching wins. Case 1 lesson: a big counterparty has a general support queue
   * and a regulator-facing desk, and only the second one ever acts.
   */
  preferredAddressPattern?: string;
  /** Free text handed to the drafter — behaviour patterns, who to name, what they claim. */
  notes?: string;
}

export interface ClaimReference {
  label: string;   // "PNR", "Order number", "Policy number"
  value: string;
}

export interface DocumentedFact {
  /** ISO date (YYYY-MM) or (YYYY-MM-DD). Approximate is fine. */
  date: string;
  /** One sentence, stated as fact. These become the agent's evidence base. */
  fact: string;
  /** Where it is provable from — "email 12 Jan 2026", "call recording", "screenshot". */
  source?: string;
}

export interface PayoutDetails {
  /** Whether the agent may ever include these in an email. */
  include: boolean;
  /** Shown as a heading, e.g. "Bank transfer (preferred)". */
  label: string;
  /** Arbitrary key/value lines, e.g. { "IBAN": "...", "Account holder": "..." }. */
  fields: Record<string, string>;
}

export interface Claim {
  /** Short human title, used in logs and the UI. */
  title: string;
  /** The primary reference the counterparty will recognise. */
  reference: ClaimReference;
  /** Any other identifiers worth quoting in correspondence. */
  extraReferences?: ClaimReference[];
  amount: {
    value: number;
    currency: string;
    /** true → the agent writes "approximately X". */
    approximate?: boolean;
  };
  /** When the thing went wrong. */
  incidentDate: string;
  /** 2–6 sentences. The single most important field: the agent's whole story. */
  summary: string;
  /** Provable facts, in order. The agent may only assert things listed here. */
  facts: DocumentedFact[];
  /** Where the money should go. Only surfaced when a stage opts in. */
  payout?: PayoutDetails;
}

export interface Claimant {
  name: string;
  email: string;
  phone?: string;
  /** Extra signature lines (address, company, case ref). */
  signatureExtra?: string[];
}

export interface LadderStage {
  /** Stage number. Must be contiguous and ascending. */
  stage: number;
  /** Short name for logs, e.g. "Formal complaint". */
  name: string;
  /** Party ids OR roles. Resolved to real addresses at send time. */
  to: string[];
  cc?: string[];
  /** Subject line. `{reference}` and `{title}` are substituted. */
  subject: string;
  /** Instructions to the drafter: what this email must accomplish and why now. */
  context: string;
  /** Argument tags recorded in the tactic log so repeats are visible. */
  framings?: string[];
  /** Whether payout details may appear in this email. */
  includePayoutDetails?: boolean;
}

export interface Ladder {
  /** Stage the agent starts at when state is fresh. */
  startStage: number;
  /**
   * First stage the agent will NOT send autonomously. Reaching it halts the
   * agent for human review. Keep the last one or two rungs human-approved —
   * they are the ones with legal or financial consequences.
   */
  humanReviewFromStage: number;
  stages: LadderStage[];
}

export interface Objective {
  /** Machine-ish key for the milestone being driven at, e.g. "refund_received". */
  metric: string;
  /** What the metric means in words. */
  description: string;
  /** The single action most likely to move it. Surfaced whenever the agent stalls. */
  priorityAction: string;
  /**
   * Regexes (as strings, case-insensitive). If inbound mail matches one, the
   * objective has MOVED — the counterparty is engaging with the mechanism
   * rather than deflecting. Case 1 lesson: procedural vocabulary ("RAA",
   * "BSP portal") is the real progress signal, not tone.
   */
  movementSignals?: string[];
  /**
   * Phrases (plain substrings, case-insensitive) that mean the money is coming.
   * A match stops the agent permanently.
   */
  successSignals: string[];
}

export interface Policy {
  /** Days of silence before the agent climbs a rung. */
  escalationIntervalDays: number;
  /**
   * Escalations with no measured movement before the ratchet holds. Case 1
   * lesson: two consecutive unanswered escalations meant the target was wrong,
   * not that the pressure was insufficient.
   */
  noMovementLimit: number;
  /** Hard cap: emails to any one address per day. */
  maxEmailsPerAddressPerDay: number;
  /** Regexes never permitted in any outbound email. Merged with built-in defaults. */
  prohibitedAlways?: string[];
  /** Regexes not permitted before `legalLanguageFromStage`. Merged with defaults. */
  prohibitedBeforeLegalStage?: string[];
  /** Stage at which legal-remedy language becomes permissible. */
  legalLanguageFromStage: number;
  /** Addresses proven to bounce. Hard-blocks any send that includes one. */
  knownDeadAddresses?: string[];
  /**
   * Hosts considered safe to see in inbound links. Defaults to every party
   * domain. Anything else trips the phishing screen.
   */
  extraOfficialLinkDomains?: string[];
  /**
   * Gmail search terms that find this case's mail. Quoted automatically and
   * OR-joined. Use the reference numbers and the regulator's case id.
   */
  searchKeywords: string[];
}

export interface Voice {
  /** Tone/style rules handed verbatim to the drafter. */
  styleNotes?: string[];
  /** Phrases the drafter must never use. */
  bannedPhrases?: string[];
}

export interface ModelConfig {
  /** Model for drafting outbound email. */
  drafting?: string;
  /** Model for classifying inbound email and adversarial pre-send review. */
  analysis?: string;
  /** Model for wiki synthesis and the weekly lint. */
  synthesis?: string;
  /** Reasoning effort: low | medium | high | xhigh | max. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
}

export interface CaseConfig {
  /** Schema version. Bumped when a breaking change lands. */
  version: 1;
  /** Slug for this case. Appears in logs. */
  caseId: string;
  /** Jurisdiction hint for the drafter, e.g. "UK (Consumer Rights Act 2015)", "EU (Reg. 261/2004)". */
  jurisdiction?: string;
  claimant: Claimant;
  claim: Claim;
  parties: Party[];
  objective: Objective;
  ladder: Ladder;
  policy: Policy;
  voice?: Voice;
  models?: ModelConfig;
  /** Legal arguments available to the drafter, most persuasive first. */
  legalFramings?: string[];
}

/** Config plus everything derived from it once, at load. */
export interface ResolvedCase {
  config: CaseConfig;
  /** Every domain belonging to any party — the outbound whitelist. */
  allowedDomains: string[];
  /** Domains safe to see in inbound links. */
  officialLinkDomains: string[];
  /** Gmail `q` for finding case mail. */
  searchQuery: string;
  /** Party lookup by id. */
  partyById: Record<string, Party>;
  /** Party ids grouped by role. */
  partiesByRole: Record<PartyRole, string[]>;
  /** Compiled movement-signal regexes. */
  movementSignals: RegExp[];
  /** Ladder stage lookup. */
  stageByNumber: Record<number, LadderStage>;
}
