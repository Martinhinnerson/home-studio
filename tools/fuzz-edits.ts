// bun run fuzz:edits [--house name|file] [--seed N] [--seeds K] [--steps M] [--strict|--free] [--styles] [--build N] [--only op,op] [--trace] [--refusals]
// Random series of everyday edits with what must always hold checked after each (test/edit-fuzz.ts, #943). A failure prints
// its seed, step and command: the same flags give it again. Default: every example and the test houses, 4 seeds of 300 steps, free and strict.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fuzz, styleVariants, type FuzzResult } from '../test/edit-fuzz.ts';

const root = resolve(import.meta.dir, '..'), argv = process.argv.slice(2);
const val = (f: string) => { const i = argv.indexOf(f); return i < 0 ? undefined : argv[i + 1]; };
const examples = join(root, 'examples');
const known = [...readdirSync(examples).filter((d) => existsSync(join(examples, d, 'house.yaml'))).map((d) => [d, join(examples, d, 'house.yaml')] as const),
  ...['house', 'stacked-floors'].map((n) => [n, join(root, 'test/fixtures/editor', `${n}.yaml`)] as const)];
const houses = val('--house')
  ? [val('--house')!].map((h) => known.find(([n]) => n === h) ?? [h, statSync(h).isDirectory() ? join(h, 'house.yaml') : h] as const)
  : known;
const seed0 = Number(val('--seed') ?? 1), seeds = Number(val('--seeds') ?? (val('--seed') ? 1 : 4)), steps = Number(val('--steps') ?? 300);
const modes = argv.includes('--strict') ? [true] : argv.includes('--free') || val('--seed') ? [false] : [false, true];
let bad = 0;
const total: FuzzResult['byOp'] = {}, refusals: Record<string, number> = {};
// --styles: each house also as the same house written other ways (CRLF, JSON, block style, comments above ...)
const texts = houses.flatMap(([name, file]) => { const text = readFileSync(file, 'utf8'); return [[name, text] as const, ...(argv.includes('--styles') ? Object.entries(styleVariants(text)).map(([k, v]) => [`${name} (${k})`, v] as const) : [])]; });
for (const [name, text] of texts) for (const strict of modes) for (let seed = seed0; seed < seed0 + seeds; seed++) {
  const t0 = performance.now();
  const r = await fuzz({ text, seed, steps, strict, buildEvery: Number(val('--build') ?? 0), only: val('--only')?.split(','), trace: argv.includes('--trace') ? console.log : undefined });
  console.log(`${name} seed ${seed}${strict ? ' strict' : ''}: ${r.made} made, ${r.refused} refused, ${r.failures.length} failures, ${Math.round(performance.now() - t0)} ms`);
  for (const [op, s] of Object.entries(r.byOp)) { const t = (total[op] ??= { made: 0, refused: 0, ms: 0 }); t.made += s.made; t.refused += s.refused; t.ms += s.ms; }
  for (const [k, n] of Object.entries(r.refusals)) refusals[k] = (refusals[k] ?? 0) + n;
  for (const f of r.failures) { bad++; console.log(`  FAIL step ${f.step} ${f.op}: ${f.what}\n       ${JSON.stringify(f.command)}\n       again: bun run fuzz:edits --house ${name.replace(/ \(.*/, '')}${name.includes('(') ? ' --styles' : ''} --seed ${seed} --steps ${f.step + 1}${strict ? ' --strict' : ''}`); }
}
console.log('\nop                  made refused  ms/edit');
for (const [op, s] of Object.entries(total).sort()) console.log(`${op.padEnd(19)} ${String(s.made).padStart(4)} ${String(s.refused).padStart(7)} ${(s.ms / Math.max(1, s.made + s.refused)).toFixed(1).padStart(8)}`);
if (argv.includes('--refusals')) for (const [k, n] of Object.entries(refusals).sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`${String(n).padStart(5)}  ${k}`);
console.log(bad ? `\n${bad} failures` : '\nno failures');
process.exit(bad ? 1 : 0);
