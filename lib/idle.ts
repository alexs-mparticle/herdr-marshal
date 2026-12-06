// Herdr reports an agent's status but not when it went idle, so marshal keeps that itself.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Pane } from './herdr.ts';

export type Tier = 'idle' | 'cool' | 'cold';
const COOL_AFTER = 15 * 60_000;
const COLD_AFTER = 2 * 60 * 60_000;

// `at` is when the agent was last seen working, or null when marshal never saw it work.
export type Memory = Record<string, { at: number | null; active: boolean }>;

// A pane's terminal outlives a watcher restart; its id is the fallback.
const key = (pane: Pane) => pane.terminal_id ?? pane.pane_id;

// Status changes wake the watcher at once, so the first idle look after a working one is when the agent stopped.
export function remember(memory: Memory, panes: Pane[], now: number, lastActive: (pane: Pane) => number | null) {
  const next: Memory = {};
  for (const pane of panes) {
    if (!pane.agent) continue;
    const before = memory[key(pane)];
    if (pane.agent_status === 'working' || pane.agent_status === 'blocked')
      next[key(pane)] = before?.active ? before : { at: now, active: true };
    else if (before?.active) next[key(pane)] = { at: now, active: false };
    else next[key(pane)] = before ?? { at: lastActive(pane), active: false };
  }
  return next;
}

// An agent marshal never saw working sits in the middle until it does.
export function tier(memory: Memory, pane: Pane, now: number): Tier {
  const at = memory[key(pane)]?.at;
  if (at === null || at === undefined) return 'cool';
  return now - at < COOL_AFTER ? 'idle' : now - at < COLD_AFTER ? 'cool' : 'cold';
}

// The file's modified time changes when a session is reattached, so the last entry's own timestamp is used.
export function lastTimestamp(file: string) {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, 256 * 1024);
    const tail = Buffer.alloc(length);
    fs.readSync(fd, tail, 0, length, size - length);
    const found = [...tail.toString('utf8').matchAll(/"timestamp":"(\d{4}-\d\d-\d\dT[^"]+)"/g)].at(-1);
    const time = found ? Date.parse(found[1]) : NaN;
    return Number.isNaN(time) ? null : time;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Claude Code keeps one transcript per session id, in a folder named after the project.
export function claudeTranscript(pane: Pane) {
  const session = pane.agent_session;
  if (!session || session.agent !== 'claude') return null;
  if (session.kind === 'path') return session.value;
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects');
  const name = `${path.basename(session.value)}.jsonl`;
  let dirs: string[];
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return null;
  }
  return dirs.map((dir) => path.join(projects, dir, name)).find((file) => fs.existsSync(file)) ?? null;
}
