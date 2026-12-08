// The project picker: a filterable list drawn in a Herdr popup, which closes when the picker exits.

import type { Status, Workspace } from './herdr.ts';
import type { Project, Row } from './plan.ts';

export interface Choice {
  name: string;
  workspaces: Workspace[];
  status: Status;
}

const URGENCY: Status[] = ['blocked', 'working', 'done', 'idle', 'unknown'];

// Sidebar order: each project, then each workspace that matches none, then projects `up` can open.
export function choices(rows: Row[], workspaces: Workspace[], projects: Project[] = []) {
  const byId = new Map(workspaces.map((w) => [w.workspace_id, w]));
  const groups: { project: string | null; members: Workspace[] }[] = [];
  for (const row of rows) {
    const workspace = byId.get(row.id);
    if (!workspace) continue;
    const last = groups.at(-1);
    if (row.project && last?.project === row.project) last.members.push(workspace);
    else groups.push({ project: row.project, members: [workspace] });
  }
  const open = groups.map(({ project, members }): Choice => {
    const own = members.map((w) => w.agent_status ?? 'unknown');
    return { name: project ?? members[0].label, workspaces: members, status: URGENCY.find((s) => own.includes(s)) ?? 'unknown' };
  });
  const closed = projects
    .filter((p) => p.up?.length && !rows.some((r) => r.project === p.name))
    .map((p): Choice => ({ name: p.name, workspaces: [], status: 'unknown' }));
  return [...open, ...closed];
}

// A workspace's name finds its project too.
export function filter(list: Choice[], query: string) {
  const q = query.toLowerCase();
  return list.filter((c) => [c.name, ...c.workspaces.map((w) => w.label)].some((text) => text.toLowerCase().includes(q)));
}

export interface PickState {
  query: string;
  index: number;
}

// One read from a raw-mode terminal: a whole escape sequence, or one or more typed characters.
export function press(state: PickState, input: string, count: number): PickState | 'choose' | 'cancel' {
  if (input === '\r' || input === '\n') return count ? 'choose' : state;
  if (input === '\x1b' || input === '\x03') return 'cancel';
  if (input === '\x1b[A' || input === '\x1bOA' || input === '\x10') return { ...state, index: Math.max(0, state.index - 1) };
  if (input === '\x1b[B' || input === '\x1bOB' || input === '\x0e')
    return { ...state, index: Math.min(Math.max(count - 1, 0), state.index + 1) };
  if (input === '\x7f' || input === '\b') return { query: [...state.query].slice(0, -1).join(''), index: 0 };
  if (input.startsWith('\x1b')) return state;
  const typed = [...input].filter((c) => c >= ' ' && c !== '\x7f').join('');
  return typed ? { query: state.query + typed, index: 0 } : state;
}

export function render(list: Choice[], state: PickState, mark: (status: Status) => string, rows: number, columns: number) {
  const shown = filter(list, state.query);
  const lines = [' projects · type to filter · ↑↓ · enter · esc', ` › ${state.query}`, ''];
  const room = Math.max(1, rows - lines.length);
  const top = Math.max(0, Math.min(state.index - room + 1, shown.length - room));
  shown.slice(top, top + room).forEach((choice, i) => {
    const count = choice.workspaces.length > 1 ? `  ${choice.workspaces.length} workspaces` : '';
    const note = choice.workspaces.length ? count : '  not open';
    const text = [...` ${choice.workspaces.length ? mark(choice.status) : '+'} ${choice.name}${note}`].slice(0, columns).join('');
    lines.push(top + i === state.index ? `\x1b[7m${text.padEnd(columns)}\x1b[0m` : text);
  });
  if (!shown.length) lines.push('   nothing matches');
  return `\x1b[H\x1b[2J${lines.join('\r\n')}`;
}
