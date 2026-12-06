import assert from 'node:assert';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { Pane, Tab, Workspace } from '../lib/herdr.ts';
import { choices } from '../lib/pick.ts';
import { readConfig, type Project } from '../lib/plan.ts';
import { describe, missing } from '../lib/up.ts';

const project: Project = {
  name: 'api',
  root: '/code/api',
  up: [
    { label: 'api', tabs: [{ label: 'agent', panes: ['claude'] }, { label: 'dev', panes: ['npm run dev', ''] }] },
    { label: 'api docs', cwd: 'docs' },
  ],
};
const workspace = (id: string, label: string): Workspace => ({ workspace_id: id, label, active_tab_id: `${id}:t1` });
const tab = (id: string, label: string): Tab => ({ tab_id: id, workspace_id: id.split(':')[0], number: 1, label });
const pane = (id: string, tab_id: string): Pane => ({ pane_id: id, workspace_id: tab_id.split(':')[0], tab_id });

test('nothing open: everything is listed', () => {
  assert.deepStrictEqual(describe(missing(project, [], [], [])), [
    'workspace api in /code/api',
    '  tab api / agent',
    '    pane running claude',
    '  tab api / dev',
    '    pane running npm run dev',
    '    pane with a shell',
    'workspace api docs in /code/api/docs',
  ]);
});

test('only what is missing, found by label regardless of case', () => {
  const open = missing(
    project,
    [workspace('w1', 'API'), workspace('w2', 'api docs')],
    [tab('w1:t1', 'Agent'), tab('w1:t2', 'dev')],
    [pane('p1', 'w1:t1'), pane('p2', 'w1:t2')],
  );
  assert.deepStrictEqual(describe(open), ['    pane with a shell']);
  assert.deepStrictEqual(open[0].tabs[1], { label: 'dev', id: 'w1:t2', open: 1, commands: ['npm run dev', ''] });
});

test('a second run finds nothing to do', () => {
  const open = missing(
    project,
    [workspace('w1', 'api'), workspace('w2', 'api docs')],
    [tab('w1:t1', 'agent'), tab('w1:t2', 'dev')],
    [pane('p1', 'w1:t1'), pane('p2', 'w1:t2'), pane('p3', 'w1:t2'), pane('p4', 'w1:t2')],
  );
  assert.deepStrictEqual(describe(open), []);
});

test('a project without a root resolves from home, and needs an absolute cwd', () => {
  const lone = { name: 'notes', labels: ['notes'], up: [{ label: 'notes', cwd: '~/notes' }] };
  assert.strictEqual(missing(lone, [], [], [])[0].cwd, path.join(os.homedir(), 'notes'));
  for (const bad of [
    { name: 'x', labels: ['x'], up: [{ label: 'x' }] },
    { name: 'x', root: '/x', up: {} },
    { name: 'x', root: '/x', up: [{}] },
    { name: 'x', root: '/x', up: [{ label: 'x', tabs: [{ label: 'y', panes: [1] }] }] },
    { name: 'x', root: '/x', up: [{ label: 'x', tabs: [{}] }] },
  ])
    assert.throws(() => readConfig({ projects: [bad] }));
  assert.doesNotThrow(() => readConfig({ projects: [lone, project] }));
});

test('the picker offers projects that up can open', () => {
  const list = choices([], [], [project, { name: 'web', root: '/code/web' }]);
  assert.deepStrictEqual(list, [{ name: 'api', workspaces: [], status: 'unknown' }]);
});
