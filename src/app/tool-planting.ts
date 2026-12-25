// The Site level's planting brush (#448): paint a stroke and it becomes a planting (planting.add), or erase with
// the same brush (planting.erase), one undo step for each stroke. While the pointer is down the plants the stroke
// will grow are shown, from the core's own generator, so what is left out (the house, paths, decks, water) shows
// before letting go. The logic is in planting-logic.ts.

import { displayUnits, showLength } from '../core/display-units.ts';
import * as THREE from 'three';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { obstacles, type Obstacles } from '../geom/planting.ts';
import type { P2 } from '../core/spec.ts';
import { DRAW, polyline } from './overlay.ts';
import { optionBar } from './option-bar.ts';
import { Tool } from './tool-base.ts';
import { eraseStroke, houseNow, nextId, PRESETS, previewStroke, strokeCommand, strokePoints, type Brush } from './planting-logic.ts';
import { t, tn } from './i18n.ts';
import { inBrackets } from './shortcuts.ts';

const WIDTHS = [0.8, 1.5, 3, 6];
const DENSITIES: [string, string][] = [['0.4', t('Sparse')], ['0.7', t('Normal|density')], ['1', t('Dense')]];
const PLANT = '#2e8b57', GONE = '#c0392b';

export class PlantingTool extends Tool {
  readonly name = 'planting';
  private mode: 'plant' | 'erase' = 'plant';
  private preset = 'shrubs-grass';
  private width = 1.5;
  private density = 0.7;
  /** The stroke being painted: the pointer's samples, and what the house keeps plants off (read once). */
  private stroke: { samples: P2[]; obs: Obstacles } | null = null;
  /** A small screen: the option box folded by hand (#454), and the element it is built in. */
  private folded = false;
  private box: HTMLElement | null = null;

  get hint(): string {
    return this.mode === 'erase' ? t('Drag over plants to remove them.')
      : t('Drag to paint plants; a tap plants one spot. The house, paths, decks and water stay free. Select{key} a plant to change its planting.', { key: inBrackets('tool:select') });
  }
  get sketching(): boolean { return !!this.stroke; }

  private get brush(): Brush {
    return { mix: PRESETS.find((p) => p.id === this.preset)!.mix, width: this.width, density: this.density };
  }

  options(el: HTMLElement): void {
    const bar = optionBar(el);
    this.box = el;
    bar.chips({ id: 'plant-mode', label: t('Brush'), value: this.mode,
      options: [{ value: 'plant', label: t('Paint plants'), id: 'plant-paint' }, { value: 'erase', label: t('Erase|plants'), id: 'plant-erase' }],
      onPick: (v) => { this.mode = v as 'plant' | 'erase'; sync(); } });
    const kind = bar.select({ id: 'plant-kind', label: t('Plants'), value: this.preset, options: PRESETS.map((p) => [p.id, t(p.label)]), onChange: (v) => { this.preset = v; } });
    bar.chips({ id: 'plant-widths', label: t('Brush width'), value: String(this.width),
      options: WIDTHS.map((w) => ({ value: String(w), label: showLength(w, (m) => `${m} m`), title: displayUnits() === 'm' ? t('{w} m wide', { w }) : '' })),
      onPick: (v) => { this.width = Number(v); } });
    const density = bar.select({ id: 'plant-density', label: t('Density'), value: String(this.density), options: DENSITIES, onChange: (v) => { this.density = Number(v); } });
    const sync = () => {
      kind.el.hidden = density.el.hidden = this.mode === 'erase';
      bar.hint(this.hint + ' ' + t('Space-drag pans.'));
    };
    // shown on a small screen only, where the box covers the plan (style.css)
    const fold = bar.button({ id: 'plant-fold', label: '', onClick: () => { this.folded = !this.folded; draw(); } }).el;
    const draw = () => {
      el.classList.toggle('phone-folded', this.folded);
      fold.textContent = this.folded ? t('Show options') : t('Hide options');
      fold.setAttribute('aria-expanded', String(!this.folded));
    };
    draw();
    sync();
  }

  /** While a stroke is painted the box steps off a small screen's plan (#454). */
  private aside(on: boolean): void {
    document.getElementById('context-bar')?.classList.toggle('phone-painting', on);
  }

  deactivate(): void {
    this.aside(false);
    this.box?.classList.remove('phone-folded');
    this.stroke = null;
    super.deactivate();
  }

  cancel(): void {
    this.aside(false);
    this.stroke = null;
    this.ov.clear('plant-');
  }

  private ground(ev: PointerEvent): P2 | null {
    const p = this.vp.sitePoint(ev, this.ed.house?.site);
    return p ? [p[0], p[1]] : null;
  }

  private z(p: P2, dz: number): [number, number, number] {
    const site = this.ed.house!.site;
    const grid = this.vp.mode !== 'plan' && site.terrain && solveTerrain(site);
    return [p[0], p[1], (grid ? groundAt(grid, p[0], p[1]) : site.grade) + dz];
  }

  private ring(c: P2, color: string): THREE.Object3D {
    const r = this.width / 2;
    return polyline(Array.from({ length: 32 }, (_, i) => this.z([c[0] + r * Math.cos(i * Math.PI / 16), c[1] + r * Math.sin(i * Math.PI / 16)], 0.12)), color, true);
  }

  /** The plants as flat discs, one draw call however many there are. */
  private discs(list: { at: P2; r: number }[], color: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 12),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthTest: false, side: THREE.DoubleSide }), list.length);
    const m = new THREE.Matrix4();
    list.forEach((q, i) => mesh.setMatrixAt(i, m.makeScale(q.r, q.r, 1).setPosition(...this.z(q.at, 0.1))));
    mesh.frustumCulled = false;
    return mesh;
  }

  hover(ev: PointerEvent): void {
    const p = this.ground(ev);
    this.ov.track(ev);
    this.ov.set('plant-ring', p && this.ed.house ? this.ring(p, this.mode === 'erase' ? GONE : DRAW) : null);
  }

  down(ev: PointerEvent): boolean {
    const house = houseNow(this.ed), p = house && this.ground(ev);
    if (!house || !p) return false;
    this.ov.clearNote();
    this.stroke = { samples: [p], obs: obstacles(house) };
    this.aside(true);
    this.show(ev, p);
    return true;
  }

  drag(ev: PointerEvent): void {
    const s = this.stroke, p = s && this.ground(ev);
    if (!s || !p) return;
    const last = s.samples[s.samples.length - 1]!;
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 0.05) s.samples.push(p);
    this.show(ev, p);
  }

  /** The stroke so far: the brush, its path and the plants it will grow or remove. */
  private show(ev: PointerEvent, at: P2): void {
    const s = this.stroke!, house = houseNow(this.ed)!, points = strokePoints(s.samples);
    const erase = this.mode === 'erase';
    this.ov.track(ev);
    this.ov.set('plant-ring', this.ring(at, erase ? GONE : DRAW));
    this.ov.set('plant-line', points.length > 1 ? polyline(points.map((p) => this.z(p, 0.12)), erase ? GONE : DRAW, false) : null);
    const list = erase ? eraseStroke(house, points, this.width / 2, s.obs).hits
      : previewStroke(house, nextId(house.site.plantings ?? []), this.brush, points, s.obs).instances;
    this.ov.set('plant-dots', list.length ? this.discs(list, erase ? GONE : PLANT) : null);
    this.ov.tag('plant-count', tn(list.length, '{n} plant', '{n} plants'), this.z([at[0], at[1] + this.width / 2], 0.12), 'dim');
  }

  up(ev: PointerEvent): void {
    const s = this.stroke, house = houseNow(this.ed);
    this.stroke = null;
    this.aside(false);
    this.ov.clear('plant-');
    if (!s || !house) return;
    const points = strokePoints(s.samples);
    if (this.mode === 'erase') {
      const { commands } = eraseStroke(house, points, this.width / 2, s.obs);
      if (!commands.length) return this.ov.note(t('No plants under the brush.'), 'info', 2500);
      this.commit(commands);
      return;
    }
    const id = nextId(this.ed.raw.site?.plantings ?? []);
    const grown = previewStroke(house, id, this.brush, points, s.obs);
    if (!grown.instances.length) return this.ov.note(t('Nothing planted: the brush was on the house, a path, a deck, water or other plants.'), 'warning', 4000);
    if (!this.commit([strokeCommand(id, this.brush, points)])) return;
    const i = (this.ed.raw.site?.plantings ?? []).findIndex((p: { id?: string }) => p.id === id);
    this.ed.select(this.ed.plantingSel(i));
    if (grown.warning) this.ov.note(t('Too many plants for one stroke, so they are spaced wider.'), 'warning', 5000);
    else if (grown.left) this.ov.note(tn(grown.left, '{n} place left out (house, paths, decks, water or other plants).', '{n} places left out (house, paths, decks, water or other plants).'), 'info', 4000);
  }
}
