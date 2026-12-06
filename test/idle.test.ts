import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { Pane, Status } from '../lib/herdr.ts';
import { claudeTranscript, lastTimestamp, remember, tier } from '../lib/idle.ts';

const MIN = 60_000;
const pane = (agent_status: Status, extra?: Partial<Pane>): Pane => ({
  pane_id: 'w:p1',
  terminal_id: 'term1',
  workspace_id: 'w',
  tab_id: 'w:t1',
  agent: 'claude',
  agent_status,
  ...extra,
});

test('an agent cools from when it was last seen working', () => {
  const never = () => null;
  let memory = remember({}, [pane('working')], 0, never);
  memory = remember(memory, [pane('working')], 5 * MIN, never);
  assert.deepStrictEqual(memory, { term1: { at: 0, active: true } });

  memory = remember(memory, [pane('done')], 10 * MIN, never);
  assert.strictEqual(tier(memory, pane('idle'), 10 * MIN), 'idle');
  memory = remember(memory, [pane('idle')], 40 * MIN, never);
  assert.strictEqual(tier(memory, pane('idle'), 24 * MIN), 'idle');
  assert.strictEqual(tier(memory, pane('idle'), 25 * MIN), 'cool');
  assert.strictEqual(tier(memory, pane('idle'), 130 * MIN), 'cold');

  assert.deepStrictEqual(remember(memory, [pane('blocked')], 200 * MIN, never), { term1: { at: 200 * MIN, active: true } });
  assert.deepStrictEqual(remember(memory, [], 200 * MIN, never), {});
});

test('an agent already idle is placed from its transcript, or in the middle tier', () => {
  const memory = remember({}, [pane('idle'), pane('idle', { terminal_id: 'term2', agent: 'codex' })], 100 * MIN, (p) =>
    p.agent === 'claude' ? 90 * MIN : null,
  );
  assert.strictEqual(tier(memory, pane('idle'), 100 * MIN), 'idle');
  assert.strictEqual(tier(memory, pane('idle', { terminal_id: 'term2' }), 100 * MIN), 'cool');
  assert.strictEqual(tier({}, pane('idle'), 0), 'cool');
});

test('the transcript gives its last entry time, found by session id', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marshal-claude-'));
  const dir = path.join(home, 'projects', '-code-api');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'abc.jsonl');
  const entry = (time: string) => JSON.stringify({ type: 'assistant', message: { content: 'x'.repeat(1000) }, timestamp: time });
  fs.writeFileSync(file, [entry('2026-12-01T10:00:00.000Z'), entry('2026-12-01T11:30:00.000Z'), ''].join('\n'));
  assert.strictEqual(lastTimestamp(file), Date.parse('2026-12-01T11:30:00.000Z'));
  assert.strictEqual(lastTimestamp(path.join(dir, 'missing.jsonl')), null);

  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const session = (value: string, kind = 'id', agent = 'claude') => pane('idle', { agent_session: { agent, kind, value } });
    assert.strictEqual(claudeTranscript(session('abc')), file);
    assert.strictEqual(claudeTranscript(session('nope')), null);
    assert.strictEqual(claudeTranscript(session('abc', 'id', 'codex')), null);
    assert.strictEqual(claudeTranscript(session('/x/y.jsonl', 'path')), '/x/y.jsonl');
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
  }
});
