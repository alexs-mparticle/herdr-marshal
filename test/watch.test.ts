import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { acquire, holder, release, unchanged, watch } from '../lib/watch.ts';

test('unchanged compares against what Herdr stores', () => {
  assert.ok(unchanged({ a: 'x' }, { a: 'x' }));
  assert.ok(unchanged({}, { a: null }));
  assert.ok(unchanged(undefined, { a: '  ' }));
  assert.ok(unchanged({ a: 'x' }, { a: ' x ' }));
  assert.ok(unchanged({ a: 'é'.repeat(80) }, { a: 'é'.repeat(90) }));
  assert.ok(!unchanged({ a: 'x' }, { a: 'y' }));
  assert.ok(!unchanged({ a: 'x' }, { a: null }));
  assert.ok(!unchanged({}, { a: 'x' }));
});

test('one lock holder at a time, and a dead holder is replaced', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'marshal-')), 'watch.pid');
  assert.ok(acquire(file));
  assert.equal(holder(file), process.pid);
  assert.ok(!acquire(file));
  release(file);
  assert.equal(holder(file), null);

  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(file, String(dead));
  assert.equal(holder(file), null);
  assert.ok(acquire(file));
  release(file);
});

const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

test('watch coalesces events and resubscribes only when panes change', async () => {
  let panes = ['p1'];
  let refreshes = 0;
  const subscribed: string[][] = [];
  let fire = () => {};
  let end: (error: Error) => void = () => {};
  const finished = watch({
    async refresh() {
      refreshes++;
      return panes;
    },
    subscribe(subscriptions, onEvent, onEnd) {
      subscribed.push(subscriptions.flatMap((s) => ('pane_id' in s ? [String(s.pane_id)] : [])));
      fire = onEvent;
      end = onEnd;
      return { close() {} };
    },
    log() {},
    debounceMs: 5,
    retryMs: 5,
  });

  await tick();
  assert.equal(refreshes, 1);
  assert.deepEqual(subscribed, [['p1']]);

  fire();
  fire();
  fire();
  await tick();
  assert.equal(refreshes, 2);
  assert.equal(subscribed.length, 1);

  panes = ['p1', 'p2'];
  fire();
  await tick();
  assert.deepEqual(subscribed.at(-1), ['p1', 'p2']);

  end(new Error('events.subscribe: events_lost'));
  await tick();
  assert.equal(subscribed.length, 3);

  end(new Error('connect ENOENT /tmp/herdr.sock'));
  await finished;
});
