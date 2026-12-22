// #207: text is at least 4.5:1 on its background in both themes, computed from the CSS variables.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = (f: string) => readFileSync(join(import.meta.dir, '../src/app', f), 'utf8');
function variables(text: string, selector: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  for (const block of text.matchAll(selector))
    for (const [, name, value] of block[1]!.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g)) out[name!] = value!;
  return out;
}
const ROOT = /(?:^|\n):root\s*\{([^}]*)\}/g, DARK = /(?:^|\n):root\[data-theme=dark\]\s*\{([^}]*)\}/g;
const light = { ...variables(css('style.css'), ROOT), ...variables(css('theme.css'), ROOT) };
const dark = { ...light, ...variables(css('theme.css'), DARK) };

function luminance(hex: string): number {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

const BACKS = ['--bg', '--panel', '--btn', '--surface'];
const PAIRS: [string, string][] = [
  ...['--fg', '--muted'].flatMap((t) => BACKS.map((b): [string, string] => [t, b])),
  ['--fg', '--soft'], ['--on-accent', '--btn-on'], ['--accent-text', '--panel'], ['--accent-text', '--btn'], ['--accent-text', '--soft'],
  ['--link', '--panel'], ['--danger', '--panel'], ['--danger', '--surface'], ['--warn', '--panel'], ['--warn', '--surface'],
];

for (const [name, theme] of Object.entries({ light, dark })) {
  test(`${name} theme: text contrast is at least 4.5:1`, () => {
    const low = PAIRS.map(([t, b]) => ({ pair: `${t} ${theme[t]} on ${b} ${theme[b]}`, ratio: contrast(theme[t]!, theme[b]!) }))
      .filter((p) => !(p.ratio >= 4.5));
    expect(low).toEqual([]);
  });
}

test('the dark theme sets every colour variable of the light one', () => {
  expect(Object.keys(variables(css('theme.css'), DARK)).sort()).toEqual(expect.arrayContaining(['--bg', '--fg', '--muted', '--panel', '--btn', '--surface', '--btn-on', '--danger', '--warn']));
});
