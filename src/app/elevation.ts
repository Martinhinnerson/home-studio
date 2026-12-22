import type { Site } from '../core/spec.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { LIB } from '../geom/furniture.ts';
import type { Editor, Selection } from './editor.ts';
import type { HouseDocument, Path } from './document.ts';
import { itemPlace } from './edits.ts';
import { r3 } from './snap.ts';

interface Elevation {
  base: number;
  datum: number;
  height: number | null;
  top: number | null;
  worldTop: number | null;
  size: number[] | null;
  cylinder: boolean;
  outdoor: boolean;
}

// Only shapes whose mesh actually follows size[2] from the placement plane.
// Other simple shapes can have a fixed height or an internal vertical offset.
const simple: Record<string, number[]> = {
  box: [1, 0.5, 0.8], speaker: [0.12, 0.12, 0.18], table: [1.6, 0.9, 0.74],
  round_table: [1.1, 1.1, 0.74], desk: [1.4, 0.7, 0.74], wardrobe: [1.2, 0.6, 2.2],
  sideboard: [1.6, 0.45, 0.75], fridge: [0.6, 0.62, 1.85],
};

export function elevation(doc: HouseDocument, path: Path, site?: Site): Elevation | null {
  const outdoor = path.length === 3 && path[0] === 'site' && path[1] === 'outdoor';
  if (!outdoor && !(path.length === 4 && path[0] === 'floors' && path[2] === 'furniture')) return null;
  const item = doc.get(path) as any;
  if (!item || item.type === 'import') return null;
  const raw = doc.raw();
  const floor = raw.floors?.[Number(path[1])];
  const grid = outdoor && site?.terrain && solveTerrain(site);
  const at = grid && itemPlace(item)?.at;
  const datum = grid && at ? groundAt(grid, ...at) : Number((outdoor ? raw.site?.grade : floor?.z) ?? 0);
  const base = Number(item.z ?? 0);
  if (!Number.isFinite(datum) || !Number.isFinite(base)) return null;
  const type = item.type ?? 'box';
  const library = item.model || ((item.style ?? raw.defaults?.furniture ?? 'library') === 'library' && Object.hasOwn(LIB, type));
  const cylinder = !library && type === 'cylinder';
  const defaults = library ? LIB[type]?.[1] : simple[type];
  const known = library || !!defaults;
  const dimensions = item.size ?? [];
  const rect = !item.at && item.rect;
  const width = rect ? Math.abs(rect[2] - rect[0]) : dimensions[0] ?? defaults?.[0];
  const depth = rect ? Math.abs(rect[3] - rect[1]) : dimensions[1] ?? defaults?.[1];
  // lib: assets may specify natural dimensions unavailable in the document.
  const unknown = String(item.model ?? '').startsWith('lib:') && !item.size;
  const h = cylinder ? item.h ?? 0.8 : dimensions[2] ?? defaults?.[2];
  const size = known && !unknown && [width, depth, h].every(v => Number.isFinite(v) && v > 0) ? [width, depth, h] : null;
  const height = cylinder && Number.isFinite(h) && h > 0 ? h : size?.[2] ?? null;
  const top = height === null ? null : r3(base + height);
  return { base, datum, height, size, cylinder, outdoor, top, worldTop: top === null ? null : r3(datum + top) };
}

export function setElevation(doc: HouseDocument, path: Path, field: 'base' | 'height' | 'top', metres: number): void {
  if (!Number.isFinite(metres)) throw new Error('Enter a finite distance in metres.');
  const e = elevation(doc, path);
  if (!e) throw new Error('This item has no editable elevation.');
  const value = r3(metres);
  if (field === 'base') return doc.set([...path, 'z'], value);
  if (e.height === null) throw new Error('Height is unavailable for this model.');
  if (field === 'top') return doc.set([...path, 'z'], r3(value - e.height));
  if (value <= 0) throw new Error('Height must be at least 0.001 m.');
  if (e.cylinder) return doc.set([...path, 'h'], value);
  if (!e.size) throw new Error('Unknown footprint.');
  const current = doc.get([...path, 'size']);
  if (Array.isArray(current) && current.length >= 3) doc.set([...path, 'size', 2], value);
  else doc.set([...path, 'size'], [e.size[0], e.size[1], value]);
}

export function elevationInspector(ed: Editor, s: Selection): HTMLElement | null {
  if (!ed.doc || s.kind !== 'item') return null;
  const path = s.path;
  const e = elevation(ed.doc, path, ed.house?.site);
  if (!e) return null;
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = e.outdoor ? 'Above ground (m)' : 'Above floor (m)';
  group.append(legend);
  const input = (field: 'base' | 'height' | 'top', title: string, value: number) => {
    const row = document.createElement('div');
    row.className = 'row';
    const label = document.createElement('label');
    label.textContent = title;
    const control = document.createElement('input');
    label.htmlFor = control.id = 'elevation-' + field;
    // Text with a decimal keyboard: "2.50" in every locale; a comma is read as a point.
    control.type = 'text';
    control.inputMode = 'decimal';
    control.required = true;
    control.value = String(value);
    control.onkeydown = ev => {
      if (ev.key === 'Escape') control.value = String(value);
      if (ev.key === 'Enter' || ev.key === 'Escape') control.blur();
    };
    control.onchange = () => {
      const n = Number(control.value.trim().replace(/\s*m$/i, '').replace(',', '.'));
      if (control.value.trim() === '' || !Number.isFinite(n) || (field === 'height' && n < 0.001)) {
        ed.toast(`Enter ${field === 'height' ? 'a height of at least 0.001' : 'a distance in'} metres.`);
        control.value = String(value);
        return;
      }
      if (n !== value && !ed.edit(d => setElevation(d, path, field, n))) control.value = String(value);
    };
    const vals = document.createElement('div');
    vals.className = 'vals';
    vals.append(control);
    row.append(label, vals);
    group.append(row);
    return vals;
  };
  const base = input('base', 'Base', e.base);
  if (ed.doc.get([...path, 'z']) !== undefined) {
    const reset = document.createElement('button');
    reset.textContent = 'Reset';
    reset.title = 'Remove the base offset';
    reset.onclick = () => ed.edit(d => d.remove([...path, 'z']));
    base.append(reset);
  }
  const note = document.createElement('div');
  note.className = 'sub';
  if (e.height !== null && e.top !== null) {
    input('height', 'Height', e.height);
    input('top', 'Top', e.top);
    note.textContent = 'World top ' + e.worldTop + ' m';
  } else note.textContent = 'World placement ' + r3(e.datum + e.base) + ' m · model-specific height';
  group.append(note);
  return group;
}
