import assert from 'node:assert';
import test from 'node:test';

import { addBlock, configured, indicators, removeBlock } from '../lib/config.ts';

const ROWS = '[ui.sidebar.spaces]\nrows = [["$x"]]';

test('the block comes out exactly as it went in', () => {
  for (const original of ['', '[ui]\nstatus_indicators = "symbols"\n', '# just a comment\n\n[keys]\nquit = "q"\n']) {
    const added = addBlock(original, ROWS);
    assert.ok(configured(added) && !configured(original));
    assert.ok(added.includes(ROWS));
    assert.strictEqual(removeBlock(added), original);
    assert.strictEqual(addBlock(added, `${ROWS}\n# newer`), addBlock(original, `${ROWS}\n# newer`));
  }
  assert.strictEqual(removeBlock(addBlock('[ui]', ROWS)), '[ui]\n');
});

test('rows set outside the block stop configure', () => {
  for (const [toml, line] of [
    ['[ui]\n\n[ui.sidebar.agents]\nrow_gap = 1\n', 3],
    ['[ui.sidebar.agents.rows_by_agent]\nclaude = [["agent"]]\n', 1],
    ['[ui]\nsidebar.spaces.rows = [["workspace"]]\n', 2],
    ['[ui.sidebar]\nagents = { rows = [["agent"]] }\n', 2],
    ['ui.sidebar.spaces.row_gap = 0\n', 1],
  ] as const)
    assert.throws(() => addBlock(toml, ROWS), new RegExp(`at line ${line}\\.`));
  for (const fine of ['[ui.sidebar]\nwidth = 30\n', '# [ui.sidebar.agents]\n', '[[keys.command]]\nrows = 1\n'])
    assert.doesNotThrow(() => addBlock(fine, ROWS));
});

test('a block missing its end marker is left for a person to fix', () => {
  const broken = addBlock('', ROWS).replace(/# <<<.*\n/, '');
  assert.throws(() => removeBlock(broken), /end marker/);
});

test('reads status_indicators from Herdr config', () => {
  assert.strictEqual(indicators(''), 'dots');
  assert.strictEqual(indicators('[ui]\nstatus_indicators = "symbols"\n'), 'symbols');
  assert.strictEqual(indicators('[ui] # look\n  status_indicators = \'symbols\' # shapes\n'), 'symbols');
  assert.strictEqual(indicators('ui.status_indicators = "symbols"\n'), 'symbols');
  assert.strictEqual(indicators('[ui.sidebar]\nstatus_indicators = "symbols"\n'), 'dots');
  assert.strictEqual(indicators('[ui]\nrows = [\n["tab"]\n]\nstatus_indicators = "symbols"\n'), 'symbols');
});

