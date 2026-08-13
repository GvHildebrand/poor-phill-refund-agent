/**
 * Runtime configuration.
 *
 * Case-specific values are NOT here — they live in case.config.json and are
 * reached through `CASE`. This file only holds things that are true for every
 * fork: file locations, model defaults, and environment wiring.
 */

import path from 'path';
import dotenv from 'dotenv';
import { resolveCase } from './case/load';

dotenv.config();

export const AGENT_NAME = 'Poor Phill';

/** The resolved case. Throws at import time if the config is missing or invalid. */
export const CASE = resolveCase();

export const PATHS = {
  CREDENTIALS: path.join(process.cwd(), 'credentials.json'),
  TOKEN: path.join(process.cwd(), 'credentials', 'token.json'),
  STATE: path.join(process.cwd(), 'data', 'state.json'),
  EMAIL_LOG: path.join(process.cwd(), 'data', 'email_log.json'),
  WIKI: path.join(process.cwd(), 'data', 'wiki'),
  CASE_CONFIG: path.join(process.cwd(), 'case.config.json'),
} as const;

export const WIKI_FILES = {
  INDEX: 'index.md',
  TIMELINE: 'case-timeline.md',
  BEHAVIOR: 'party-behavior.md',
  LEGAL: 'legal-framework.md',
  TACTICS: 'tactic-log.md',
  LOG: 'log.md',
} as const;

export const CRON_SCHEDULE = process.env.CRON_SCHEDULE || '0 */2 * * *'; // every 2 hours

/**
 * Model defaults. Overridable per-case via `models` in the config.
 *
 * Drafting and adversarial review are the two calls where a mistake costs a
 * real relationship with a real counterparty, so they get the strongest model.
 */
export const MODELS = {
  drafting: CASE.config.models?.drafting || 'claude-opus-5',
  analysis: CASE.config.models?.analysis || 'claude-opus-5',
  synthesis: CASE.config.models?.synthesis || 'claude-opus-5',
  effort: CASE.config.models?.effort || 'medium',
} as const;

export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
if (!ANTHROPIC_API_KEY) {
  throw new Error(
    'ANTHROPIC_API_KEY not set.\n' +
    '  Copy .env.example to .env and add your key from https://console.anthropic.com'
  );
}
