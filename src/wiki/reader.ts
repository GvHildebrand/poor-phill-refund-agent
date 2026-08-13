import fs from 'fs';
import path from 'path';
import { PATHS, WIKI_FILES } from '../config';

function wikiPath(filename: string): string {
  return path.join(PATHS.WIKI, filename);
}

function readWikiFile(filename: string): string {
  const p = wikiPath(filename);
  if (!fs.existsSync(p)) return '';
  return fs.readFileSync(p, 'utf-8');
}

export function readIndex(): string {
  return readWikiFile(WIKI_FILES.INDEX);
}

export function readTimeline(): string {
  return readWikiFile(WIKI_FILES.TIMELINE);
}

export function readBehavior(): string {
  return readWikiFile(WIKI_FILES.BEHAVIOR);
}

export function readLegal(): string {
  return readWikiFile(WIKI_FILES.LEGAL);
}

export function readTactics(): string {
  return readWikiFile(WIKI_FILES.TACTICS);
}

export function readLog(): string {
  return readWikiFile(WIKI_FILES.LOG);
}

export function readDraftingContext(): string {
  // Combines the most relevant wiki sections for Claude email drafting
  const sections: string[] = [];

  const timeline = readTimeline();
  if (timeline) sections.push(`## CASE TIMELINE\n${timeline}`);

  const behavior = readBehavior();
  if (behavior) sections.push(`## PARTY BEHAVIOR PATTERNS\n${behavior}`);

  const tactics = readTactics();
  if (tactics) sections.push(`## TACTIC LOG (what has been tried)\n${tactics}`);

  const legal = readLegal();
  if (legal) sections.push(`## LEGAL FRAMEWORK\n${legal}`);

  return sections.join('\n\n---\n\n');
}

export function isWikiInitialized(): boolean {
  return (
    fs.existsSync(wikiPath(WIKI_FILES.INDEX)) &&
    fs.existsSync(wikiPath(WIKI_FILES.TIMELINE))
  );
}
