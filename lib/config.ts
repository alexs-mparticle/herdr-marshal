// Reading and editing Herdr's config.toml. Marshal's rows live in one marked block, so they can be removed without
// touching anything else.

import type { Indicators } from './draw.ts';
import { ALIASES, COLOUR_KEYS, THEMES, type Colours } from './themes.ts';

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

// A string value, without its quotes or trailing comment.
const text = (value: string) => value.match(/^["']([^"']*)["']/)?.[1];

// The colours of the theme Herdr is drawing with, or null when marshal can't know them: `auto_switch` follows the
// terminal's light or dark appearance, which only Herdr sees, and the `terminal` theme has no fixed colours.
export function colours(toml: string): Colours | null {
  let name = 'catppuccin';
  let autoSwitch = false;
  const custom: Partial<Colours> = {};
  for (const { key, value } of entries(toml)) {
    if (key === 'theme.name') name = text(value) ?? name;
    if (key === 'theme.auto_switch') autoSwitch = value.startsWith('true');
    const colour = key.match(/^theme\.custom\.(\w+)$/)?.[1];
    const hex = text(value);
    if (colour && (COLOUR_KEYS as readonly string[]).includes(colour) && hex && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex))
      custom[colour as keyof Colours] = hex;
  }
  // Herdr's own normalisation, and its fallback for a name it doesn't know:
  // https://github.com/herdrdev/herdr/blob/v0.9.5/src/config/theme.rs#L25-L48
  const canonical = name.toLowerCase().replace(/[ _]/g, '-');
  const known = ALIASES[canonical] ?? canonical;
  if (autoSwitch || known === 'terminal') return null;
  return { ...(THEMES[known] ?? THEMES.catppuccin), ...custom };
}

export const configured = (toml: string) => toml.split('\n').some((line) => line.startsWith(MARK));

// Swaps the rows inside marshal's block where it stands, leaving everything else as it was.
export function replaceRows(toml: string, rows: string) {
  const lines = toml.split('\n');
  const start = lines.findIndex((l) => l.startsWith(MARK));
  const end = lines.findIndex((l, i) => i > start && l === END);
  if (start < 0 || end < 0) return toml;
  return [...lines.slice(0, start + 1), rows, ...lines.slice(end)].join('\n');
}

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
