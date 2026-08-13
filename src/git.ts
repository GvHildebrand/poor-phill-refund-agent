/**
 * Git workspace module.
 *
 * Every significant agent action — email sent, email received, wiki updated,
 * escalation held — is committed. The git history IS the audit trail, and the
 * agent reads its own log back as context before drafting, so it can see what
 * it already tried.
 */

import { spawnSync } from 'child_process';
import path from 'path';

const WORKSPACE = path.join(process.cwd());

function git(args: string[]): string {
  const result = spawnSync('git', args, {
    cwd: WORKSPACE,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (result.error) throw result.error;
  return (result.stdout || '').trim();
}

function gitSafe(args: string[]): string {
  try {
    return git(args);
  } catch {
    return '';
  }
}

export function initRepo(): void {
  const isRepo = gitSafe(['rev-parse', '--git-dir']);
  if (!isRepo) {
    git(['init']);
    git(['config', 'user.name', 'Poor Phill Agent']);
    git(['config', 'user.email', 'poor-phill@local']);
    console.log('[Poor Phill/git] Initialized git workspace.');
  }
}

export function stageAll(): void {
  git(['add', 'data/', 'src/']);
}

export function commit(message: string): void {
  try {
    stageAll();
    // Only commit if there are changes
    const status = git(['status', '--porcelain', 'data/', 'src/']);
    if (!status) return; // nothing to commit

    git(['commit', '-m', `[POOR PHILL] ${message}`, '--allow-empty-message']);
    console.log(`[Poor Phill/git] Committed: ${message.slice(0, 80)}`);
  } catch (err: any) {
    // Non-fatal — don't crash the agent if git commit fails
    console.warn('[Poor Phill/git] Commit skipped:', err.message?.slice(0, 100));
  }
}

export function readRecentLog(lines: number = 20): string {
  return gitSafe([
    'log',
    `--max-count=${lines}`,
    '--pretty=format:%ci | %s',
    '--',
    'data/',
  ]);
}

export function readDiff(file: string): string {
  return gitSafe(['diff', 'HEAD~1', 'HEAD', '--', file]);
}

export function getWorkspaceStatus(): string {
  return gitSafe(['status', '--short', 'data/']);
}

// Provides recent git log as context for Claude (agent can see own history)
export function buildGitContext(maxLines: number = 30): string {
  const log = readRecentLog(maxLines);
  if (!log) return '';
  return `## AGENT ACTION HISTORY (git log)\n\n${log}`;
}
