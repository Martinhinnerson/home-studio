// The sculpting brushes of the Terrain tool (#246): Raise, Lower, Smooth and Flatten, in the site plan and in 3D.
// A circle shows the brush's reach and a label the ground's height under it. A press and drag is one stroke,
// drawn while it is painted (the editor's live trial) and committed on release as one terrain.sculpt command, so
// one undo step; a tap is one dab; Escape drops the stroke.

import { showLength } from '../core/display-units.ts';
import { TERRAIN_LIMITS } from '../core/terrain.ts';
import type { Site } from '../core/spec.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { BRUSH_DEFAULTS, type Brush } from '../geom/terrain-sculpt.ts';
import type { EditCommand } from './commands.ts';
import { readNumber } from './controls.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { ACCENT, polyline } from './overlay.ts';
import { dist, r3, type P } from './snap.ts';
import type { ToolOverlay } from './tool-overlay.ts';

const BRUSH_NAMES: [Brush, string][] = [['raise', t('Raise')], ['lower', t('Lower')], ['smooth', t('Smooth')], ['flatten', t('Flatten')]];
const metres = (b: Brush) => b === 'raise' || b === 'lower';
const signed = (h: number) => { const v = Math.round(h * 100) / 100 + 0; return `${v > 0 ? '+' : ''}${showLength(v)}`; };

interface Stroke { site: Site; points: P[]; height: number }

export class SculptBrush {
  brush: Brush = 'raise';
  radius: number = BRUSH_DEFAULTS.radius;
  /** Raise and lower: metres a stroke. */
  raise: number = BRUSH_DEFAULTS.raise;
  /** Smooth and flatten: 0 to 1. */
  blend: number = BRUSH_DEFAULTS.blend;
  falloff: number = BRUSH_DEFAULTS.falloff;
  stroke: Stroke | null = null;
  private cursor: P | null = null;

  constructor(private ed: Editor, private ov: () => ToolOverlay) {}

  get hint(): string {
    return t('Drag on the ground to sculpt it; one stroke is one undo step, Esc drops it. The ground at spot heights, contour lines and pads stays put. Space-drag pans.');
  }

  /** The brush's fields for the tool bar. */
  options(el: HTMLElement): void {
    el.innerHTML = `<label>${t('brush')} <select id="sculpt-brush">${BRUSH_NAMES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <label>${t('radius')} <input type="text" inputmode="decimal" id="sculpt-radius" style="width:5em"></label>
      <label><span id="sculpt-strength-name"></span> <input type="text" inputmode="decimal" id="sculpt-strength" style="width:5em"></label>
      <label>${t('falloff')} <input type="text" inputmode="numeric" id="sculpt-falloff" style="width:5em"></label>`;
    const $ = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
    const brush = $<HTMLSelectElement>('#sculpt-brush'), radius = $<HTMLInputElement>('#sculpt-radius'), strength = $<HTMLInputElement>('#sculpt-strength'), falloff = $<HTMLInputElement>('#sculpt-falloff');
    const sync = () => {
      brush.value = this.brush;
      radius.value = showLength(this.radius);
      $('#sculpt-strength-name').textContent = metres(this.brush) ? t('height per stroke') : t('strength');
      strength.value = metres(this.brush) ? showLength(this.raise) : `${Math.round(this.blend * 100)} %`;
      falloff.value = `${Math.round(this.falloff * 100)} %`;
      this.draw();
    };
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    brush.onchange = () => { this.brush = brush.value as Brush; sync(); };
    radius.onchange = () => {
      const r = readNumber(radius.value, { unit: 'm', required: true });
      if (r.ok) this.radius = r3(clamp(r.value!, TERRAIN_LIMITS.radius[0], TERRAIN_LIMITS.radius[1]));
      sync();
    };
    strength.onchange = () => {
      if (metres(this.brush)) {
        const r = readNumber(strength.value, { unit: 'm', required: true });
        if (r.ok) this.raise = r3(clamp(Math.abs(r.value!), 0.01, TERRAIN_LIMITS.raise));
      } else {
        const v = parseFloat(strength.value.replace(',', '.'));
        if (Number.isFinite(v)) this.blend = clamp(v / 100, 0.01, 1);
      }
      sync();
    };
    falloff.onchange = () => {
      const v = parseFloat(falloff.value);
      if (Number.isFinite(v)) this.falloff = clamp(v / 100, 0, 1);
      sync();
    };
    for (const i of [radius, strength, falloff]) i.onkeydown = (e) => { if (e.key === 'Enter') { i.dispatchEvent(new Event('change')); i.blur(); } };
    sync();
  }

  /** The pointer on the ground as it was when the stroke began: not on the ground the stroke is raising, which
   *  would carry the pointer's spot along with it in 3D. */
  private on(ev: PointerEvent, site: Site): P | null { return this.ed.vp.sitePoint(ev, site, true); }

  private inPlot(p: P, site: Site, by = 0): boolean {
    const [x0, y0, x1, y1] = site.plot;
    return p[0] >= x0 - by && p[0] <= x1 + by && p[1] >= y0 - by && p[1] <= y1 + by;
  }

  private clamped(p: P, site: Site): P {
    const [x0, y0, x1, y1] = site.plot;
    return [r3(Math.min(x1, Math.max(x0, p[0]))), r3(Math.min(y1, Math.max(y0, p[1])))];
  }

  /** The height above the garden's level at p. */
  private above(site: Site, p: P): number {
    const g = solveTerrain(site);
    return g ? groundAt(g, p[0], p[1]) - site.grade : 0;
  }

  down(ev: PointerEvent): boolean {
    const site = this.ed.house?.site;
    if (!site || ev.altKey) return false;
    const p = this.on(ev, site);
    if (!p || !this.inPlot(p, site, this.radius)) return false;      // off the plot: the camera's drag
    const q = this.clamped(p, site);
    this.stroke = { site, points: [q], height: r3(this.above(site, q)) };
    this.cursor = q;
    this.draw();
    return true;
  }

  private extend(ev: PointerEvent): void {
    const s = this.stroke!, p = this.on(ev, s.site);
    if (!p) return;
    const q = this.clamped(p, s.site);
    this.cursor = q;
    if (dist(q, s.points[s.points.length - 1]) >= this.radius / 8 && s.points.length < TERRAIN_LIMITS.path) s.points.push(q);
  }

  private command(s: Stroke): EditCommand {
    return { op: 'terrain.sculpt', brush: this.brush, points: s.points.map((p) => [p[0], p[1]]), radius: this.radius,
      strength: metres(this.brush) ? this.raise : this.blend, falloff: this.falloff, ...(this.brush === 'flatten' ? { height: s.height } : {}) } as EditCommand;
  }

  drag(ev: PointerEvent): void {
    if (!this.stroke) return;
    this.ov().track(ev);
    this.extend(ev);
    this.ed.live([this.command(this.stroke)]);
    this.draw();
  }

  /** Ends the stroke: the command to run, or null when there is none. */
  end(ev: PointerEvent): EditCommand | null {
    const s = this.stroke;
    if (!s) return null;
    this.extend(ev);
    this.stroke = null;
    return this.command(s);
  }

  hover(ev: PointerEvent): void {
    const site = this.ed.house?.site;
    this.ov().track(ev);
    const p = site ? this.on(ev, site) : null;
    this.cursor = p && this.inPlot(p, site!) ? p : null;
    this.draw();
  }

  cancel(): void { this.stroke = null; this.draw(); }
  leave(): void { this.stroke = null; this.cursor = null; this.draw(); }

  /** The brush's circle (and its full-strength core) on the ground, and the height at its centre. */
  draw(): void {
    const ov = this.ov(), site = this.ed.drawnHouse?.site, p = this.cursor;
    if (!p || !site) { ov.clear('terrain-brush'); ov.tag('terrain-brush', null); return; }
    const grid = this.ed.vp.mode === 'plan' ? null : solveTerrain(site);
    const ring = (r: number): [number, number, number][] => Array.from({ length: 64 }, (_, k) => {
      const a = (k / 64) * Math.PI * 2, x = p[0] + r * Math.cos(a), y = p[1] + r * Math.sin(a);
      return [x, y, (grid ? groundAt(grid, x, y) : this.ed.vp.floorZ()) + 0.06];
    });
    const g = polyline(ring(this.radius), ACCENT, true);
    const inner = this.radius * (1 - this.falloff);
    if (inner > 0.05) g.add(polyline(ring(inner), '#8a6d3b', true));
    ov.set('terrain-brush', g);
    const h = this.above(site, p);
    ov.tag('terrain-brush', signed(h), [p[0], p[1], (grid ? groundAt(grid, p[0], p[1]) : this.ed.vp.floorZ()) + 0.06], 'dim');
  }
}
