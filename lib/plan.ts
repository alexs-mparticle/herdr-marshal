import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Pane, Workspace } from './herdr.ts';
import type { UpWorkspace } from './up.ts';

export interface Project {
  name: string;
  root?: string;
  labels?: string[];
  up?: UpWorkspace[];
}

export interface Row {
  id: string;
  label: string;
  project: string | null;
  rank: number;
  // Herdr draws this one under its repository's main checkout, indented.
  nested?: boolean;
}

// Herdr reports a pane's folder with symlinks resolved but a worktree's repo root as given, so both sides of a
// comparison are resolved (macOS's /tmp is a symlink, for one). A folder that doesn't exist is used as written.
function real(folder: string) {
  const resolved = path.resolve(folder.replace(/^~(?=$|\/)/, os.homedir()));
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}
const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s);

export interface Config {
  projects: Project[];
  agents: Record<string, string>;
}

// The config is parsed JSON, so it stays unknown until checked here.
export function readConfig(config: unknown): Config {
  const { projects, agents = {} } = (config ?? {}) as { projects?: unknown; agents?: unknown };
  if (!Array.isArray(projects)) throw new Error('config needs a "projects" array');
  for (const p of projects) {
    if (typeof p?.name !== 'string' || !p.name) throw new Error('every project needs a "name"');
    if (p.root !== undefined && (typeof p.root !== 'string' || !/^(\/|~(\/|$))/.test(p.root)))
      throw new Error(`${p.name}: "root" must start with / or ~`);
    if (p.labels !== undefined && !strings(p.labels)) throw new Error(`${p.name}: "labels" must be a list of strings`);
    if (!p.root && !p.labels?.length) throw new Error(`${p.name}: needs a "root" or "labels"`);
    if (p.up !== undefined) checkUp(p);
  }
  if (typeof agents !== 'object' || agents === null || Array.isArray(agents)) throw new Error('"agents" must be an object');
  for (const [agent, mark] of Object.entries(agents))
    if (typeof mark !== 'string' || [...mark].length > 1)
      throw new Error(`agents.${agent}: a mark must be one character, or "" to hide it`);
  return { projects, agents: agents as Record<string, string> };
}

function checkUp(p: { name: string; root?: string; up: unknown }) {
  const where = `${p.name}: "up"`;
  if (!Array.isArray(p.up)) throw new Error(`${where} must be a list of workspaces`);
  for (const w of p.up) {
    if (typeof w?.label !== 'string' || !w.label) throw new Error(`${where}: every workspace needs a "label"`);
    if (w.cwd !== undefined && typeof w.cwd !== 'string') throw new Error(`${where}: ${w.label}: "cwd" must be a string`);
    if (!p.root && !/^(\/|~(\/|$))/.test(w.cwd ?? '')) throw new Error(`${where}: ${w.label}: needs a "cwd" starting with / or ~, or a project "root"`);
    if (w.tabs === undefined) continue;
    if (!Array.isArray(w.tabs)) throw new Error(`${where}: ${w.label}: "tabs" must be a list`);
    for (const t of w.tabs) {
      if (typeof t?.label !== 'string' || !t.label) throw new Error(`${where}: ${w.label}: every tab needs a "label"`);
      if (t.panes !== undefined && !(Array.isArray(t.panes) && t.panes.every((c: unknown) => typeof c === 'string')))
        throw new Error(`${where}: ${w.label} / ${t.label}: "panes" must be a list of commands`);
    }
  }
}

// `*` is the only wildcard, and case is ignored.
function labelMatches(pattern: string, label: string) {
  const source = pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${source}$`, 'i').test(label);
}

// A worktree belongs to its repo; otherwise use where the active tab's first pane started.
function directory(workspace: Workspace, panes: Pane[]) {
  if (workspace.worktree?.repo_root) return workspace.worktree.repo_root;
  const own = panes.filter((p) => p.workspace_id === workspace.workspace_id);
  return (own.find((p) => p.tab_id === workspace.active_tab_id) ?? own[0])?.cwd;
}

function match(projects: Project[], workspace: Workspace, panes: Pane[]) {
  const byLabel = projects.find((p) => p.labels?.some((l) => labelMatches(l, workspace.label)));
  if (byLabel) return byLabel;
  const found = directory(workspace, panes);
  if (!found) return null;
  const dir = real(found);
  let best: Project | null = null;
  let length = -1;
  for (const project of projects) {
    if (!project.root) continue;
    const root = real(project.root);
    const inside = !path.relative(root, dir).split(path.sep).includes('..');
    if (inside && root.length > length) [best, length] = [project, root.length];
  }
  return best;
}

// When a repository's main checkout and a linked worktree are both open, Herdr's Spaces panel draws the main one
// where the first of them sits, with the linked ones under it. Marshal orders them the same way, so a project
// heading lands on the main checkout and the Agents panel agrees.
// https://github.com/herdrdev/herdr/blob/v0.9.5/src/client/shell/sidebar.rs#L458-L552
function herdrOrder(workspaces: Workspace[]) {
  const linked = (w: Workspace) => w.worktree?.is_linked_worktree === true;
  const members = new Map<string, Workspace[]>();
  for (const w of workspaces) {
    const key = w.worktree?.repo_key;
    if (key) members.set(key, [...(members.get(key) ?? []), w]);
  }
  const nested = new Set([...members].filter(([, ws]) => ws.some(linked) && ws.some((w) => !linked(w))).map(([key]) => key));
  const order: { workspace: Workspace; nested: boolean }[] = [];
  const placed = new Set<string>();
  for (const workspace of workspaces) {
    const key = workspace.worktree?.repo_key;
    if (!key || !nested.has(key)) order.push({ workspace, nested: false });
    else if (!placed.has(key)) {
      placed.add(key);
      const group = members.get(key)!;
      for (const w of group.filter((w) => !linked(w))) order.push({ workspace: w, nested: false });
      for (const w of group.filter(linked)) order.push({ workspace: w, nested: true });
    }
  }
  return order;
}

// Projects in config order, unmatched last; ties keep the order Herdr draws.
export function plan(projects: Project[], workspaces: Workspace[], panes: Pane[]) {
  const rows = herdrOrder(workspaces).map(({ workspace, nested }): Row => {
    const project = match(projects, workspace, panes);
    return {
      id: workspace.workspace_id,
      label: workspace.label,
      project: project?.name ?? null,
      rank: project ? projects.indexOf(project) : projects.length,
      nested,
    };
  });
  const ordered = rows.sort((a, b) => a.rank - b.rank);
  return { rows: ordered, moved: ordered.some((row, i) => row.id !== workspaces[i].workspace_id) };
}
