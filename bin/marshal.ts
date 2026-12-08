#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { call, subscribe, type Pane, type Status, type Workspace } from '../lib/herdr.ts';
import { headings, line, plan } from '../lib/plan.ts';
import { acquire, holder, lockFile, release, unchanged, watch } from '../lib/watch.ts';

const USAGE =
  'usage: marshal.ts organize [--dry-run] [--config <file>] | watch [--config <file>] | start [--if-drawn] | stop | restart | reset';
// A plugin-owned view is cleared when the plugin is disabled or unlinked:
// https://github.com/herdrdev/herdr/blob/v0.9.5/docs/next/website/src/content/docs/socket-api.mdx?plain=1#L431
const SOURCE = `plugin:${process.env.HERDR_PLUGIN_ID ?? 'asap.herdr-marshal'}`;
const CLEAR = { project_head: null, project_row: null };

type Tokens = { project_head: string | null; project_row: string | null };
interface Draw {
  space(workspaceId: string): Tokens;
  agent(pane: Pane): Tokens;
}
// Something can close between the snapshot and the write; that must not stop the other rows.
function ignoreClosed(error: Error) {
  if (!/not found/i.test(error.message)) throw error;
}

// A null project clears a tag left over from an earlier run. `seq` is when the snapshot was taken, so
// a slower, older run cannot overwrite a newer one. Returns how many reports were sent.
async function tag(seq: number, workspaces: Workspace[], projects: Map<string, string | null>, panes: Pane[], draw?: Draw) {
  let writes = 0;
  for (const { workspace_id, tokens: current } of workspaces) {
    const tokens = { project: projects.get(workspace_id) ?? null, ...(draw?.space(workspace_id) ?? CLEAR) };
    if (unchanged(current, tokens)) continue;
    await call('workspace.report_metadata', { workspace_id, source: SOURCE, seq, tokens }).catch(ignoreClosed);
    writes++;
  }
  for (const pane of panes) {
    const tokens = { project: projects.get(pane.workspace_id) ?? null, ...(draw?.agent(pane) ?? CLEAR) };
    if (unchanged(pane.tokens, tokens)) continue;
    await call('pane.report_metadata', { pane_id: pane.pane_id, source: SOURCE, seq, tokens }).catch(ignoreClosed);
    writes++;
  }
  return writes;
}

async function snapshot() {
  const { workspaces } = await call<{ workspaces: Workspace[] }>('workspace.list');
  const { panes } = await call<{ panes: Pane[] }>('pane.list');
  return { workspaces, panes };
}

// The Agents panel then follows the project order of the workspaces.
function setView() {
  return call('agent.view.set', {
    source: SOURCE,
    label: 'projects',
    sort: ['workspace_order', 'tab_order', 'pane_order'].map((field) => ({ field })),
  });
}

// The Agents view stays in place until cleared, so this is the way out.
async function reset() {
  await stop();
  // A disabled or unlinked plugin's view is already gone, and Herdr refuses to clear it.
  await call('agent.view.clear', { source: SOURCE }).catch((error: Error) => console.log(error.message));
  const { workspaces, panes } = await snapshot();
  await tag(Date.now(), workspaces, new Map(), panes);
  console.log('agents panel released and tags cleared; workspace order kept');
  console.log('remove the marshal sidebar rows from config.toml, or names stay blank');
}

function configFile() {
  const herdr = process.env.HERDR_BIN_PATH ?? 'herdr';
  const dir =
    process.env.HERDR_PLUGIN_CONFIG_DIR ??
    execFileSync(herdr, ['plugin', 'config-dir', 'asap.herdr-marshal'], { encoding: 'utf8' }).trim();
  return path.join(dir, 'marshal.json');
}

// Draws the sidebar and orders workspaces by project. The config is read on every pass, so edits apply on the next one.
async function organize(file: string, { dryRun = false, print = true } = {}) {
  const seq = Date.now();
  const config: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { workspaces, panes } = await snapshot();
  const { rows, moved } = plan(config, workspaces, panes);
  if (print) {
    for (const row of rows) console.log(`${(row.project ?? '-').padEnd(20)} ${row.id.padEnd(6)} ${row.label}`);
    console.log(moved ? 'order: changes' : 'order: unchanged');
  }
  if (dryRun) return { panes, changes: 0 };

  const heads = headings(rows, panes);
  const byId = new Map(workspaces.map((w) => [w.workspace_id, w]));
  const draw = (head: string | undefined, status: Status | undefined, id: string): Tokens => ({
    project_head: head ?? null,
    project_row: line(status, byId.get(id)?.label ?? id, head !== undefined),
  });
  let changes = await tag(seq, workspaces, new Map(rows.map((row) => [row.id, row.project])), panes, {
    space: (id) => draw(heads.spaces.get(id), byId.get(id)?.agent_status, id),
    agent: (pane) => draw(heads.agents.get(pane.pane_id), pane.agent_status, pane.workspace_id),
  });
  if (moved) {
    await call('workspace.move_block', { workspace_ids: rows.map((row) => row.id) });
    changes++;
  }
  return { panes, changes };
}

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

async function runWatch(file: string) {
  const lock = lockFile();
  if (!acquire(lock)) return;
  process.on('exit', () => release(lock));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0));
  log(`watching ${file}`);
  await setView().catch((error: Error) => log(`agents view not set: ${error.message}`));
  await watch({
    async refresh() {
      const { panes, changes } = await organize(file, { print: false });
      if (changes) log(`${changes} change${changes === 1 ? '' : 's'}`);
      return panes.map((pane) => pane.pane_id);
    },
    subscribe,
    log,
  });
  log('herdr server gone; exiting');
}

// Hooks fire often, so an already-running watcher makes this a no-op. After `reset` the tags are gone, and
// `--if-drawn` keeps an event hook from bringing marshal back.
async function start(ifDrawn: boolean, file?: string) {
  const lock = lockFile();
  if (holder(lock) !== null) return;
  if (ifDrawn) {
    const { workspaces } = await call<{ workspaces: Workspace[] }>('workspace.list');
    if (!workspaces.some((w) => w.tokens?.project_row)) return;
  }
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const out = fs.openSync(lock.replace(/\.pid$/, '.log'), 'w');
  const script = fileURLToPath(import.meta.url);
  spawn(process.execPath, [...process.execArgv, script, 'watch', ...(file ? ['--config', file] : [])], {
    detached: true,
    stdio: ['ignore', out, out],
  }).unref();
}

async function stop() {
  const lock = lockFile();
  const pid = holder(lock);
  if (pid === null) return;
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 40 && holder(lock) === pid; i++) await new Promise((resolve) => setTimeout(resolve, 50));
}

async function main(args: string[]) {
  // Strict parsing: a mistyped --dry-run must not fall through to a real run.
  const [command, ...rest] = args;
  let dryRun = false;
  let ifDrawn = false;
  let file: string | undefined;
  while (rest.length) {
    const flag = rest.shift();
    if (flag === '--dry-run' && command === 'organize') dryRun = true;
    else if (flag === '--if-drawn' && command === 'start') ifDrawn = true;
    else if (flag === '--config' && rest.length && command !== 'stop' && command !== 'reset') file = rest.shift();
    else throw new Error(USAGE);
  }

  if (command === 'reset') return reset();
  if (command === 'stop') return stop();
  if (command === 'start') return start(ifDrawn, file);
  if (command === 'restart') {
    await stop();
    return start(false, file);
  }
  if (command === 'watch') return runWatch(file ?? configFile());
  if (command !== 'organize') throw new Error(USAGE);

  await organize(file ?? configFile(), { dryRun });
  if (dryRun) return console.log('dry run: nothing changed');
  await setView();
  await start(false, file);
  console.log('done');
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
