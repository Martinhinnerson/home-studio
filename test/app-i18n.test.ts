// The editor's languages (#405): every literal key the app hands to t(), tn() or msg(), and every text of
// index.html, has Swedish with the same {placeholders}; and sv.ts carries nothing unused.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { words } from '../src/app/lang/sv.ts';
import { t, tn } from '../src/app/i18n.ts';

const APP = join(import.meta.dir, '../src/app');
/** A single- or double-quoted string literal. */
const STR = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`;
const unquote = (s: string) => s.slice(1, -1).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));

function keys(): Map<string, string> {
  const out = new Map<string, string>();
  const add = (key: string, where: string) => { if (!out.has(key)) out.set(key, where); };
  // src/ha/panel-page.ts and panel-channel.ts (Studio inside Home Assistant, #409, #658) are part of the editor's text too
  const files = [...readdirSync(APP).filter((f) => f.endsWith('.ts') && f !== 'i18n.ts').map((f) => join(APP, f)), join(APP, '../ha/panel-page.ts'), join(APP, '../ha/panel-channel.ts'), join(APP, '../ha/panel-files.ts'),
    join(APP, '../export/handbook.ts'), join(APP, '../export/handbook-files.ts')];   // the handbook's own words (say)
  for (const path of files) {
    const file = path.slice(path.lastIndexOf('/') + 1);
    const src = readFileSync(path, 'utf8');
    // t('…'), msg('…'), say('…') and both forms of tn(n, '…', '…'); a literal picked by a condition is marked with msg()
    const call = /export[\\/]handbook/.test(path) ? 't|msg|say' : 't|msg';   // another file's say() is its own
    for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.$])(?:${call})\(\s*(${STR})`, 'g'))) add(unquote(m[1]!), file);
    for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.$])tn\((?:[^'"()]|\([^()]*\))*?,\s*(${STR}),\s*(${STR})`, 'g'))) { add(unquote(m[1]!), file); add(unquote(m[2]!), file); }
  }
  const html = readFileSync(join(APP, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->|<title>[\s\S]*?<\/title>/g, '');
  const text = (s: string) => s.replace(/&amp;/g, '&').trim();
  for (const m of html.matchAll(/>([^<]+)</g)) if (words[text(m[1]!)]) add(text(m[1]!), 'index.html');
  for (const m of html.matchAll(/\s(?:title|aria-label|placeholder)="([^"]*)"/g)) add(text(m[1]!), 'index.html');
  return out;
}

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort().join(',');

test('every text the editor shows has Swedish', () => {
  const missing = [...keys()].filter(([k]) => !words[k]).map(([k, file]) => `add to src/app/lang/sv.ts (used in ${file}): ${JSON.stringify(k)}`);
  expect(missing).toEqual([]);
});

test('index.html has no words left in English', () => {
  const html = readFileSync(join(APP, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->|<(title|kbd|head)[\s>][\s\S]*?<\/\1>/g, '');
  /** Text that reads the same, or is a name or a key. */
  const SAME = /^(hs|home-studio|Home Assistant…|English|Svenska|3D|V|L|O|G|U|I|B|K|P|T|•••|\d+( (cm|m))?|[×✓])$/;
  const left = [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]!.replace(/&amp;/g, '&').trim()).filter((s) => /[A-Za-z]/.test(s) && !SAME.test(s) && !words[s]);
  expect(left.map((s) => `add to src/app/lang/sv.ts (used in index.html): ${JSON.stringify(s)}`)).toEqual([]);
});

test('placeholders match and nothing in sv.ts is unused', () => {
  const used = keys();
  expect(Object.entries(words).filter(([k, v]) => holes(k) !== holes(v)).map(([k, v]) => `${JSON.stringify(k)} and ${JSON.stringify(v)} differ in {placeholders}`)).toEqual([]);
  expect(Object.keys(words).filter((k) => !used.has(k)).map((k) => `unused in src/app: ${JSON.stringify(k)}`)).toEqual([]);
});

test('English is the key: no dictionary, placeholders filled, the context never shown', () => {
  expect(t('Paint|colour')).toBe('Paint');
  expect(t('{a} of {b}', { a: 1, b: 2 })).toBe('1 of 2');
  expect(tn(1, '{n} wall', '{n} walls')).toBe('1 wall');
  expect(tn(2, '{n} wall', '{n} walls')).toBe('2 walls');
});

// #711: "Faller 1 m towards south" in the Ground section, and a row labelled "add": words handed to h() as they are
test('no element is given a bare English word as its text', () => {
  const bare: string[] = [];
  for (const f of readdirSync(APP).filter((f) => f.endsWith('.ts'))) {
    readFileSync(join(APP, f), 'utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/\bh\('([a-z0-9]+)', \{[^}]*\}, '([A-Za-z][a-z]{2,}[^']*)'\)/g)) if (!/^(code|kbd|pre)$/.test(m[1]!)) bare.push(`${f}:${i + 1}: ${m[2]}`);
    });
  }
  expect(bare).toEqual([]);
});
