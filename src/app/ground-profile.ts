// The Site view's "Ground profile" panel (#247): the ground along a line drawn on the plan, by distance, with
// the buildings' floor levels, retaining walls, ramps and paths, and the spot heights and contour lines near the
// line as handles that are dragged, stepped with the arrow keys or typed. The line is for looking only: nothing
// is written for it. A height is changed by terrain.set-height, one step of undo. Opened by the Terrain tool.

import * as THREE from 'three';
import { displayUnits, imperial, showLength, fieldUnit, stepUnit } from '../core/display-units.ts';
import type { House, P2 } from '../core/spec.ts';
import { terrainProfile, type TerrainProfile } from '../geom/terrain-profile.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField } from './controls.ts';
import type { Editor } from './editor.ts';
import { chartHandles, chartScale, hitHandle, pointAlong, rampHandle, snapHeight, ticks, withHeight, type Box, type ChartHandle, type Scale } from './ground-profile-logic.ts';
import { t } from './i18n.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import { sheetLower } from './phone-sheet.ts';
import { houseNow } from './planting-logic.ts';

const LINE = 'ground-profile-line', AT = 'ground-profile-at';
const NS = 'http://www.w3.org/2000/svg';
function s_(tag: string, attrs: Record<string, string | number> = {}, text?: string): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

/** A height or distance on an axis: a bare number in metres (the axis says the unit), else in the units shown. */
const num = (v: number) => (displayUnits() === 'm' ? String(Math.round(v * 100) / 100) : showLength(v));
/** A height above the garden's level, signed, as the Site plan writes it. */
const height = (h: number) => `${Math.round(h * 100) > 0 ? '+' : ''}${showLength(Math.round(h * 100) / 100 + 0)}`;

interface Drag { handle: ChartHandle; h: number; from: number; y: number; pointer: number | null; moved: boolean }

export class GroundProfile {
  private el: HTMLElement | null = null;
  private svg!: SVGSVGElement;
  private back!: SVGElement;
  private front!: SVGElement;
  private readout!: HTMLElement;
  private typed!: HTMLElement;
  private line: P2[] | null = null;
  private session = 0;
  private profile: TerrainProfile | null = null;
  private handles: ChartHandle[] = [];
  private scale: Scale | null = null;
  private chosen: string | null = null;
  private drag: Drag | null = null;
  private nodes = new Map<string, SVGElement>();

  constructor(private ed: Editor) {
    ed.on((what) => {
      if (!this.line) return;
      if (ed.session !== this.session) return this.close();
      if (what === 'doc') { this.abort(); this.render(); }
    });
    // leaving the Site level closes it (every level change draws a frame)
    const vp = ed.vp, prev = vp.onRender;
    vp.onRender = () => { prev?.(); if (this.line && !vp.site) this.close(); };
  }

  /** Show the ground along `line` (house x, y). */
  open(line: P2[]): void {
    this.close();
    this.line = line.map((p) => [p[0], p[1]]);
    this.session = this.ed.session;
    this.build();
    sheetLower();
    this.render();
    // once the sheet and the panel have their places: the line where the panel does not cover it
    requestAnimationFrame(() => requestAnimationFrame(() => this.uncover()));
  }

  private uncover(): void {
    const p = this.profile, vp = this.ed.vp;
    if (!p || !this.el) return;
    const view = vp.el.getBoundingClientRect(), panel = this.el.getBoundingClientRect();
    const top = view.top + 60, bottom = panel.top - 12;
    const ys = p.samples.map((q) => view.top + vp.toScreen([q.x, q.y, q.finished])[1]);
    const lo = Math.min(...ys), hi = Math.max(...ys);
    if (bottom - top < 60 || (lo >= top && hi <= bottom)) return;
    vp.panBy(0, -((lo + hi) / 2 - (top + bottom) / 2) * vp.metresPerPixel());
  }

  close(): void {
    this.abort();
    this.line = null;
    this.profile = this.scale = null;
    this.chosen = null;
    this.nodes.clear();
    this.observer?.disconnect();
    this.el?.remove();
    this.el = null;
    this.ed.overlay.set(LINE, null);
    this.ed.overlay.set(AT, null);
  }

  private observer: ResizeObserver | null = null;

  private build(): void {
    const el = this.el = document.createElement('section');
    el.id = 'ground-profile';
    el.className = 'float';
    el.setAttribute('aria-label', t('Ground profile'));
    el.innerHTML = `<header><h4></h4><span class="ex"></span><button type="button" class="gp-close" aria-label="${t('Close the ground profile')}" title="${t('Close the ground profile')}">×</button></header>`;
    el.querySelector('h4')!.textContent = t('Ground profile');
    el.querySelector<HTMLButtonElement>('.gp-close')!.onclick = () => { this.close(); this.ed.vp.renderer.domElement.focus({ preventScroll: true }); };
    this.svg = s_('svg', { role: 'group', 'aria-label': t('Ground along the line, by distance') }) as SVGSVGElement;
    this.back = s_('g', { class: 'gp-back', 'aria-hidden': 'true' });
    this.front = s_('g', { class: 'gp-handles' });
    this.svg.append(this.back, this.front);
    this.readout = document.createElement('div');
    this.readout.className = 'gp-readout';
    this.readout.setAttribute('aria-live', 'polite');
    this.typed = document.createElement('div');
    this.typed.className = 'gp-typed';
    el.append(this.svg, this.readout, this.typed);
    this.ed.vp.el.append(el);
    this.pointers();
    let width = 0;
    this.observer = new ResizeObserver(() => { const w = this.svg.clientWidth; if (w && w !== width) { width = w; if (!this.drag) this.render(); } });
    this.observer.observe(this.svg as unknown as Element);
  }

  // ---- drawing -----------------------------------------------------------------------------------

  private house(): House | null { return houseNow(this.ed); }

  private box(): Box {
    const width = this.svg.clientWidth || 600, height = this.svg.clientHeight || 190;
    return { width, height, left: displayUnits() === 'm' ? 46 : 62, right: 14, top: 14, bottom: 34 };
  }

  /** Draw everything from the file as it is now, or as the drag would leave it. */
  private render(): void {
    const house = this.house(), line = this.line;
    if (!house || !line || !this.el) return;
    const drag = this.drag;
    const shown = drag ? withHeight(house, drag.handle.id, drag.h) : house;
    let p: TerrainProfile;
    try { p = terrainProfile(shown, line, { step: Math.max(0.1, Math.min(0.5, this.length(line) / 120)) }); } catch { return this.close(); }
    this.profile = p;
    const grade = shown.site.grade, box = this.box();
    this.handles = chartHandles(p, grade);
    // while dragging the scale stays, so the handle follows the pointer
    const sc = drag && this.scale ? this.scale : chartScale(p.length, p.zMin - grade, p.zMax - grade, box);
    this.scale = sc;
    this.svg.setAttribute('viewBox', `0 0 ${sc.box.width} ${sc.box.height}`);
    this.el.querySelector('.ex')!.textContent = sc.exaggeration >= 1.5 ? t('Heights drawn {n} times taller', { n: Math.round(sc.exaggeration) }) : '';
    this.drawBack(p, sc, grade);
    this.drawHandles(sc);
    this.drawLine(p);
    if (!drag) this.drawTyped();
  }

  private length(line: P2[]): number { return line.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - line[i]![0], q[1] - line[i]![1]), 0); }

  private drawBack(p: TerrainProfile, sc: Scale, grade: number): void {
    const out: SVGElement[] = [], b = sc.box, floor = b.height - b.bottom, right = b.width - b.right;
    const unit = imperial() ? stepUnit() : 1;
    for (const z of ticks(sc.lo, sc.hi, (floor - b.top) / 32, unit)) {
      out.push(s_('line', { class: z === 0 ? 'grid zero' : 'grid', x1: b.left, x2: right, y1: sc.y(z), y2: sc.y(z) }));
      out.push(s_('text', { class: 'tick-z', x: b.left - 5, y: sc.y(z) + 3.5, 'text-anchor': 'end' }, num(z)));
    }
    for (const s of ticks(0, p.length, (right - b.left) / 60, unit)) {
      out.push(s_('line', { class: 'grid', x1: sc.x(s), x2: sc.x(s), y1: b.top, y2: floor }));
      out.push(s_('text', { class: 'tick-s', x: sc.x(s), y: floor + 13, 'text-anchor': 'middle' }, num(s)));
    }
    const metres = displayUnits() === 'm';
    out.push(s_('text', { class: 'axis', x: right, y: b.height - 4, 'text-anchor': 'end' }, metres ? t('Distance, m') : t('Distance')));
    const up = metres ? t('Height, m') : t('Height');
    out.push(s_('text', { class: 'axis', transform: `translate(11 ${(b.top + floor) / 2}) rotate(-90)`, 'text-anchor': 'middle' }, up));
    const at = (pick: (s: TerrainProfile['samples'][number]) => number) => p.samples.map((q, i) => `${i ? 'L' : 'M'}${sc.x(q.s).toFixed(1)} ${sc.y(pick(q) - grade).toFixed(1)}`).join('');
    const finished = at((q) => q.finished);
    out.push(s_('path', { class: 'soil', d: `${finished}L${sc.x(p.length)} ${floor}L${sc.x(0)} ${floor}Z` }));
    const words: SVGElement[] = [];
    const label = (cls: string, x: number, y: number, text: string) => words.push(s_('text', { class: cls, x: Math.min(right - 2, Math.max(b.left + 2, x)), y: Math.max(10, y), 'text-anchor': x > right - 70 ? 'end' : x < b.left + 70 ? 'start' : 'middle' }, text));
    // a way's outline is several polygons: one name for each stretch of it
    const reached = new Map<string, number>();
    for (const c of p.crossings) {
      const again = c.from <= (reached.get(c.id) ?? -Infinity) + 0.1;
      reached.set(c.id, Math.max(c.to, reached.get(c.id) ?? 0));
      const x0 = sc.x(c.from), x1 = sc.x(c.to);
      if (c.kind === 'building') {
        const y = sc.y(c.z0 - grade), under = sc.y(c.bottom! - grade), name = c.name === c.id ? t('House') : c.name;
        const g = s_('g', { class: 'building', 'data-crossing': c.id });
        g.append(s_('rect', { x: x0, y: b.top, width: Math.max(1, x1 - x0), height: Math.max(0, under - b.top) }),
          s_('line', { class: 'floor', x1: x0, x2: x1, y1: y, y2: y }), s_('line', { class: 'under', x1: x0, x2: x1, y1: under, y2: under }));
        out.push(g);
        label('building', (x0 + x1) / 2, y - 5, t('{name} floor {z}', { name, z: height(c.z0 - grade) }));
      } else if (c.kind === 'retaining-wall') {
        out.push(s_('line', { class: 'retaining', 'data-crossing': c.id, x1: x0, x2: x0, y1: sc.y(c.top! - grade), y2: sc.y(c.bottom! - grade) }));
        label('retaining', x0, sc.y(c.top! - grade) - 16, `${c.name} ${showLength(c.z0 - c.z1)}`);
      } else {
        out.push(s_('line', { class: c.kind, 'data-crossing': c.id, x1: x0, x2: x1, y1: sc.y(c.z0 - grade), y2: sc.y(c.z1 - grade) }));
        if (!again) label(c.kind, (x0 + x1) / 2, sc.y(Math.max(c.z0, c.z1) - grade) + 16, c.name);
      }
    }
    out.push(s_('path', { class: 'natural', d: at((q) => q.natural) }), s_('path', { class: 'finished', d: finished }));
    out.push(...words);
    if (!p.handles.length) out.push(s_('text', { class: 'none', x: (b.left + right) / 2, y: b.top + 10, 'text-anchor': 'middle' }, t('No spot height or contour line near this line.')));
    this.back.replaceChildren(...out);
  }

  private describe(h: ChartHandle): { label: string; value: string } {
    const along = showLength(h.distance);
    const label = h.offset > 0.005 ? t('{name}, {at} along, {off} beside the line', { name: h.name, at: along, off: showLength(h.offset) }) : t('{name}, {at} along', { name: h.name, at: along });
    return { label, value: height(h.z) };
  }

  /** The handle elements stay from drawing to drawing, so the focused one keeps the focus. */
  private drawHandles(sc: Scale): void {
    const keys = new Set(this.handles.map((h) => h.key));
    for (const [k, node] of this.nodes) if (!keys.has(k)) { node.remove(); this.nodes.delete(k); }
    for (const h of this.handles) {
      let g = this.nodes.get(h.key);
      if (!g) {
        g = s_('g', { tabindex: 0, role: 'slider', 'data-handle': h.id, 'data-key': h.key });
        g.append(s_('circle', { class: 'hit', r: 14 }), s_('circle', { class: 'dot', r: 6 }));
        this.keys(g, h.key);
        this.nodes.set(h.key, g);
        this.front.append(g);
      }
      const d = this.describe(h), z = h.z;
      g.setAttribute('class', ['gp-handle', h.kind, h.offset > 0.005 ? 'off' : '', h.key === this.chosen ? 'on' : ''].filter(Boolean).join(' '));
      g.setAttribute('transform', `translate(${sc.x(h.distance).toFixed(1)} ${sc.y(z).toFixed(1)})`);
      g.setAttribute('aria-label', d.label);
      g.setAttribute('aria-orientation', 'vertical');
      g.setAttribute('aria-valuenow', String(Math.round(z * 1000) / 1000));
      g.setAttribute('aria-valuetext', d.value);
    }
  }

  /** The line on the plan and in 3D, on the finished ground. */
  private drawLine(p: TerrainProfile): void {
    const g = new THREE.Group();
    const pts = p.samples.map((q) => [q.x, q.y, q.finished + 0.1] as [number, number, number]);
    g.add(polyline(pts, DRAW));
    const size = Math.max(0.05, 4 * this.ed.vp.metresPerPixel());
    g.add(marker(pts[0]!, DRAW, size), marker(pts[pts.length - 1]!, DRAW, size));
    this.ed.overlay.set(LINE, g);
  }

  private markAt(s: number | null): void {
    const p = this.profile;
    if (s === null || !p || !this.line) return this.ed.overlay.set(AT, null);
    const [x, y] = pointAlong(this.line, s);
    const near = p.samples.reduce((a, q) => (Math.abs(q.s - s) < Math.abs(a.s - s) ? q : a));
    this.ed.overlay.set(AT, marker([x, y, near.finished + 0.15], ACCENT, Math.max(0.08, 7 * this.ed.vp.metresPerPixel())));
    this.el!.dataset.at = `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;
  }

  private say(s: number): void {
    const p = this.profile, grade = this.house()?.site.grade ?? 0;
    if (!p) return;
    const q = p.samples.reduce((a, b) => (Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a));
    this.readout.textContent = t('{at} along: ground {z}', { at: showLength(s), z: height(q.finished - grade) });
  }

  /** The chosen handle's height as a field. */
  private drawTyped(): void {
    const h = this.handles.find((x) => x.key === this.chosen);
    if (!h) {
      this.typed.replaceChildren();
      if (this.handles.length) this.typed.append(Object.assign(document.createElement('span'), { className: 'gp-hint', textContent: t('Drag a point up or down, or press it and type its height.') }));
      return;
    }
    // typing in the field: leave it be, its value is what was typed
    const key = `${h.key}:${h.z}`, typing = this.typed.contains(document.activeElement);
    if (this.typed.dataset.key === key && typing) return;
    this.typed.dataset.key = key;
    const value = h.z;
    const field = numberField({
      unit: 'm', id: 'ground-profile-height', label: t('Height of {name} above the garden\'s level', { name: h.name }), value: String(value), required: true, ambiguousAbove: 1000,
      commit: (v) => {
        const n = Math.round(v! * 1000) / 1000;
        if (n === value) return undefined;
        return editRefusal(this.ed, this.set(h.id, n));
      },
    });
    const name = Object.assign(document.createElement('span'), { className: 'gp-name', textContent: h.name, title: this.describe(h).label });
    const unit = Object.assign(document.createElement('span'), { className: 'unit' });
    unit.append(field.input, Object.assign(document.createElement('i'), { textContent: fieldUnit() }));
    this.typed.replaceChildren(name, unit, field.nodes[field.nodes.length - 1]!);
    if (typing) field.input.focus({ preventScroll: true });
  }

  // ---- changing a height -------------------------------------------------------------------------

  private command(id: string, h: number): EditCommand {
    const house = this.house(), ramp = house && rampHandle(house, id);
    if (ramp) {      // a ramp's level at one of its points (#771): ramp.set with every level, one undo step
      const levels = house!.site.ramps![ramp.i].levels.map((v, k) => (k === ramp.k ? Math.round(h * 1000) / 1000 + 0 : v));
      return { op: 'ramp.set', ramp: `site.ramps[${ramp.i}]`, levels } as EditCommand;
    }
    return { op: 'terrain.set-height', handle: id, z: Math.round(((this.house()?.site.grade ?? 0) + h) * 1000) / 1000 };
  }

  private set(id: string, h: number): boolean {
    const c = this.command(id, h);
    return this.ed.edit((d) => { applyCommands(d, [c]); });
  }

  private step(): number { return imperial() ? 0.0254 : 0.05; }

  private begin(handle: ChartHandle, pointer: number | null, y: number): void {
    this.drag = { handle, h: handle.z, from: handle.z, y, pointer, moved: false };
  }

  private preview(h: number): void {
    const d = this.drag;
    if (!d) return;
    d.h = h;
    d.moved = true;
    this.ed.live([this.command(d.handle.id, h)]);
    this.render();
    this.markAt(d.handle.distance);
    const field = this.typed.querySelector('input');
    if (field) field.value = String(h);
    this.readout.textContent = t('{name}: {z}', { name: d.handle.name, z: height(h) });
  }

  /** The drag or held arrow ends: one edit. */
  private commit(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    removeEventListener('keydown', this.escape, true);
    if (!d.moved || Math.abs(d.h - d.from) < 1e-6) { this.ed.live(null); return this.render(); }
    if (!this.set(d.handle.id, d.h)) { this.ed.live(null); this.render(); }
  }

  private abort(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    removeEventListener('keydown', this.escape, true);
    if (d.pointer !== null && this.svg.hasPointerCapture(d.pointer)) this.svg.releasePointerCapture(d.pointer);
    this.ed.live(null);
    this.readout.textContent = '';
    this.render();
  }

  private escape = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.abort();
  };

  private choose(key: string | null): void {
    this.chosen = key;
    for (const [k, g] of this.nodes) g.classList.toggle('on', k === key);
    this.drawTyped();
  }

  private keys(g: SVGElement, key: string): void {
    g.addEventListener('focus', () => {
      const h = this.handles.find((x) => x.key === key);
      if (!h) return;
      this.choose(key);
      this.markAt(h.distance);
    });
    g.addEventListener('blur', () => { if (this.drag && this.drag.pointer === null) this.commit(); });
    g.addEventListener('keydown', ((e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const h = this.handles.find((x) => x.key === key);
      if (!h) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (!this.drag) { this.begin(h, null, 0); addEventListener('keydown', this.escape, true); }
        const d = this.drag!;
        this.preview(Math.round((d.h + (e.key === 'ArrowUp' ? 1 : -1) * this.step() * (e.shiftKey ? 5 : 1)) * 1000) / 1000);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.stopPropagation();          // not the selected thing on the plan
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.typed.querySelector('input')?.select();
        this.typed.querySelector('input')?.focus();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        const i = this.handles.indexOf(h) + (e.key === 'ArrowRight' ? 1 : -1);
        (this.nodes.get(this.handles[i]?.key ?? '') as unknown as HTMLElement | undefined)?.focus();
      }
    }) as EventListener);
    g.addEventListener('keyup', ((e: KeyboardEvent) => {
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && this.drag && this.drag.pointer === null) { e.stopPropagation(); this.commit(); }
    }) as EventListener);
  }

  private pointers(): void {
    const svg = this.svg;
    const at = (e: PointerEvent): [number, number] => {
      const r = svg.getBoundingClientRect(), b = this.scale!.box;
      return [((e.clientX - r.left) / r.width) * b.width, ((e.clientY - r.top) / r.height) * b.height];
    };
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.drag || !this.scale) return;
      const [x, y] = at(e), h = hitHandle(this.handles, this.scale, x, y, e.pointerType === 'mouse' ? 12 : 22);
      this.markAt(this.scale.s(x));
      if (!h) return this.say(this.scale.s(x));
      e.preventDefault();
      (this.nodes.get(h.key) as unknown as HTMLElement).focus({ preventScroll: true });
      svg.setPointerCapture(e.pointerId);
      this.begin(h, e.pointerId, y);
      addEventListener('keydown', this.escape, true);
    });
    svg.addEventListener('pointermove', (e) => {
      if (!this.scale) return;
      const [x, y] = at(e), d = this.drag;
      if (!d) { const s = this.scale.s(x); this.markAt(s); this.say(s); return; }
      if (e.pointerId !== d.pointer) return;
      if (!d.moved && Math.abs(y - d.y) < 3) return;
      const h = snapHeight(d.from + this.scale.z(y) - this.scale.z(d.y), this.step());
      this.preview(h);
    });
    svg.addEventListener('pointerup', (e) => { if (this.drag?.pointer === e.pointerId) this.commit(); });
    svg.addEventListener('pointercancel', () => this.abort());
    svg.addEventListener('pointerleave', () => { if (!this.drag) { this.markAt(null); this.readout.textContent = ''; } });
  }
}

const panels = new WeakMap<Editor, GroundProfile>();
export function groundProfile(ed: Editor): GroundProfile {
  let g = panels.get(ed);
  if (!g) panels.set(ed, g = new GroundProfile(ed));
  return g;
}
