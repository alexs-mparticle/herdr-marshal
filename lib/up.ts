// `up <project>`: what a project's `up` list asks for that isn't open yet. Nothing open is ever closed or changed,
// except that a new workspace's first tab takes the first tab's name.

import os from 'node:os';
import path from 'node:path';

import type { Pane, Tab, Workspace } from './herdr.ts';
import type { Project } from './plan.ts';

export interface UpTab {
  label: string;
  // Commands typed into each pane's shell; "" leaves a plain shell.
  panes?: string[];
}

export interface UpWorkspace {
  label: string;
  // Relative to the project's root.
  cwd?: string;
  tabs?: UpTab[];
}

export interface Missing {
  label: string;
  cwd: string;
  id: string | null;
  tabs: { label: string; id: string | null; open: number; commands: string[] }[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const home = (p: string) => p.replace(/^~(?=$|\/)/, os.homedir());

// Workspaces and tabs are found by label, ignoring case. A tab with fewer panes than listed gets the rest.
export function missing(project: Project, workspaces: Workspace[], tabs: Tab[], panes: Pane[]): Missing[] {
  return (project.up ?? []).map((want) => {
    const cwd = path.resolve(home(project.root ?? '~'), home(want.cwd ?? '.'));
    const id = workspaces.find((w) => same(w.label, want.label))?.workspace_id ?? null;
    return {
      label: want.label,
      cwd,
      id,
      tabs: (want.tabs ?? []).map((t) => {
        const tab = id ? tabs.find((open) => open.workspace_id === id && same(open.label, t.label)) : undefined;
        return {
          label: t.label,
          id: tab?.tab_id ?? null,
          open: tab ? panes.filter((p) => p.tab_id === tab.tab_id).length : 0,
          commands: t.panes?.length ? t.panes : [''],
        };
      }),
    };
  });
}

export function describe(list: Missing[]) {
  const lines: string[] = [];
  for (const w of list) {
    if (!w.id) lines.push(`workspace ${w.label} in ${w.cwd}`);
    for (const t of w.tabs) {
      const more = t.commands.slice(t.open);
      if (!t.id) lines.push(`  tab ${w.label} / ${t.label}`);
      for (const command of more) lines.push(`    pane ${command ? `running ${command}` : 'with a shell'}`);
    }
  }
  return lines;
}
