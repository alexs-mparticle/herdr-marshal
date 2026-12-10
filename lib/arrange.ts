// The arrange popup: reorder projects and their workspaces, group workspaces into a project or split them out, add,
// delete and rename projects, and change the labels and folder each matches by. Saving moves the workspaces in Herdr
// and rewrites marshal.json's projects.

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
  // What the project matches by label: as configured, plus the exact label of each workspace joined to it here.
  labels: string[];
  members: Member[];
  renamed?: boolean;
}

type Field = 'new' | 'name' | 'labels' | 'root';

export interface ArrangeState {
  groups: Group[];
  index: number;
  // A value being typed, and what it is for.
  editing: { field: Field; text: string } | null;
  message: string;
  dirty: boolean;
  workspaces: Workspace[];
  panes: Pane[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const exact = (label: string) => !label.includes('*');

// Every configured project, even one with nothing open, so it can be moved too; then each workspace matching none.
export function groupsFrom(projects: Project[], rows: Row[]): Group[] {
  const groups = projects.map(
    (project): Group => ({
      project,
      name: project.name,
      labels: project.labels ?? [],
      members: rows.filter((r) => r.project === project.name).map(member),
    }),
  );
  for (const row of rows.filter((r) => r.project === null)) groups.push(loose(member(row)));
  return groups;
}

const member = ({ id, label }: { id: string; label: string }): Member => ({ id, label });
const loose = (m: Member): Group => ({ project: null, name: m.label, labels: [], members: [m] });

export const start = (groups: Group[], workspaces: Workspace[], panes: Pane[]): ArrangeState => ({
  groups,
  index: 0,
  editing: null,
  message: '',
  dirty: false,
  workspaces,
  panes,
});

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
const selected = (state: ArrangeState) => lines(state.groups)[state.index];
// Something configured beyond labels can't be folded into another project from here.
const fixed = (g: Group) => Boolean(g.project?.root || g.project?.up?.length);
const copy = (groups: Group[]) => groups.map((g) => ({ ...g, members: [...g.members], labels: [...g.labels] }));

function changed(state: ArrangeState, groups: Group[], select: Line, message = ''): ArrangeState {
  return { ...state, groups, index: Math.max(0, at(groups, select)), message, dirty: true, editing: null };
}

const asProject = (g: Group): Project => {
  const { labels: _, ...rest } = g.project ?? {};
  return { ...rest, name: g.name, labels: g.labels };
};

function matches(state: ArrangeState, project: Project, id: string) {
  const workspace = state.workspaces.find((w) => w.workspace_id === id);
  return workspace !== undefined && plan([project], [workspace], state.panes).rows[0]?.project === project.name;
}

// Moving a workspace in takes its exact label along unless the project already matches it; moving it out drops it.
function receive(state: ArrangeState, into: Group, moved: Member[]) {
  into.members.push(...moved);
  for (const m of moved) if (!matches(state, asProject(into), m.id)) into.labels.push(m.label);
}
const release = (from: Group, m: Member) => {
  from.labels = from.labels.filter((l) => !(exact(l) && same(l, m.label)));
};

function move(state: ArrangeState, step: -1 | 1): ArrangeState {
  const line = selected(state);
  const groups = copy(state.groups);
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
  const line = selected(state);
  if (line.group === 0) return { ...state, message: 'nothing above to join' };
  const groups = copy(state.groups);
  const into = groups[line.group - 1];
  const from = groups[line.group];
  if (line.member === null || alone(from)) {
    if (fixed(from)) return { ...state, message: `${from.name} has a root or an up list; merge it in marshal.json` };
    into.labels.push(...from.labels);
    receive(state, into, from.members);
    groups.splice(line.group, 1);
    return changed(state, groups, { group: line.group - 1, member: null }, `${from.name} joined ${into.name}`);
  }
  const [moved] = from.members.splice(line.member, 1);
  release(from, moved);
  receive(state, into, [moved]);
  if (!from.members.length && !fixed(from)) groups.splice(line.group, 1);
  return changed(state, groups, { group: line.group - 1, member: into.members.length - 1 }, `${moved.label} joined ${into.name}`);
}

// Out of its project, just below it.
function split(state: ArrangeState): ArrangeState {
  const line = selected(state);
  const from = state.groups[line.group];
  if (line.member === null || alone(from)) return { ...state, message: 'select a workspace inside a project to split it out' };
  const groups = copy(state.groups);
  const [moved] = groups[line.group].members.splice(line.member, 1);
  release(groups[line.group], moved);
  groups.splice(line.group + 1, 0, loose(moved));
  return changed(state, groups, { group: line.group + 1, member: null }, `${moved.label} is on its own`);
}

// Its workspaces stay where they are, each on its own.
function remove(state: ArrangeState): ArrangeState {
  const line = selected(state);
  const g = state.groups[line.group];
  if (g.project === null && alone(g)) return { ...state, message: `${g.name} isn't a project` };
  const groups = copy(state.groups);
  groups.splice(line.group, 1, ...g.members.map(loose));
  const message = `${g.name} deleted${g.members.length ? '; its workspaces are on their own' : ''}`;
  return changed(state, groups, { group: Math.min(line.group, groups.length - 1), member: null }, message);
}

const taken = (state: ArrangeState, name: string, except = -1) =>
  state.groups.some((g, i) => i !== except && (g.project !== null || !alone(g)) && same(g.name, name));

function create(state: ArrangeState, name: string): ArrangeState {
  if (taken(state, name)) return { ...state, editing: null, message: `there is already a project named ${name}` };
  const line = selected(state) ?? { group: 0, member: null };
  const groups = copy(state.groups);
  groups.splice(line.group, 0, { project: { name }, name, labels: [], members: [] });
  return changed(state, groups, { group: line.group, member: null }, `${name} added; select a workspace below it and press g to join it`);
}

function rename(state: ArrangeState, name: string): ArrangeState {
  const line = selected(state);
  if (taken(state, name, line.group)) return { ...state, editing: null, message: `there is already a project named ${name}` };
  const groups = state.groups.map((g, i) => (i === line.group ? { ...g, name, renamed: true } : g));
  return changed(state, groups, { group: line.group, member: null });
}

// A project's labels or folder changed, so each workspace goes where the new rules send it, as saving would.
function rematch(state: ArrangeState, edited: Group): ArrangeState {
  const line = selected(state);
  const groups = copy(state.groups.map((g, i) => (i === line.group ? edited : g)));
  const listed = listing(groups);
  const projects = groups.map((g, i) => (i === line.group ? asProject(g) : listed[i] ? materialize(state, groups, g) : null));
  const byId = new Map(state.workspaces.map((w) => [w.workspace_id, w]));
  const open = groups.flatMap((g) => g.members.map((m) => byId.get(m.id)!));
  const home = new Map(plan(projects.filter((p) => p !== null), open, state.panes).rows.map((r) => [r.id, r.project]));
  const result: Group[] = [];
  groups.forEach((g, i) => {
    const name = projects[i]?.name ?? null;
    if (name === null) {
      if (home.get(g.members[0].id) === null) result.push(g);
      return;
    }
    const members = open.filter((w) => home.get(w.workspace_id) === name).map((w) => ({ id: w.workspace_id, label: w.label }));
    result.push({ ...g, members });
    for (const m of g.members) if (home.get(m.id) === null) result.push(loose(m));
  });
  const was = new Set(state.groups[line.group].members.map((m) => m.id));
  const now = result.find((g) => g.name === edited.name)!.members;
  const gained = now.filter((m) => !was.has(m.id)).length;
  const lost = [...was].filter((id) => !now.some((m) => m.id === id)).length;
  const message = gained || lost ? `${edited.name} now matches ${now.length} open (${gained} in, ${lost} out)` : `${edited.name} matches the same workspaces`;
  return changed(state, result, { group: result.indexOf(result.find((g) => g.name === edited.name)!), member: null }, message);
}

function setLabels(state: ArrangeState, text: string): ArrangeState {
  const g = state.groups[selected(state).group];
  const labels = text.split(',').map((l) => l.trim()).filter(Boolean);
  if (!labels.length && !g.project?.root) return { ...state, editing: null, message: `${g.name} needs a label or a folder; delete it with d` };
  return rematch(state, { ...g, project: g.project ?? { name: g.name }, labels });
}

function setRoot(state: ArrangeState, text: string): ArrangeState {
  const g = state.groups[selected(state).group];
  const root = text.trim();
  if (root && !/^(\/|~(\/|$))/.test(root)) return { ...state, editing: null, message: 'a folder starts with / or ~' };
  if (!root && !g.labels.length) return { ...state, editing: null, message: `${g.name} needs a label or a folder; delete it with d` };
  const { root: _, ...rest } = g.project ?? { name: g.name };
  return rematch(state, { ...g, project: root ? { ...rest, root } : rest });
}

const UP = ['\x1b[A', '\x1bOA', 'k', '\x10'];
const DOWN = ['\x1b[B', '\x1bOB', 'j', '\x0e'];
const MOVE_UP = ['\x1b[1;2A', '\x1b[1;3A', '\x1b\x1b[A', 'K'];
const MOVE_DOWN = ['\x1b[1;2B', '\x1b[1;3B', '\x1b\x1b[B', 'J'];

// A raw-mode terminal can deliver several keys in one read, so a read is split into keys before they are pressed.
export function splitKeys(input: string) {
  return [...input.matchAll(/\x1b\x1b\[[0-9;]*[A-Za-z~]|\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|[\s\S]/g)].map((m) => m[0]);
}

function submit(state: ArrangeState, field: Field, text: string): ArrangeState {
  const value = text.trim();
  if (field === 'labels') return setLabels(state, value);
  if (field === 'root') return setRoot(state, value);
  if (!value) return { ...state, editing: null };
  return field === 'new' ? create(state, value) : rename(state, value);
}

function edit(state: ArrangeState, field: Field): ArrangeState {
  if (field === 'new') return { ...state, editing: { field, text: '' }, message: '' };
  const g = state.groups[selected(state).group];
  const text = { name: g.name, labels: g.labels.join(', '), root: g.project?.root ?? '' }[field];
  return { ...state, editing: { field, text }, message: '' };
}

// One key: a whole escape sequence or one character.
export function press(state: ArrangeState, input: string): ArrangeState | 'save' | 'cancel' {
  if (state.editing !== null) {
    const { field, text } = state.editing;
    if (input === '\r' || input === '\n') return submit(state, field, text);
    if (input === '\x1b' || input === '\x03') return { ...state, editing: null, message: '' };
    if (input.startsWith('\x1b')) return state;
    // A held key arrives as several characters in one read.
    const next = [...input].reduce((typed, c) => {
      if (c === '\x7f' || c === '\b') return [...typed].slice(0, -1).join('');
      return c >= ' ' ? typed + c : typed;
    }, text);
    return { ...state, editing: { field, text: next } };
  }
  const count = lines(state.groups).length;
  if (input === '\r' || input === '\n') return state.dirty ? 'save' : 'cancel';
  if (input === '\x03') return 'cancel';
  if (input === '\x1b' || input === 'q') {
    if (!state.dirty || state.message === 'press esc again to discard your changes') return 'cancel';
    return { ...state, message: 'press esc again to discard your changes' };
  }
  if (input === 'n') return edit(state, 'new');
  if (!count) return state;
  if (UP.includes(input)) return { ...state, index: Math.max(0, state.index - 1), message: '' };
  if (DOWN.includes(input)) return { ...state, index: Math.min(count - 1, state.index + 1), message: '' };
  if (MOVE_UP.includes(input)) return move(state, -1);
  if (MOVE_DOWN.includes(input)) return move(state, 1);
  if (input === 'g') return join(state);
  if (input === 'u') return split(state);
  if (input === 'd') return remove(state);
  if (input === 'r') return edit(state, 'name');
  if (input === 'l') return edit(state, 'labels');
  if (input === 'f') return edit(state, 'root');
  return state;
}

const PROMPTS: Record<Field, string> = {
  new: 'new project ›',
  name: 'new name ›',
  labels: 'labels, comma-separated, * matches any text ›',
  root: 'folder, starting with / or ~ (empty for none) ›',
};

export function render(state: ArrangeState, rows: number, columns: number) {
  const all = lines(state.groups);
  const head = [
    ' arrange · ↑↓ select · ⇧↑↓ move · g join above · u split out',
    ' n new · d delete · r rename · l labels · f folder',
    ` enter save · esc cancel${state.dirty ? ' · unsaved' : ''}`,
    '',
  ];
  // While typing, the end of a long value stays in view.
  const typing = state.editing && [...`${PROMPTS[state.editing.field]} ${state.editing.text}`];
  const prompt = typing && typing.length >= columns ? `…${typing.slice(typing.length - columns + 3).join('')}` : typing?.join('');
  const foot = ['', ` ${prompt ?? state.message}`];
  const room = Math.max(1, rows - head.length - foot.length);
  const top = Math.max(0, Math.min(state.index - room + 1, all.length - room));
  const body = all.slice(top, top + room).map((line, i) => {
    const group = state.groups[line.group];
    const rules = [...group.labels.filter((l) => !exact(l)), group.project?.root].filter(Boolean).join(' · ');
    const name = ` ${group.name}${group.members.length ? '' : '  not open'}`;
    const text = line.member === null ? `${name}${rules ? `  ${rules}` : ''}` : `   ${group.members[line.member].label}`;
    const cut = [...text].slice(0, columns).join('');
    if (top + i === state.index) return `\x1b[7m${cut.padEnd(columns)}\x1b[0m`;
    if (line.member !== null) return cut;
    const bold = [...name].slice(0, columns).join('');
    return `\x1b[1m${bold}\x1b[0m\x1b[2m${cut.slice(bold.length)}\x1b[0m`;
  });
  return `\x1b[H\x1b[2J${[...head, ...body, ...foot].join('\r\n')}`;
}

// A workspace on its own that matches none stays unlisted while nothing but other such workspaces comes after it, since
// those go last anyway.
const listing = (groups: Group[]) =>
  groups.map((g, i) => g.project !== null || g.renamed === true || !alone(g) || groups.slice(i + 1).some((after) => after.project !== null));

// The project to write for a group. An exact label leaves with its workspace; a pattern or folder stays, and is checked
// on save.
function materialize(state: ArrangeState, groups: Group[], g: Group): Project {
  const homes = new Map(groups.flatMap((h) => h.members.map((m) => [m.id, h] as const)));
  const kept = g.labels.filter((l) => !exact(l) || !state.workspaces.some((w) => same(w.label, l) && homes.get(w.workspace_id) !== g));
  const { labels: _, ...rest } = g.project ?? {};
  const project: Project = { ...rest, name: g.name, labels: kept };
  const joined = g.members.filter((m) => !matches(state, project, m.id)).map((m) => m.label);
  const labels = [...kept, ...joined];
  return { ...rest, name: g.name, ...(labels.length ? { labels } : {}) };
}

// What saving writes: the projects for marshal.json, and every workspace in its new order.
export function save(state: ArrangeState): { projects: Project[]; order: string[] } | { error: string } {
  const { groups } = state;
  const listed = listing(groups);
  const projects = groups.flatMap((g, i) => (listed[i] ? [materialize(state, groups, g)] : []));
  const duplicate = projects.find((p, i) => projects.findIndex((q) => same(p.name, q.name)) !== i);
  if (duplicate) return { error: `two projects are named ${duplicate.name}; rename one with r` };
  try {
    readConfig({ projects });
  } catch (error) {
    return { error: (error as Error).message };
  }
  const byId = new Map(state.workspaces.map((w) => [w.workspace_id, w]));
  const homes = new Map(groups.flatMap((g) => g.members.map((m) => [m.id, g] as const)));
  const order = groups.flatMap((g) => g.members.map((m) => m.id));
  for (const row of plan(projects, order.map((id) => byId.get(id)!), state.panes).rows) {
    const home = homes.get(row.id)!;
    const want = listed[groups.indexOf(home)] ? home.name : null;
    if (row.project === want) continue;
    const why = row.project ? `${row.project} still matches it by a pattern or folder` : 'nothing matches it';
    return { error: `${row.label} can't go to ${want ?? 'its own place'}: ${why}; change that with l or f` };
  }
  return { projects, order };
}
