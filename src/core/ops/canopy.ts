// Canopies as commands (#122): canopy.add puts a roof on posts over open ground (a porch roof, a
// carport): a site.roofs entry made by roof.add (src/core/ops/roof.ts, so every roof key works and
// roof.set/roof.delete change it afterwards) with a `posts` key. canopy.set changes the posts.
import type { HouseDocument } from '../document.ts';
import { normalize } from '../normalize.ts';
import { OpError } from '../edit-ops.ts';
import { Materials } from '../../geom/materials.ts';
import { buildOutbuild } from '../../geom/outbuild.ts';
import { addRoof, ROOF_FIELDS, type RoofTarget } from './roof.ts';

export type CanopyCommand = { op: string; [k: string]: unknown };
type Aliases = Map<string, { kind: string } & Record<string, any>>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const POST_FIELDS = ['posts', 'post_size', 'post_material', 'post_base'];
const ROOF_KEYS = ROOF_FIELDS.filter((k) => k !== 'walls');

export const CANOPY_COMMANDS = [
  { op: 'canopy.add', fields: [...ROOF_KEYS, ...POST_FIELDS],
    summary: 'add a canopy: a roof on posts over open ground (a porch roof against the house, a carport). Every roof.add key (rect or points is needed; type gable by default, no gutters unless given, against: the side on the house wall, eave above the floor, pitch or ridge_height), and posts: true (under its free corners, at most 3 m apart; the default) or a list of [x, y]; post_size (0.12), post_material (white), post_base (their foot above the floor; default the garden\'s level). Roof name and alias as roof.add; roof.set and roof.delete change it afterwards',
    example: '{"op":"canopy.add","name":"Porch roof","floor":"ground","rect":[4.85,8.89,7.5,10.09],"ridge":"y","against":"s","eave":2.4,"ridge_height":3.0,"overhang":0.15,"post_base":0}' },
  { op: 'canopy.set', fields: ['roof', ...POST_FIELDS],
    summary: 'change a canopy\'s posts (the roof by name, "site.roofs[0]" or alias): posts true|[[x, y] ...]|false (none: an ordinary roof), post_size, post_material, post_base; null removes a key',
    example: '{"op":"canopy.set","roof":"Porch roof","post_size":0.15,"post_material":"#2b2b2b"}' },
];

function roofAt(doc: HouseDocument, v: unknown, aliases: Aliases): number {
  const list: any[] = Array.isArray(doc.raw().site?.roofs) ? doc.raw().site.roofs : [];
  if (typeof v !== 'string' || !v) return fail('roof is a roof\'s name, "site.roofs[0]" or an alias', 'roof');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'roof' || t.k !== undefined) fail(`${v} is not a roof alias from this batch`, 'roof');
    return t!.i as number;
  }
  const m = /^site\.roofs\[(\d+)\]$/.exec(v);
  const i = m ? Number(m[1]) : list.findIndex((r) => isObj(r) && r.name === v);
  if (!isObj(list[i])) fail(`there is no roof '${v}'${list.length ? `; the roofs are ${list.map((r) => r?.name).join(', ')}` : ''}`, 'roof');
  return i;
}

/** The posts value to write, from the command's post keys over the one there. */
function postsValue(c: CanopyCommand, old: unknown, len: Len): unknown {
  if (c.posts === false) return null;
  let o: Record<string, unknown> = old === true || old === undefined || old === null ? {} : Array.isArray(old) ? { at: old } : isObj(old) ? { ...old } : {};
  if (c.posts !== undefined && c.posts !== null) {
    if (c.posts === true) delete o.at;
    else if (Array.isArray(c.posts)) {
      if (!c.posts.length) fail('posts is true, false or a list of [x, y]', 'posts');
      o.at = c.posts.map((p) => {
        if (!Array.isArray(p) || p.length !== 2) fail('posts is a list of [x, y] in metres', 'posts');
        return [r3(len((p as unknown[])[0], 'posts', true)), r3(len((p as unknown[])[1], 'posts', true))];
      });
    } else fail('posts is true, false or a list of [x, y]', 'posts');
  } else if (c.posts === null) o = {};
  const put = (k: string, key: string, f: (v: unknown) => unknown) => { if (c[k] === null) delete o[key]; else if (c[k] !== undefined) o[key] = f(c[k]); };
  put('post_size', 'size', (v) => { const s = r3(len(v, 'post_size')); if (s < 0.04 || s > 1) fail('post_size is 0.04 to 1 m', 'post_size'); return s; });
  put('post_material', 'material', (v) => { if (typeof v !== 'string' || !v) fail('post_material is a material id or "#rrggbb"', 'post_material'); return v; });
  put('post_base', 'base', (v) => r3(len(v, 'post_base', true)));
  // the plain forms when nothing else is given: true, or the list of points
  const keys = Object.keys(o);
  if (!keys.length) return true;
  if (keys.length === 1 && keys[0] === 'at') return o.at;
  return o;
}

function check(doc: HouseDocument, field: string): void {
  try {
    const house = normalize(doc.raw());
    buildOutbuild(house, new Materials(house.materials));
  } catch (e) { fail((e as Error).message, field); }
}

function writePosts(doc: HouseDocument, i: number, v: unknown): void {
  const cur = doc.raw().site.roofs[i];
  if (v === null) { if (cur.posts !== undefined) doc.remove(['site', 'roofs', i, 'posts']); return; }
  if (cur.posts !== undefined) doc.remove(['site', 'roofs', i, 'posts']);
  doc.set(['site', 'roofs', i, 'posts'], v);
}

function report(doc: HouseDocument, i: number, change: Record<string, unknown>): Record<string, unknown> {
  const roof = normalize(doc.raw()).site.roofs[i];
  return { ...change, posts: roof.posts ? { at: roof.posts.at, size: roof.posts.size, base: roof.posts.base } : null };
}

export function canopyCommand(doc: HouseDocument, c: CanopyCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: RoofTarget } {
  if (c.op === 'canopy.add') {
    if (c.rect === undefined && c.points === undefined) fail('a canopy stands over open ground: give its rect (or a rectangular outline of points)', 'rect');
    const roofPart: CanopyCommand = { op: 'roof.add' };
    for (const k of ROOF_KEYS) if (c[k] !== undefined) roofPart[k] = c[k];
    if (c.gutters === undefined) roofPart.gutters = false;   // no downpipes down from a canopy by default
    const r = addRoof(doc, roofPart, aliases);
    const i = r.target.i;
    writePosts(doc, i, postsValue({ ...c, posts: c.posts ?? true }, undefined, len));
    check(doc, 'posts');
    return { change: report(doc, i, r.change), target: r.target };
  }
  if (c.op === 'canopy.set') {
    const i = roofAt(doc, c.roof, aliases);
    if (!POST_FIELDS.some((k) => c[k] !== undefined)) fail(`give a field to set: ${POST_FIELDS.join(', ')}`, 'roof');
    const cur = doc.raw().site.roofs[i];
    writePosts(doc, i, postsValue(c, cur.posts, len));
    check(doc, POST_FIELDS.find((k) => c[k] !== undefined)!);
    return { change: report(doc, i, { id: cur.name, src: `site.roofs[${i}]` }), target: { kind: 'roof', i } };
  }
  return fail(`unknown op ${c.op}`, 'op');
}
