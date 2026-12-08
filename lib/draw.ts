// What marshal writes into the sidebar: one heading or one line per token, each state in a token of its own.

import type { Pane, Status, Tab, Workspace } from './herdr.ts';
import type { Row } from './plan.ts';

export type Indicators = 'dots' | 'symbols';
export type Tokens = Record<string, string | null>;

// Most urgent first: a workspace line takes the first of these that any of its agents is in.
const STATES = ['blocked', 'working', 'done', 'idle', 'unknown'] as const satisfies Status[];

// Herdr's own marks: https://github.com/herdrdev/herdr/blob/v0.9.5/src/client/shell.rs#L178-L197
const MARKS: Record<Indicators, Record<Status, string>> = {
  dots: { blocked: '●', working: '●', done: '●', idle: '○', unknown: '·' },
  symbols: { blocked: '×', working: '◐', done: '✓', idle: '○', unknown: '·' },
};

// Every colour reaches 3:1 contrast on both Catppuccin Latte (#eff1f5) and Mocha (#1e1e2e). Idle keeps the theme's
// own text colour. `dim = false` is explicit because an omitted field keeps whatever Herdr styles that row with.
const STYLES: Record<Status, string> = {
  blocked: 'fg = "#c04a4a", dim = false',
  working: 'fg = "#b07a10", dim = false',
  done: 'fg = "#4c9a5a", dim = false',
  idle: 'dim = false',
  unknown: 'dim = true',
};

// Plain characters, so no icon font is needed. Keys are Herdr's agent ids (`herdr server agent-manifests`).
const AGENT_MARKS: Record<string, string> = {
  claude: '§',
  codex: 'Λ',
  pi: 'π',
  gemini: '✦',
  opencode: '◇',
  cursor: '▷',
  copilot: '⊙',
  amp: '&',
  kimi: 'κ',
  devin: 'δ',
};
const OTHER_AGENT = '*';

const lineKey = (status: Status) => `line_${status}`;
export const KEYS = ['project', 'project_head', 'space_head', ...STATES.map(lineKey)];

export const blank = (): Tokens => Object.fromEntries(KEYS.map((key) => [key, null]));
export const drawn = (tokens: Record<string, string> | undefined) => STATES.some((s) => tokens?.[lineKey(s)]);

const state = (status: Status | undefined): Status => (status && status in MARKS.dots ? status : 'unknown');

// The rows marshal draws into. A row of line tokens shows the one that has a value, without separators, because
// Herdr drops missing values along with theirs.
export function sidebarRows() {
  const head = '{ token = "$project_head", bold = true }';
  const line = STATES.map((s) => `{ token = "$${lineKey(s)}", ${STYLES[s]} }`).join(', ');
  return [
    '[ui.sidebar.spaces]',
    `rows = [[${head}], [${line}], ["branch", "git_status"]]`,
    '',
    '[ui.sidebar.agents]',
    `rows = [[${head}], ["$space_head"], [${line}]]`,
  ].join('\n');
}

// Enough TOML to find one string under [ui]. Anything unexpected falls back to Herdr's default.
export function indicators(toml: string): Indicators {
  let table = '';
  for (const raw of toml.split('\n')) {
    const text = raw.trim();
    const header = text.match(/^\[\s*([\w.-]+)\s*\]\s*(#.*)?$/);
    if (header) {
      table = header[1];
      continue;
    }
    const key = table === 'ui' ? 'status_indicators' : table === '' ? 'ui.status_indicators' : null;
    const value = key && text.match(new RegExp(`^${key.replace('.', '\\.')}\\s*=\\s*["'](\\w+)["']`))?.[1];
    if (value) return value === 'symbols' ? 'symbols' : 'dots';
  }
  return 'dots';
}

// Herdr indents an entry's rows after its first by two columns (observed, not documented). A row that should sit
// deeper carries the rest itself, behind a zero-width space that stops Herdr trimming it.
const HERDR_INDENT = 2;
function indent(depth: number, firstRow: boolean) {
  const columns = depth * 2 - (firstRow ? 0 : HERDR_INDENT);
  return columns > 0 ? `​${' '.repeat(columns)}` : '';
}

// An unnamed tab reports its number as its label.
function name(pane: Pane, tab: Tab | undefined) {
  if (tab && tab.label !== String(tab.number)) return tab.label;
  return pane.terminal_title_stripped || pane.display_agent || pane.agent || pane.pane_id;
}

export interface Look {
  indicators: Indicators;
  agents: Record<string, string>;
}

// `""` in the user's map hides the mark.
const agentMark = (agent: string, look: Look) => look.agents[agent] ?? AGENT_MARKS[agent] ?? OTHER_AGENT;

function line(status: Status, text: string, look: Look, depth: number, firstRow: boolean, mark = '') {
  const tokens: Tokens = {};
  for (const s of STATES) tokens[lineKey(s)] = null;
  tokens[lineKey(status)] = `${indent(depth, firstRow)}${MARKS[look.indicators][status]} ${mark ? `${mark} ` : ''}${text}`;
  return tokens;
}

// Tokens for every workspace and pane given. `rows` is the planned workspace order, grouped by project.
export function draw(rows: Row[], workspaces: Workspace[], tabs: Tab[], panes: Pane[], look: Look) {
  const workspace = new Map(workspaces.map((w) => [w.workspace_id, w]));
  const tab = new Map(tabs.map((t) => [t.tab_id, t]));
  const tabOrder = new Map(tabs.map((t, i) => [t.tab_id, i]));
  const agentsIn = (id: string) =>
    panes
      .filter((p) => p.workspace_id === id && p.agent)
      .sort((a, b) => (tabOrder.get(a.tab_id) ?? 0) - (tabOrder.get(b.tab_id) ?? 0));

  const spaces = new Map<string, Tokens>();
  const agents = new Map<string, Tokens>(panes.map((p) => [p.pane_id, blank()]));
  const project = new Map(rows.map((r) => [r.id, r.project]));
  for (const p of panes) agents.get(p.pane_id)!.project = project.get(p.workspace_id) ?? null;

  const groups: { project: string | null; rows: Row[] }[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (row.project && last?.project === row.project) last.rows.push(row);
    else groups.push({ project: row.project, rows: [row] });
  }

  for (const group of groups) {
    group.rows.forEach((row, i) => {
      const own = agentsIn(row.id).map((p) => state(p.agent_status));
      const status = STATES.find((s) => own.includes(s)) ?? state(workspace.get(row.id)?.agent_status);
      const head = group.project !== null && i === 0 ? group.project : null;
      const depth = group.project === null ? 0 : 1;
      const text = line(status, row.label, look, depth, !head);
      spaces.set(row.id, { ...blank(), project: row.project, project_head: head, ...text });
    });

    // A project spanning several workspaces names each one under its heading. An unmatched workspace is its own group.
    const withAgents = group.rows.map((row) => ({ row, list: agentsIn(row.id) })).filter((g) => g.list.length);
    const nested = withAgents.length > 1;
    withAgents.forEach(({ row, list }, w) => {
      list.forEach((pane, i) => {
        const projectHead = w === 0 && i === 0 ? (group.project ?? row.label) : null;
        const spaceHead = nested && i === 0 ? `${indent(1, !projectHead)}${row.label}` : null;
        const firstRow = !projectHead && !spaceHead;
        const mark = agentMark(pane.agent!, look);
        const text = line(state(pane.agent_status), name(pane, tab.get(pane.tab_id)), look, nested ? 2 : 1, firstRow, mark);
        Object.assign(agents.get(pane.pane_id)!, { project_head: projectHead, space_head: spaceHead, ...text });
      });
    });
  }
  return { spaces, agents };
}
