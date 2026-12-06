// Reading and editing Herdr's config.toml. Marshal's rows live in one marked block, so they can be removed without
// touching anything else.

import type { Indicators } from './draw.ts';

const MARK = '# >>> herdr-marshal';
const BEGIN = `${MARK} sidebar rows (the unconfigure action removes this block)`;
const END = '# <<< herdr-marshal sidebar rows';
const OWNED = /^ui\.sidebar\.(agents|spaces)(\.|$)/;

// Enough TOML to name each table and key by its full dotted path. Quoted keys and multi-line strings are not parsed.
function* entries(toml: string) {
  let table = '';
  const lines = toml.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();
    const header = text.match(/^\[{1,2}\s*([\w.-]+)\s*\]{1,2}\s*(#.*)?$/);
    if (header) {
      table = header[1];
      yield { line: i + 1, key: table, value: '' };
      continue;
    }
    const pair = text.match(/^([\w.-]+)\s*=\s*(.*)$/);
    if (pair) yield { line: i + 1, key: table ? `${table}.${pair[1]}` : pair[1], value: pair[2] };
  }
}

export function indicators(toml: string): Indicators {
  for (const { key, value } of entries(toml))
    if (key === 'ui.status_indicators') return /^["']symbols["']/.test(value) ? 'symbols' : 'dots';
  return 'dots';
}

export const configured = (toml: string) => toml.split('\n').some((line) => line.startsWith(MARK));

// Leaves the file as it was before `addBlock`, except that a missing final newline stays added.
export function removeBlock(toml: string) {
  const lines = toml.split('\n');
  const start = lines.findIndex((l) => l.startsWith(MARK));
  if (start < 0) return toml;
  const end = lines.findIndex((l, i) => i > start && l === END);
  if (end < 0) throw new Error(`config.toml: marshal's block at line ${start + 1} has lost its end marker; fix it by hand`);
  lines.splice(start, end - start + 1);
  return lines.join('\n');
}

// Herdr rejects a table defined twice, and another plugin's rows are not marshal's to rewrite.
export function addBlock(toml: string, rows: string) {
  const base = removeBlock(toml);
  const taken = [...entries(base)].find(({ key }) => OWNED.test(key));
  if (taken)
    throw new Error(
      `config.toml already sets sidebar rows at line ${taken.line}. Marshal draws both panels, so remove those rows ` +
        "first; if another plugin added them, use that plugin's own unconfigure.",
    );
  const separator = base && !base.endsWith('\n') ? '\n' : '';
  return `${base}${separator}${BEGIN}\n${rows}\n${END}\n`;
}
