import assert from 'node:assert';
import test from 'node:test';

import type { Status, Workspace } from '../lib/herdr.ts';
import { choices, filter, press, render } from '../lib/pick.ts';
import type { Row } from '../lib/plan.ts';

const workspace = (id: string, agent_status?: Status): Workspace => ({ workspace_id: id, label: id, active_tab_id: `${id}:t1`, agent_status });
const row = (id: string, project: string | null): Row => ({ id, label: id, project, rank: 0 });

const list = choices(
  [row('api', 'api'), row('api-docs', 'api'), row('web', 'web'), row('scratch', null)],
  [workspace('api', 'idle'), workspace('api-docs', 'blocked'), workspace('web'), workspace('scratch', 'working')],
);

test('choices follow the sidebar: projects, then unmatched workspaces', () => {
  assert.deepStrictEqual(
    list.map((c) => [c.name, c.workspaces.map((w) => w.workspace_id), c.status]),
    [
      ['api', ['api', 'api-docs'], 'blocked'],
      ['web', ['web'], 'unknown'],
      ['scratch', ['scratch'], 'working'],
    ],
  );
});

test('typing filters by project or workspace name', () => {
  assert.deepStrictEqual(filter(list, 'W').map((c) => c.name), ['web']);
  assert.deepStrictEqual(filter(list, 'docs').map((c) => c.name), ['api']);
  assert.deepStrictEqual(filter(list, '').length, 3);
});

test('keys move, edit, choose and cancel', () => {
  let state = { query: '', index: 0 };
  state = press(state, '\x1b[B', 3) as typeof state;
  state = press(state, '\x0e', 3) as typeof state;
  state = press(state, '\x1b[B', 3) as typeof state;
  assert.strictEqual(state.index, 2);
  assert.strictEqual((press(state, '\x1b[A', 3) as typeof state).index, 1);
  state = press(state, 'we', 3) as typeof state;
  assert.deepStrictEqual(state, { query: 'we', index: 0 });
  assert.deepStrictEqual(press(state, '\x7f', 1), { query: 'w', index: 0 });
  assert.deepStrictEqual(press(state, '\x1b[C', 1), state);
  assert.strictEqual(press(state, '\r', 1), 'choose');
  assert.deepStrictEqual(press(state, '\r', 0), state);
  assert.strictEqual(press(state, '\x1b', 1), 'cancel');
  assert.strictEqual(press(state, '\x03', 1), 'cancel');
});

test('the list scrolls to keep the selection in view', () => {
  const many = choices(
    Array.from({ length: 10 }, (_, i) => row(`p${i}`, `p${i}`)),
    Array.from({ length: 10 }, (_, i) => workspace(`p${i}`)),
  );
  const screen = render(many, { query: '', index: 8 }, () => '·', 7, 30).split('\r\n');
  assert.strictEqual(screen.length, 7);
  assert.ok(screen.at(-1)!.startsWith('\x1b[7m ·'));
  assert.ok(screen.at(-1)!.includes('p8'));
  assert.ok(render(many, { query: 'zzz', index: 0 }, () => '·', 7, 30).includes('nothing matches'));
});
