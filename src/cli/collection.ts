// `home-studio collection <house.yaml> list | save | show | preview | confirm | authorize` (O7, #322): saved dynamic
// collections (`collections:` in the house file, core/collections.ts). Reads snapshot files only; never contacts HA.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { checkFilter, FilterError, runFilter, snapshotStates, describe } from '../core/spatial-filter.ts';
import { collectionOf, collectionsOf, filterFromText, findCollection, previewCollection, type Collection } from '../core/collections.ts';
import { findFailure } from './find.ts';
import { CliFailure } from './failure.ts';
import { commitHouse } from './commit.ts';

export const collectionHelp = `home-studio collection <house.yaml> list [--json]
home-studio collection <house.yaml> save <id> "<text>" [--name n] [--authorized] [--snapshot ha.json]... [--json]
home-studio collection <house.yaml> save <id> --filter '<json>' ...        (the structured filter, or @file.json)
home-studio collection <house.yaml> show <id> [--json]
home-studio collection <house.yaml> preview <id> [--snapshot ha.json]... [--json]
home-studio collection <house.yaml> confirm <id> [--snapshot ha.json]...   members := the current matches
home-studio collection <house.yaml> authorize <id> [--off]                 allow actions to target it (or stop)
  A collection is a saved filter (see find --help) plus \`members\`, the matches the owner confirmed. save writes
  both, in the house file. preview lists what was added and removed since, and why.
  Safety: an authorized collection never grows by itself. Its effective target is members ∩ current matches; new
  matches are "pending, confirm to include" until \`confirm\`. Decorative lights (string lights, \`decoration: true\`)
  are left out of light filters unless the filter says decorative: true.
Exit codes: 0 ok, 1 read or write failure, 2 invalid input, 3 the house changed meanwhile or another writer holds it (nothing written), 4 no such collection.`;

const FLAGS = ['snapshot', 'json', 'name', 'authorized', 'filter', 'off'];
const BOOL = ['json', 'authorized', 'off'];

function parse(args: string[]) {
  const pos: string[] = [], opts: Record<string, string> = Object.create(null), snapshots: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    if (!FLAGS.includes(k) || (k in opts && k !== 'snapshot')) throw new FilterError('unknown or duplicate flag ' + a);
    if (BOOL.includes(k)) { opts[k] = '1'; continue; }
    const v = args[++i];
    if (v === undefined || v.startsWith('--')) throw new FilterError('missing value for ' + a);
    if (k === 'snapshot') snapshots.push(v); else opts[k] = v;
  }
  return { pos, opts, snapshots };
}

const readJson = async (path: string, what: string) => {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { throw new CliFailure(1, { code: 'read_failed', message: `cannot read ${what} ${path}: ${(e as Error).message}`.slice(0, 400) }); }
};

const row = (c: Collection) => `${c.id}${c.name ? ` "${c.name}"` : ''}: ${describe(c.filter)}${c.authorized ? ' [authorized]' : ''}${c.members ? ` (${c.members.length} confirmed)` : ' (not confirmed)'}`;

function previewText(p: ReturnType<typeof previewCollection>): string {
  const out = [`${p.id}: ${p.means}${p.authorized ? ' [authorized]' : ''}`, `  saved ${p.members.length}, now ${p.current.length}, effective target ${p.effective.length}`];
  for (const a of p.added) out.push(`  + ${a.id}: ${a.why.join('; ')}${p.authorized ? ' (pending, confirm to include)' : ''}`);
  for (const r of p.removed) out.push(`  - ${r.id}: ${r.why.join('; ')}`);
  if (!p.added.length && !p.removed.length) out.push('  no change');
  out.push('  target: ' + (p.effective.join(', ') || 'none'));
  for (const n of p.notes) out.push('  note: ' + n);
  return out.join('\n');
}

export async function collection(args: string[]) {
  const { pos, opts, snapshots } = parse(args);
  const [file, sub, id, ...text] = pos;
  if (!file || !sub) throw new FilterError('expected: collection <house.yaml> list|save|show|preview|confirm|authorize. See collection --help');
  if (snapshots.length > 4) throw new FilterError('at most 4 snapshots');
  const bytes = await readFile(file).catch((e) => { throw new CliFailure(1, { code: 'read_failed', message: `cannot read ${file}: ${e.message}`.slice(0, 400) }); });
  const revision = createHash('sha256').update(bytes).digest('base64url');
  const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
  const doc = loaded.document, house = loaded.house, raw = doc.raw();
  const states = async () => { const s = []; for (const f of snapshots) s.push(await readJson(f, 'snapshot')); return s.length ? snapshotStates(s) : undefined; };
  const wrap = (result: unknown, t: string) => ({ envelope: { version: 1, revision, units: 'm', result }, text: t });
  const save = async () => { await commitHouse(file, bytes, doc.toString()); };
  const need = () => { if (!id) throw new FilterError(`collection ${sub} needs a collection id`); return id; };
  const write = async (c: Collection) => {
    const list = collectionsOf(raw), i = list.findIndex((x) => x.id === c.id);
    if (i >= 0) doc.set(['collections', i], c); else if (Array.isArray(raw.collections)) doc.insert(['collections'], list.length, c); else doc.set(['collections'], [c]);
    await save();
  };

  if (sub === 'list') { const l = collectionsOf(raw); return wrap({ collections: l }, l.length ? l.map(row).join('\n') : 'no collections'); }
  if (sub === 'show') { const c = findCollection(raw, need()); return wrap({ collection: c }, [row(c), ...(c.text ? [`  text: "${c.text}"`] : []), `  filter: ${JSON.stringify(c.filter)}`, `  members: ${c.members?.join(', ') ?? 'not confirmed'}`].join('\n')); }
  if (sub === 'preview') { const p = previewCollection(findCollection(raw, need()), house, raw, await states()); return wrap(p, previewText(p)); }
  if (sub === 'save') {
    need();
    if (!text.length === (opts.filter === undefined)) throw new FilterError('give a phrase or --filter, one of them');
    const phrase = text.join(' ');
    const filter = opts.filter !== undefined
      ? checkFilter(opts.filter.startsWith('@') ? await readJson(opts.filter.slice(1), 'filter') : (() => { try { return JSON.parse(opts.filter!); } catch { throw new FilterError('--filter is not JSON'); } })())
      : filterFromText(phrase, house, raw);
    const old = collectionsOf(raw).find((x) => x.id === id);
    const members = runFilter(filter, house, raw, await states()).rows.map((m) => m.id);
    const c: Collection = { id: id!, ...(opts.name ? { name: opts.name } : old?.name ? { name: old.name } : {}), filter, ...(opts.filter === undefined ? { text: phrase } : {}), members,
      ...(opts.authorized ? { authorized: true } : old?.authorized ? { authorized: true } : {}) };
    collectionOf(c, 'collection');
    await write(c);
    return wrap({ saved: c, replaced: !!old }, `${old ? 'replaced' : 'saved'} ${row(c)}\n  members: ${members.join(', ') || 'none'}`);
  }
  if (sub === 'confirm') {
    const c = findCollection(raw, need()), p = previewCollection(c, house, raw, await states());
    const members = p.current.map((m) => m.id);
    await write({ ...c, members });
    return wrap({ id: c.id, members, added: p.added, removed: p.removed }, `confirmed ${c.id}: ${members.length} members (+${p.added.length} -${p.removed.length})\n  members: ${members.join(', ') || 'none'}`);
  }
  if (sub === 'authorize') {
    const c = findCollection(raw, need()), on = !('off' in opts), next = { ...c };
    if (on) next.authorized = true; else delete next.authorized;
    await write(next);
    return wrap({ id: c.id, authorized: on }, `${c.id}: ${on ? 'authorized: actions target members ∩ current matches' : 'not authorized'}`);
  }
  throw new FilterError(`unknown collection command '${sub.slice(0, 30)}'. list, save, show, preview, confirm, authorize`);
}

export async function runCollection(args: string[]): Promise<number> {
  if (args.includes('--help') || !args.length) { console.log(collectionHelp); return args.length ? 0 : 2; }
  const wantJson = args.includes('--json');
  try {
    const r = await collection(args);
    console.log(wantJson ? JSON.stringify(r.envelope) : r.text);
    return 0;
  } catch (e) {
    const f = findFailure(e);
    if (wantJson) console.log(JSON.stringify(f.body)); else console.error(f.message);
    return f.status;
  }
}
