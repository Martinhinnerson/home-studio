// De-baking: the objects of an ha-home-studio house's imported models (`type: import`) become proper
// entries of a home-studio house file, by a reviewed mapping (one decision per object, keyed by the
// object's uid). Generic: the mapping holds the house's own choices; this code knows no house.
//
// Decisions (`as:`):
//   model    its mesh into models/<slug>.glb in its own frame (its origin and turn, as in the old model), and an
//            item {type: box, model, at, size, rot, z} that puts it where it is today
//            that puts it where it is today (the default for every object the mapping doesn't name)
//   item     a built-in type: `entry:` {type, materials, ...} over the computed {id, name, at, size, rot, z}
//   roof     `roof:` {...} into site.roofs
//   stairs   `stairs:` {...} into the floor's stairs
//   walls    `walls:` [...] into the floor's walls
//   parts    a `type: parts` item of its boxes (each piece of the mesh must be a box)
//   lamp     `lamp:` {...} merged into the floor's lamps entry with the fitting's entity
//   covered  nothing: `by:` says what stands for it now (a wall's upper part, a roof's gables ...)
//   split    its pieces divided by `parts:` [{name, box, materials, ...decision}], the rest by `rest:`
// Common keys: `rot` (the orientation its size is measured in), `anchor: origin` (`at` is the node's
// origin, not its box's centre), `include: [uid ...]` (other objects joined to this one; they are
// covered by it), `to: outdoor` (site.outdoor, z from the garden's level), `note`.
// Strings "glb:<material name>" anywhere in a decision are the model's material, added to `materials:`.

import { Document, isMap, isScalar, isSeq, parseDocument, Pair, Scalar, YAMLMap, YAMLSeq } from 'yaml';
import { slug } from '../core/normalize.ts';
import { convertDocument } from './house3d.ts';
import { type Gltf, type Prim, type V3, bounds, materialSpec, parseGlb, round, writeObjectGlb } from './gltf.ts';
import { type ImportEntry, type InventoryObject, type Pose, atOrigin, importEntries, inventoryOf, poseOf } from './inventory.ts';
import { rawGrade } from '../core/within.ts';

export interface Decision {
  as?: string;
  entry?: Record<string, any>;
  rot?: number;
  anchor?: 'origin' | 'box';
  include?: string[];
  to?: 'outdoor' | 'floor';
  floor?: string;
  roof?: Record<string, any>;
  stairs?: Record<string, any> | Record<string, any>[];
  walls?: Record<string, any>[];
  lamp?: Record<string, any>;
  by?: string;
  note?: string;
  slug?: string;
  parts?: (Decision & { name: string; box?: number[]; materials?: string[] })[];
  rest?: Decision;
  [k: string]: unknown;
}

export interface DebakeMap {
  objects: Record<string, Decision>;
}

export interface Row {
  uid: string;
  name: string;
  file: string;
  floor: string;
  box: { min: V3; max: V3 } | null;     // house coordinates (absolute z)
  materials: string[];
  triangles: number;
  src: string;
  decision: string;
  result: string;                        // where it is in the new house file
  note?: string;
}

export interface DebakeResult {
  text: string;                          // the new house file
  models: Map<string, Uint8Array>;       // path relative to the house file -> .glb
  rows: Row[];
  notes: string[];
  objects: InventoryObject[];
}

const SKIP_EXTRAS = new Set(['src', 'role', 'shell', 'movable', 'ceiling', 'upper', 'stretch']);
// what an object is to the viewer, kept when it keeps its own model (stairs, a window, a part above the cut ...)
const VIEWER_EXTRAS = ['role', 'upper', 'shell', 'ceiling', 'stretch'];

/** Every imported object, with place/drop applied. */
export async function inventoryHouse(raw: any, readFile: (p: string) => Promise<Uint8Array>): Promise<{ objects: InventoryObject[]; gltf: Map<string, Gltf> }> {
  const objects: InventoryObject[] = [];
  const gltf = new Map<string, Gltf>();
  for (const imp of importEntries(raw)) {
    const bytes = await readFile(imp.model);
    if (!gltf.has(imp.model)) gltf.set(imp.model, parseGlb(bytes));
    objects.push(...inventoryOf(imp, bytes));
  }
  return { objects, gltf };
}

export async function debake(text: string, map: DebakeMap, readFile: (p: string) => Promise<Uint8Array>): Promise<DebakeResult> {
  const doc = parseDocument(text);
  const raw = doc.toJS();
  const { objects, gltf } = await inventoryHouse(raw, readFile);
  gatherPlaceComments(doc);
  const notes = convertDocument(doc);
  doc.commentBefore = [doc.commentBefore, ' De-baked by home-studio (tools/debake/debake.ts): the objects of the imported models are entries of their own;',
    ' the ones without a built-in type have a model each in models/.'].filter(Boolean).join('\n');
  const byUid = new Map(objects.map((o) => [o.uid, o]));
  const decisions = map.objects ?? {};
  for (const k of Object.keys(decisions)) if (!byUid.has(k)) throw new Error(`debake map: no object ${k} in the imported models`);

  const grade = rawGrade(raw);
  const floorZ = new Map<string, number>((raw.floors ?? []).map((f: any) => [String(f.id), Number(f.z ?? 0)]));
  const materials: Record<string, any> = { ...(raw.materials ?? {}) };
  const newMaterials: Record<string, any> = {};
  const models = new Map<string, Uint8Array>();
  const usedSlugs = new Set<string>();
  const rows = new Map<string, Row>();
  const includedBy = new Map<string, string>();
  for (const [uid, d] of Object.entries(decisions)) for (const inc of d.include ?? []) {
    if (!byUid.has(inc)) throw new Error(`debake map: ${uid} includes ${inc}, which is no object`);
    includedBy.set(inc, uid);
  }

  // per import entry: the items that stand in its place; per floor: walls, stairs; the site: roofs, outdoor
  const replace = new Map<ImportEntry, Record<string, any>[]>();
  const add = { walls: new Map<string, any[]>(), stairs: new Map<string, any[]>(), roofs: [] as any[], outdoor: [] as any[] };
  const lampMerges: { floor: string; entity: string; lamp: Record<string, any>; uid: string }[] = [];

  const matId = (o: InventoryObject, name: string): string => {
    const g = gltf.get(o.file)!;
    for (const [id, m] of Object.entries(materials)) if (m && typeof m === 'object' && m.name === name) return id;
    const m = (g.json.materials ?? []).find((x: any) => x.name === name);
    if (!m) throw new Error(`${o.uid}: no material "${name}" in ${o.file}`);
    let id = slug(name).replace(/-/g, '_') || 'material';
    while (materials[id] && materials[id].name !== name) id += '_';
    if (!materials[id]) { materials[id] = materialSpec(m); newMaterials[id] = materials[id]; }
    return id;
  };
  const resolve = (o: InventoryObject, v: any): any => {
    if (typeof v === 'string' && v.startsWith('glb:')) return matId(o, v.slice(4));
    if (Array.isArray(v)) return v.map((x) => resolve(o, x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(o, x)]));
    return v;
  };
  const row = (o: InventoryObject, decision: string, result: string, note?: string) => {
    const fz = floorZ.get(o.import.section) ?? 0;
    rows.set(o.uid, {
      uid: o.uid, name: o.name, file: o.file, floor: o.import.section,
      box: o.box ? { min: [o.box.min[0], o.box.min[1], o.box.min[2] + fz], max: [o.box.max[0], o.box.max[1], o.box.max[2] + fz] } : null,
      materials: o.materials, triangles: o.triangles, src: String(o.extras.src ?? ''), decision, result, ...(note ? { note } : {}),
    });
  };
  const bindings = (o: InventoryObject): Record<string, any> => {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(o.extras)) {
      if (SKIP_EXTRAS.has(k)) continue;
      out[k === 'entity_id' ? 'entity' : k] = v;
    }
    // a lamp's fitting: an entity without a kind is no device; its glow follows the lamp (the material says which)
    if (out.entity && !out.kind) { out.lamp = out.entity; delete out.entity; }
    return out;
  };
  const viewer = (o: InventoryObject): Record<string, any> => {
    const out: Record<string, any> = {};
    for (const k of VIEWER_EXTRAS) if (o.extras[k] !== undefined && o.extras[k] !== null) out[k] = o.extras[k];
    return out;
  };
  const pushItem = (o: InventoryObject, d: Decision, item: Record<string, any>) => {
    if (d.to === 'outdoor') {
      const z = round(Number(item.z ?? 0) + (floorZ.get(o.import.section) ?? 0) - grade, 3);
      if (Math.abs(z) < 0.005) delete item.z; else item.z = z;
      add.outdoor.push(item);
      return 'site.outdoor';
    }
    if (item.z !== undefined && Math.abs(item.z) < 0.0005) delete item.z;
    if (!replace.has(o.import)) replace.set(o.import, []);
    replace.get(o.import)!.push(item);
    return `${o.import.section}.furniture`;
  };
  const poseFor = (o: InventoryObject, prims: Prim[], d: Decision): Pose => {
    const p = poseOf(prims, d.rot ?? o.pose!.rot)!;
    if (d.anchor === 'origin') p.at = [round(o.origin[0], 3), round(o.origin[1], 3)];
    return p;
  };
  const slugFor = (o: InventoryObject, part?: string): string => {
    let s = d0(o.slug + (part ? '-' + slug(part) : ''));
    if (usedSlugs.has(s)) s = `${o.import.section}-${s}`;
    let k = 2;
    while (usedSlugs.has(s)) s = `${s}-${k++}`;
    usedSlugs.add(s);
    return s;
  };

  const apply = (o: InventoryObject, d: Decision, prims: Prim[], part?: string) => {
    const kind = d.as ?? 'model';
    const id = part ? `${o.uid}-${slug(part)}` : o.uid;
    const name = part ? `${o.name} ${part}` : o.name;
    const comment = commentsOf(o);
    switch (kind) {
      case 'model': {
        const s = d.slug ?? slugFor(o, part);
        const pose = poseFor(o, prims, { ...d, anchor: 'box' });
        // the file keeps the object's own frame (its origin and turn): the builder puts the object's origin
        // where the file's is, so what the viewer draws from the model's own coordinates (patterns) stays put
        const frame: Pose = { ...pose, at: [o.origin[0], o.origin[1]], z: o.origin[2] };
        const local = atOrigin({ ...o, prims, pose: frame });
        const extras: Record<string, unknown> = { ...o.extras, uid: id };
        models.set(`models/${s}.glb`, writeObjectGlb(gltf.get(o.file)!, name, local, extras));
        const item = { type: 'box', name, id, model: `models/${s}.glb`, facing: 'n', keep_materials: true,
                       at: pose.at, size: pose.size, rot: pose.rot || undefined, z: pose.z, ...viewer(o), ...bindings(o), ...resolve(o, d.entry ?? {}) };
        const where = pushItem(o, d, clean(item, comment));
        return `${where}: models/${s}.glb`;
      }
      case 'item': {
        const pose = poseFor(o, prims, d);
        const e = resolve(o, d.entry ?? {});
        const item = { type: e.type ?? 'box', name, id, at: pose.at, size: pose.size, rot: pose.rot || undefined, z: pose.z, ...bindings(o), ...e };
        if (e.size === false || e.type === 'tree' || e.type === 'bush') delete item.size;
        return `${pushItem(o, d, clean(item, comment))}: ${item.type}`;
      }
      case 'parts': {
        const ps = boxesOf(prims).map((b) => ({ box: b.box.map((v) => round(v, 4)), material: matId(o, materialName(o, b.material)) }));
        const item = { type: 'parts', name, id, parts: ps, ...viewer(o), ...resolve(o, d.entry ?? {}) };
        return `${pushItem(o, d, clean(item, comment))}: parts (${ps.length} boxes)`;
      }
      case 'roof': {
        add.roofs.push({ name, id, ...resolve(o, d.roof ?? {}) });
        return `site.roofs: ${name}`;
      }
      case 'stairs': {
        const fl = d.floor ?? o.import.section;
        const list = Array.isArray(d.stairs) ? d.stairs : [d.stairs ?? {}];
        add.stairs.set(fl, [...(add.stairs.get(fl) ?? []), ...list.map((s) => resolve(o, s))]);
        return `${fl}.stairs`;
      }
      case 'walls': {
        const fl = d.floor ?? o.import.section;
        add.walls.set(fl, [...(add.walls.get(fl) ?? []), ...(d.walls ?? []).map((w) => resolve(o, w))]);
        return `${fl}.walls (${(d.walls ?? []).length})`;
      }
      case 'lamp': {
        const entity = String(d.lamp?.entity ?? o.extras.entity_id ?? '');
        if (!entity) throw new Error(`${o.uid}: as lamp, but it has no entity`);
        const fl = d.floor ?? o.import.section;
        const lamp = resolve(o, { ...(d.lamp ?? {}) });
        delete lamp.entity;
        lampMerges.push({ floor: fl, entity, lamp, uid: o.uid });
        return `${fl}.lamps: ${entity} (kind ${lamp.kind ?? '?'})`;
      }
      case 'covered':
        return `covered: ${d.by ?? ''}`;
      default:
        throw new Error(`${o.uid}: unknown decision '${kind}'`);
    }
  };

  for (const o of objects) {
    if (o.dropped) { row(o, 'dropped', 'stays out (in the drop: list today)'); continue; }
    if (includedBy.has(o.uid)) { row(o, 'covered', `joined to ${includedBy.get(o.uid)}`, decisions[o.uid]?.note); continue; }
    const d = decisions[o.uid] ?? { as: 'model' };
    let prims = o.prims;
    for (const inc of d.include ?? []) prims = [...prims, ...byUid.get(inc)!.prims];
    if (d.as === 'split') {
      const groups = splitPieces(o, prims, d);
      const res: string[] = [];
      for (const [p, ps] of groups) {
        if (!ps.length) continue;
        res.push(`${p ? p.name : 'rest'} → ${apply(o, p ?? d.rest ?? { as: 'model' }, ps, p ? p.name : (d.rest?.name as string | undefined))}`);
      }
      row(o, 'split', res.join('; '), d.note);
    } else {
      row(o, d.as ?? 'model', apply(o, d, prims), d.note);
    }
  }

  // ------------------------------------------------------------- the document
  const top = doc.contents as YAMLMap;
  const floors = top.get('floors', true) as unknown as YAMLSeq;
  for (const fl of floors.items as YAMLMap[]) {
    const id = String(fl.get('id'));
    for (const lst of ['furniture', 'devices']) {
      const seq = fl.get(lst, true);
      if (!isSeq(seq)) continue;
      const out: unknown[] = [];
      for (const node of seq.items) {
        const imp = [...replace.keys()].find((k) => k.section === id && k.list === lst && seq.items.indexOf(node) === k.index);
        const isImport = isMap(node) && node.get('type') === 'import';
        if (!isImport) { out.push(node); continue; }
        const items = imp ? replace.get(imp)! : [];
        const before = [(node as YAMLMap).commentBefore, ...((node as YAMLMap).items.map((p) => [isScalar(p.key) ? p.key.commentBefore : null, isScalar(p.value) || isSeq(p.value) ? (p.value as Scalar).comment : null]).flat())].filter(Boolean).join('\n');
        items.forEach((it, k) => {
          const n = itemNode(doc, it);
          if (k === 0 && before) n.commentBefore = [before, n.commentBefore].filter(Boolean).join('\n');
          out.push(n);
        });
      }
      seq.items = out;
    }
    for (const [key, extra] of [['walls', add.walls.get(id)], ['stairs', add.stairs.get(id)]] as const) {
      if (!extra?.length) continue;
      let seq = fl.get(key, true) as unknown as YAMLSeq | undefined;
      if (!isSeq(seq)) { fl.set(key, doc.createNode([])); seq = fl.get(key, true) as unknown as YAMLSeq; }
      for (const e of extra) seq.items.push(itemNode(doc, e));
    }
    const lamps = fl.get('lamps', true);
    for (const m of lampMerges.filter((x) => x.floor === id)) {
      const node = isSeq(lamps) ? (lamps.items as YAMLMap[]).find((n) => isMap(n) && n.get('entity') === m.entity) : null;
      if (!node) throw new Error(`${m.uid}: no lamp with entity ${m.entity} on floor ${id}`);
      const dropKeys: string[] = m.lamp.drop_keys ?? ['mesh', 'light', ...(m.lamp.at ? ['points'] : [])];
      delete m.lamp.drop_keys;
      for (const k of dropKeys) node.delete(k);
      for (const [k, v] of Object.entries(m.lamp)) node.set(k, doc.createNode(v, { flow: true }));
      node.flow = false;
    }
  }
  const site = top.get('site', true) as unknown as YAMLMap;
  if (add.roofs.length) {
    let roofs = site.get('roofs', true) as unknown as YAMLSeq | undefined;
    if (!isSeq(roofs)) { site.set('roofs', doc.createNode([])); roofs = site.get('roofs', true) as unknown as YAMLSeq; }
    for (const r of add.roofs) roofs.items.push(itemNode(doc, r));
  }
  if (add.outdoor.length) {
    let out = site.get('outdoor', true) as unknown as YAMLSeq | undefined;
    if (!isSeq(out)) { site.set('outdoor', doc.createNode([])); out = site.get('outdoor', true) as unknown as YAMLSeq; }
    for (const r of add.outdoor) out.items.push(itemNode(doc, r));
  }
  if (Object.keys(newMaterials).length) {
    let mats = top.get('materials', true) as unknown as YAMLMap | undefined;
    if (!isMap(mats)) { top.set('materials', doc.createNode({})); mats = top.get('materials', true) as unknown as YAMLMap; }
    for (const [k, v] of Object.entries(newMaterials)) mats.set(k, doc.createNode(v, { flow: true }));
  }
  return { text: doc.toString({ lineWidth: 160, flowCollectionPadding: false, indentSeq: false }), models, rows: objects.map((o) => rows.get(o.uid)!), notes, objects };
}

function d0(s: string): string {
  return s || 'object';
}

/** The comments the old entry's place: line for this object carried (they go with its new entry). */
const placeComments = new Map<string, string>();
function commentsOf(o: InventoryObject): string | undefined {
  return placeComments.get(`${o.import.section}|${o.import.list}|${o.import.index}|${o.name}`);
}

/** The comments on each import entry's place: lines, by object (they go with the object's new entry). */
function gatherPlaceComments(doc: Document): void {
  placeComments.clear();
  const floors = (doc.contents as YAMLMap).get('floors', true);
  if (!isSeq(floors)) return;
  for (const fl of floors.items) {
    if (!isMap(fl)) continue;
    for (const lst of ['furniture', 'devices']) {
      const seq = fl.get(lst, true);
      if (!isSeq(seq)) continue;
      seq.items.forEach((e, i) => {
        if (!isMap(e)) return;
        const place = e.get('place', true);
        if (!isMap(place)) return;
        place.items.forEach((p, k) => {
          const name = isScalar(p.key) ? String(p.key.value) : '';
          const c = [k === 0 ? place.commentBefore : null, isScalar(p.key) ? p.key.commentBefore : null, (p.value as any)?.commentBefore, (p.value as any)?.comment].filter(Boolean).join('\n');
          if (c) placeComments.set(`${fl.get('id')}|${lst}|${i}|${name}`, c);
        });
      });
    }
  }
}

function clean(item: Record<string, any>, comment?: string): Record<string, any> {
  for (const k of Object.keys(item)) if (item[k] === undefined) delete item[k];
  if (comment) Object.defineProperty(item, '__comment', { value: comment, enumerable: false });
  return item;
}

function itemNode(doc: Document, item: Record<string, any>): YAMLMap {
  const n = doc.createNode(item, { flow: true }) as YAMLMap;
  if (n.toString().length > 150) {                          // a long entry: one key a line, its lists and maps inline
    n.flow = false;
    for (const p of n.items) {
      if (isSeq(p.value) && p.value.items.some((x) => isMap(x))) { p.value.flow = false; for (const x of p.value.items) (x as YAMLMap).flow = true; }
      else if (isMap(p.value) || isSeq(p.value)) (p.value as YAMLMap).flow = true;
    }
  }
  const c = (item as any).__comment;
  if (c) n.commentBefore = c;
  return n;
}

function materialName(o: InventoryObject, index: number | null): string {
  return index === null ? '(none)' : o.fileMaterials[index];
}

// ---------------------------------------------------------------- pieces of a mesh
export interface Piece { prims: Prim[]; box: { min: V3; max: V3 }; materials: Set<number | null> }

/** The connected pieces of a mesh: triangles of one material that share a vertex position (to 0.1 mm). */
export function pieces(prims: Prim[]): Piece[] {
  const key = (p: Prim, i: number) => `${p.material}:${Math.round(p.pos[3 * i] * 1e4)},${Math.round(p.pos[3 * i + 1] * 1e4)},${Math.round(p.pos[3 * i + 2] * 1e4)}`;
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let x = a;
    while (parent.get(x) !== r) { const n = parent.get(x)!; parent.set(x, r); x = n; }
    return r;
  };
  const union = (a: string, b: string) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  for (const p of prims) for (let t = 0; t < p.idx.length; t += 3) {
    const ks = [key(p, p.idx[t]), key(p, p.idx[t + 1]), key(p, p.idx[t + 2])];
    for (const k of ks) if (!parent.has(k)) parent.set(k, k);
    union(ks[0], ks[1]); union(ks[1], ks[2]);
  }
  const groups = new Map<string, Map<Prim, number[]>>();
  for (const p of prims) for (let t = 0; t < p.idx.length; t += 3) {
    const r = find(key(p, p.idx[t]));
    if (!groups.has(r)) groups.set(r, new Map());
    const g = groups.get(r)!;
    if (!g.has(p)) g.set(p, []);
    g.get(p)!.push(p.idx[t], p.idx[t + 1], p.idx[t + 2]);
  }
  return [...groups.values()].map((g) => {
    const ps: Prim[] = [...g.entries()].map(([p, idx]) => subPrim(p, idx));
    return { prims: ps, box: bounds(ps)!, materials: new Set(ps.map((p) => p.material)) };
  });
}

function subPrim(p: Prim, idx: number[]): Prim {
  const map = new Map<number, number>();
  const used: number[] = [];
  for (const i of idx) if (!map.has(i)) { map.set(i, used.length); used.push(i); }
  const pos = new Float64Array(used.length * 3);
  const nrm = p.nrm ? new Float64Array(used.length * 3) : null;
  const uv = p.uv ? new Float64Array(used.length * 2) : null;
  used.forEach((i, k) => {
    pos.set(p.pos.subarray(3 * i, 3 * i + 3), 3 * k);
    if (nrm) nrm.set(p.nrm!.subarray(3 * i, 3 * i + 3), 3 * k);
    if (uv) uv.set(p.uv!.subarray(2 * i, 2 * i + 2), 2 * k);
  });
  return { material: p.material, pos, nrm, uv, idx: Uint32Array.from(idx.map((i) => map.get(i)!)) };
}

/** The mesh as axis-aligned boxes: every top face (facing up) paired with the bottom face (facing down) of the
 *  same rectangle under it; the box's material is its bottom's (a box with another top: its sides'). Throws
 *  when the triangles are not exactly those boxes (12 each). */
export function boxesOf(prims: Prim[]): { box: number[]; material: number | null }[] {
  interface Face { x0: number; y0: number; x1: number; y1: number; z: number; up: boolean; material: number | null; used?: boolean }
  const faces: Face[] = [];
  let tris = 0;
  for (const p of prims) {
    // the faces: triangles that share vertex indices and lie flat
    const parent = p.idx.length ? Array.from({ length: p.pos.length / 3 }, (_, i) => i) : [];
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let k = 0; k < p.idx.length; k += 3) { parent[find(p.idx[k])] = find(p.idx[k + 1]); parent[find(p.idx[k + 1])] = find(p.idx[k + 2]); }
    const groups = new Map<number, number[]>();
    for (let k = 0; k < p.idx.length; k += 3) {
      tris++;
      const r = find(p.idx[k]);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r)!.push(p.idx[k], p.idx[k + 1], p.idx[k + 2]);
    }
    for (const idx of groups.values()) {
      const zs = idx.map((i) => p.pos[3 * i + 2]);
      if (Math.max(...zs) - Math.min(...zs) > 1e-5) continue;
      const [a, b, c] = [idx[0], idx[1], idx[2]].map((i) => [p.pos[3 * i], p.pos[3 * i + 1]]);
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const xs = idx.map((i) => p.pos[3 * i]);
      const ys = idx.map((i) => p.pos[3 * i + 1]);
      faces.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), z: zs[0], up: cross > 0, material: p.material });
    }
  }
  // a face made of separate triangles (no shared vertices) comes once per triangle: keep one
  const seen = new Set<string>();
  for (let i = faces.length - 1; i >= 0; i--) {
    const f = faces[i];
    const k = [f.x0, f.y0, f.x1, f.y1, f.z].map((v) => Math.round(v * 1e4)).join(',') + (f.up ? 'u' : 'd');
    if (seen.has(k)) faces.splice(i, 1); else seen.add(k);
  }
  const same = (a: Face, b: Face) => Math.abs(a.x0 - b.x0) < 1e-4 && Math.abs(a.y0 - b.y0) < 1e-4 && Math.abs(a.x1 - b.x1) < 1e-4 && Math.abs(a.y1 - b.y1) < 1e-4;
  const out: { box: number[]; material: number | null }[] = [];
  for (const top of faces.filter((f) => f.up).sort((a, b) => a.z - b.z)) {
    const bottom = faces.filter((f) => !f.up && !f.used && f.z < top.z - 1e-6 && same(f, top)).sort((a, b) => b.z - a.z)[0];
    if (!bottom) throw new Error(`a top face at ${top.x0.toFixed(2)}, ${top.y0.toFixed(2)}, ${top.z.toFixed(3)} has no bottom: not a box`);
    bottom.used = true;
    out.push({ box: [top.x0, top.y0, top.x1, top.y1, bottom.z, top.z], material: bottom.material });
  }
  if (tris !== out.length * 12) throw new Error(`${tris} triangles are not ${out.length} boxes: not made of boxes only`);
  return out.sort((a, b) => a.box[4] - b.box[4] || a.box[0] - b.box[0] || a.box[1] - b.box[1]);
}

/** split: each piece to the first part whose box holds the piece's box (x0, y0, z0, x1, y1, z1, floor-relative)
 *  and whose materials (names) include one of the piece's; the rest to `rest`. */
function splitPieces(o: InventoryObject, prims: Prim[], d: Decision): Map<(Decision & { name: string }) | null, Prim[]> {
  const parts = d.parts ?? [];
  const out = new Map<(Decision & { name: string }) | null, Prim[]>();
  for (const p of parts) out.set(p, []);
  out.set(null, []);
  for (const pc of pieces(prims)) {
    const names = [...pc.materials].map((m) => materialName(o, m));
    const part = parts.find((p) => {
      if (p.box) {
        const [x0, y0, z0, x1, y1, z1] = p.box;
        const e = 1e-3;
        if (pc.box.min[0] < x0 - e || pc.box.min[1] < y0 - e || pc.box.min[2] < z0 - e || pc.box.max[0] > x1 + e || pc.box.max[1] > y1 + e || pc.box.max[2] > z1 + e) return false;
      }
      if (p.materials && !names.some((n) => p.materials!.includes(n))) return false;
      return true;
    }) ?? null;
    out.get(part)!.push(...pc.prims);
  }
  return out;
}
