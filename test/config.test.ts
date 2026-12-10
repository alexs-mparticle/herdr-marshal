import assert from 'node:assert';
import test from 'node:test';

import { addBlock, colours, configured, indicators, removeBlock, replaceRows } from '../lib/config.ts';
import { THEMES } from '../lib/themes.ts';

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


test('colours come from the theme Herdr draws with', () => {
  assert.deepStrictEqual(colours(''), THEMES.catppuccin);
  assert.deepStrictEqual(colours('[theme]\nname = "latte" # light\n'), THEMES['catppuccin-latte']);
  assert.deepStrictEqual(colours("[theme]\nname = 'Tokyo_Night'\n"), THEMES['tokyo-night']);
  assert.deepStrictEqual(colours('[theme]\nname = "no-such-theme"\n'), THEMES.catppuccin);
  const custom = '[theme]\nname = "nord"\n[theme.custom]\nred = "#f00"\ngreen = "rgb(1, 2, 3)"\n[theme.custom.dark]\ntext = "#010203"\n';
  assert.deepStrictEqual(colours(custom), { ...THEMES.nord, red: '#f00' });
  assert.strictEqual(colours('[theme]\nname = "terminal"\n'), null);
  assert.strictEqual(colours('[theme]\nauto_switch = true\n'), null);
});

test('rows are swapped inside the block where it stands', () => {
  const added = addBlock('[ui]\n', ROWS) + '[keys]\nquit = "q"\n';
  const swapped = replaceRows(added, '[ui.sidebar.spaces]\nrows = [["$y"]]');
  assert.strictEqual(swapped, added.replace('"$x"', '"$y"'));
  assert.strictEqual(replaceRows(swapped, '[ui.sidebar.spaces]\nrows = [["$y"]]'), swapped);
  assert.strictEqual(replaceRows('[ui]\n', ROWS), '[ui]\n');
});
