import assert from 'node:assert';
import test from 'node:test';

import { groupsFrom, lines, press, save, splitKeys, start, type ArrangeState } from '../lib/arrange.ts';
import type { Pane, Workspace } from '../lib/herdr.ts';
import { plan, type Project } from '../lib/plan.ts';

const workspace = (id: string): Workspace => ({ workspace_id: id, label: id, active_tab_id: `${id}:t1` });
const workspaces = ['api', 'api-docs', 'web', 'scratch', 'notes'].map(workspace);
const panes: Pane[] = [{ pane_id: 'p', workspace_id: 'web', tab_id: 'web:t1', cwd: '/code/web' }];
const projects: Project[] = [
  { name: 'api', labels: ['api', 'api-docs'] },
  { name: 'web', root: '/code/web' },
];

const open = (list = projects) => start(groupsFrom(list, plan(list, workspaces, panes).rows));
const keys = (state: ArrangeState, ...inputs: string[]) =>
  inputs.reduce((s, input) => {
    const next = press(s, input);
    assert.ok(typeof next !== 'string', `${input} ended the popup`);
    return next;
  }, state);
const shown = (state: ArrangeState) =>
  lines(state.groups).map(({ group, member }) => (member === null ? state.groups[group].name : `  ${state.groups[group].members[member].label}`));
const saved = (state: ArrangeState) => {
  const result = save(state, workspaces, panes);
  assert.ok('order' in result, 'error' in result ? result.error : '');
  return result;
};

test('lists each project with its workspaces, then each workspace that matches none', () => {
  assert.deepStrictEqual(shown(open()), ['api', '  api', '  api-docs', 'web', 'scratch', 'notes']);
});

test('moving a project or a workspace changes the order, and nothing else', () => {
  const state = keys(open(), 'j', 'j', 'j', 'K');
  assert.deepStrictEqual(shown(state), ['web', 'api', '  api', '  api-docs', 'scratch', 'notes']);
  assert.deepStrictEqual(saved(state), { projects: [projects[1], projects[0]], order: ['web', 'api', 'api-docs', 'scratch', 'notes'] });

  const swapped = keys(open(), 'j', 'j', '\x1b[1;2A');
  assert.deepStrictEqual(saved(swapped).order.slice(0, 2), ['api-docs', 'api']);
  assert.deepStrictEqual(saved(swapped).projects, projects);
});

test('joining adds the workspace to the project above by name', () => {
  const state = keys(open(), 'j', 'j', 'j', 'j', 'g');
  assert.deepStrictEqual(shown(state), ['api', '  api', '  api-docs', 'web', '  web', '  scratch', 'notes']);
  assert.deepStrictEqual(saved(state).projects[1], { name: 'web', root: '/code/web', labels: ['scratch'] });
});

test('splitting moves a workspace out under its own name, listed because projects follow it', () => {
  const state = keys(open(), 'j', 'j', 'u');
  assert.deepStrictEqual(shown(state), ['api', 'api-docs', 'web', 'scratch', 'notes']);
  assert.deepStrictEqual(saved(state).projects, [
    { name: 'api', labels: ['api'] },
    { name: 'api-docs', labels: ['api-docs'] },
    projects[1],
  ]);
});

test('workspaces that match nothing stay unlisted at the end', () => {
  const state = keys(open(), 'j', 'j', 'j', 'j', 'j', 'K');
  assert.deepStrictEqual(saved(state).projects, projects);
  assert.deepStrictEqual(saved(state).order.slice(-2), ['notes', 'scratch']);
});

test('renaming, and what is refused', () => {
  const renamed = keys(open(), 'r', '\x7f\x7f\x7f', 'backend', '\r');
  assert.strictEqual(saved(renamed).projects[0].name, 'backend');

  const merged = keys(open(), 'j', 'j', 'j', 'g');
  assert.match(merged.message, /web has a root/);
  assert.ok(!merged.dirty);

  const patterned = [{ name: 'api', labels: ['api*'] }, projects[1]];
  const split = keys(open(patterned), 'j', 'j', 'u');
  const result = save(split, workspaces, panes);
  assert.ok('error' in result && /api still matches it by a pattern/.test(result.error));
});

test('esc twice discards changes; enter saves only when something changed', () => {
  assert.strictEqual(press(open(), '\x1b'), 'cancel');
  assert.strictEqual(press(open(), '\r'), 'cancel');
  const moved = keys(open(), 'j', 'j', 'j', 'K');
  const warned = keys(moved, '\x1b');
  assert.match(warned.message, /esc again/);
  assert.strictEqual(press(warned, '\x1b'), 'cancel');
  assert.strictEqual(press(moved, '\r'), 'save');
});

test('a read holding several keys is split into them', () => {
  assert.deepStrictEqual(splitKeys('jjK\x1b[1;2A\x1b\x1b[B\x1bOAg\x1b'), ['j', 'j', 'K', '\x1b[1;2A', '\x1b\x1b[B', '\x1bOA', 'g', '\x1b']);
});
