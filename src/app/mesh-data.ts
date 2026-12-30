// The open house's radio map in the page (#968): read from the person's file here, kept beside the house by the local
// server (mesh-api.ts), and only until the page is closed where there is no such server. The study and Render share it.
import type { House } from '../core/spec.ts';
import { housePlaces, keepPlaces, keptMesh, meshReport, MESH_LIMITS, MeshFileError, placeMesh, readMeshFile, withRegistry, type MeshMap, type MeshReport, type PlacedMesh } from '../core/mesh.ts';
import type { NetworkMap } from '../viewer/contract.ts';
import type { Editor } from './editor.ts';
import { haStatus } from './ha-data.ts';
import { fetchFeatures } from './hosted.ts';
import { servedName } from './server-house.ts';

interface Kept { map: MeshMap | null; asked: boolean; ready: boolean; /** the local server keeps it */ kept: boolean; version: number }
const all = new WeakMap<object, Kept>(), listeners = new Set<() => void>();
const nowhere = {};
const stateOf = (ed: Editor): Kept => {
  const key = ed.source ?? nowhere;
  let s = all.get(key);
  if (!s) all.set(key, s = { map: null, asked: false, ready: false, kept: false, version: 0 });
  return s;
};
const tell = (s: Kept) => { s.version++; for (const f of listeners) f(); };
/** Called when a map has come, changed or gone. */
export const onMesh = (f: () => void): void => { listeners.add(f); };

const url = (house: string) => `api/mesh?house=${encodeURIComponent(house)}`;

/** Home Assistant's entities for the addresses, where the editor is connected to one. Only read; the map as it is otherwise. */
async function known(map: MeshMap): Promise<MeshMap> {
  try {
    if (!(await haStatus())?.configured) return map;
    const r = await fetch('api/ha/snapshot', { cache: 'no-store' });
    return r.ok ? withRegistry(map, await r.json()) : map;
  } catch { return map; }
}

/** The map of the open house, asked for once per opened house. `ready`: it is known whether there is one. */
export function meshOf(ed: Editor): Readonly<Kept> {
  const s = stateOf(ed), house = servedName(ed.source);
  if (s.asked) return s;
  s.asked = true;
  void (async () => {
    try {
      const features = house ? await fetchFeatures().then((r) => (r.ok ? r.json() : null)) : null;
      if (features?.mesh) {
        s.kept = true;
        const r = await fetch(url(house), { cache: 'no-store' }), map = r.ok ? keptMesh((await r.json()).mesh) : null;
        if (map && !s.map) s.map = map.nodes.some((n) => !n.entities) ? await known(map) : map;
      }
    } catch { /* none to be had */ }
    s.ready = true;
    tell(s);
  })();
  return s;
}

/** Another map, or null for none. False: it is on show, but could not be kept. */
export async function setMesh(ed: Editor, map: MeshMap | null): Promise<boolean> {
  const s = stateOf(ed), house = servedName(ed.source);
  s.map = map;
  tell(s);
  if (!s.kept) return true;
  try {
    const r = await fetch(url(house), map ? { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(map) } : { method: 'DELETE', headers: { 'content-type': 'application/json' } });
    return r.ok;
  } catch { return false; }
}

/** A file the person chose: read, joined to what Home Assistant knows of its addresses, and kept. Throws MeshFileError. */
export async function bringInMesh(ed: Editor, file: File): Promise<boolean> {
  if (file.size > MESH_LIMITS.bytes) throw new MeshFileError('size', 'too large');
  const { source } = ed, map = await known(readMeshFile(await file.text(), { now: Date.now(), fileTime: file.lastModified }));
  if (ed.source !== source) return true;                 // another house was opened meanwhile
  return setMesh(ed, keepPlaces(map, stateOf(ed).map));
}

export interface MeshView { map: MeshMap; report: MeshReport; where: PlacedMesh }
let last: { map: MeshMap; house: House; view: MeshView } | null = null;
/** What the map says and where its devices are in the house shown. */
export function meshView(ed: Editor, house: House): MeshView | null {
  const { map } = meshOf(ed);
  if (!map) return null;
  if (last?.map === map && last.house === house) return last.view;
  // an alternative's windows and doors are not in the file that is open: they have no place then
  const view = { map, report: meshReport(map), where: placeMesh(map, housePlaces(house, ed.alternative ? {} : ed.raw)) };
  last = { map, house, view };
  return view;
}

/** As the viewer's network layer takes it: the devices that have a place, each with a line to the one it talks through. */
export function networkOf({ map, report, where }: MeshView): NetworkMap | null {
  const ways = new Map(report.ways.map((w) => [w.ieee, w]));
  const nodes = map.nodes.flatMap((n) => {
    const p = where.placed.get(n.ieee);
    return p ? [{ id: n.ieee, name: n.name, role: n.role === 'unknown' ? 'end_device' as const : n.role, floor: p.floor, at: [p.at[0], p.at[1], p.z] as const, ...(ways.get(n.ieee)!.weak ? { weak: true } : {}) }] : [];
  });
  if (!nodes.length) return null;
  return { nodes, links: report.ways.flatMap((w) => (w.via && w.link && where.placed.has(w.ieee) && where.placed.has(w.via) ? [{ from: w.ieee, to: w.via, quality: w.link.quality }] : [])) };
}
