// Numbered visual references in edit batches (#313): "#7" (or "#7@<image sha prefix>") in a target field
// means the object numbered 7 in a marked preview's legend. Also `home-studio marks`, the compact lookup.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { MarkError, resolveMark, type MarkLegend } from './marks.ts';

const REF = /^#(\d+)(?:@([A-Za-z0-9_-]+))?$/;
const MIN_PREFIX = 6, SHORT = 12;

/** The fields of an edit operation that name an existing object, and the mark kinds each can mean.
 *  An empty list: any kind (the operation itself refuses a wrong one). */
const FIELDS: Record<string, string[]> = {
  id: [], refs: [], fixed: [], wall: ['wall'], opening: ['door', 'window', 'open'], room: ['room'],
  sensor: ['motion', 'leak', 'power'], stair: ['stair'], feature: [], gate: ['gate'],
};

export interface Loaded { file: string; legend: MarkLegend }
export interface Resolved { ref: string; n: number; id: string; kind: string; name: string; floor: string; image: string }

const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('base64url');

/** Reads legends and keeps those of the image in hand. With `image`, only legends written for exactly those
 *  bytes remain. Without it, the image beside a default sidecar (a.marks.json: a.png) must still be the one. */
export async function loadLegends(files: string[], image?: string): Promise<Loaded[]> {
  const all = await Promise.all(files.map(async (file) => {
    const text = await readFile(file, 'utf8');
    let legend: MarkLegend;
    try { legend = JSON.parse(text); } catch { throw new MarkError('invalid', `${basename(file)} is not JSON: give the legend preview --marks wrote`); }
    if (!legend || legend.version !== 1 || typeof legend.image?.sha256 !== 'string' || typeof legend.image.file !== 'string' || !Array.isArray(legend.marks)) {
      throw new MarkError('invalid', `${basename(file)} is not a version 1 marks legend (write one with preview --marks)`);
    }
    return { file, legend };
  }));
  if (image !== undefined) {
    const hash = sha(await readFile(image));
    const hits = all.filter(l => l.legend.image.sha256 === hash);
    if (!hits.length) throw new MarkError('image', `no legend was written for ${basename(image)}: use the legend written with that image`);
    return hits;
  }
  for (const { file, legend } of all) {
    const name = basename(legend.image.file);
    if (basename(file) !== name.replace(/\.(png|svg)$/i, '') + '.marks.json') continue;
    const bytes = await readFile(join(dirname(resolve(file)), name)).catch(() => undefined);
    if (bytes && sha(bytes) !== legend.image.sha256) throw new MarkError('image', `${name} is not the image ${basename(file)} was written for. Render the marked view again`);
  }
  return all;
}

/** The one object a reference names among the legends, for the house at `revision`. */
export function resolveRef(token: string, legends: Loaded[], revision: string): Resolved {
  const m = REF.exec(token);
  if (!m) throw new MarkError('invalid', `not a mark reference: ${token.slice(0, 40)} (use #7 or #7@<image>)`);
  const n = Number(m[1]), prefix = m[2];
  if (!legends.length) throw new MarkError('invalid', `${token} needs the legend of the image it was read from (edit --legend FILE.marks.json)`);
  if (prefix !== undefined && prefix.length < MIN_PREFIX) throw new MarkError('invalid', `${token}: give at least ${MIN_PREFIX} characters of the image hash`);
  const chosen = prefix === undefined ? legends : legends.filter(l => l.legend.image.sha256.startsWith(prefix));
  if (!chosen.length) throw new MarkError('image', `${token}: no given legend belongs to image ${prefix}`);
  const images = [...new Set(chosen.map(l => l.legend.image.sha256.slice(0, SHORT)))];
  if (images.length > 1) throw new MarkError('ambiguous', `${token} is ambiguous between ${images.length} images: write #${n}@<image> with one of ${images.join(', ')}`);
  const hits = chosen.map(l => resolveMark(l.legend, n, revision));
  const [hit] = hits;
  if (hits.some(h => h.id !== hit.id || h.kind !== hit.kind || h.floor !== hit.floor)) {
    throw new MarkError('ambiguous', `${token} is ambiguous: two legends of one image disagree`);
  }
  return { ref: token, ...hit, image: images[0] };
}

// an index-based id ("ground.walls[2]") renumbers when an earlier operation adds or removes something
const RENUMBERS = /\.(add|delete|remove|split|copy)$|^group\./;

/** A copy of the batch with every mark reference replaced by its object's id. Anything else is untouched. */
export function resolveBatch(commands: unknown, legends: Loaded[], revision: string): { commands: unknown; resolved: Resolved[] } {
  const resolved: Resolved[] = [];
  if (!Array.isArray(commands)) return { commands, resolved };
  let renumbered = false;
  const out = commands.map((c: any) => {
    if (!c || typeof c !== 'object' || typeof c.op !== 'string') return c;
    const copy = { ...c };
    for (const [field, kinds] of Object.entries(FIELDS)) {
      // the id of something being added, or of a material, is a name, not a target
      if (field === 'id' && (/\.add$/.test(c.op) || /^(material|house)\./.test(c.op))) continue;
      const one = (v: unknown) => {
        if (typeof v !== 'string' || !REF.test(v)) return v;
        const r = resolveRef(v, legends, revision);
        if (kinds.length && !kinds.includes(r.kind)) throw new MarkError('unknown', `${v} is a ${r.kind} (${r.id}), but ${c.op} ${field} takes a ${field}`);
        if (renumbered && /\[\d+\]/.test(r.id)) throw new MarkError('ambiguous', `${v} is ${r.id}, which an earlier operation may have renumbered: put this operation first or in its own batch`);
        resolved.push(r);
        if (field === 'room' && copy.floor === undefined) copy.floor = r.floor;
        return r.id;
      };
      if (copy[field] !== undefined) copy[field] = Array.isArray(copy[field]) ? copy[field].map(one) : one(copy[field]);
    }
    renumbered ||= RENUMBERS.test(c.op);
    return copy;
  });
  return { commands: out, resolved };
}

const help = `home-studio marks <legend.marks.json...> [--house house.yaml] [--image FILE] [N...]
Compact lookup of the numbers in a marked preview (preview --marks): {"7":["id","kind","name"]}.
--house adds "stale" (the house changed since the image was drawn); --image keeps only the legend of exactly that file.
N... lists only those numbers. In edit batches write "#7" as the target and pass --legend (edit --help).
Exit 2 invalid, mismatched or unknown; 3 stale.`;

export async function runMarks(args: string[]): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { house: { type: 'string' }, image: { type: 'string' }, help: { type: 'boolean' } } });
    if (values.help) { console.log(help); return 0; }
    const numbers = positionals.filter(p => /^#?\d+$/.test(p)).map(p => Number(p.replace('#', '')));
    const files = positionals.filter(p => !/^#?\d+$/.test(p));
    if (!files.length) throw new MarkError('invalid', 'give the legend file(s). See marks --help');
    const legends = await loadLegends(files, values.image);
    const revision = values.house === undefined ? undefined : sha(await readFile(values.house));
    let stale = false;
    const out = legends.map(({ legend: l }) => {
      const missing = numbers.filter(n => !l.marks.some(m => m.n === n));
      if (missing.length) throw new MarkError('unknown', `no mark ${missing.join(', ')} in the legend of ${basename(l.image.file)}`);
      const old = revision !== undefined && revision !== l.revision;
      stale ||= old;
      return { image: l.image.sha256.slice(0, SHORT), view: l.view, floor: l.floor, revision: l.revision, ...(revision ? { stale: old } : {}),
        marks: Object.fromEntries(l.marks.filter(m => !numbers.length || numbers.includes(m.n)).map(m => [m.n, [m.id, m.kind, m.name]])) };
    });
    console.log(JSON.stringify({ version: 1, legends: out }));
    return stale ? 3 : 0;
  } catch (e) {
    const code = e instanceof MarkError ? 'mark_' + e.code : 'io_failed';
    console.log(JSON.stringify({ version: 1, error: { code, message: String((e as Error).message).slice(0, 320) } }));
    return e instanceof MarkError ? 2 : 1;
  }
}
