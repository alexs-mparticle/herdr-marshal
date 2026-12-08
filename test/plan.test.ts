import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { Pane, Workspace } from '../lib/herdr.ts';
import { plan, readConfig } from '../lib/plan.ts';

const config = {
  projects: [
    { name: 'alpha', root: '/dev/alpha' },
    { name: 'beta', root: '/dev/beta', labels: ['Beta*'] },
    { name: 'home', root: '/dev' },
  ],
};
const workspace = (id: string, label: string, extra?: Partial<Workspace>): Workspace => ({ workspace_id: id, label, active_tab_id: `${id}:t1`, ...extra });
const pane = (id: string, cwd: string, tab = 't1'): Pane => ({ pane_id: `${id}:p1`, workspace_id: id, tab_id: `${id}:${tab}`, cwd });

test('matches by label, then longest root, and orders by config', () => {
  const workspaces = [
    workspace('a', 'Home'),
    workspace('b', 'elsewhere'),
    workspace('c', 'Beta - Web'),
    workspace('d', 'notes'),
    workspace('e', 'lookalike'),
    workspace('f', 'tree', { worktree: { repo_root: '/dev/alpha' } }),
    workspace('g', 'two tabs'),
  ];
  const panes = [
    pane('a', '/dev'),
    pane('b', '/tmp'),
    pane('c', '/dev/alpha'),
    pane('d', '/dev/alpha/.worktrees/x'),
    pane('e', '/dev/alpha-old'),
    pane('f', '/tmp/tree'),
    pane('g', '/tmp', 't2'),
    pane('g', '/dev/beta'),
  ];
  const result = plan(config.projects, workspaces, panes);
  assert.deepStrictEqual(
    result.rows.map((r) => [r.id, r.project]),
    [['d', 'alpha'], ['f', 'alpha'], ['c', 'beta'], ['g', 'beta'], ['a', 'home'], ['e', 'home'], ['b', null]],
  );
  assert.strictEqual(result.moved, true);
});

test('an already ordered list does not move', () => {
  assert.strictEqual(plan(config.projects, [workspace('a', 'Beta')], []).moved, false);
});

test('rejects bad config', () => {
  const ok = { name: 'x', root: '/x' };
  for (const bad of [
    {},
    { projects: [{ name: 'x' }] },
    { projects: [{ name: 'x', root: 'relative' }] },
    { projects: [{ name: 'x', labels: 'y' }] },
    { projects: [ok], agents: [] },
    { projects: [ok], agents: { claude: 'ab' } },
    { projects: [ok], agents: { claude: 1 } },
  ])
    assert.throws(() => readConfig(bad));
  assert.deepStrictEqual(readConfig({ projects: [ok], agents: { claude: '', codex: 'é' } }).agents, { claude: '', codex: 'é' });
});

test('labels ignore case, and a root under a symlink matches the real folder', () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'marshal-'));
  const link = `${real}-link`;
  fs.symlinkSync(real, link);
  const projects = [
    { name: 'linked', root: link },
    { name: 'labelled', labels: ['beta*'] },
  ];
  const tree = workspace('c', 'tree', { worktree: { repo_root: link } });
  const { rows } = plan(projects, [workspace('a', 'BETA web'), workspace('b', 'x'), tree], [pane('b', fs.realpathSync(real))]);
  assert.deepStrictEqual(
    rows.map((r) => [r.id, r.project]),
    [['b', 'linked'], ['c', 'linked'], ['a', 'labelled']],
  );
});

test('a linked worktree follows its main checkout, as Herdr draws them', () => {
  const tree = (id: string, linked: boolean) => workspace(id, id, { worktree: { repo_root: '/dev/alpha', repo_key: 'alpha', is_linked_worktree: linked } });
  const lone = workspace('lone', 'lone', { worktree: { repo_root: '/dev/beta', repo_key: 'beta', is_linked_worktree: true } });
  const { rows, moved } = plan(config.projects, [tree('feature', true), workspace('x', 'x'), tree('main', false), lone], []);
  assert.deepStrictEqual(
    rows.map((r) => [r.id, r.project, r.nested]),
    [['main', 'alpha', false], ['feature', 'alpha', true], ['lone', 'beta', false], ['x', null, false]],
  );
  assert.strictEqual(moved, true);
  assert.strictEqual(plan(config.projects, [tree('main', false), tree('feature', true)], []).moved, false);
});
