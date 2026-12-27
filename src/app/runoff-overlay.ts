// Rain runoff on the Site plan (#382): arrows downhill, the main flow lines, basins where water stays and doors it
// runs to (geom/runoff-barriers.ts), with a card that lists them and says what is assumed. Off by default; without
// terrain the card, asked for in Studies (#756), says what is missing. A view setting kept in this browser, never in the house file, and drawn in the viewport's 3D overlay, so
// drawing exports do not have it.
import { displayUnits, saidIn, showArea, showLength, showVolume } from '../core/display-units.ts';
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { compass } from '../core/sun-study.ts';
import type { House, P2 } from '../core/spec.ts';
import { houseRunoff } from '../geom/runoff-barriers.ts';
import { DIRS, type Depression, type DoorRunoff, type Runoff } from '../geom/runoff.ts';
import type { Editor } from './editor.ts';
import { t, tn } from './i18n.ts';
import { said } from './study-words.ts';
import { studied } from './study-view.ts';

export const RUNOFF_KEY = 'home-studio:runoff';
const WATER = '#14508c', RISK = '#a3360f';

/** At most about 20 000 points over the plot, 0.5 m apart or more. */
export const runoffStep = ([x0, y0, x1, y1]: number[]) => Math.max(0.5, Math.ceil(Math.sqrt(((x1 - x0) * (y1 - y0)) / 20000) * 10) / 10);

export const basinText = (d: Depression): string => {
  const area = d.area.toFixed(0), said: [string, number, 'm²' | 'm³'][] = [[area, d.area, 'm²']];
  if (d.enclosed) return saidIn(t('{area} m², walled in: no way out', { area }), said);
  const cm = (d.depth! * 100).toFixed(0), volume = d.volume! < 0.1 ? t('under 0.1') : d.volume!.toFixed(1);
  if (displayUnits() === 'm') return t('{area} m², {depth} cm deep, about {volume} m³', { area, depth: cm, volume });
  return t('{area}, {depth} deep, about {volume}', { area: showArea(d.area), depth: showLength(d.depth!), volume: showVolume(d.volume!) });
};

export const doorName = (house: House, d: DoorRunoff) =>
  t('{name} ({floor}, faces {direction})', { name: d.name ?? t('Door'), floor: house.floors.find(f => f.id === d.floor)?.name ?? d.floor, direction: t(compass(d.facing)!) });

/** A door's reason inside a sentence. */
const words = (s: string): string => { const x = said(s); return x.charAt(0).toLowerCase() + x.slice(1); };

/** A diagonally hatched square, so a basin reads without its colour. */
let hatchTexture: THREE.Texture | null = null;
function hatch(): THREE.Texture {
  if (hatchTexture) return hatchTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3f8fd045';
  g.fillRect(0, 0, 32, 32);
  g.strokeStyle = WATER;
  g.lineWidth = 3;
  for (const o of [-32, 0, 32]) { g.beginPath(); g.moveTo(o, 32); g.lineTo(o + 32, 0); g.stroke(); }
  hatchTexture = new THREE.CanvasTexture(c);
  hatchTexture.wrapS = hatchTexture.wrapT = THREE.RepeatWrapping;
  hatchTexture.colorSpace = THREE.SRGBColorSpace;
  return hatchTexture;
}
const flat = (o: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, transparent: true, toneMapped: false, side: THREE.DoubleSide, ...o });

/** Segments [x1, y1, x2, y2, ...] as lines `width` pixels wide over a white rim. */
function strokes(group: THREE.Group, xy: number[], z: number, color: string, width: number, order: number): void {
  if (!xy.length) return;
  const pos: number[] = [];
  for (let i = 0; i < xy.length; i += 2) pos.push(xy[i], xy[i + 1], z);
  for (const [c, w, o] of [['#ffffff', width + 2.5, order], [color, width, order + 0.5]] as const) {
    const line = new LineSegments2(new LineSegmentsGeometry().setPositions(pos),
      new LineMaterial({ color: c, linewidth: w, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }));
    line.userData.order = o;
    group.add(line);
  }
}

/** An arrow of length `size` centred on each sampled point that has a way down. */
function arrows(r: Runoff, gap: number): number[] {
  const out: number[] = [], every = Math.max(1, Math.round(gap / r.step)), size = every * r.step * 0.55;
  for (let j = every >> 1; j < r.ny; j += every) for (let i = every >> 1; i < r.nx; i += every) {
    const k = j * r.nx + i, d = r.flowDir[k];
    if (d < 0 || r.solid[k] || r.slopePct[k] < 0.5) continue;
    // the smooth aspect, unless a wall or fence turns the water another way
    const way = Math.atan2(DIRS[d][0], DIRS[d][1]), smooth = r.aspect[k] * Math.PI / 180;
    const a = Number.isFinite(smooth) && Math.cos(smooth - way) > 0.7 ? smooth : way;
    const ux = Math.sin(a), uy = Math.cos(a), x = r.x0 + i * r.step, y = r.y0 + j * r.step;
    const tip = [x + ux * size / 2, y + uy * size / 2], head = size * 0.4;
    out.push(x - ux * size / 2, y - uy * size / 2, tip[0], tip[1]);
    for (const s of [1, -1]) out.push(tip[0], tip[1], tip[0] - (ux * 0.8 - s * uy * 0.6) * head, tip[1] - (uy * 0.8 + s * ux * 0.6) * head);
  }
  return out;
}

/** The steps along which much water runs. */
function channels(r: Runoff): number[] {
  const out: number[] = [], least = Math.max(15, r.nx * r.ny * r.step * r.step * 0.03) / (r.step * r.step);
  for (let k = 0; k < r.accumulation.length; k++) {
    const d = r.flowDir[k];
    if (d < 0 || r.accumulation[k] < least) continue;
    const x = r.x0 + (k % r.nx) * r.step, y = r.y0 + Math.floor(k / r.nx) * r.step;
    out.push(x, y, x + DIRS[d][0] * r.step, y + DIRS[d][1] * r.step);
  }
  return out;
}

/** A basin's cells as squares, and the edges round them. */
function basinShape(r: Runoff, b: Depression, z: number): { fill: THREE.BufferGeometry; edge: number[] } {
  const has = new Set(b.cells), pos: number[] = [], uv: number[] = [], edge: number[] = [], h = r.step / 2;
  for (const k of b.cells) {
    const i = k % r.nx, x = r.x0 + i * r.step, y = r.y0 + ((k - i) / r.nx) * r.step;
    for (const [px, py] of [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y - h], [x + h, y + h], [x - h, y + h]]) { pos.push(px, py, z); uv.push(px / 0.6, py / 0.6); }
    if (i === 0 || !has.has(k - 1)) edge.push(x - h, y - h, x - h, y + h);
    if (i === r.nx - 1 || !has.has(k + 1)) edge.push(x + h, y - h, x + h, y + h);
    if (!has.has(k - r.nx)) edge.push(x - h, y - h, x + h, y - h);
    if (!has.has(k + r.nx)) edge.push(x - h, y + h, x + h, y + h);
  }
  const fill = new THREE.BufferGeometry();
  fill.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fill.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return { fill, edge };
}

export class RunoffView {
  on = false;
  private shown: House | null = null;
  private asked = -1;
  private cache = new WeakMap<House, Runoff>();
  private card: HTMLElement;
  private input: HTMLInputElement | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private assumptionsOpen = false;
  private listOpen = !matchMedia('(max-width: 700px)').matches;
  /** times the study was computed (the card's data-runs, for tests) */
  runs = 0;

  constructor(private ed: Editor) {
    try { this.on = localStorage.getItem(RUNOFF_KEY) === '1'; } catch { /* storage unavailable */ }
    this.card = document.createElement('section');
    this.card.className = 'runoff-card';
    this.card.setAttribute('aria-label', t('Rain runoff'));
    this.card.hidden = true;
    ed.vp.el.appendChild(this.card);
    // the switch sits with the site plan's other terrain layers, shown only when there is terrain
    const menu = document.querySelector('#show-terrain');
    if (menu) {
      const label = document.createElement('label');
      label.className = 'r';
      this.input = document.createElement('input');
      this.input.type = 'checkbox';
      this.input.id = 'terrain-runoff';
      this.input.checked = this.on;
      this.input.onchange = () => this.set(this.input!.checked);
      label.append(this.input, ' ' + t('Rain runoff'));
      menu.append(label);
    }
    ed.on(what => { if (what !== 'status') this.update(); });
    const prev = ed.vp.onRender;
    // the view and the level have no events of their own: compare on each frame (cheap)
    ed.vp.onRender = () => { prev?.(); if (this.wanted() !== this.shown) this.update(); };
  }

  set(on: boolean): void {
    this.on = on;
    try { if (on) localStorage.setItem(RUNOFF_KEY, '1'); else localStorage.removeItem(RUNOFF_KEY); } catch { /* storage unavailable */ }
    if (this.input) this.input.checked = on;
    this.update();
  }

  /** Asked for in Studies: also where there is no terrain, to say so. */
  ask(): void { this.asked = this.ed.session; this.set(true); }
  get visible(): boolean { return !!this.shown; }

  /** The built house the overlay is for, or null when it is not to be shown. */
  private wanted(): House | null {
    const { vp } = this.ed;
    if (!this.on || vp.mode !== 'plan' || !vp.site) return null;
    const house = studied(this.ed);
    return house && (house.site.terrain || this.asked === this.ed.session) ? house : null;
  }

  /** The study, computed once per built house. */
  result(house: House): Runoff {
    let r = this.cache.get(house);
    if (!r) {
      r = houseRunoff(house, runoffStep(house.site.plot));
      this.runs++;
      this.cache.set(house, r);
    }
    return r;
  }

  update(): void {
    const house = this.wanted();
    if (house === this.shown) return;
    this.shown = house;
    clearTimeout(this.timer);
    if (!house) return this.clear();
    // after this frame: the edit shows first, then where its water goes
    this.timer = setTimeout(() => {
      if (this.wanted() !== house) return;
      if (!house.site.terrain) { this.clear(); this.drawCard(house, null); return; }
      const r = this.result(house);
      this.drawPlan(house, r);
      this.drawCard(house, r);
    }, 30);
  }

  private clear(): void {
    this.ed.overlay.set('runoff', null);
    this.ed.overlay.clearLabels('runoff:');
    this.card.hidden = true;
    delete this.card.dataset.basins;
  }

  private drawPlan(house: House, r: Runoff): void {
    const z = this.ed.vp.floorZ() + 0.03, group = new THREE.Group();
    const [x0, y0, x1, y1] = house.site.plot;
    this.ed.overlay.clearLabels('runoff:');
    r.depressions.forEach((b, i) => {
      const { fill, edge } = basinShape(r, b, z);
      const mesh = new THREE.Mesh(fill, flat({ map: hatch() }));
      mesh.userData.order = 6;
      group.add(mesh);
      strokes(group, edge, z, WATER, 2, 7);
      this.ed.overlay.label(`runoff:b${i}`, `B${i + 1}`, [b.x, b.y, z], { className: 'runoff-basin' });
    });
    strokes(group, arrows(r, Math.min(4, Math.max(1.2, Math.max(x1 - x0, y1 - y0) / 24))), z, WATER, 1.4, 8);
    strokes(group, channels(r), z, WATER, 3.5, 9);
    r.doors.filter(d => d.atRisk).forEach((d, i) => {
      // a triangle just outside the door, pointing at it
      const [nx, ny] = [Math.sin(d.facing * Math.PI / 180), Math.cos(d.facing * Math.PI / 180)];
      const at = (out: number, side: number): P2 => [d.at[0] + nx * out - ny * side, d.at[1] + ny * out + nx * side];
      const [a, b, c] = [at(0.05, 0), at(0.85, 0.5), at(0.85, -0.5)];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c].flatMap(p => [p[0], p[1], z]), 3));
      const mesh = new THREE.Mesh(g, flat({ color: RISK }));
      mesh.userData.order = 11;
      group.add(mesh);
      strokes(group, [...a, ...b, ...b, ...c, ...c, ...a], z, RISK, 2, 12);
      const tag = at(1.25, 0);
      this.ed.overlay.label(`runoff:d${i}`, `! D${i + 1}`, [tag[0], tag[1], z], { className: 'runoff-door' });
    });
    this.ed.overlay.set('runoff', group);
    group.traverse(o => { o.renderOrder = o.userData.order ?? 6; });   // under the selection and the tools' marks
    this.ed.vp.requestRender();
  }

  private drawCard(house: House, r: Runoff | null): void {
    const el = (tag: string, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
    const head = el('header');
    const close = el('button', '×') as HTMLButtonElement;
    close.type = 'button';
    close.setAttribute('aria-label', t('Hide rain runoff'));
    close.onclick = () => this.set(false);
    head.append(el('h4', t('Rain runoff')), close);
    this.card.hidden = false;
    if (!r) {
      this.card.replaceChildren(head, el('p', t('The plot has no heights, so there is no slope for the rain to follow. Give it some with the Terrain tool, or under Slope of the plot in the House tab on the whole plot.')));
      return;
    }
    const legend = el('div', '', 'runoff-legend');
    for (const [cls, mark, text] of [['arrow', '→', t('Downhill')], ['channel', '', t('Much water')], ['basin', '', t('B: water stays')], ['door', '▲', t('D: door at risk')]]) {
      const item = el('span');
      const icon = el('i', mark, cls);
      icon.setAttribute('aria-hidden', 'true');
      item.append(icon, text);
      legend.append(item);
    }
    const risk = r.doors.filter(d => d.atRisk);
    const list = el('details', '', 'runoff-lists') as HTMLDetailsElement;
    list.open = this.listOpen;
    list.ontoggle = () => { this.listOpen = list.open; };
    const basins = (n: number) => n ? tn(n, '{n} basin', '{n} basins') : t('No basins');
    const doors = (n: number) => n ? tn(n, '{n} door at risk', '{n} doors at risk') : t('No doors at risk');
    list.append(el('summary', `${basins(r.depressions.length)}, ${doors(risk.length)}`));
    const rows = (title: string, cls: string, items: string[], none: string) => {
      list.append(el('h5', title));
      if (!items.length) return list.append(el('p', none));
      const ul = el('ul', '', cls);
      for (const t of items) ul.append(el('li', t));
      list.append(ul);
    };
    rows(t('Basins'), 'runoff-basins', r.depressions.map((b, i) => `B${i + 1}: ${basinText(b)}`), t('Nowhere on the plot holds water.'));
    rows(t('Doors at risk'), 'runoff-doors', risk.map((d, i) => `D${i + 1}: ${doorName(house, d)}: ${words(d.reason)}.`),
      r.doors.length ? t('None of the {n} outer doors near the ground.', { n: r.doors.length }) : t('There are no outer doors near the ground.'));
    const about = el('details', '', 'runoff-about') as HTMLDetailsElement;
    about.open = this.assumptionsOpen;
    about.ontoggle = () => { this.assumptionsOpen = about.open; };
    const ul = el('ul');
    for (const a of r.assumptions) ul.append(el('li', said(a)));
    about.append(el('summary', t('What this assumes')), ul);
    this.card.replaceChildren(head, legend, list, about);
    this.card.hidden = false;
    this.card.dataset.basins = String(r.depressions.length);
    this.card.dataset.risk = String(risk.length);
    this.card.dataset.runs = String(this.runs);
  }
}

const views = new WeakMap<Editor, RunoffView>();
/** The editor's runoff view (made on first use). */
export function runoffView(ed: Editor): RunoffView {
  let v = views.get(ed);
  if (!v) { v = new RunoffView(ed); views.set(ed, v); }
  return v;
}
