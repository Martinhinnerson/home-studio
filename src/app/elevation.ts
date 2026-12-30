import { showLength, saidIn, fieldUnit } from '../core/display-units.ts';
import type { Site } from '../core/spec.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { LIB } from '../geom/furniture.ts';
import { HEATING_SIZES } from '../geom/heating.ts';
import type { Editor, Selection } from './editor.ts';
import type { HouseDocument, Path } from './document.ts';
import { editRefusal, numberField } from './controls.ts';
import { itemPlace } from './edits.ts';
import { r3 } from './snap.ts';
import { t } from './i18n.ts';
import { rawGrade } from '../core/within.ts';
import { dropButton } from './drop-piece.ts';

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
  ...HEATING_SIZES,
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
  const datum = grid && at ? groundAt(grid, ...at) : outdoor ? rawGrade(raw) : Number(floor?.z ?? 0);
  // a garden thing with a level and no z stands on that floor (geom/outdoor-level.ts, #925)
  const held = outdoor && typeof item.level === 'string' && (item.z ?? raw.components?.[item.component]?.z ?? null) === null
    ? raw.floors?.find((f: any) => String(f?.id) === item.level) : null;
  const base = held ? r3(Number(held.z ?? 0) - datum) : Number(item.z ?? 0);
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
  if (!Number.isFinite(metres)) throw new Error(t('Enter a finite distance in metres.'));
  const e = elevation(doc, path);
  if (!e) throw new Error(t('This item has no editable elevation.'));
  const value = r3(metres);
  if (field === 'base') return doc.set([...path, 'z'], value);
  if (e.height === null) throw new Error(t('Height is unavailable for this model.'));
  if (field === 'top') return doc.set([...path, 'z'], r3(value - e.height));
  if (value <= 0) throw new Error(t('Height must be at least 0.001 m.'));
  if (e.cylinder) return doc.set([...path, 'h'], value);
  if (!e.size) throw new Error(t('Unknown footprint.'));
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
  legend.textContent = e.outdoor ? t('Above ground') : t('Above floor');
  group.append(legend);
  const input = (field: 'base' | 'height' | 'top', title: string, value: number) => {
    const row = document.createElement('div');
    row.className = 'row';
    const label = document.createElement('label');
    label.textContent = title;
    const f = numberField({
      unit: 'm', id: 'elevation-' + field, label: title, value: String(value), required: true, ambiguousAbove: 1000,
      min: field === 'height' ? 0.001 : undefined,
      commit: (n) => (n === value ? undefined : editRefusal(ed, ed.edit(d => setElevation(d, path, field, n!)))),
    });
    label.htmlFor = f.input.id;
    const vals = document.createElement('div');
    vals.className = 'vals';
    const box = document.createElement('span');      // the unit after it, as every number has (#581)
    box.className = 'unit';
    box.append(f.input, Object.assign(document.createElement('i'), { textContent: fieldUnit() }));
    vals.append(box, f.nodes[f.nodes.length - 1]!);
    row.append(label, vals);
    group.append(row);
    return vals;
  };
  const base = input('base', t('Base'), e.base), drop = dropButton(ed, s);
  if (drop) base.querySelector('.unit')!.after(drop);
  if (ed.doc.get([...path, 'z']) !== undefined) {
    const reset = document.createElement('button');
    reset.textContent = t('Reset');
    reset.title = t('Remove the base offset');
    reset.onclick = () => ed.edit(d => d.remove([...path, 'z']));
    base.querySelector('.unit')!.after(reset);
  }
  const note = document.createElement('div');
  note.className = 'sub';
  if (e.height !== null && e.top !== null) {
    input('height', t('Height'), e.height);
    input('top', t('Top'), e.top);
    note.textContent = t('World top ') + showLength(e.worldTop ?? 0, (m) => m + ' m');
  } else note.textContent = saidIn(t('World placement ') + r3(e.datum + e.base) + t(' m · model-specific height'), [[r3(e.datum + e.base), e.datum + e.base]]);
  group.append(note);
  return group;
}
