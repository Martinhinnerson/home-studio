// The inspector for the garden (task #45): a selected site feature's properties in the Properties tab
// (type, size, material, height, steps, gates), and the Site level's overview in the House tab. The
// panel passes its own row and field builders (SiteUi) so these look like the rest of the inspector.

import { fieldUnit, showArea, showLength } from '../core/display-units.ts';
import { numberField } from './controls.ts';
import { FEATURE_TYPES } from '../core/site-features.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Path } from './document.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { h } from './panel.ts';
import { terrainOverview } from './panel-terrain.ts';
import { plantingList } from './panel-planting.ts';
import { parcelSection } from './panel-parcel.ts';
import { laysPattern } from './plan-site.ts';
import { housesSection } from './houses-panel.ts';
import { tryoutSection } from './tryout-panel.ts';
import { designsSection } from './designs-panel.ts';
import { limitsSection } from './limits-panel.ts';
import { hasShape, pathShape } from './panel-path-shape.ts';
import { Materials } from '../geom/materials.ts';
import { t } from './i18n.ts';
import { featureWord } from './words.ts';
import { inBrackets } from './shortcuts.ts';

export interface SiteUi {
  ed: Editor;
  add: (title: string, ...rows: (HTMLElement | null | false)[]) => void;
  row: (label: string, ...controls: (Node | string)[]) => HTMLElement;
  num: (path: Path, value: unknown, unit: string, placeholder?: string) => Node;
  text: (path: Path, value: unknown, placeholder: string) => HTMLElement;
  mat: (path: Path, value: unknown, placeholder?: string, inherited?: string) => HTMLElement[];
  seg: (options: [string, string][], current: string, pick: (k: string) => void) => HTMLElement;
  set: (path: Path, value: unknown) => void;
}

const HEIGHT_TYPES = ['kerb', 'edging', 'fence', 'hedge', 'wall', 'rail', 'deck', 'bed', 'terrace'];
const GATED = ['fence', 'hedge', 'wall'];
const STEPPED = ['terrace', 'deck', 'pool'];
const SIDE_NAMES: [string, string][] = [['', t('None')], ['n', t('North')], ['e', t('East')], ['s', t('South')], ['w', t('West')]];

export const isFeaturePath = (path: Path): boolean => path[0] === 'site' && path[1] === 'features' && typeof path[2] === 'number';

/** The metres along a line, and the square metres of an outline. */
export function featureSize(points: number[][], area: boolean, closed = false): number {
  if (area) {
    let a = 0;
    for (let i = 0; i < points.length; i++) { const p = points[i], q = points[(i + 1) % points.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(a) / 2;
  }
  let L = 0;
  const n = closed ? points.length : points.length - 1;
  for (let i = 0; i < n; i++) { const p = points[i], q = points[(i + 1) % points.length]; L += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return L;
}

/** A length field whose value goes through `commit` (a key inside `railing: true` or `steps: s` has no path of its own yet). */
function lengthField(ui: SiteUi, label: string, id: string, value: unknown, placeholder: string, commit: (n: number | null) => void): HTMLElement {
  const field = numberField({ unit: 'm', id, label, value: typeof value === 'number' ? fmt(value) : '', placeholder,
    commit: (n) => { if (n !== (typeof value === 'number' ? value : null)) commit(n); return undefined; } });
  return ui.row(label, h('span', { class: 'unit' }, field.input, h('i', {}, fieldUnit())), field.nodes[field.nodes.length - 1]!);
}

/** A copy of `o` with `k` set to `v`, or without it when `v` is null. */
const withKey = (o: Record<string, unknown>, k: string, v: unknown): Record<string, unknown> => {
  const out = { ...o };
  if (v === null || v === undefined) delete out[k]; else out[k] = v;
  return out;
};

/** The sections of a selected feature. */
export function featureSections(ui: SiteUi, s: Selection, v: any): boolean {
  const p = s.path, type = String(v.type), def = FEATURE_TYPES[type as keyof typeof FEATURE_TYPES];
  const home = ui.ed.house?.site.features?.[Number(p[2])];
  if (!def) return false;
  const line = def.shape === 'line', pts: number[][] = Array.isArray(v.points) ? v.points : [];
  ui.add(t('Feature'),
    ui.row(t('Name'), ui.text([...p, 'name'], v.name, featureWord(type))),
    ui.row(t('Type'), h('span', { class: 'ro' }, featureWord(type) + (line ? t(' · line') : t(' · area')))));
  const thick = v.thickness !== undefined ? 'thickness' : 'width';
  ui.add(t('Size'),
    line && ui.row(t('Width'), ui.num([...p, thick], v[thick], 'm', fmt(Number(home?.width ?? def.width ?? 0)))),
    ui.row(line ? t('Length') : t('Area'), h('span', { class: 'ro' }, line ? showLength(featureSize(pts, false, !!home?.closed), (m) => fmt(Math.round(m * 100) / 100) + ' m') : showArea(featureSize(pts, true), (a) => fmt(Math.round(a * 100) / 100) + ' m²'))),
    HEIGHT_TYPES.includes(type) && ui.row(type === 'deck' || type === 'terrace' ? t('Height above ground') : type === 'wall' && v.retain ? t('Parapet') : t('Height'), ui.num([...p, 'height'], v.height, 'm', fmt(Number(home?.height ?? def.height ?? 0)))),
    type === 'pool' && ui.row(t('Depth'), ui.num([...p, 'depth'], v.depth, 'm', '1.4')),
    ui.row(type === 'pool' ? t('Rim level above ground') : t('Raised by'), ui.num([...p, 'z'], v.z, 'm', '0')));
  if (hasShape(type)) ui.add(t('Slope|path'), pathShape(ui.ed, p));
  ui.add(t('Look'), ui.row(type === 'pool' ? t('Tile') : t('Material'), ...ui.mat([...p, 'material'], v.material, def.material)),
    type === 'pool' && ui.row(t('Coping'), ...ui.mat([...p, 'rim'], v.rim, 'stone')));
  // The type's own look, each choice one command (feature.set, the same op `home-studio edit` runs).
  const choose = (key: string, value: unknown) => void ui.ed.edit((d) => { applyCommands(d, [{ op: 'feature.set', feature: `site.features[${p[2]}]`, [key]: value } as EditCommand]); });
  const pick = (label: string, key: string, options: [string, string][], dflt: string) =>
    ui.row(label, ui.seg(options, v[key] === undefined || v[key] === null || v[key] === false ? dflt : String(v[key]), (k) => choose(key, k === dflt ? null : k)));
  const kinds = [
    type === 'paving' && laysPattern(v.material, new Materials(ui.ed.raw.materials ?? {})) && pick(t('Pattern'), 'pattern', [['stretcher', t('Stretcher')], ['herringbone', t('Herringbone')], ['slabs', t('Slabs')], ['gravel', t('Gravel')]], 'stretcher'),
    type === 'road' && pick(t('Centre line|road'), 'centre', [['dashed', t('Dashed')], ['solid', t('Solid')], ['none', t('None')]], 'dashed'),
    type === 'fence' && pick(t('Style'), 'style', [['picket', t('Picket')], ['board', t('Board')], ['panel', t('Panel|fence')], ['mesh', t('Mesh')], ['glass', t('Glass')], ['bars', t('Bars')]], 'picket'),
  ].filter(Boolean) as HTMLElement[];
  if (kinds.length) ui.add(t('Type'), ...kinds);
  if (type === 'path' || type === 'driveway') {
    const on = !!v.kerbs, obj = v.kerbs && typeof v.kerbs === 'object';
    ui.add(t('Kerbs'),
      ui.row(t('Kerbs'), ui.seg([['', t('None')], ['on', t('Kerbs')]], on ? 'on' : '', (k) => choose('kerbs', k ? {} : null))),
      obj && ui.row(t('Kerb material'), ...ui.mat([...p, 'kerbs', 'material'], v.kerbs.material, 'concrete')));
  }
  if (STEPPED.includes(type)) {
    const side = typeof v.steps === 'string' ? v.steps : v.steps && typeof v.steps === 'object' ? String(v.steps.side ?? '') : '';
    const st: Record<string, unknown> = v.steps && typeof v.steps === 'object' ? v.steps : side ? { side } : {};
    // #747: how wide the flight is and where along its edge; a plain side becomes {side, width, offset}, and back
    const steps = (k: string, n: number | null) => {
      const o = withKey(st, k, n);
      choose('steps', Object.keys(o).length === 1 ? o.side : o);
    };
    ui.add(t('Steps'), ui.row(type === 'pool' ? t('Steps in on') : t('Steps down on'), ui.seg(SIDE_NAMES, side, (k) => {
      if (!k) return void ui.ed.edit((d) => d.remove([...p, 'steps']));
      ui.set([...p, 'steps'], v.steps && typeof v.steps === 'object' ? { ...v.steps, side: k } : k);
    })),
    side && lengthField(ui, t('Steps width'), 'feature-steps-width', st.width, '1.2', (n) => steps('width', n)),
    side && lengthField(ui, t('Steps offset'), 'feature-steps-offset', st.offset, '0', (n) => steps('offset', n)));
  }
  if (STEPPED.includes(type)) {
    const rail = v.railing && typeof v.railing === 'object' ? v.railing : v.railing === true ? {} : null;
    const row = [ui.row(t('Railing'), ui.seg([['', t('None')], ['on', t('On')]], rail ? 'on' : '', (k) => choose('railing', k ? (rail ?? true) : null)))];
    if (rail) row.push(ui.row(t('Style'), ui.seg([['picket', t('Picket')], ['board', t('Board')], ['panel', t('Panel|fence')], ['mesh', t('Mesh')], ['glass', t('Glass')], ['bars', t('Bars')]], String(rail.style ?? (home as any)?.railing?.style ?? 'picket'), (k) => choose('railing', { ...rail, style: k }))));
    if (rail && type !== 'pool') {
      // #747: its height, the sides it runs along (by default the free ones: not against the house, not where the
      // steps go down) and its material, each one feature.set
      const put = (k: string, val: unknown) => { const o = withKey(rail, k, val); choose('railing', Object.keys(o).length ? o : true); };
      row.push(lengthField(ui, t('Railing height'), 'feature-railing-height', rail.height, fmt(Number((home as any)?.railing?.height ?? 1)), (n) => put('height', n)));
      const sides: string[] = Array.isArray(rail.sides) ? rail.sides : [];
      const chips = h('span', { class: 'seg', role: 'group', 'data-railing-sides': '' });
      const free = h('button', { type: 'button', 'aria-pressed': String(!sides.length), class: sides.length ? '' : 'on', title: t('Along the free sides: not against the house, not where the steps go down') }, t('Free sides')) as HTMLButtonElement;
      free.onclick = () => { if (sides.length) put('sides', null); };
      chips.append(free);
      for (const [k, label] of SIDE_NAMES.slice(1)) {
        const on = sides.includes(k);
        const b = h('button', { type: 'button', 'aria-pressed': String(on), class: on ? 'on' : '', 'data-side': k }, label) as HTMLButtonElement;
        b.onclick = () => { const next = on ? sides.filter((x) => x !== k) : [...sides, k]; put('sides', next.length ? next : null); };
        chips.append(b);
      }
      row.push(ui.row(t('Railing sides'), chips));
      if (typeof v.railing === 'object') row.push(ui.row(t('Railing material'), ...ui.mat([...p, 'railing', 'material'], rail.material, String((home as any)?.railing?.material ?? 'timber'))));
    }
    ui.add(t('Railing'), ...row);
  }
  if (type === 'wall') {
    // a retaining wall (#160): the ground steps at it, each side held at its height above the garden's level
    const r = v.retain && typeof v.retain === 'object' ? v.retain : null;
    ui.add(t('Retaining wall'),
      ui.row(t('Retains'), ui.seg([['', t('No')], ['on', t('Retaining wall')]], r ? 'on' : '', (k) => choose('retain', k ? { upper: 1, lower: 0 } : null))),
      r && ui.row(t('Upper side (left)'), ui.num([...p, 'retain', 'upper'], r.upper, 'm', '0')),
      r && ui.row(t('Lower side (right)'), ui.num([...p, 'retain', 'lower'], r.lower, 'm', '0')),
      r && h('div', { class: 'sub' }, t('Ground heights above the garden\'s level on each side, looking along the wall from its first point. The ground steps at the wall when the site has terrain.')));
  }
  if (GATED.includes(type) && !v.retain) {
    const gates: any[] = Array.isArray(v.gates) ? v.gates : [];
    const list = h('div', { class: 'oplist' });
    gates.forEach((g, i) => {
      const x = h('button', { title: t('Remove this gate'), 'aria-label': t('Remove gate ') + (i + 1) }, '×') as HTMLButtonElement;
      x.onclick = () => ui.ed.edit((d) => d.remove([...p, 'gates', i]));
      list.append(ui.row(t('Gate ') + (i + 1),
        ui.num([...p, 'gates', i, 'at'], g?.at, 'm along'), ui.num([...p, 'gates', i, 'width'], g?.width, 'm wide', '1'), x));
    });
    const add = h('button', { 'data-add-gate': '' }, t('Add a gate in the middle')) as HTMLButtonElement;
    add.onclick = () => {
      const at = Math.round(featureSize(pts, false, !!home?.closed) * 50) / 100;
      ui.set([...p, 'gates'], [...gates, { at, width: 1 }]);
    };
    if (!gates.length) list.append(h('div', { class: 'sub' }, t('No gates. Add one here, or tick "gate" in the Fences tool and click the line.')));
    ui.add(t('Gates · ') + gates.length, list, add);
  }
  return true;
}

/** The House tab at the Site level: the plot and its features and things. */
export function siteOverview(el: HTMLElement, ed: Editor): void {
  const site = ed.house?.site;
  el.append(h('h3', {}, String(ed.raw?.house ?? t('House'))), h('div', { class: 'sub' }, t('Whole plot')));
  if (!site) return;
  const [x0, y0, x1, y1] = site.plot;
  el.append(h('div', { class: 'sub' }, t('Plot {w} × {d} m. Draw with Paths & roads, Areas and Fences & hedges; Select{key} a feature to edit it.', { key: inBrackets('tool:select'), w: fmt(Math.round((x1 - x0) * 100) / 100), d: fmt(Math.round((y1 - y0) * 100) / 100) })));
  el.append(housesSection(ed) ?? '');   // every house on the plot (#746)
  el.append(tryoutSection(ed) ?? '');    // houses being tried there (#748)
  const list = h('section', { class: 'room-list', 'aria-label': t('Garden features') });
  const features = site.features ?? [];
  list.append(h('h4', {}, t('Garden features · ') + features.length));
  if (!features.length) list.append(h('div', { class: 'sub' }, t('None yet. Choose Paths & roads, Areas or Fences & hedges and click on the plan.')));
  for (const f of features) {
    const b = h('button', { 'data-feature': f.uid }) as HTMLButtonElement;
    b.title = f.src;
    b.onclick = () => ed.select(ed.selectionFrom({ uid: f.uid }));
    b.append(h('span', {}, f.name), h('span', {}, f.shape === 'line' ? showLength(featureSize(f.points, false, f.closed), (m) => fmt(Math.round(m * 10) / 10) + ' m') : showArea(featureSize(f.points, true), (a) => fmt(Math.round(a * 10) / 10) + ' m²')));
    list.append(b);
  }
  el.append(list);
  el.append(parcelSection(ed));         // #384
  el.append(limitsSection(ed) ?? '');   // what the owner may build (#687, #688)
  el.append(designsSection(ed) ?? '');   // each building's designs (#688)
  const planted = plantingList(ed);
  if (planted) el.append(planted);
  terrainOverview(el, ed);               // the ground's shape (#154)
  if (site.outdoor.length) {
    const things = h('section', { class: 'room-list', 'aria-label': t('Garden things') });
    things.append(h('h4', {}, t('Things outdoors · ') + site.outdoor.length));
    for (const it of site.outdoor) {
      const b = h('button', {}) as HTMLButtonElement;
      b.onclick = () => ed.select(ed.selectionFrom({ uid: it.uid }));
      b.append(h('span', {}, String(it.name ?? it.type)), h('span', {}, String(it.type)));
      things.append(b);
    }
    el.append(things);
  }
}
