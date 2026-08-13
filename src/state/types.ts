/**
 * Agent state. Party-keyed maps are dynamic: their keys are the party ids from
 * the case config, so a case with two counterparties and a case with six use
 * the same state shape.
 */

/** party id → addresses learned from real thread headers. */
export type ContactEmails = Record<string, string[]>;

export interface EmailLogEntry {
  id: string;
  sentAt: string;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  stage: number;
  threadId: string | null;
  gmailMessageId: string | null;
}

export interface ParsedEmail {
  id: string;
  threadId: string;
  from: string;
  to: string;
  cc: string;
  subject: string;
  date: string;
  body: string;
  messageId: string; // RFC 2822 Message-ID header
}

export interface ProgressMeasurement {
  date: string;
  observation: string;
  moved: boolean;
}

/**
 * Standing Goals — the objective is a first-class object, separate from the
 * escalation counter. "Sending another email" is not progress; moving THIS
 * metric is. The Ratchet reads and writes these fields.
 */
export interface Objective {
  metric: string;                 // milestone being driven at
  priorityAction: string;         // single action most likely to move it
  lastMovedDate: string | null;   // last cycle the metric measurably moved
  noMovementStreak: number;       // escalations applied since the last movement
  progressLog: ProgressMeasurement[];
}

export interface AgentState {
  /** Config fingerprint. A change means the case was re-scoped mid-flight. */
  caseId: string | null;
  initialized: boolean;
  currentStage: number;
  objective: Objective;
  escalationHeld: boolean;            // Ratchet latch: escalation paused, inbound still monitored
  lastContactDate: string | null;     // ISO date of the last email we sent
  lastContactParty: string | null;    // party id
  lastReplyDate: string | null;       // ISO date of the last email we received
  lastReplyFrom: string | null;       // address of the last reply
  contactEmails: ContactEmails;       // real addresses extracted from thread headers
  threadIds: Record<string, string | null>;
  lastMessageIds: Record<string, string | null>; // RFC 2822 Message-IDs, for threading
  rateLimits: Record<string, string>; // lowercased address → ISO date of last send
  processedMessageIds: string[];      // Gmail ids already handled — prevents re-processing
  awaitingHumanReview: boolean;
  refundConfirmed: boolean;
  wikiInitialized: boolean;
  lastWikiLintDate: string | null;
}

/**
 * A blank state. Party-keyed maps start empty and are filled from the config on
 * first run, so adding a party to the config never requires editing state.json.
 */
export function defaultState(params: {
  caseId: string;
  startStage: number;
  metric: string;
  priorityAction: string;
  partyIds: string[];
}): AgentState {
  const emptyByParty = <T>(value: T): Record<string, T> =>
    Object.fromEntries(params.partyIds.map((id) => [id, value]));

  return {
    caseId: params.caseId,
    initialized: false,
    currentStage: params.startStage,
    objective: {
      metric: params.metric,
      priorityAction: params.priorityAction,
      lastMovedDate: null,
      noMovementStreak: 0,
      progressLog: [],
    },
    escalationHeld: false,
    lastContactDate: null,
    lastContactParty: null,
    lastReplyDate: null,
    lastReplyFrom: null,
    contactEmails: emptyByParty<string[]>([]),
    threadIds: emptyByParty<string | null>(null),
    lastMessageIds: emptyByParty<string | null>(null),
    rateLimits: {},
    processedMessageIds: [],
    awaitingHumanReview: false,
    refundConfirmed: false,
    wikiInitialized: false,
    lastWikiLintDate: null,
  };
}
