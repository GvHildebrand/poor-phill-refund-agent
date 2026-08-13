/**
 * Case config loading, validation and derivation.
 *
 * Resolution order:
 *   1. CASE_CONFIG_B64   — base64 JSON (how CI passes it without committing it)
 *   2. CASE_CONFIG_PATH  — explicit path
 *   3. ./case.config.json
 *
 * Validation is strict and fails loudly at startup. An agent that sends email
 * on your behalf should never boot on a half-understood config.
 */

import fs from 'fs';
import path from 'path';
import {
  CaseConfig,
  LadderStage,
  Party,
  PartyRole,
  ResolvedCase,
} from './schema';

const ROLES: PartyRole[] = ['merchant', 'agent', 'regulator', 'payment', 'other'];

export class CaseConfigError extends Error {
  constructor(message: string) {
    super(`[CASE CONFIG] ${message}`);
    this.name = 'CaseConfigError';
  }
}

function readRawConfig(): { raw: string; origin: string } {
  const b64 = process.env.CASE_CONFIG_B64;
  if (b64 && b64.trim()) {
    try {
      return {
        raw: Buffer.from(b64.trim(), 'base64').toString('utf-8'),
        origin: 'CASE_CONFIG_B64',
      };
    } catch {
      throw new CaseConfigError('CASE_CONFIG_B64 is set but is not valid base64.');
    }
  }

  const explicit = process.env.CASE_CONFIG_PATH;
  const candidate = explicit
    ? path.resolve(explicit)
    : path.join(process.cwd(), 'case.config.json');

  if (!fs.existsSync(candidate)) {
    throw new CaseConfigError(
      `No case config found at ${candidate}.\n\n` +
      `  Run "npm run init" to create one interactively, or\n` +
      `  copy case.config.example.json to case.config.json and edit it.\n\n` +
      `  In CI, pass the config as the CASE_CONFIG_B64 secret instead.`
    );
  }

  return { raw: fs.readFileSync(candidate, 'utf-8'), origin: candidate };
}

function req<T>(value: T | undefined | null, field: string): T {
  if (value === undefined || value === null || value === '') {
    throw new CaseConfigError(`Missing required field: ${field}`);
  }
  return value;
}

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^@/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

function validateParties(parties: unknown): Party[] {
  if (!Array.isArray(parties) || parties.length === 0) {
    throw new CaseConfigError('`parties` must be a non-empty array.');
  }

  const seen = new Set<string>();
  return parties.map((p: any, i: number) => {
    const id = req(p?.id, `parties[${i}].id`);
    if (!/^[a-z0-9_]+$/.test(id)) {
      throw new CaseConfigError(
        `parties[${i}].id "${id}" must be lowercase letters, digits and underscores only ` +
        `(it is used as a state key).`
      );
    }
    if (seen.has(id)) throw new CaseConfigError(`Duplicate party id "${id}".`);
    seen.add(id);

    if (!ROLES.includes(p.role)) {
      throw new CaseConfigError(
        `parties[${i}].role "${p.role}" is not one of: ${ROLES.join(', ')}`
      );
    }
    if (!Array.isArray(p.domains) || p.domains.length === 0) {
      throw new CaseConfigError(`parties[${i}].domains must list at least one domain.`);
    }

    if (p.preferredAddressPattern) {
      try {
        new RegExp(p.preferredAddressPattern, 'i');
      } catch (err: any) {
        throw new CaseConfigError(
          `parties[${i}].preferredAddressPattern is not a valid regex: ${err.message}`
        );
      }
    }

    return {
      id,
      name: req(p.name, `parties[${i}].name`),
      role: p.role,
      domains: p.domains.map(normalizeDomain),
      seedEmails: (p.seedEmails || []).map((e: string) => e.trim().toLowerCase()),
      preferredAddressPattern: p.preferredAddressPattern,
      notes: p.notes,
    };
  });
}

function validateLadder(config: any, partyIds: Set<string>): LadderStage[] {
  const ladder = req(config.ladder, 'ladder');
  const stages = ladder.stages;
  if (!Array.isArray(stages) || stages.length === 0) {
    throw new CaseConfigError('`ladder.stages` must be a non-empty array.');
  }

  const resolvable = new Set<string>([...partyIds, ...ROLES]);

  stages.forEach((s: any, i: number) => {
    req(s?.stage, `ladder.stages[${i}].stage`);
    req(s?.name, `ladder.stages[${i}].name`);
    req(s?.subject, `ladder.stages[${i}].subject`);
    req(s?.context, `ladder.stages[${i}].context`);

    if (!Array.isArray(s.to) || s.to.length === 0) {
      throw new CaseConfigError(`ladder.stages[${i}].to must name at least one party id or role.`);
    }
    for (const target of [...s.to, ...(s.cc || [])]) {
      if (!resolvable.has(target)) {
        throw new CaseConfigError(
          `ladder.stages[${i}] targets "${target}", which is neither a party id ` +
          `(${[...partyIds].join(', ')}) nor a role (${ROLES.join(', ')}).`
        );
      }
    }
  });

  const sorted = [...stages].sort((a: LadderStage, b: LadderStage) => a.stage - b.stage);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].stage !== sorted[i - 1].stage + 1) {
      throw new CaseConfigError(
        `Ladder stages must be contiguous. Found ${sorted[i - 1].stage} followed by ${sorted[i].stage}.`
      );
    }
  }

  const start = req(ladder.startStage, 'ladder.startStage');
  const review = req(ladder.humanReviewFromStage, 'ladder.humanReviewFromStage');
  if (review <= start) {
    throw new CaseConfigError(
      `ladder.humanReviewFromStage (${review}) must be greater than ladder.startStage (${start}).`
    );
  }

  return sorted;
}

function compileSignals(patterns: string[] | undefined, field: string): RegExp[] {
  return (patterns || []).map((p) => {
    try {
      return new RegExp(p, 'i');
    } catch (err: any) {
      throw new CaseConfigError(`${field} contains an invalid regex "${p}": ${err.message}`);
    }
  });
}

/** Gmail treats bare terms loosely; quoting keeps references exact. */
function buildSearchQuery(keywords: string[]): string {
  if (!keywords.length) {
    throw new CaseConfigError('policy.searchKeywords must contain at least one term.');
  }
  return keywords.map((k) => `"${k.replace(/"/g, '')}"`).join(' OR ');
}

export function resolveCase(): ResolvedCase {
  const { raw, origin } = readRawConfig();

  let config: CaseConfig;
  try {
    config = JSON.parse(raw);
  } catch (err: any) {
    throw new CaseConfigError(`Config at ${origin} is not valid JSON: ${err.message}`);
  }

  if (config.version !== 1) {
    throw new CaseConfigError(
      `Unsupported config version "${config.version}". This build reads version 1.`
    );
  }

  req(config.caseId, 'caseId');
  req(config.claimant?.name, 'claimant.name');
  req(config.claimant?.email, 'claimant.email');
  req(config.claim?.title, 'claim.title');
  req(config.claim?.summary, 'claim.summary');
  req(config.claim?.reference?.value, 'claim.reference.value');
  req(config.claim?.amount?.currency, 'claim.amount.currency');
  req(config.objective?.metric, 'objective.metric');
  req(config.objective?.priorityAction, 'objective.priorityAction');
  req(config.policy?.escalationIntervalDays, 'policy.escalationIntervalDays');
  req(config.policy?.legalLanguageFromStage, 'policy.legalLanguageFromStage');

  if (!Array.isArray(config.claim.facts) || config.claim.facts.length === 0) {
    throw new CaseConfigError(
      'claim.facts must list at least one documented fact. The agent is only ' +
      'permitted to assert things recorded here.'
    );
  }
  if (!Array.isArray(config.objective.successSignals) || config.objective.successSignals.length === 0) {
    throw new CaseConfigError(
      'objective.successSignals must list at least one phrase. Without it the ' +
      'agent cannot recognise that it has won and would keep escalating.'
    );
  }

  const parties = validateParties(config.parties);
  const partyIds = new Set(parties.map((p) => p.id));
  const stages = validateLadder(config, partyIds);

  const partyById: Record<string, Party> = {};
  const partiesByRole = ROLES.reduce((acc, r) => ({ ...acc, [r]: [] }), {} as Record<PartyRole, string[]>);
  for (const p of parties) {
    partyById[p.id] = p;
    partiesByRole[p.role].push(p.id);
  }

  const allowedDomains = [...new Set(parties.flatMap((p) => p.domains))];
  const officialLinkDomains = [
    ...new Set([
      ...allowedDomains,
      ...(config.policy.extraOfficialLinkDomains || []).map(normalizeDomain),
    ]),
  ];

  const stageByNumber: Record<number, LadderStage> = {};
  for (const s of stages) stageByNumber[s.stage] = s;

  const payout = config.claim.payout;
  if (payout?.include && Object.keys(payout.fields || {}).length === 0) {
    throw new CaseConfigError('claim.payout.include is true but claim.payout.fields is empty.');
  }

  return {
    config: { ...config, parties, ladder: { ...config.ladder, stages } },
    allowedDomains,
    officialLinkDomains,
    searchQuery: buildSearchQuery(config.policy.searchKeywords),
    partyById,
    partiesByRole,
    movementSignals: compileSignals(config.objective.movementSignals, 'objective.movementSignals'),
    stageByNumber,
  };
}

/**
 * Resolve a ladder target ("bookingcom", or the role "regulator") to party ids.
 * Roles expand to every party holding that role, so a config can say "regulator"
 * without knowing whether there is one regulator or three.
 */
export function resolveTargets(resolved: ResolvedCase, targets: string[]): string[] {
  const ids: string[] = [];
  for (const t of targets) {
    if (resolved.partyById[t]) {
      ids.push(t);
    } else if ((ROLES as string[]).includes(t)) {
      ids.push(...resolved.partiesByRole[t as PartyRole]);
    }
  }
  return [...new Set(ids)];
}

/** Which party an address belongs to, or null if it belongs to none of them. */
export function partyForAddress(resolved: ResolvedCase, address: string): string | null {
  const domain = (address.split('@')[1] || '')
    .replace(/[>)\s].*$/, '')
    .trim()
    .toLowerCase();
  if (!domain) return null;

  for (const party of resolved.config.parties) {
    if (party.domains.some((d) => domain === d || domain.endsWith('.' + d))) {
      return party.id;
    }
  }
  return null;
}
