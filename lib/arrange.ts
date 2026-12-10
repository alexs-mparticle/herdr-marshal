// The arrange popup: reorder projects and their workspaces, group workspaces into a project or split them out, and
// rename projects. Saving moves the workspaces in Herdr and rewrites marshal.json's projects.

import type { Pane, Workspace } from './herdr.ts';
import { plan, readConfig, type Project, type Row } from './plan.ts';

interface Member {
  id: string;
  label: string;
}

export interface Group {
  // The project as configured; null for a workspace that matches none, or one split out here.
  project: Project | null;
  name: string;
  // Patterns that keep matching; exact labels are added on save for workspaces that joined.
  labels: string[];
  members: Member[];
  renamed?: boolean;
}

export interface ArrangeState {
  groups: Group[];
  index: number;
  // The new name being typed, while renaming.
  editing: string | null;
  message: string;
  dirty: boolean;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const exact = (label: string) => !label.includes('*');

// Every configured project, even one with nothing open, so it can be moved too; then each workspace matching none.
export function groupsFrom(projects: Project[], rows: Row[]): Group[] {
  const member = ({ id, label }: Row) => ({ id, label });
  const groups = projects.map(
    (project): Group => ({
      project,
      name: project.name,
      labels: project.labels ?? [],
      members: rows.filter((r) => r.project === project.name).map(member),
    }),
  );
  for (const row of rows.filter((r) => r.project === null))
    groups.push({ project: null, name: row.label, labels: [], members: [member(row)] });
  return groups;
}

export const start = (groups: Group[]): ArrangeState => ({ groups, index: 0, editing: null, message: '', dirty: false });

interface Line {
  group: number;
  member: number | null;
}

// A group whose only workspace carries its name is one line, as in the sidebar.
const alone = (g: Group) => g.members.length === 1 && same(g.members[0].label, g.name);

export function lines(groups: Group[]): Line[] {
  return groups.flatMap((g, group) => [
    { group, member: null },
    ...(alone(g) ? [] : g.members.map((_, member) => ({ group, member }))),
  ]);
}

const at = (groups: Group[], line: Line) => lines(groups).findIndex((l) => l.group === line.group && l.member === line.member);
// Something configured beyond labels can't be folded into another project from here.
const fixed = (g: Group) => Boolean(g.project?.root || g.project?.up?.length);

function changed(state: ArrangeState, groups: Group[], select: Line, message = ''): ArrangeState {
  return { ...state, groups, index: Math.max(0, at(groups, select)), message, dirty: true };
}

function move(state: ArrangeState, step: -1 | 1): ArrangeState {
  const line = lines(state.groups)[state.index];
  const groups = state.groups.map((g) => ({ ...g, members: [...g.members] }));
  if (line.member === null) {
    const to = line.group + step;
    if (to < 0 || to >= groups.length) return state;
    [groups[line.group], groups[to]] = [groups[to], groups[line.group]];
    return changed(state, groups, { group: to, member: null });
  }
  const { members } = groups[line.group];
  const to = line.member + step;
  if (to < 0 || to >= members.length) return state;
  [members[line.member], members[to]] = [members[to], members[line.member]];
  return changed(state, groups, { group: line.group, member: to });
}

// Into the group above: a whole group when its heading is selected, otherwise the one workspace.
function join(state: ArrangeState): ArrangeState {
  const line = lines(state.groups)[state.index];
  if (line.group === 0) return { ...state, message: 'nothing above to join' };
  const groups = state.groups.map((g) => ({ ...g, members: [...g.members], labels: [...g.labels] }));
  const into = groups[line.group - 1];
  const from = groups[line.group];
  if (line.member === null || alone(from)) {
    if (fixed(from)) return { ...state, message: `${from.name} has a root or an up list; merge it in marshal.json` };
    into.members.push(...from.members);
    into.labels.push(...from.labels);
    groups.splice(line.group, 1);
    return changed(state, groups, { group: line.group - 1, member: null }, `${from.name} joined ${into.name}`);
  }
  const [moved] = from.members.splice(line.member, 1);
  into.members.push(moved);
  if (!from.members.length && !fixed(from)) groups.splice(line.group, 1);
  return changed(state, groups, { group: line.group - 1, member: into.members.length - 1 }, `${moved.label} joined ${into.name}`);
}

// Out of its project, just below it.
function split(state: ArrangeState): ArrangeState {
  const line = lines(state.groups)[state.index];
  const from = state.groups[line.group];
  if (line.member === null || alone(from)) return { ...state, message: 'select a workspace inside a project to split it out' };
  const groups = state.groups.map((g) => ({ ...g, members: [...g.members] }));
  const [moved] = groups[line.group].members.splice(line.member, 1);
  groups.splice(line.group + 1, 0, { project: null, name: moved.label, labels: [], members: [moved] });
  return changed(state, groups, { group: line.group + 1, member: null }, `${moved.label} is on its own`);
}

function rename(state: ArrangeState, name: string): ArrangeState {
  const line = lines(state.groups)[state.index];
  const groups = state.groups.map((g, i) => (i === line.group ? { ...g, name, renamed: true } : g));
  return { ...changed(state, groups, { group: line.group, member: null }), editing: null };
}

const UP = ['\x1b[A', '\x1bOA', 'k', '\x10'];
const DOWN = ['\x1b[B', '\x1bOB', 'j', '\x0e'];
const MOVE_UP = ['\x1b[1;2A', '\x1b[1;3A', '\x1b\x1b[A', 'K'];
const MOVE_DOWN = ['\x1b[1;2B', '\x1b[1;3B', '\x1b\x1b[B', 'J'];

// A raw-mode terminal can deliver several keys in one read, so a read is split into keys before they are pressed.
export function splitKeys(input: string) {
  return [...input.matchAll(/\x1b\x1b\[[0-9;]*[A-Za-z~]|\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|[\s\S]/g)].map((m) => m[0]);
}

// One key: a whole escape sequence or one character.
export function press(state: ArrangeState, input: string): ArrangeState | 'save' | 'cancel' {
  if (state.editing !== null) {
    if (input === '\r' || input === '\n') return state.editing.trim() ? rename(state, state.editing.trim()) : { ...state, editing: null };
    if (input === '\x1b' || input === '\x03') return { ...state, editing: null, message: '' };
    if (input.startsWith('\x1b')) return state;
    // A held key arrives as several characters in one read.
    const editing = [...input].reduce((text, c) => {
      if (c === '\x7f' || c === '\b') return [...text].slice(0, -1).join('');
      return c >= ' ' ? text + c : text;
    }, state.editing);
    return { ...state, editing };
  }
  const count = lines(state.groups).length;
  if (input === '\r' || input === '\n') return state.dirty ? 'save' : 'cancel';
  if (input === '\x03') return 'cancel';
  if (input === '\x1b' || input === 'q') {
    if (!state.dirty || state.message === 'press esc again to discard your changes') return 'cancel';
    return { ...state, message: 'press esc again to discard your changes' };
  }
  if (UP.includes(input)) return { ...state, index: Math.max(0, state.index - 1), message: '' };
  if (DOWN.includes(input)) return { ...state, index: Math.min(count - 1, state.index + 1), message: '' };
  if (MOVE_UP.includes(input)) return move(state, -1);
  if (MOVE_DOWN.includes(input)) return move(state, 1);
  if (input === 'g') return join(state);
  if (input === 'u') return split(state);
  if (input === 'r') return { ...state, editing: state.groups[lines(state.groups)[state.index].group].name, message: '' };
  return state;
}

export function render(state: ArrangeState, rows: number, columns: number) {
  const all = lines(state.groups);
  const head = [
    ' arrange · ↑↓ select · ⇧↑↓ move · g join above · u split out',
    ` r rename · enter save · esc cancel${state.dirty ? ' · unsaved' : ''}`,
    '',
  ];
  const foot = ['', ` ${state.editing !== null ? `new name › ${state.editing}` : state.message}`];
  const room = Math.max(1, rows - head.length - foot.length);
  const top = Math.max(0, Math.min(state.index - room + 1, all.length - room));
  const body = all.slice(top, top + room).map((line, i) => {
    const group = state.groups[line.group];
    const text =
      line.member === null
        ? ` ${group.name}${group.members.length ? '' : '  not open'}`
        : `   ${group.members[line.member].label}`;
    const cut = [...text].slice(0, columns).join('');
    if (top + i === state.index) return `\x1b[7m${cut.padEnd(columns)}\x1b[0m`;
    return line.member === null ? `\x1b[1m${cut}\x1b[0m` : cut;
  });
  return `\x1b[H\x1b[2J${[...head, ...body, ...foot].join('\r\n')}`;
}

// What saving writes: the projects for marshal.json, and every workspace in its new order. A workspace that matches
// none stays unlisted while nothing but other such workspaces comes after it, since those go last anyway.
export function save(state: ArrangeState, workspaces: Workspace[], panes: Pane[]): { projects: Project[]; order: string[] } | { error: string } {
  const { groups } = state;
  const byId = new Map(workspaces.map((w) => [w.workspace_id, w]));
  const homes = new Map(groups.flatMap((g) => g.members.map((m) => [m.id, g] as const)));
  const listed = groups.map((g, i) => g.project !== null || g.renamed === true || groups.slice(i + 1).some((after) => after.project !== null));
  const matches = (project: Project, id: string) => plan([project], [byId.get(id)!], panes).rows[0]?.project === project.name;

  const projects = groups.flatMap((g, i): Project[] => {
    if (!listed[i]) return [];
    // An exact label leaves with its workspace; a pattern or root stays, and is checked below.
    const kept = g.labels.filter((l) => !exact(l) || !workspaces.some((w) => same(w.label, l) && homes.get(w.workspace_id) !== g));
    const { labels: _, ...rest } = g.project ?? {};
    const project: Project = { ...rest, name: g.name, labels: kept };
    const joined = g.members.filter((m) => !matches(project, m.id)).map((m) => m.label);
    const labels = [...kept, ...joined];
    return [{ ...rest, name: g.name, ...(labels.length ? { labels } : {}) }];
  });

  try {
    readConfig({ projects });
  } catch (error) {
    return { error: (error as Error).message };
  }
  const order = groups.flatMap((g) => g.members.map((m) => m.id));
  for (const row of plan(projects, order.map((id) => byId.get(id)!), panes).rows) {
    const home = homes.get(row.id)!;
    const want = listed[groups.indexOf(home)] ? home.name : null;
    if (row.project === want) continue;
    const why = row.project ? `${row.project} still matches it by a pattern or folder` : 'nothing matches it';
    return { error: `${row.label} can't go to ${want ?? 'its own place'}: ${why}; change that in marshal.json` };
  }
  return { projects, order };
}
