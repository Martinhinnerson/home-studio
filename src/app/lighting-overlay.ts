// Light levels on the plan (G2, #386): banded lux on each room's grid with contour lines and numbers
// (core/lighting.ts; walls block light), and a card with each room's average and lowest lux against its target.
// Shown only when switched on, with the Devices tool or a lamp selected. A view setting kept in this browser,
// never in the house file, and drawn in the viewport's 3D overlay, so drawing exports do not have it.
import { showLength } from '../core/display-units.ts';
import * as THREE from 'three';
import { floorLight, LAMP_DROP, LAMP_UP, LIGHT_EFFICACY, SPOT_DROP, STRIP_DROP, type FloorLight } from '../core/lighting.ts';
import type { Floor } from '../core/spec.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { coverageView } from './coverage-overlay.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { inBrackets } from './shortcuts.ts';

export const LIGHT_KEY = 'home-studio:light-levels';
const PLANE = 0.8;
/** Band i covers BAND_EDGES[i-1] .. BAND_EDGES[i] lux; lighter is brighter. */
export const BAND_EDGES = [50, 100, 200, 300, 500];
const BAND_COLOURS = ['#4b5596', '#5b82b4', '#62aca6', '#93c67a', '#dcd75e', '#fff2a6'];
const BAND_NAMES = ['under 50', '50–100', '100–200', '200–300', '300–500', '500 +'];
export const bandOf = (lux: number) => { let i = 0; while (i < BAND_EDGES.length && lux >= BAND_EDGES[i]!) i++; return i; };

// a function, not a list: t() must not run while the modules load (the i18n module may not be ready yet), and the text follows the language
export const lightAssumptions = () => [
  t('Light falling on a level {height} above the floor, straight from the lamps.', { height: showLength(PLANE, (m) => `${Math.round(m * 100)} cm`) }),
  t('Ceiling lamps and recessed spots shine downwards only, a strip the way it is set, other lamps all round unless given a beam. Without a height of its own, a ceiling or pendant lamp is taken {a} under the ceiling, a strip {b} under it and other lamps {c} above the floor; recessed spots sit {d} under the ceiling.',
    { a: showLength(LAMP_DROP), b: showLength(STRIP_DROP), c: showLength(LAMP_UP), d: showLength(SPOT_DROP) }),
  t('No light bounced off ceilings or walls and no daylight, so real rooms are somewhat brighter.'),
  t('Walls block light. Windows let it through between sill and head; open passages let it through.'),
  t('A door blocks light unless it is drawn open (an opening angle above 0°).'),
  t('Furniture, stairs and beams cast no shadow.'),
  t('A lamp with watts but no lumens counts as {n} lm per watt; with neither it is left out.', { n: LIGHT_EFFICACY }),
  t('Targets are typical average values, not a standard. “High” means over 1.5 times the target.'),
];

/** The floor's grids as a picture: filled bands, a line where the band changes, a lux value here and there. */
function picture(result: FloorLight, floor?: Floor): { canvas: HTMLCanvasElement; box: [number, number, number, number] } | null {
  const step = result.step;
  const all = result.rooms.filter((r) => r.lux).flatMap((r) => r.cells);
  if (!all.length) return null;
  const x0 = Math.min(...all.map((c) => c[0])) - step / 2, x1 = Math.max(...all.map((c) => c[0])) + step / 2;
  const y0 = Math.min(...all.map((c) => c[1])) - step / 2, y1 = Math.max(...all.map((c) => c[1])) + step / 2;
  const ppm = Math.min(96, 2048 / Math.max(x1 - x0, y1 - y0));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((x1 - x0) * ppm);
  canvas.height = Math.ceil((y1 - y0) * ppm);
  const g = canvas.getContext('2d')!;
  const X = (x: number) => (x - x0) * ppm, Y = (y: number) => (y1 - y) * ppm, s = step * ppm;
  for (const room of result.rooms) {
    if (!room.lux) continue;
    const key = (x: number, y: number) => `${Math.round((x - room.cells[0]![0]) / step)},${Math.round((y - room.cells[0]![1]) / step)}`;
    const bands = new Map(room.cells.map((c, i) => [key(c[0], c[1]), bandOf(room.values[i]!)]));
    room.cells.forEach((c, i) => {
      g.fillStyle = BAND_COLOURS[bandOf(room.values[i]!)]!;
      g.fillRect(Math.floor(X(c[0]) - s / 2), Math.floor(Y(c[1]) - s / 2), Math.ceil(s) + 1, Math.ceil(s) + 1);
    });
    g.strokeStyle = '#1d2329';
    g.lineWidth = 1.5;
    g.beginPath();
    for (const c of room.cells) {
      const own = bands.get(key(c[0], c[1]));
      const east = bands.get(key(c[0] + step, c[1])), north = bands.get(key(c[0], c[1] + step));
      if (east !== undefined && east !== own) { g.moveTo(X(c[0] + step / 2), Y(c[1] - step / 2)); g.lineTo(X(c[0] + step / 2), Y(c[1] + step / 2)); }
      if (north !== undefined && north !== own) { g.moveTo(X(c[0] - step / 2), Y(c[1] + step / 2)); g.lineTo(X(c[0] + step / 2), Y(c[1] + step / 2)); }
    }
    g.stroke();
  }
  // numbers about every 1.2 m, on top of every room's fill
  const every = Math.max(1, Math.round(1.2 / step));
  g.font = `600 ${Math.round(0.24 * ppm)}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 4;
  g.strokeStyle = '#ffffffe6';
  g.fillStyle = '#14181c';
  for (const room of result.rooms) {
    if (!room.lux) continue;
    const [bx, by] = room.cells[0]!;
    room.cells.forEach((c, i) => {
      if (Math.round((c[0] - bx) / step) % every !== every >> 1 || Math.round((c[1] - by) / step) % every !== every >> 1) return;
      const text = String(Math.round(room.values[i]!));
      g.strokeText(text, X(c[0]), Y(c[1]));
      g.fillText(text, X(c[0]), Y(c[1]));
    });
  }
  // the map is not drawn across the windows of the outer walls: the wall's footprint there is cleared (#739)
  g.globalCompositeOperation = 'destination-out';
  for (const w of floor?.walls ?? []) {
    if (!w.outer || w.angle !== undefined) continue;
    const [rx0, ry0, rx1, ry1] = w.rect;
    for (const o of w.ops) {
      if (o.kind !== 'window') continue;
      const [ax0, ax1, ay0, ay1] = w.horiz ? [o.a, o.b, ry0, ry1] : [rx0, rx1, o.a, o.b];
      g.fillRect(X(ax0), Y(ay1), (ax1 - ax0) * ppm, (ay1 - ay0) * ppm);
    }
  }
  g.globalCompositeOperation = 'source-over';
  return { canvas, box: [x0, y0, x0 + canvas.width / ppm, y1] };
}

export class LightingView {
  on = false;
  private tool = false;
  private shown = '';
  private cache = new WeakMap<Floor, FloorLight>();
  private card: HTMLElement;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private assumptionsOpen = false;
  private listOpen = true;
  private inputs = new Set<HTMLInputElement>();

  constructor(private ed: Editor) {
    try { this.on = localStorage.getItem(LIGHT_KEY) === '1'; } catch { /* storage unavailable */ }
    this.card = document.createElement('section');
    this.card.className = 'light-card';
    this.card.setAttribute('aria-label', t('Light levels'));
    this.card.hidden = true;
    ed.vp.el.appendChild(this.card);
    // the two plan fills would hide each other: showing one switches the other off
    const coverage = coverageView(ed);
    if (this.on && coverage.on) coverage.set(false);
    coverage.onShown = () => { if (this.on) this.set(false); };
    ed.on((what) => { if (what !== 'status') this.update(); });
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); if (this.key() !== this.shown) this.update(); };
  }

  /** A checkbox showing and setting the toggle. */
  toggle(label: string): HTMLLabelElement {
    const el = document.createElement('label');
    el.className = 'light-toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.on;
    input.setAttribute('data-light-toggle', '');
    input.onchange = () => this.set(input.checked);
    this.inputs.add(input);
    el.append(input, label);
    return el;
  }

  set(on: boolean): void {
    this.on = on;
    if (on) coverageView(this.ed).set(false);
    try { if (on) localStorage.setItem(LIGHT_KEY, '1'); else localStorage.removeItem(LIGHT_KEY); } catch { /* storage unavailable */ }
    for (const i of this.inputs) { if (i.isConnected) i.checked = on; else this.inputs.delete(i); }
    this.update();
  }

  /** The Devices tool is (not) the active tool. */
  setTool(active: boolean): void { this.tool = active; this.update(); }

  private visible(): boolean {
    const { vp, selection } = this.ed;
    const lamp = selection?.path[0] === 'floors' && selection.path[2] === 'lamps';
    return this.on && vp.mode === 'plan' && !vp.site && !vp.roof && !!this.ed.house?.floors[vp.floor] && (this.tool || lamp);
  }

  private key(): string { return this.visible() ? `${this.ed.lastBuild?.revision}/${this.ed.vp.floor}` : ''; }

  /** The floor's light grids, computed once per built house. */
  result(floor: Floor): FloorLight {
    let r = this.cache.get(floor);
    if (!r) {
      const area = floor.rooms.reduce((a, room) => a + roomGeometry(room).area, 0);
      r = floorLight(floor, { plane: PLANE, step: area > 400 ? 0.3 : 0.2 });
      this.cache.set(floor, r);
    }
    return r;
  }

  update(): void {
    const key = this.key();
    if (key && key === this.shown && !this.card.hidden) return;   // a selection or the like: the picture stands
    this.shown = key;
    clearTimeout(this.timer);
    if (!key) {
      if (this.card.hidden) return;
      this.ed.overlay.set('lighting', null);
      this.card.hidden = true;
      delete this.card.dataset.lamps;
      return;
    }
    // after this frame: the edit shows first, then its light
    this.timer = setTimeout(() => this.draw(), 0);
  }

  private draw(): void {
    const floor = this.visible() ? this.ed.house!.floors[this.ed.vp.floor] : null;
    if (!floor) return;
    const result = this.result(floor);
    this.drawPlan(result, floor);
    this.drawCard(floor, result);
  }

  private drawPlan(result: FloorLight, floor?: Floor): void {
    const p = picture(result, floor);
    if (!p) return this.ed.overlay.set('lighting', null);
    const [x0, y0, x1, y1] = p.box;
    const map = new THREE.CanvasTexture(p.canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false, toneMapped: false });
    material.addEventListener('dispose', () => map.dispose());
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), material);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, this.ed.vp.floorZ() + 0.03);
    const group = new THREE.Group();
    group.add(mesh);
    this.ed.overlay.set('lighting', group);
    group.traverse((o) => { o.renderOrder = 6; });           // under the selection and the tools' marks
    this.ed.vp.requestRender();
  }

  private drawCard(floor: Floor, result: FloorLight): void {
    const el = (tag: string, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
    const head = el('header');
    const close = el('button', '×') as HTMLButtonElement;
    close.type = 'button';
    close.setAttribute('aria-label', t('Hide light levels'));
    close.onclick = () => this.set(false);
    head.append(el('h4', t('Light levels (lux)')), close);
    const legend = el('div', '', 'light-legend');
    BAND_NAMES.forEach((name, i) => {
      const item = el('span'), chip = el('i');
      chip.style.background = BAND_COLOURS[i]!;
      item.append(chip, name);
      legend.append(item);
    });
    const rooms = el('details', '', 'light-rooms') as HTMLDetailsElement;
    rooms.open = this.listOpen;
    rooms.ontoggle = () => { this.listOpen = rooms.open; };
    const table = el('table'), thead = el('thead'), titles = el('tr'), body = el('tbody');
    for (const title of [t('Room'), t('Average'), t('Lowest'), t('Target')]) titles.append(el('th', title));
    thead.append(titles);
    for (const r of result.rooms) {
      const row = el('tr');
      row.dataset.room = r.room;
      row.dataset.advice = r.advice;
      const avg = el('td', r.lux ? String(Math.round(r.lux.avg)) : '–', 'avg');
      if (r.advice !== 'no-target') avg.append(el('small', r.advice === 'ok' ? 'on target' : r.advice));
      row.append(el('th', r.name || r.room), avg, el('td', r.lux ? String(Math.round(r.lux.min)) : '–', 'min'),
        el('td', r.target ? `${r.target.lux[0]}–${r.target.lux[1]}` : '–', 'target'));
      body.append(row);
    }
    table.append(thead, body);
    rooms.append(el('summary', t('Rooms')), table);
    const about = el('details') as HTMLDetailsElement;
    about.open = this.assumptionsOpen;
    about.ontoggle = () => { this.assumptionsOpen = about.open; };
    const list = el('ul');
    for (const a of lightAssumptions()) list.append(el('li', a));
    about.append(el('summary', t('What this assumes')), list);
    const counted = floor.lamps.length - result.unrated.length;
    const notes: HTMLElement[] = [];
    if (!floor.lamps.length) notes.push(el('p', t('No lamps on this floor. Place one with the Devices tool{key}.', { key: inBrackets('tool:devices') })));
    else if (result.unrated.length) notes.push(el('p', t('{n} of {total} lamps have no output set and are not counted. Select one and give it lumens.', { n: result.unrated.length, total: floor.lamps.length })));
    this.card.replaceChildren(head, rooms, legend, ...notes, about);   // rooms first: on a phone the card is short
    this.card.hidden = false;
    this.card.dataset.lamps = String(counted);
  }
}

const views = new WeakMap<Editor, LightingView>();
/** The editor's light-level view (made on first use). */
export function lightingView(ed: Editor): LightingView {
  let v = views.get(ed);
  if (!v) { v = new LightingView(ed); views.set(ed, v); }
  return v;
}
