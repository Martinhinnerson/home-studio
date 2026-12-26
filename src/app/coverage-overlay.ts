// Sensor coverage on the plan (H5, #392): what each motion sensor and camera sees (core/coverage.ts, walls block,
// doors open) and the parts of rooms nobody sees, with per-room percent in a card. Shown only when switched on,
// with the Devices tool or a sensor selected. A view setting kept in this browser, never in the house file, and
// drawn in the viewport's 3D overlay, so drawing exports do not have it.
import { saidIn, showLength } from '../core/display-units.ts';
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { floorCoverage, visibleFan, type FloorCoverage, type PlacedSensor } from '../core/coverage.ts';
import type { Floor, P2 } from '../core/spec.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';
import { inBrackets } from './shortcuts.ts';

export const COVERAGE_KEY = 'home-studio:coverage';
const SEEN = '#10805f', UNSEEN = '#a85400';

export function isCoverageSensor(ed: Editor, s: Selection | null): boolean {
  if (!s || s.path[0] !== 'floors' || !ed.doc) return false;
  return s.path[2] === 'motion' || (s.path[2] === 'devices' && (ed.doc.get(s.path) as any)?.kind === 'camera');
}

export const coverageAssumptions = (cell: number) => [
  t('Seen from above only: furniture, ceiling height and how high the sensor sits are ignored.'),
  t('Walls and windows block the view. Doors and open passages are taken as open.'),
  saidIn(t('Unless set on the sensor: PIR motion 90° and 7 m, mmWave presence 120° and 6 m, camera 100° and 10 m.'), [[7, 7], [6, 6], [10, 10]]),
  t('A sensor without a direction points at the middle of its room.'),
  t('Measured on {size} squares of this floor only; percentages are estimates.', { size: showLength(cell, (m) => `${Math.round(m * 100)} cm`) }),
];

/** Runs of neighbouring cells as rectangles [x0, y0, x1, y1]. */
function runs(cells: P2[], keep: (i: number) => boolean, size: number): number[][] {
  const columns = new Map<number, number[]>();
  cells.forEach((c, i) => {
    if (!keep(i)) return;
    const x = Math.round(c[0] / size - 0.5), y = Math.round(c[1] / size - 0.5);
    (columns.get(x) ?? columns.set(x, []).get(x)!).push(y);
  });
  const out: number[][] = [];
  for (const [x, ys] of columns) {
    ys.sort((a, b) => a - b);
    let from = ys[0];
    ys.forEach((y, k) => {
      if (ys[k + 1] === y + 1) return;
      out.push([x * size, from * size, (x + 1) * size, (y + 1) * size]);
      from = ys[k + 1];
    });
  }
  return out;
}

function quads(rects: number[][], z: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [];
  for (const [a, b, c, d] of rects) for (const [x, y] of [[a, b], [c, b], [c, d], [a, b], [c, d], [a, d]]) {
    pos.push(x, y, z);
    uv.push(x / 0.3, y / 0.3);             // world coordinates, so the hatching runs on across cells
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

let hatchTexture: THREE.Texture | null = null;
function hatch(): THREE.Texture {
  if (hatchTexture) return hatchTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = UNSEEN + '30';
  g.fillRect(0, 0, 32, 32);
  g.strokeStyle = UNSEEN;
  g.lineWidth = 4;
  for (const o of [-32, 0, 32]) { g.beginPath(); g.moveTo(o, 32); g.lineTo(o + 32, 0); g.stroke(); }
  hatchTexture = new THREE.CanvasTexture(c);
  hatchTexture.wrapS = hatchTexture.wrapT = THREE.RepeatWrapping;
  hatchTexture.colorSpace = THREE.SRGBColorSpace;
  return hatchTexture;
}

const flat = (o: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, transparent: true, toneMapped: false, side: THREE.DoubleSide, ...o });

export class CoverageView {
  on = false;
  onShown: () => void = () => {};   // another plan overlay switches itself off (lighting-overlay.ts)
  private tool = false;
  private shown = '';
  private cache = new WeakMap<Floor, FloorCoverage>();
  private card: HTMLElement;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private assumptionsOpen = false;
  private listOpen = !matchMedia('(max-width: 700px)').matches;
  private inputs = new Set<HTMLInputElement>();

  constructor(private ed: Editor) {
    try { this.on = localStorage.getItem(COVERAGE_KEY) === '1'; } catch { /* storage unavailable */ }
    this.card = document.createElement('section');
    this.card.className = 'coverage-card';
    this.card.setAttribute('aria-label', t('Sensor coverage'));
    this.card.hidden = true;
    ed.vp.el.appendChild(this.card);
    ed.on(what => { if (what !== 'status') this.update(); });
    const prev = ed.vp.onRender;
    // the view, the level and the floor have no events of their own: compare on each frame (cheap)
    ed.vp.onRender = () => { prev?.(); if (this.key() !== this.shown) this.update(); };
  }

  /** A checkbox showing and setting the toggle. */
  toggle(label: string): HTMLLabelElement {
    const el = document.createElement('label');
    el.className = 'coverage-toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.on;
    input.setAttribute('data-coverage-toggle', '');
    input.onchange = () => this.set(input.checked);
    this.inputs.add(input);
    el.append(input, label);
    return el;
  }

  set(on: boolean): void {
    this.on = on;
    if (on) this.onShown();
    try { if (on) localStorage.setItem(COVERAGE_KEY, '1'); else localStorage.removeItem(COVERAGE_KEY); } catch { /* storage unavailable */ }
    for (const i of this.inputs) { if (i.isConnected) i.checked = on; else this.inputs.delete(i); }
    this.update();
  }

  /** The Devices tool is (not) the active tool. */
  setTool(active: boolean): void { this.tool = active; this.update(); }

  private visible(): boolean {
    const { vp, selection } = this.ed;
    return this.on && vp.mode === 'plan' && !vp.site && !vp.roof && !!this.ed.house?.floors[vp.floor] && (this.tool || isCoverageSensor(this.ed, selection));
  }

  private key(): string {
    const s = this.ed.selection;
    return this.visible() ? `${this.ed.lastBuild?.revision}/${this.ed.vp.floor}/${s?.uid ?? s?.src ?? ''}` : '';
  }

  /** The floor's coverage, computed once per built house. */
  result(floor: Floor): FloorCoverage {
    let r = this.cache.get(floor);
    if (!r) {
      const area = floor.rooms.reduce((a, room) => a + room.rects.reduce((b, x) => b + (x[2] - x[0]) * (x[3] - x[1]), 0), 0);
      // threshold 0: no suggested positions here (they cost far more than the rest)
      r = floorCoverage(floor, { threshold: 0, full: true, cell: area > 400 ? 0.2 : area > 150 ? 0.15 : 0.1 });
      this.cache.set(floor, r);
    }
    return r;
  }

  update(): void {
    this.shown = this.key();
    clearTimeout(this.timer);
    if (!this.shown) {
      if (this.card.hidden) return;
      this.ed.overlay.set('coverage', null);
      this.card.hidden = true;
      delete this.card.dataset.sensors;
      return;
    }
    // after this frame: the edit shows first, then its coverage
    this.timer = setTimeout(() => this.draw(), 0);
  }

  private draw(): void {
    const floor = this.visible() ? this.ed.house!.floors[this.ed.vp.floor] : null;
    if (!floor) return;
    const result = this.result(floor);
    const s = this.ed.selection, selected = result.sensors.find(x => x.id === (s?.uid ?? s?.src));
    this.drawPlan(floor, result, selected);
    this.drawCard(result, selected);
  }

  private drawPlan(floor: Floor, result: FloorCoverage, selected?: PlacedSensor): void {
    const z = this.ed.vp.floorZ() + 0.03, group = new THREE.Group();
    const seen: number[][] = [], unseen: number[][] = [];
    for (const room of result.rooms) {
      const g = room.grid!;
      seen.push(...runs(g.cells, i => !!g.seen[i], result.cell));
      unseen.push(...runs(g.cells, i => !g.seen[i], result.cell));
    }
    group.add(new THREE.Mesh(quads(seen, z), flat({ color: SEEN, opacity: 0.2 })));
    group.add(new THREE.Mesh(quads(unseen, z), flat({ map: hatch(), opacity: 0.7 })));
    for (const sensor of result.sensors) {
      const pts = visibleFan(floor, sensor);
      if (pts.length < 2) continue;
      const lead = sensor === selected;
      if (lead) {
        const shape = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
        const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), flat({ color: SEEN, opacity: 0.18 }));
        fill.position.z = z;
        group.add(fill);
      }
      const closed = [...pts, pts[0]].flatMap(p => [p[0], p[1], z]);
      const line = new Line2(new LineGeometry().setPositions(closed),
        new LineMaterial({ color: SEEN, linewidth: lead ? 3 : 1.2, dashed: !lead, dashSize: 0.14, gapSize: 0.09, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }));
      line.computeLineDistances();
      group.add(line);
    }
    this.ed.overlay.set('coverage', group);
    group.traverse(o => { o.renderOrder = 6; });           // under the selection and the tools' marks
    this.ed.vp.requestRender();
  }

  private drawCard(result: FloorCoverage, selected?: PlacedSensor): void {
    const el = (tag: string, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
    const head = el('header');
    const close = el('button', '×') as HTMLButtonElement;
    close.type = 'button';
    close.setAttribute('aria-label', t('Hide coverage'));
    close.onclick = () => this.set(false);
    head.append(el('h4', t('Sensor coverage')), close);
    const legend = el('div', '', 'coverage-legend');
    for (const [cls, text] of [['seen', t('Seen')], ['unseen', t('Not seen')], ['outline', t('A sensor’s reach')]]) {
      const item = el('span');
      item.append(el('i', '', cls), text);
      legend.append(item);
    }
    const rooms = el('details', '', 'coverage-rooms') as HTMLDetailsElement;
    rooms.open = this.listOpen;
    rooms.ontoggle = () => { this.listOpen = rooms.open; };
    const total = result.rooms.reduce((a, r) => a + r.area, 0), covered = result.rooms.reduce((a, r) => a + r.covered, 0);
    rooms.append(el('summary', t('Rooms: {n} % of the floor seen', { n: total ? Math.round(100 * covered / total) : 0 })));
    const table = el('table');
    for (const r of result.rooms) {
      const row = el('tr');
      row.dataset.room = r.room;
      row.append(el('th', r.name || r.room), el('td', `${Math.round(r.pct)} %`));
      table.append(row);
    }
    rooms.append(table);
    const about = el('details') as HTMLDetailsElement;
    about.open = this.assumptionsOpen;
    about.ontoggle = () => { this.assumptionsOpen = about.open; };
    const list = el('ul');
    for (const a of coverageAssumptions(result.cell)) list.append(el('li', a));
    about.append(el('summary', t('What this assumes')), list);
    const notes: HTMLElement[] = [];
    if (!result.sensors.length) notes.push(el('p', t('No motion sensors or cameras on this floor. Place one with the Devices tool{key}.', { key: inBrackets('tool:devices') })));
    if (result.skipped.length) notes.push(el('p', t('{length} without a position, not counted.', { length: result.skipped.length })));
    this.card.replaceChildren(head, legend, ...notes, rooms, about);
    this.card.hidden = false;
    this.card.dataset.sensors = String(result.sensors.length);
    this.card.dataset.selected = selected?.id ?? '';
  }
}

const views = new WeakMap<Editor, CoverageView>();
/** The editor's coverage view (made on first use). */
export function coverageView(ed: Editor): CoverageView {
  let v = views.get(ed);
  if (!v) { v = new CoverageView(ed); views.set(ed, v); }
  return v;
}
