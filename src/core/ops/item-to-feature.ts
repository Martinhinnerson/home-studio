// item.to-feature (#861): a placed paving, hedge, fence, pond or flowerbed among the garden's things
// (`site.outdoor`) becomes the drawn area or line (`site.features`) it looks like, on request only (never when a
// house is opened). The entry itself moves, so its comments stay; its id, name, entity, material, height and level
// are kept, its turn goes into its points, and confirmed or guessed marks follow. What cannot be kept is refused
// with the reason; what is drawn another way is said (`notes`). How each is drawn: geom/furniture-shapes.ts before,
// geom/site-features.ts after.
import { riseAt } from '../../geom/terrain-drape.ts';
import { standing } from '../../geom/outdoor-level.ts';
import type { HouseDocument, Path } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { normalize, uids, uidKey } from '../normalize.ts';
import { toSite } from '../frame.ts';
import { PAVING } from '../site-features.ts';
import { PARTS_KEY } from '../house-parts.ts';
import type { House, Item } from '../spec.ts';
import type { Unlock } from '../certainty.ts';
import { PLANT_KEYS } from '../plant-identity.ts';
import { Materials } from '../../geom/materials.ts';

export const TO_FEATURE_COMMAND = {
  op: 'item.to-feature', fields: ['id'],
  summary: 'make a placed paving, hedge, fence, water (pond) or flowerbed in site.outdoor a drawn area or line in site.features (#861), which then edits like any drawn one: same id, name, entity, comments, material, height, level and place, its turn in its points. Paving thicker than 8 cm becomes a deck, a flowerbed a bed with its flowers. `notes` says what is drawn another way; what cannot be kept is refused with the reason. A confirmed quantity needs unlock',
  example: '{"op":"item.to-feature","id":"site:paving:front-step"}',
};

export const DRAWN_KINDS = ['paving', 'hedge', 'fence', 'water', 'flowerbed'] as const;
export type DrawnKind = (typeof DRAWN_KINDS)[number];
export type DrawnNote = 'bumps' | 'posts' | 'hollow' | 'flowers' | 'slope' | 'laid' | 'ha-none' | 'exterior' | 'marks' | 'grows';
export const NOTE_TEXT: Record<DrawnNote, string> = {
  bumps: 'the leafy bumps on top of the hedge are not drawn',
  posts: 'the fence is drawn with posts and boards',
  hollow: 'the water lies in a hollow, 10 cm below the ground, and its stones are drawn as one edge',
  flowers: 'the flowers stand in other places in the bed',
  slope: 'it now follows the slope of the ground',
  laid: 'the plain colour is drawn laid in a paving pattern',
  'ha-none': 'the mark that it has no Home Assistant entity is dropped',
  exterior: 'it is also shown in the views inside the house',
  grows: 'it no longer grows from its planting date in a simulated season',
  marks: 'its height above the ground is no longer protected by the measured mark',
};

export interface DrawnForm { entry: Record<string, unknown>; notes: DrawnNote[] }

const COMMON = ['type', 'id', 'name', 'at', 'rect', 'size', 'rot', 'z', 'material', 'entity', 'kind', 'alert', 'alert_text', 'level', 'building', 'confirmed', 'guessed', 'provenance', 'style', 'ha', 'exterior'];
const OWN: Record<DrawnKind, string[]> = { paving: ['h'], hedge: ['leafy', 'seed', ...PLANT_KEYS], fence: [], water: ['rim', 'seed'], flowerbed: ['colors', 'density', 'seed', ...PLANT_KEYS] };
/** The size each is drawn with when the file gives none (furniture-shapes.ts). */
const SIZE: Record<DrawnKind, [number, number, number]> = { paving: [2, 2, 0.03], hedge: [4, 0.6, 1.2], fence: [4, 0.05, 1.1], water: [2, 1.4, 0.02], flowerbed: [2, 0.8, 0.06] };
const MATERIAL: Record<DrawnKind, string> = { paving: 'pavers', hedge: 'hedge', fence: 'fence', water: 'pond', flowerbed: 'soil' };
/** Paving up to this thick is drawn paving (its slab reaches the ground); thicker is a deck. */
const THIN = 0.08;
/** How much smaller than its size a pond with stones is outlined. */
const STONES = 0.1;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const fail = (message: string): never => { throw new OpError(message, 'id'); };

export const isDrawnKind = (type: unknown): type is DrawnKind => DRAWN_KINDS.includes(type as DrawnKind);
/** A placed garden thing that has a drawn form: one of the five kinds, not drawn from a 3D model. */
export const canBeDrawn = (it: { type?: unknown; model?: unknown } | null | undefined): boolean => !!it && isDrawnKind(it.type) && !it.model;

/** The drawn form of `site.outdoor[i]` (raw: its entry as written, house: the normalized house); throws OpError with
 *  the reason when it cannot be kept. */
export function drawnForm(house: House, raw: Record<string, unknown>, i: number): DrawnForm {
  const it = standing(house, house.site.outdoor[i]!) as Item & Record<string, any>;
  if (!isDrawnKind(it.type)) fail(`only a placed ${DRAWN_KINDS.join(', ')} can be made a drawn area`);
  const kind = it.type as DrawnKind;
  if (it.model) fail('it is drawn as a 3D model, which a drawn area cannot be');
  if (raw.component !== undefined) fail('it follows a component: take it out of the component first');
  if (raw.mature_years !== undefined) fail('it has its own number of years to grow, which a drawn hedge cannot keep');
  if (kind === 'flowerbed' && (raw.plant === undefined || raw.plant === null) && PLANT_KEYS.some((k) => raw[k] !== undefined && raw[k] !== null)) fail('it says a variety or a planting date but not which plant, and a drawn bed lists its plants by plant: set plant first');
  const extra = Object.keys(raw).filter((k) => !COMMON.includes(k) && !OWN[kind].includes(k));
  if (extra.length) fail(`it has settings a drawn area cannot keep: ${extra.join(', ')}`);

  const notes: DrawnNote[] = [];
  const [dw, dd, dh] = SIZE[kind], rect = it.at ? null : (it.rect ?? []).map(Number), size = (it.size ?? []) as number[];
  const at: [number, number] = rect ? [(rect[0]! + rect[2]!) / 2, (rect[1]! + rect[3]!) / 2] : [Number(it.at![0]), Number(it.at![1])];
  const w = rect ? Math.abs(rect[2]! - rect[0]!) : Number(size[0] ?? dw), d = rect ? Math.abs(rect[3]! - rect[1]!) : Number(size[1] ?? dd);
  const height = kind === 'paving' ? Number(it.h ?? dh) : size.length > 2 ? Number(size[2]) : dh;
  const rot = Number(it.rot ?? 0), z = Number(it.z ?? 0);
  const place = (u: number, v: number): [number, number] => { const [x, y] = toSite({ at, rot }, [u, v]); return [r3(x), r3(y)]; };
  const box = () => [place(-w / 2, -d / 2), place(w / 2, -d / 2), place(w / 2, d / 2), place(-w / 2, d / 2)];
  const along = () => (w >= d ? [place(-w / 2, 0), place(w / 2, 0)] : [place(0, -d / 2), place(0, d / 2)]);

  // the ground under it: how high it stands there, and whether it is level
  const rise = riseAt(house.site, at[0], at[1]) ?? 0;
  const under = [...box(), at].map(([x, y]) => riseAt(house.site, x, y) ?? 0);
  const sloping = Math.max(...under) - Math.min(...under) > 0.02;

  const level = typeof it.level === 'string' ? it.level : null;
  if (level && kind !== 'paving') fail(`it is held at the floor '${level}', which a drawn ${kind === 'flowerbed' ? 'bed' : kind === 'water' ? 'pond' : kind} cannot be`);

  const material = String(it.material ?? MATERIAL[kind]);
  const confirmed = raw.confirmed !== undefined;
  let entry: Record<string, unknown>;
  let base = z;   // the drawn one's z, above the garden's level (or above `level`)

  if (kind === 'paving') {
    // a deck is exactly the same box; thin paving stays paving, which lies on the slope as this did
    const deck = !!level || height > THIN || (confirmed && !sloping);
    if (deck && sloping) fail(`it is thicker than ${THIN * 100} cm and lies on sloping ground, so it cannot follow the slope as a drawn area`);
    if (deck) {
      entry = { type: 'deck', points: box(), material, sides: material, height: r3(height) };
      if (level) {
        const floor = house.floors.find((f) => f.id === level)!;
        base = house.site.grade + rise + z + height - floor.z;
      }
    } else {
      const mat = new Materials(house.materials, true).get(material), own = String(mat.extras.pattern ?? '');
      const pattern = Object.keys(PAVING).find((k) => PAVING[k] === own);
      if (!own && mat.extras.cover !== 'paved') notes.push('laid');
      entry = { type: 'paving', points: box(), material, ...(pattern && pattern !== 'stretcher' ? { pattern } : {}) };
      base = z + height - 0.02;   // drawn paving's top is 2 cm above its level
    }
  } else if (kind === 'hedge') {
    entry = { type: 'hedge', points: along(), width: r3(Math.min(w, d)), height: r3(height), material };
    for (const k of PLANT_KEYS) if (raw[k] !== undefined && raw[k] !== null) entry[k] = raw[k];
    if (it.leafy !== false) notes.push('bumps');
    if (entry.planted !== undefined) notes.push('grows');
  } else if (kind === 'fence') {
    entry = { type: 'fence', points: along(), height: r3(height), style: 'board', material };
    notes.push('posts');
  } else if (kind === 'water') {
    const n = 32;
    // drawn water's stone edge lies 34 cm outside its outline, the placed pond's stones reach about 20 cm past its
    // size: with stones the outline is drawn a little smaller, so the pond takes up the same ground
    const out = it.rim === false ? 0 : -Math.min(STONES, w / 4, d / 4);
    entry = { type: 'water', points: Array.from({ length: n }, (_, k) => place((w / 2 + out) * Math.cos((2 * Math.PI * k) / n), (d / 2 + out) * Math.sin((2 * Math.PI * k) / n))), material,
      ...(it.rim === false ? { rim: false } : {}) };
    notes.push('hollow');
  } else {
    entry = { type: 'bed', points: box(), height: 0.06, material, ...(it.colors ? { colors: [...(it.colors as string[])] } : {}), density: Number(it.density ?? 7) };
    if (raw.plant) entry.plants = [Object.fromEntries(PLANT_KEYS.filter((k) => raw[k] !== undefined && raw[k] !== null).map((k) => [k, raw[k]]))];
    notes.push('flowers');
  }
  if (sloping && !level) notes.push('slope');
  if (raw.ha !== undefined) notes.push('ha-none');
  if (raw.exterior === true) notes.push('exterior');

  if (r3(base)) entry.z = r3(base);
  if (level) entry.level = level;
  if (typeof raw.name === 'string') entry.name = raw.name;
  for (const k of ['building', 'entity', 'kind', 'alert', 'alert_text']) if (raw[k] !== undefined) entry[k] = raw[k];
  return { entry, notes };
}

/** How many placed garden things could be drawn ones, for the one note `check` makes. */
export function placedDrawnNote(house: House, raw: any): { count: number; ids: string[]; message: string } | null {
  const list: any[] = Array.isArray(raw?.site?.outdoor) ? raw.site.outdoor : [];
  const ids: string[] = [];
  house.site.outdoor.forEach((it, i) => {
    if (!canBeDrawn(it)) return;
    try { drawnForm(house, list[i] ?? {}, i); ids.push(it.uid); } catch { /* it stays a placed thing */ }
  });
  if (!ids.length) return null;
  return { count: ids.length, ids, message: `${ids.length} placed garden ${ids.length === 1 ? 'area or line' : 'areas and lines'} (paving, hedge, fence, pond, flowerbed) can be made drawn ones on request: item.to-feature` };
}

type Q = 'position' | 'width' | 'height';
/** An item's marked quantities as the drawn one's (certainty-format.ts). */
function marks(entry: Record<string, unknown>, list: unknown): Q[] | null {
  if (list === undefined || list === null) return null;
  const has = new Set<string>(list === 'all' ? ['size', 'position', 'rot'] : (list as string[]));
  const out = new Set<Q>();
  if (has.has('position') || has.has('rot') || has.has('size')) out.add('position');
  if (has.has('size')) { if (entry.width !== undefined) out.add('width'); if (entry.height !== undefined) out.add('height'); }
  return [...out];
}

export function itemToFeature(doc: HouseDocument, uid: string, unlocks: Unlock[] = []) {
  const raw = doc.raw();
  const hit = doc.findItem(uid);
  if (!hit || hit.path[0] !== 'site' || hit.path[1] !== 'outdoor') return fail(`only a placed thing in the garden can be made a drawn area; '${uid}' is not one`);
  const i = hit.path[2] as number, old = { ...(raw.site.outdoor[i] as Record<string, unknown>) };
  const house = normalize(raw), { entry, notes } = drawnForm(house, old, i), id = house.site.outdoor[i]!.uid;

  // measured values are changed only with the owner's say-so; with it they become unmarked unless reconfirm
  const kept = (list: unknown): string[] => (list === 'all' ? ['size', 'position', 'rot'] : ((list as string[] | undefined) ?? []));
  const unlockOf = (q: string) => unlocks.find((u) => (u.id === id || u.id === uid) && (u.quantity === q || u.quantity === 'all'));
  const locked = kept(old.confirmed).filter((q) => !unlockOf(q));
  if (locked.length) fail(`its ${locked.join(', ')} is confirmed (measured), so it needs unlocking: {"op":"unlock","quantities":${JSON.stringify(locked.map((q) => `${id}:${q}`))}}`);
  const reconfirmed = kept(old.confirmed).filter((q) => unlockOf(q)!.reconfirm);
  const confirmed = marks(entry, reconfirmed.length ? reconfirmed : undefined);
  const guessed = marks(entry, old.guessed)?.filter((q) => !confirmed?.includes(q));
  if (confirmed?.length && Number(old.z ?? 0)) notes.push('marks');
  let provenance: Record<string, unknown> | undefined;
  if (old.provenance && typeof old.provenance === 'object') {
    provenance = {};
    for (const [q, v] of Object.entries(old.provenance as Record<string, unknown>)) for (const to of marks(entry, [q]) ?? []) provenance[to] ??= v;
  }

  // house parts that name a thing by its place in the list name it by its id
  const all = uids(raw);
  (Array.isArray(raw[PARTS_KEY]) ? raw[PARTS_KEY] : []).forEach((p: any, k: number) => {
    for (const key of ['members', 'replaces']) (Array.isArray(p?.[key]) ? p[key] : []).forEach((m: unknown, j: number) => {
      const at = /^site\.outdoor\[(\d+)\]$/.exec(String(m));
      const to = at && all.get(uidKey('site', 'outdoor', Number(at[1])));
      if (to) doc.set([PARTS_KEY, k, key, j], to);
    });
  });

  const n = doc.transfer(['site', 'outdoor', i], ['site', 'features']);
  const path: Path = ['site', 'features', n];
  const next: Record<string, unknown> = { ...entry, id,
    ...(confirmed?.length ? { confirmed: confirmed.length === 3 ? 'all' : confirmed } : {}),
    ...(guessed?.length ? { guessed } : {}), ...(provenance && Object.keys(provenance).length ? { provenance } : {}) };
  doc.rewriteEntry(path, next);
  const after = doc.house(), f = after.site.features![n]!;   // refuses a bad one with the normalizer's message
  return { change: { id: f.uid, from: 'site.outdoor', type: f.type, src: f.src, name: f.name, ...(notes.length ? { notes: notes.map((k) => NOTE_TEXT[k]), codes: notes } : {}) }, i: n };
}
