// The names of the pieces made with parts.ts, written where the editor looks them up (#937): src/app/model-names.ts and
// src/app/lang/sv.ts get a line for each that lacks one. `bun tools/library/names.ts`, after `bun run library:build`.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import index from '../../library/models/index.json';

const root = join(import.meta.dir, '../..'), q = (s: string) => `'${s.replace(/'/g, "\\'")}'`;
const names = join(root, 'src/app/model-names.ts'), sv = join(root, 'src/app/lang/sv.ts');
let a = readFileSync(names, 'utf8'), b = readFileSync(sv, 'utf8'), added = 0;
const more: string[] = [];
for (const m of index.models as { id: string; name: string; words?: string }[]) {
  if (!m.words) continue;
  const { meta } = await import(join(root, 'library/models', m.id, 'model.ts'));
  if (!a.includes(`'lib:${m.id}':`)) { const at = a.indexOf('\n};', a.indexOf('MODEL_NAMES')); a = `${a.slice(0, at)}\n  'lib:${m.id}': msg(${q(m.name)}),${a.slice(at)}`; added++; }
  if (!b.includes(`\n  ${q(m.name)}:`)) more.push(`  ${q(m.name)}: ${q(meta.sv)},`);
}
if (more.length) { const at = b.lastIndexOf('};'); b = `${b.slice(0, at)}${more.join('\n')}\n${b.slice(at)}`; }
writeFileSync(names, a); writeFileSync(sv, b);
console.log(`${added} names, ${more.length} Swedish`);
