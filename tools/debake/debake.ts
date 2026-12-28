// De-bake an ha-home-studio house: every object in its imported models (`type: import`) becomes a proper
// entry of a home-studio house file, by a reviewed mapping file. Generic: any house with imports.
//
//   bun tools/debake/debake.ts <house.yaml> --out <dir> [--map <debake-map.yaml>] [--scripts <dir>]
//
// Writes <dir>/house.yaml (format 1, the original's comments kept), <dir>/models/<slug>.glb (the
// objects that keep a model of their own, at the origin) and <dir>/inventory.md (every object: where
// it was, what made it, what it became). Without --map every object becomes its own model.
// --scripts: a folder with the scripts named in the objects' `src` extras ("build_x.py:123"); the
// inventory then quotes the line.

import { parse } from 'yaml';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { debake, type DebakeMap, type Row } from '../../src/migrate/debake.ts';
import { normalize } from '../../src/core/normalize.ts';

const args = Bun.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const house = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const out = opt('--out');
if (!house || !out) {
  console.error('usage: bun tools/debake/debake.ts <house.yaml> --out <dir> [--map <debake-map.yaml>] [--scripts <dir>]');
  process.exit(2);
}
const base = dirname(resolve(house));
const map: DebakeMap = opt('--map') ? (parse(readFileSync(opt('--map')!, 'utf8')) as DebakeMap) : { objects: {} };
const scripts = opt('--scripts');

const res = await debake(readFileSync(house, 'utf8'), map, async (p) => new Uint8Array(readFileSync(join(base, p))));
mkdirSync(join(out, 'models'), { recursive: true });
for (const [p, bytes] of res.models) writeFileSync(join(out, p), bytes);
writeFileSync(join(out, 'house.yaml'), res.text);

// the new house must normalize
const problems: string[] = [];
try {
  const warnings: string[] = [];
  normalize(parse(res.text), { warnings });
  problems.push(...warnings.map((w) => 'warning: ' + w));
} catch (e) {
  problems.push('normalize: ' + (e as Error).message);
}

const lineOf = (src: string): string => {
  const m = /^([\w.]+\.py):(\d+)$/.exec(src);
  if (!scripts || !m || !existsSync(join(scripts, m[1]))) return '';
  const line = readFileSync(join(scripts, m[1]), 'utf8').split('\n')[Number(m[2]) - 1] ?? '';
  return line.trim();
};
const f = (v: number) => v.toFixed(2);
const box = (r: Row) => (r.box ? `${f(r.box.min[0])}, ${f(r.box.min[1])}, ${f(r.box.min[2])} – ${f(r.box.max[0])}, ${f(r.box.max[1])}, ${f(r.box.max[2])}` : '—');
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const counts = new Map<string, number>();
for (const r of res.rows) counts.set(r.decision, (counts.get(r.decision) ?? 0) + 1);

const md: string[] = [];
md.push(`# Inventory of the imported models`, '');
md.push(`From \`${house}\`, made by \`tools/debake/debake.ts\` (home-studio). Every object of every \`type: import\` model, with the entry's \`place:\` moves and turns and its \`drop:\` list applied as ha-home-studio's builder applies them. Box: house coordinates (x east, y north, z up, metres; z absolute, the ground floor at 0). "Made by": the \`src\` the converter recorded (script and line) and the line itself.`, '');
md.push(`${res.rows.length} objects: ${[...counts.entries()].map(([k, v]) => `${v} ${k}`).join(', ')}. Every object has a row below; nothing was added that the models did not have.`, '');
if (problems.length) md.push('Check of the new house file:', '', ...problems.map((p) => `- ${p}`), '');
else md.push('The new house file normalizes without errors.', '');
if (res.notes.length) md.push('Conversion notes:', '', ...res.notes.map((n) => `- ${n}`), '');
let file = '';
for (const r of res.rows) {
  if (r.file !== file) {
    file = r.file;
    md.push('', `## ${file} (${r.floor})`, '', '| object | uid | box (min – max) | materials | tris | made by | decision | new entry | note |', '|---|---|---|---|---|---|---|---|---|');
  }
  const line = lineOf(r.src);
  md.push(`| ${esc(r.name)} | \`${r.uid}\` | ${box(r)} | ${esc(r.materials.join(', '))} | ${r.triangles} | ${esc(r.src)}${line ? `: \`${esc(line).slice(0, 140)}\`` : ''} | ${r.decision} | ${esc(r.result)} | ${esc(r.note ?? '')} |`);
}
writeFileSync(join(out, 'inventory.md'), md.join('\n') + '\n');
console.log(`${res.rows.length} objects; ${res.models.size} models; ${problems.length ? problems.join('\n') : 'normalizes'}`);
