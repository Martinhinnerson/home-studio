// home-studio assets <house> [--json]   and   relink <house> --from X --to Y [--dry-run]   (N4, #307)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { applyRelink, inventory, planRelink, type LibraryEntry } from '../io/asset-inventory.ts';
import { crc32 } from '../io/archive.ts';
import { isPrivateName } from '../io/project-deps.ts';
import { libraryModels } from './library.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const HELP = `usage:
  home-studio assets <house.yaml> [--json]
  home-studio relink <house.yaml> --from X --to Y [--dry-run]
assets lists every file the house refers to: where it is used, missing or unsafe, duplicates, size, triangles, texture memory,
licence and library replacements; library models used; project files nothing refers to.
relink changes the references that read X (end X with "/" for a folder) to Y, keeping YAML comments. It prints the preview;
without --dry-run it then writes, all or nothing. Files are never moved: relink points the house at files you put there.`;

export function walk(dir: string, rel = '', out: string[] = []): string[] {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!e.name.startsWith('.') && e.name !== 'node_modules') walk(dir, r, out); } else if (e.isFile()) out.push(r);
  }
  return out;
}

export function libraryEntries(): LibraryEntry[] {
  const root = join(dirname(new URL(import.meta.url).pathname), '../../library/models');
  return libraryModels().map((m) => {
    const f = join(root, m.id, 'model.glb');
    const b = existsSync(f) ? new Uint8Array(readFileSync(f)) : undefined;
    return { id: m.id, model: m.model, name: m.name, licence: m.licence, ...(b ? { crc: crc32(b), size: b.length } : {}) };
  });
}

const fmt = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} kB` : `${n} B`;

export async function runAssets(cmd: 'assets' | 'relink', argv: string[]): Promise<number> {
  const pos: string[] = []; let json = false, dry = false, from = '', to = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--dry-run') dry = true;
    else if (a === '--from') from = argv[++i] ?? '';
    else if (a === '--to') to = argv[++i] ?? '';
    else if (a === '--help') { console.log(HELP); return 0; }
    else if (a.startsWith('-')) { console.error(`${cmd}: unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1) { console.error(HELP); return 1; }
  const file = resolve(pos[0]), dir = dirname(file);
  try {
    const bytes = await readFile(file);
    const text = bytes.toString('utf8');
    const raw = parse(text) ?? {};
    if (cmd === 'assets') {
      const names = walk(dir).filter((p) => !isPrivateName(p));   // never private files (#398)
      const files = new Map<string, Uint8Array>();
      for (const p of names) if (/\.(glb|gltf|png|jpe?g|webp|svg|ktx2|hdr|exr|pdf|json|csv|bin)$/i.test(p)) files.set(p, new Uint8Array(readFileSync(join(dir, p))));
      const inv = inventory(raw, files, libraryEntries(), names);
      if (json) { console.log(JSON.stringify({ version: 1, ...inv })); return 0; }
      for (const a of inv.assets) {
        const bits = [a.status !== 'ok' ? a.status.toUpperCase() : fmt(a.bytes ?? 0), a.triangles !== undefined ? `${a.triangles} tris` : '', a.textureBytes ? `${fmt(a.textureBytes)} tex` : '', a.licence ?? ''].filter(Boolean);
        console.log(`${a.path}  ${bits.join(', ')}  (${a.usedAt.length} use${a.usedAt.length === 1 ? '' : 's'}: ${a.usedAt.slice(0, 3).join(', ')}${a.usedAt.length > 3 ? ', ...' : ''})`);
        if (a.duplicateOf) console.log(`  duplicate of ${a.duplicateOf.join(', ')}`);
        if (a.replacement) console.log(`  library ${a.replacement.why === 'identical' ? 'has this exact model' : 'has a model of the same name'}: ${a.replacement.model} (${a.replacement.licence})`);
      }
      for (const l of inv.library) console.log(`${l.model}  ${l.found ? `${l.name}, ${l.licence}` : 'NOT IN LIBRARY'}  (${l.usedAt.length} use${l.usedAt.length === 1 ? '' : 's'})`);
      for (const p of inv.unused) console.log(`unused: ${p}`);
      const t = inv.totals;
      console.log(`${t.files} files, ${t.missing} missing, ${t.unsafe} unsafe, ${fmt(t.bytes)}, ${t.triangles} triangles, ${fmt(t.textureBytes)} texture memory, ${fmt(t.duplicateBytes)} in duplicates`);
      return t.missing || t.unsafe ? 2 : 0;
    }
    const plan = planRelink(raw, from, to, (p) => existsSync(join(dir, p)));
    const result = plan.changes.length ? applyRelink(text, plan) : { text };
    if (result.error) { console.error(`relink: cancelled, nothing written (${result.error})`); return 2; }
    let written = false;
    if (!dry && plan.changes.length) {
      try { await commitHouse(file, bytes, result.text); written = true; }
      catch (e) { console.error(`relink: ${e instanceof CommitConflict ? 'the file changed meanwhile; nothing written' : (e as Error).message}`); return e instanceof CommitConflict ? 3 : 1; }
    }
    if (json) console.log(JSON.stringify({ version: 1, dryRun: !written, changes: plan.changes.map(({ at, from, to }) => ({ at, from, to })), warnings: plan.warnings }));
    else {
      for (const c of plan.changes) console.log(`${c.at}: ${c.from} -> ${c.to}`);
      for (const w of plan.warnings) console.log(`warning: ${w}`);
      console.log(`${plan.changes.length} reference${plan.changes.length === 1 ? '' : 's'} ${written ? 'relinked' : 'would change (not written)'}`);
    }
    return 0;
  } catch (e) {
    console.error(`${cmd}: ${e instanceof Error ? e.message : e}`);
    return 2;
  }
}
