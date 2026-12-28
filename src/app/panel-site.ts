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
import { houseCheckSection } from './house-check.ts';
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
import { cutRailing, joinable, joinRailing, makeRailingEditable, makeStepsStair, splitRailing } from './railing-actions.ts';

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

const HEIGHT_TYPES = ['kerb', 'edging', 'fence', 'hedge', 'wall', 'rail', 'railing', 'deck', 'bed', 'terrace'];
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

/** #771: a retaining wall's heights along it: a row per station (metres along, upper and lower ground), each
 *  change one feature.set of the whole retain; "Add a station" puts one at the wall's end (or its middle). */
function retainStations(ui: SiteUi, p: Path, r: Record<string, any>, stations: { at: number; upper: number; lower: number }[], length: number): HTMLElement {
  const put = (next: { at: number; upper: number; lower: number }[]) => {
    const sorted = [...next].sort((a, b) => a.at - b.at);
    // with stations, upper and lower summarise them (the highest of each side, as the suggestions write it)
    const retain = sorted.length ? { upper: Math.max(...sorted.map((x) => x.upper)), lower: Math.max(...sorted.map((x) => x.lower)), stations: sorted } : { upper: r.upper ?? 1, lower: r.lower ?? 0 };
    void ui.ed.edit((d) => { applyCommands(d, [{ op: 'feature.set', feature: `site.features[${p[2]}]`, retain } as EditCommand]); });
  };
  const list = h('div', { class: 'oplist', 'data-retain-stations': '' });
  const field = (k: number, key: 'at' | 'upper' | 'lower', label: string) => {
    const s = stations[k]!;
    const f = numberField({ unit: 'm', id: `retain-${p[2]}-${key}${k}`, label, value: fmt(s[key]), required: true,
      commit: (n) => { if (n === s[key]) return undefined; put(stations.map((x, j) => (j === k ? { ...x, [key]: Math.round(n! * 1000) / 1000 } : x))); return undefined; } });
    f.input.style.width = '3.6em';
    return h('span', { style: 'display:inline-flex;align-items:center;gap:3px;margin-right:4px' }, h('small', {}, key === 'at' ? t('at') : key === 'upper' ? t('upper') : t('lower')), h('span', { class: 'unit' }, f.input, h('i', {}, fieldUnit())), f.nodes[f.nodes.length - 1]!);
  };
  stations.forEach((_, k) => {
    const x = h('button', { title: t('Remove this station'), 'aria-label': t('Remove station {n}', { n: k + 1 }) }, '×') as HTMLButtonElement;
    x.onclick = () => put(stations.filter((_, j) => j !== k));
    const row = ui.row(t('Station {n}', { n: k + 1 }), field(k, 'at', t('Metres along the wall')), field(k, 'upper', t('Upper side (left)')), field(k, 'lower', t('Lower side (right)')), x);
    row.dataset.retainStation = String(k);
    list.append(row);
  });
  const add = h('button', { 'data-retain-add': '' }, stations.length ? t('Add a station') : t('Heights that change along the wall')) as HTMLButtonElement;
  add.title = t('A station holds the ground\'s heights at a place along the wall; between stations they change evenly');
  add.onclick = () => {
    const L = Math.round(length * 1000) / 1000;
    if (!stations.length) return put([{ at: 0, upper: r.upper ?? 1, lower: r.lower ?? 0 }, { at: L, upper: r.upper ?? 1, lower: r.lower ?? 0 }]);
    const last = stations[stations.length - 1]!, free = stations.every((x) => Math.abs(x.at - L) > 0.01);
    const at = free ? L : Math.round(((stations[stations.length - 2]?.at ?? 0) + last.at) / 2 * 1000) / 1000;
    put([...stations, { at, upper: last.upper, lower: last.lower }]);
  };
  list.append(add);
  if (stations.length) list.append(h('div', { class: 'sub' }, t('Metres along the wall from its first point; between stations the heights change evenly.')));
  return list;
}

/** #771: "Level here": a flat pad over an area (terrain.level), at the ground's height there unless one is set;
 *  the pad is selected so its height can be typed. One undo step. */
function levelHere(ui: SiteUi, index: number): HTMLElement {
  const pts: number[][] = ui.ed.raw?.site?.features?.[index]?.points ?? [];
  const key = (q: number[][]) => q.map((p) => `${Math.round(p[0]! * 1000)},${Math.round(p[1]! * 1000)}`).sort().join(' ');
  const has = (ui.ed.raw?.site?.terrain?.lines ?? []).some((l: any) => l?.flat === true && l?.closed === true && Array.isArray(l.points) && key(l.points) === key(pts));
  const b = has
    ? h('button', { 'data-level-here': '', title: t('The ground under this area is held flat by a pad: select it to change its height') }, t('Select the pad under it')) as HTMLButtonElement
    : h('button', { 'data-level-here': '', title: t('Make the ground flat under this area: a pad at the ground\'s height there now, whose height you can change') }, t('Level here')) as HTMLButtonElement;
  b.onclick = () => {
    const ed = ui.ed;
    let src = '';
    const ok = ed.edit((d) => { const r = applyCommands(d, [{ op: 'terrain.level', feature: `site.features[${index}]` } as EditCommand]); src = String((r[0] as any)?.src ?? ''); });
    if (ok && src) ed.select(ed.selectionFrom({ src }));
  };
  return b;
}

/** The sections of a selected feature. */
export function featureSections(ui: SiteUi, s: Selection, v: any): boolean {
  const p = s.path, type = String(v.type), def = FEATURE_TYPES[type as keyof typeof FEATURE_TYPES];
  const home = ui.ed.house?.site.features?.[Number(p[2])];
  if (!def) return false;
  const line = def.shape === 'line', pts: number[][] = home?.stair ? home.points : Array.isArray(v.points) ? v.points : [];   // a railing on a stair: the flight's (#764)
  ui.add(t('Feature'),
    ui.row(t('Name'), ui.text([...p, 'name'], v.name, featureWord(type))),
    ui.row(t('Type'), h('span', { class: 'ro' }, featureWord(type) + (line ? t(' · line') : t(' · area')))));
  const thick = v.thickness !== undefined ? 'thickness' : 'width';
  ui.add(t('Size'),
    line && type !== 'railing' && ui.row(t('Width'), ui.num([...p, thick], v[thick], 'm', fmt(Number(home?.width ?? def.width ?? 0)))),
    ui.row(line ? t('Length') : t('Area'), h('span', { class: 'ro' }, line ? showLength(featureSize(pts, false, !!home?.closed), (m) => fmt(Math.round(m * 100) / 100) + ' m') : showArea(featureSize(pts, true), (a) => fmt(Math.round(a * 100) / 100) + ' m²'))),
    HEIGHT_TYPES.includes(type) && ui.row(type === 'deck' || type === 'terrace' ? t('Height above ground') : type === 'wall' && v.retain ? t('Parapet') : t('Height'), ui.num([...p, 'height'], v.height, 'm', fmt(Number(home?.height ?? def.height ?? 0)))),
    type === 'pool' && ui.row(t('Depth'), ui.num([...p, 'depth'], v.depth, 'm', '1.4')),
    ui.row(type === 'pool' ? t('Rim level above ground') : t('Raised by'), ui.num([...p, 'z'], v.z, 'm', '0')));
  if (hasShape(type)) ui.add(t('Slope|path'), pathShape(ui.ed, p));
  if (!line && type !== 'pool' && type !== 'water') ui.add(t('Ground'), ui.row(t('Ground'), levelHere(ui, Number(p[2]))), h('div', { class: 'sub' }, t('Level here makes the ground flat under it: a pad you can raise or lower.')));
  ui.add(t('Look'), ui.row(type === 'pool' ? t('Tile') : t('Material'), ...ui.mat([...p, 'material'], v.material, String(home?.material ?? def.material))),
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
  if (type === 'railing') railingSection(ui, p, v, home, choose);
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
    side && lengthField(ui, t('Steps offset'), 'feature-steps-offset', st.offset, '0', (n) => steps('offset', n)),
    side && type !== 'pool' && stepsButton(ui.ed, p[2] as number));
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
      // #762: the railing as railings of their own, at the same place, to drag and split like walls
      const editable = h('button', { type: 'button', 'data-make-editable': '', title: t('Turn this railing into railings of their own at the same place and height, to drag, split and change like walls (one undo step)') }, t('Make railing editable')) as HTMLButtonElement;
      editable.onclick = () => makeRailingEditable(ui.ed, `site.features[${p[2]}]`);
      row.push(editable);
    }
    ui.add(t('Railing'), ...row);
  }
  if (type === 'wall') {
    // a retaining wall (#160): the ground steps at it, each side held at its height above the garden's level
    const r = v.retain && typeof v.retain === 'object' ? v.retain : null;
    const stations: { at: number; upper: number; lower: number }[] = r && Array.isArray(r.stations) ? r.stations : [];
    ui.add(t('Retaining wall'),
      ui.row(t('Retains'), ui.seg([['', t('No')], ['on', t('Retaining wall')]], r ? 'on' : '', (k) => choose('retain', k ? { upper: 1, lower: 0 } : null))),
      r && !stations.length && ui.row(t('Upper side (left)'), ui.num([...p, 'retain', 'upper'], r.upper, 'm', '0')),
      r && !stations.length && ui.row(t('Lower side (right)'), ui.num([...p, 'retain', 'lower'], r.lower, 'm', '0')),
      r && h('div', { class: 'sub' }, t('Ground heights above the garden\'s level on each side, looking along the wall from its first point. The ground steps at the wall when the plot has terrain.')),
      r && retainStations(ui, p, r, stations, featureSize(pts, false, !!home?.closed)));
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

/** Seven styles do not fit a narrow panel on one line: they wrap. */
const wrap = (el: HTMLElement): HTMLElement => { el.style.flexWrap = 'wrap'; return el; };
const RAILING_STYLES: [string, string][] = [['bars', t('Bars')], ['glass', t('Glass')], ['panel', t('Panel|fence')], ['board', t('Board')], ['picket', t('Picket')], ['mesh', t('Mesh')], ['rail', t('Rail')]];

/** #762: a railing's own section: its style, handrail and posts, what it stands on, and split, join and its segments. */
function railingSection(ui: SiteUi, p: Path, v: any, home: any, choose: (key: string, value: unknown) => void): void {
  const i = Number(p[2]), ed = ui.ed;
  // the file as it is now (the built house may be a step behind a change just made)
  try { home = ed.doc?.house().site.features?.[i] ?? home; } catch { /* a refused file: the built one */ }
  const deck = home?.on ? ed.house?.site.features?.find((x) => x.uid === home.on) : null;
  const floor = home?.level ? ed.house?.floors.find((x) => x.id === home.level) : null;
  // #764: on a stair, it follows the flight: its line is the stair's (the built one), its ends move along it
  const stair = home?.stair ? t('On the stair, {side} side', { side: home.side === 'left' ? t('left') : t('right') }) : null;
  const stands = stair ?? (deck ? t('On {name}', { name: deck.name }) : floor ? t('At {name}', { name: floor.name || floor.id }) : t('On the garden'));
  const pts: number[][] = home?.stair ? (ed.house?.site.features?.[i]?.points ?? home.points ?? []) : Array.isArray(v.points) ? v.points : [];
  const segs = h('div', { class: 'oplist', 'data-railing-segments': '' });
  const n = home?.closed ? pts.length : pts.length - 1;
  for (let k = 0; k < n; k++) {
    const a = pts[k]!, b = pts[(k + 1) % pts.length]!, L = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    const x = h('button', { type: 'button', title: t('Take this segment out'), 'aria-label': t('Take segment {n} out', { n: k + 1 }), 'data-cut': String(k) }, '×') as HTMLButtonElement;
    x.onclick = () => cutRailing(ed, i, k);
    segs.append(ui.row(t('Segment {n}', { n: k + 1 }), h('span', { class: 'ro' }, showLength(L, (m) => fmt(Math.round(m * 100) / 100) + ' m')), x));
  }
  const split = h('button', { type: 'button', 'data-railing-split': '', title: t('Split it in two at its middle point; a closed railing opens there') }, t('Split')) as HTMLButtonElement;
  split.onclick = () => splitRailing(ed, i);
  const join = h('button', { type: 'button', 'data-railing-join': '', title: t('Join it to the railing whose end meets one of its ends') }, t('Join')) as HTMLButtonElement;
  join.disabled = !joinable(ed, i).length;
  join.onclick = () => joinRailing(ed, i);
  ui.add(t('Railing'),
    ui.row(t('Style'), wrap(ui.seg(RAILING_STYLES, String(v.style ?? 'bars'), (k) => choose('style', k === 'bars' ? null : k)))),
    ui.row(t('Handrail'), ui.seg([['', t('None')], ['on', t('On top')]], v.handrail ? 'on' : '', (k) => choose('handrail', k ? true : null))),
    ui.row(t('Posts at most'), ui.num([...p, 'spacing'], v.spacing, 'm', fmt(Number(home?.spacing ?? 2)))),
    ui.row(t('Stands'), h('span', { class: 'ro', 'data-railing-stands': '' }, stands)),
    ui.row(t('Edit'), split, join),
    segs);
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
  el.append(houseCheckSection(ed));      // #827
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
  // #771: the ramps, to select one and edit it (its Properties, its points on the plan)
  for (const r of site.ramps ?? []) {
    const b = h('button', { 'data-ramp': r.uid }) as HTMLButtonElement;
    b.title = r.src;
    b.onclick = () => ed.select(ed.selectionFrom({ src: r.src }));
    b.append(h('span', {}, r.name), h('span', {}, t('Ramp')));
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

/** #793: a deck's or terrace's steps as a stair of its own, to move, resize and give a railing like any stair. */
function stepsButton(ed: Editor, i: number): HTMLButtonElement {
  const b = h('button', { type: 'button', 'data-make-stair': '', title: t('Turn these steps into a stair of its own at the same place, to move, resize and give a railing like any stair (one undo step)') }, t('Make steps a stair')) as HTMLButtonElement;
  b.onclick = () => makeStepsStair(ed, `site.features[${i}]`);
  return b;
}
