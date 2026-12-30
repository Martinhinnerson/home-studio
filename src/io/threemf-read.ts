// 3MF (#990): a zip with an XML model. Written from the specifications of the 3MF Consortium:
//   core        https://github.com/3MFConsortium/spec_core/blob/master/3MF%20Core%20Specification.md
//   materials   https://github.com/3MFConsortium/spec_materials/blob/master/3MF%20Materials%20Extension.md
//   production  https://github.com/3MFConsortium/spec_production/blob/master/3MF%20Production%20Extension.md
// Read: the root model by the package's StartPart relationship, its unit, the build items and components with their
// transforms, meshes, and colours: base materials, colour groups, composites and layers (multiproperties). As the core says
// of a reader without gradients, a triangle has the colour of its first corner. A texture is not drawn: its triangles are plain.
// The production extension's parts in other model files (p:path, usual in files from slicers) are read; only the root's build counts.
// Not read: a slicer's own painting and filament colours, which it keeps in files of its own, beam lattices, slices and other extensions.
// The file is untrusted: limits on the zip, the XML, triangles, parts and depth; no document type or entity; nothing outside the zip is followed.
import { ArchiveError, unpackOne, type ArchiveLimits } from './archive.ts';
import { MAX_TRIANGLES, PLAIN, PrintModelError, type Soup } from './print-model.ts';
import { readXml, XmlError, xmlText, type XmlNode } from './xml-read.ts';

const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02', MATERIAL = 'http://schemas.microsoft.com/3dmanufacturing/material/2015/02', PRODUCTION = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const ROOT_TYPE = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
/** Only says more about what is there, so a file that requires it is still drawn right. */
const HARMLESS = new Set(['http://schemas.microsoft.com/3dmanufacturing/trianglesets/2021/07']);
const METRES: Record<string, number> = { micron: 1e-6, millimeter: 0.001, centimeter: 0.01, inch: 0.0254, foot: 0.3048, meter: 1 };

/** Bytes of all its model files together, unpacked. */
export const MAX_XML = 160 << 20;
const MAX_FILES = 500, MAX_DEPTH = 32, MAX_PIECES = 100_000, MAX_KEPT = 200_000, MAX_LIST = 3 * MAX_TRIANGLES;
// the other files in it (pictures, a slicer's print code) are never unpacked, so their sizes matter less
const ZIP: ArchiveLimits = { maxEntries: 5000, maxFileBytes: 2 ** 31, maxTotalBytes: 2 ** 32, maxRatio: 1100 };

type M = readonly number[];      // m00 m01 m02 m10 ... m32: a row vector times the matrix, as the core has it
interface Mesh { pos: number[]; tri: number[] }      // tri: v1 v2 v3 and a property (index into `props`, -1 none) and p1
interface Part { file: string; objects: Map<string, Obj>; props: Map<string, Props>; propNames: string[]; metres: number; items: Ref[]; pictures: number }
interface Obj { shown: boolean; pid?: string; pindex: number; mesh?: Mesh; parts: Ref[] }
interface Ref { id: string; file?: string; m: M | null }
interface Props { colours: number[]; names?: string[]; texture?: true; layers?: string[] }

const damaged = (): never => { throw new PrintModelError('damaged'); };

export async function read3mf(bytes: Uint8Array): Promise<{ soup: Soup; metres: number; textures: number }> {
  try { return await read(bytes); } catch (e) {
    if (e instanceof XmlError) throw new PrintModelError('damaged');
    if (e instanceof ArchiveError) throw new PrintModelError(/limit|expands|ratio|too many/.test(e.message) ? 'unpacked' : 'damaged');
    throw e;
  }
}

async function read(bytes: Uint8Array): Promise<{ soup: Soup; metres: number; textures: number }> {
  let left = MAX_XML;
  const file = async (name: string, max: number): Promise<string | null> => {
    const got = await unpackOne(bytes, (names) => names.find((n) => n === name) ?? names.find((n) => n.toLowerCase() === name.toLowerCase()), ZIP, max);
    if (!got) return null;
    left -= got.length;
    return xmlText(got);
  };
  const rels = await file('_rels/.rels', 1 << 20);
  const start = rels === null ? undefined : readXml(rels, { noDoctype: true, maxNodes: 10_000 }).kids.find((r) => r.attrs.Type === ROOT_TYPE && r.attrs.TargetMode !== 'External');
  if (!start) throw new PrintModelError('zip');
  const parts = new Map<string, Part>();
  const load = async (path: string, root: boolean): Promise<Part> => {
    const name = inside(path), had = parts.get(name.toLowerCase());
    if (had) return had;
    if (parts.size >= MAX_FILES) throw new PrintModelError('unpacked');
    const xml = await file(name, left);
    if (xml === null) return damaged();
    const part = readPart(xml, name.toLowerCase(), root);
    parts.set(part.file, part);
    return part;
  };
  const root = await load(start.attrs.Target ?? '', true);
  for (const r of [...root.items, ...[...root.objects.values()].flatMap((o) => o.parts)]) if (r.file) r.file = (await load(r.file, false)).file;

  // how much there is to draw, before any of it is made: a few parts inside each other can stand for billions
  const known = new Map<Obj, { triangles: number; pieces: number }>();
  const find = (from: Part, r: Ref): [Part, Obj] => {
    const part = r.file ? parts.get(r.file)! : from, o = part.objects.get(r.id);
    return o ? [part, o] : damaged();
  };
  const size = (part: Part, o: Obj, depth: number): { triangles: number; pieces: number } => {
    const had = known.get(o);
    if (had) return had;
    if (depth > MAX_DEPTH) throw new PrintModelError('nested');      // a loop ends here too
    const sum = { triangles: o.shown ? (o.mesh?.tri.length ?? 0) / 5 : 0, pieces: 1 };
    for (const r of o.parts) { const s = size(...find(part, r), depth + 1); sum.triangles += s.triangles; sum.pieces += s.pieces; }
    known.set(o, sum);
    return sum;
  };
  let triangles = 0, pieces = 0;
  for (const r of root.items) { const s = size(...find(root, r), 1); triangles += s.triangles; pieces += s.pieces; }
  if (triangles > MAX_TRIANGLES) throw new PrintModelError('triangles', { n: triangles });
  if (pieces > MAX_PIECES) throw new PrintModelError('nested');
  if (!triangles) throw new PrintModelError('empty');

  const pos: number[] = [], tri = new Uint32Array(triangles * 3), colour = new Uint32Array(triangles), names = new Map<number, string>();
  let n = 0, pictures = false;
  const draw = (part: Part, o: Obj, m: M | null, metres: number): void => {
    // a part in another model file may have a unit of its own
    const f = part.metres / metres, own: M | null = f === 1 ? m : times([f, 0, 0, 0, f, 0, 0, 0, f, 0, 0, 0], m);
    if (o.mesh && o.shown) {
      const { pos: p, tri: t } = o.mesh, base = pos.length / 3, a = own ?? ONE;
      const flip = a[0]! * (a[4]! * a[8]! - a[5]! * a[7]!) - a[1]! * (a[3]! * a[8]! - a[5]! * a[6]!) + a[2]! * (a[3]! * a[7]! - a[4]! * a[6]!) < 0;
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
        for (let k = 0; k < 3; k++) pos.push(x * a[k]! + y * a[3 + k]! + z * a[6 + k]! + a[9 + k]!);
      }
      for (let i = 0; i < t.length; i += 5, n++) {
        tri[3 * n] = base + t[i]!; tri[3 * n + 1] = base + t[i + (flip ? 2 : 1)]!; tri[3 * n + 2] = base + t[i + (flip ? 1 : 2)]!;
        const given = t[i + 4]! >= 0, pid = given && t[i + 3]! >= 0 ? part.propNames[t[i + 3]!]! : o.pid, g = pid === undefined ? undefined : part.props.get(pid);
        const at = given ? t[i + 4]! : o.pindex, c = g?.colours[at] ?? PLAIN;
        if (g?.texture) pictures = true;
        colour[n] = c;
        const name = g?.names?.[at];
        if (name && !names.has(c)) names.set(c, name);
      }
    }
    for (const r of o.parts) { const [p2, o2] = find(part, r); draw(p2, o2, times(r.m, own), part.metres); }
  };
  for (const r of root.items) { const [p, o] = find(root, r); draw(p, o, r.m, root.metres); }
  return { soup: { pos, tri, colour, names }, metres: root.metres, textures: pictures ? Math.max(1, root.pictures) : 0 };
}

/** A part's name in the zip: always from its top, never outside it. */
function inside(path: string): string {
  let p = path;
  try { p = decodeURIComponent(path); } catch { /* as it stands */ }
  p = p.replace(/^\/+/, '');
  return !p || /^[a-z][a-z0-9+.-]*:/i.test(p) || p.split('/').some((s) => s === '..' || s === '.') ? damaged() : p;
}

const ONE: M = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
/** First `a`, then `b`. */
function times(a: M | null, b: M | null): M | null {
  if (!a || !b) return a ?? b;
  const o: number[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) o.push(a[3 * r]! * b[c]! + a[3 * r + 1]! * b[3 + c]! + a[3 * r + 2]! * b[6 + c]! + (r === 3 ? b[9 + c]! : 0));
  return o;
}

function matrix(s: string | undefined): M | null {
  if (s === undefined) return null;
  const m = s.trim().split(/\s+/).map(Number);
  return m.length === 12 && m.every(Number.isFinite) ? m : damaged();
}
const whole = (s: string | undefined): number => { const n = s === undefined ? -1 : Number(s); return Number.isInteger(n) && n >= -1 && n < 2 ** 31 ? n : damaged(); };
const real = (s: string | undefined): number => { const n = s?.trim() ? Number(s) : NaN; return Number.isFinite(n) ? n : damaged(); };
/** "#RRGGBB" or "#RRGGBBAA" as 0xRRGGBBAA. */
function rgba(s: string | undefined): number {
  const m = /^\s*#([0-9a-f]{6})([0-9a-f]{2})?\s*$/i.exec(s ?? '');
  return m ? parseInt(m[1]! + (m[2] ?? 'ff'), 16) : PLAIN;
}
const solid = (c: number): number => (c | 255) >>> 0;

function readPart(xml: string, file: string, isRoot: boolean): Part {
  // what each prefix stands for; an element may name its own
  let spaces: Record<string, string> = Object.create(null) as Record<string, string>;
  const local = (n: XmlNode): string => {
    const at = n.tag.indexOf(':');
    if (at < 0) { const own = n.attrs.xmlns ?? spaces['']; return own === undefined || own === CORE || own === MATERIAL ? n.tag : ''; }
    const p = n.tag.slice(0, at), space = n.attrs[`xmlns:${p}`] ?? spaces[p];
    return space === CORE || space === MATERIAL ? n.tag.slice(at + 1) : '';
  };
  const meshes = new Map<XmlNode, Mesh>(), lists = new Map<XmlNode, string[]>(), above = new Map<XmlNode, XmlNode>(), propNames: string[] = [], propAt = new Map<string, number>();
  let last: XmlNode | undefined, list: string[] = [], mesh: Mesh = { pos: [], tri: [] }, listed = 0, kept = 0, seen = false;
  const listFor = (parent: XmlNode): string[] => {
    if (parent !== last) { last = parent; list = lists.get(parent) ?? []; lists.set(parent, list); }
    if (++listed > MAX_LIST) throw new PrintModelError('unpacked');
    return list;
  };
  const meshFor = (parent: XmlNode): Mesh => {
    if (parent !== last) {
      last = parent;
      const owner = above.get(parent) ?? damaged();
      mesh = meshes.get(owner) ?? { pos: [], tri: [] };
      meshes.set(owner, mesh);
    }
    return mesh;
  };
  let triangles = 0, corners = 0;
  const root = readXml(xml, {
    noDoctype: true, maxDepth: 64, maxNodes: 8_000_000, maxAttrs: 30_000_000,
    take(n, parent) {
      if (!seen) {      // the root element is not told of, but the first one in it is
        seen = true;
        for (const [k, v] of Object.entries(parent!.attrs)) if (k === 'xmlns') spaces[''] = v; else if (k.startsWith('xmlns:')) spaces[k.slice(6)] = v;
        needs(parent!, spaces);
      }
      const a = n.attrs;
      switch (local(n)) {
        case 'vertex': {
          if (++corners > MAX_LIST) throw new PrintModelError('triangles', { n: Math.max(triangles, MAX_TRIANGLES + 1) });
          meshFor(parent!).pos.push(real(a.x), real(a.y), real(a.z));
          return true;
        }
        case 'triangle': {
          if (++triangles > MAX_TRIANGLES) throw new PrintModelError('triangles', { n: (xml.match(/<(?:[\w.-]+:)?triangle\s/g) ?? []).length });
          let pid = -1;
          if (a.pid !== undefined) { pid = propAt.get(a.pid) ?? -1; if (pid < 0) { propAt.set(a.pid, pid = propNames.length); propNames.push(a.pid); } }
          meshFor(parent!).tri.push(whole(a.v1), whole(a.v2), whole(a.v3), pid, whole(a.p1));
          return true;
        }
        case 'color': listFor(parent!).push(a.color ?? ''); return true;
        case 'tex2coord': listFor(parent!).push(''); return true;
        case 'composite': listFor(parent!).push(a.values ?? ''); return true;
        case 'multi': listFor(parent!).push(a.pindices ?? ''); return true;
      }
      if (++kept > MAX_KEPT) throw new PrintModelError('unpacked');
      above.set(n, parent!);
      return false;
    },
  });
  if (!seen) { for (const [k, v] of Object.entries(root.attrs)) if (k === 'xmlns') spaces[''] = v; else if (k.startsWith('xmlns:')) spaces[k.slice(6)] = v; needs(root, spaces); }
  if (local(root) !== 'model') throw new PrintModelError('zip');
  const metres = METRES[(root.attrs.unit ?? 'millimeter').trim()] ?? damaged();
  const kids = (n: XmlNode | undefined, name: string) => (n?.kids ?? []).filter((k) => local(k) === name);

  const props = new Map<string, Props>(), objects = new Map<string, Obj>();
  let pictures = 0;
  const pathOf = (n: XmlNode): string | undefined => {
    const key = Object.keys(n.attrs).find((k) => k.endsWith(':path') && (n.attrs[`xmlns:${k.slice(0, -5)}`] ?? spaces[k.slice(0, -5)]) === PRODUCTION);
    return key && (isRoot ? n.attrs[key] : damaged());      // only the root may name other files
  };
  const ref = (n: XmlNode): Ref => { const file = pathOf(n); return { id: n.attrs.objectid ?? damaged(), m: matrix(n.attrs.transform), ...(file ? { file } : {}) }; };
  for (const n of kids(root, 'resources').flatMap((r) => r.kids)) {
    const kind = local(n), id = n.attrs.id, given = lists.get(n) ?? [];
    if (kind === 'texture2d') pictures++;
    if (kind === '' || id === undefined) continue;
    if (kind === 'basematerials') { const b = kids(n, 'base'); props.set(id, { colours: b.map((x) => rgba(x.attrs.displaycolor)), names: b.map((x) => x.attrs.name ?? '') }); }
    // colours are solid but as a layer over another, says the materials extension
    else if (kind === 'colorgroup') props.set(id, { colours: given.map((c) => solid(rgba(c))), layers: given });
    else if (kind === 'texture2dgroup') props.set(id, { colours: given.map(() => PLAIN), texture: true });
    else if (kind === 'compositematerials') {
      const of = props.get(n.attrs.matid ?? '')?.colours ?? [], which = (n.attrs.matindices ?? '').trim().split(/\s+/).map(Number);
      props.set(id, { colours: given.map((v) => mixed(which.map((i) => of[i] ?? PLAIN), v.trim().split(/\s+/).map(Number))) });
    } else if (kind === 'multiproperties') {
      const layers = (n.attrs.pids ?? '').trim().split(/\s+/).slice(0, 16).map((p) => props.get(p)), ways = (n.attrs.blendmethods ?? '').trim().split(/\s+/);
      props.set(id, { ...(layers.some((l) => l?.texture) ? { texture: true } : {}), colours: given.map((v) => layered(layers, ways, v.trim().split(/\s+/).map(Number))) });
    } else if (kind === 'object') {
      const m = kids(n, 'mesh')[0], mine = m && meshes.get(m), type = n.attrs.type ?? 'model';
      if (mine) for (let i = 0, most = mine.pos.length / 3; i < mine.tri.length; i += 5) for (let k = 0; k < 3; k++) if (!(mine.tri[i + k]! >= 0 && mine.tri[i + k]! < most)) damaged();
      // supports are for the printer, and "other" is not to be shown; an object of components has no type of its own
      objects.set(id, { shown: type === 'model' || type === 'surface', pid: n.attrs.pid, pindex: whole(n.attrs.pindex), ...(mine ? { mesh: mine } : {}), parts: kids(n, 'components').flatMap((c) => kids(c, 'component')).map(ref) });
    }
  }
  return { file, objects, props, propNames, metres, pictures, items: isRoot ? kids(root, 'build').flatMap((b) => kids(b, 'item')).map(ref) : [] };
}

/** An extension the file cannot be shown right without. */
function needs(root: XmlNode, spaces: Record<string, string>): void {
  for (const p of (root.attrs.requiredextensions ?? '').trim().split(/\s+/).filter(Boolean)) {
    const space = spaces[p];
    if (space === CORE || space === MATERIAL || space === PRODUCTION || HARMLESS.has(space ?? '')) continue;
    // ".../3dmanufacturing/beamlattice/2017/02" -> beamlattice
    throw new PrintModelError('needs', { what: (/3dmanufacturing\/([\w-]{1,30})\//.exec(space ?? '')?.[1] ?? p).slice(0, 30) });
  }
}

const channels = (c: number): number[] => [c >>> 24, c >>> 16 & 255, c >>> 8 & 255].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const packed = (l: number[]): number => l.reduce((n, v) => n * 256 + Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))), 0) * 256 + 255;

/** Shares of several materials, in linear colour. */
function mixed(colours: number[], shares: number[]): number {
  const w = colours.map((_, i) => (shares[i]! > 0 && Number.isFinite(shares[i]!) ? shares[i]! : 0)), sum = w.reduce((a, b) => a + b, 0);
  if (!colours.length) return PLAIN;
  const l = [0, 0, 0];
  colours.forEach((c, i) => channels(c).forEach((v, k) => { l[k]! += v * (sum ? w[i]! / sum : 1 / colours.length); }));
  return packed(l);
}

/** Colours laid over each other, in linear colour; a picture among them is passed over. */
function layered(layers: (Props | undefined)[], ways: string[], at: number[]): number {
  let l: number[] | null = null;
  layers.forEach((g, i) => {
    if (!g || g.texture) return;
    const k = Number.isInteger(at[i]) ? at[i]! : 0, c = g.layers ? rgba(g.layers[k]) : g.colours[k] ?? PLAIN, own = channels(c), a = (c & 255) / 255;
    l = !l ? own : ways[i - 1] === 'multiply' ? l.map((v, j) => v * own[j]!) : l.map((v, j) => own[j]! * a + v * (1 - a));
  });
  return l ? packed(l) : PLAIN;
}
