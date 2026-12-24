// The plan's automatic dimensions while editing (#434, B6 #229): an SVG over the drawn plan, laid out by
// plan-autodims-layout.ts from the same chains and `dimensions` settings as the exported drawing. Off by default.
// With the Select tool, where no object is under the pointer: click a dimension to select it, drag it further
// out or in, hide it; hidden ones come back. Each change is one floor.set, one undo step.

import { planDimensions, type PlanDims } from '../core/auto-dims.ts';
import { buildingBounds } from '../export/drawing.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import type { DimSettings } from '../core/dims-settings.ts';
import type { Floor } from '../core/spec.ts';
import { applyCommands } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { changeDimensions, dimAt, layoutDims, ROW, TIER, FONT, type Box, type DimChange, type DimItem } from './plan-autodims-layout.ts';
import { lengthLabel } from './plan-dims.ts';

const instances = new WeakMap<Editor, AutoDims>();
/** The editor's automatic dimensions, where the app has made them (main.ts). */
export const autoDims = (ed: Editor): AutoDims | undefined => instances.get(ed);

const SVG = 'http://www.w3.org/2000/svg';
const r = (v: number) => Math.round(v * 10) / 10;
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

export class AutoDims {
  private on = false;
  private svg = document.createElementNS(SVG, 'svg');
  private group = document.createElementNS(SVG, 'g');
  private bar = document.createElement('div');
  private items: DimItem[] = [];
  private plan: PlanDims | null = null;
  /** What the drawing was laid out from, and at which scale (a pan only moves it). */
  private built: { floor: Floor | null; mpp: number; names: boolean } = { floor: null, mpp: 0, names: false };
  private stale = true;
  private selected: string | null = null;
  private over: string | null = null;
  private press: { key: string; x: number; y: number; item: DimItem; offset: number; patch: { offset?: number; at?: number } | null } | null = null;
  private text = document.createElement('canvas').getContext('2d')!;

  constructor(private ed: Editor, private toggle: HTMLInputElement, private restore: HTMLButtonElement) {
    instances.set(ed, this);
    const vp = ed.vp;
    this.svg.id = 'plan-autodims';
    this.svg.append(this.group);
    vp.renderer.domElement.after(this.svg);                   // over the grid, under the HTML labels
    this.bar.id = 'autodim-bar';
    this.bar.className = 'float';
    this.bar.hidden = true;
    vp.el.append(this.bar);
    toggle.onchange = () => { this.on = toggle.checked; this.stale = true; this.select(null); vp.requestRender(); };
    this.on = toggle.checked;
    restore.onclick = () => this.change({ showAll: true });
    // a selected object takes over from a selected dimension
    ed.on((what) => { if (what === 'selection' && ed.selection) this.select(null); });
    const before = vp.onRender;
    vp.onRender = () => { before?.(); this.render(); };
  }

  /** Shown now: switched on, in the drawn plan of a floor. */
  get visible(): boolean {
    const vp = this.ed.vp;
    return this.on && vp.drafting && !vp.site && !vp.roof && !vp.filming && !!this.ed.house?.floors[vp.floor];
  }

  private render(): void {
    const vp = this.ed.vp;
    this.toggle.closest('label')!.hidden = vp.site || vp.roof;
    if (!this.visible) {
      this.svg.style.display = 'none';
      this.bar.hidden = this.restore.hidden = true;
      this.items = [];
      this.selected = this.over = this.press = null;
      this.stale = true;
      return;
    }
    this.svg.style.display = '';
    const floor = this.ed.house!.floors[vp.floor], mpp = vp.metresPerPixel();
    const names = (document.querySelector('#room-labels') as HTMLInputElement | null)?.checked !== false && !vp.hiddenLayers.has('rooms');
    if (this.stale || floor !== this.built.floor || names !== this.built.names || Math.abs(mpp / this.built.mpp - 1) > 0.04) this.layout(floor, mpp, names);
    const [x, y] = vp.toScreen([0, 0, vp.floorZ()]);
    this.group.setAttribute('transform', `translate(${r(x)} ${r(y)}) scale(${this.built.mpp / mpp})`);
    this.placeBar(x, y, this.built.mpp / mpp);
  }

  private settings(floor: Floor): DimSettings {
    const s = floor.dimensions ?? { hide: [], adjust: {}, chains: [] };
    const p = this.press;
    return p?.patch ? { ...s, adjust: { ...s.adjust, [p.key]: { ...s.adjust[p.key], ...(p.patch.at !== undefined ? { offset: 0 } : {}), ...p.patch } } } : s;
  }

  private layout(floor: Floor, mpp: number, names: boolean): void {
    this.built = { floor, mpp, names };
    this.bar.replaceChildren();                                 // refilled from what is now laid out
    this.stale = false;
    const settings = this.settings(floor);
    this.plan = planDimensions(floor, settings);
    this.text.font = `${FONT}px ${getComputedStyle(this.ed.vp.el).fontFamily}`;
    const width = (s: string) => this.text.measureText(s).width;
    // the room name tags (overlay.ts: 12px name, 11px area beneath), which figures keep clear of
    const avoid: Box[] = names ? floor.rooms.map((room) => {
      const { label: [x, y] } = roomGeometry(room);
      const w = Math.max(width(room.name || room.key) * 1.2, width('00.00 m²')) / 2 + 3;
      return [x / mpp - w, -y / mpp - 16, x / mpp + w, -y / mpp + 16];
    }) : [];
    this.items = this.plan.ext ? layoutDims(this.plan, buildingBounds(floor), floor.dimensions?.linked ?? [], { mpp, width, avoid }) : [];
    if (this.selected && !this.items.some((i) => i.key === this.selected)) this.selected = null;
    this.restore.hidden = !this.plan.hidden.length;
    this.draw();
  }

  private draw(): void {
    this.group.innerHTML = this.items.map((i) => {
      const cls = (i.broken ? ' broken' : '') + (i.kind === 'linked' ? ' linked' : '') + (i.key === this.selected ? ' selected' : i.key === this.over ? ' over' : '');
      const d = i.lines.map(([a, b, c, e]) => `M${r(a)} ${r(b)}L${r(c)} ${r(e)}`).join('');
      const figures = i.figures.map((f) => `<text x="${r(f.x)}" y="${r(f.y)}"${f.rot ? ` transform="rotate(${f.rot} ${r(f.x)} ${r(f.y)})"` : ''}>${escape(f.text)}</text>`).join('');
      return `<g class="autodim${cls}" data-key="${escape(i.key)}" data-kind="${i.kind}"><path d="${d}"/>${figures}</g>`;
    }).join('');
  }

  private placeBar(x: number, y: number, k: number): void {
    const item = this.items.find((i) => i.key === this.selected);
    this.bar.hidden = !item || !!this.press?.patch;
    if (!item || this.bar.hidden) return;
    if (this.bar.dataset.key !== item.key || !this.bar.childElementCount) this.fillBar(item);
    const l = item.lines[0], W = this.ed.vp.el.clientWidth, H = this.ed.vp.el.clientHeight;
    const cx = x + (l[0] + l[2]) / 2 * k, cy = y + (l[1] + l[3]) / 2 * k;
    const w = this.bar.offsetWidth, h = this.bar.offsetHeight;
    const clamp = (v: number, max: number) => Math.max(8, Math.min(v, max - 8));
    // away from the building, so the bar does not cover the chains nearer it
    const above = cy - h - 22;
    this.bar.style.left = clamp(cx - w / 2, W - w) + 'px';
    this.bar.style.top = clamp((item.side === 's' && cy + 14 + h < H - 60) || above < 56 ? cy + 14 : above, H - h) + 'px';
  }

  private fillBar(item: DimItem): void {
    const button = (text: string, run: () => void, id: string) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.dataset.act = id;
      b.onclick = run;
      return b;
    };
    const name = document.createElement('span');
    name.textContent = t('Dimension {length}', { length: lengthLabel(item.length) });
    this.bar.dataset.key = item.key;
    this.bar.replaceChildren(name, button(t('Hide'), () => this.change({ hide: item.key, dropped: this.plan!.dropped }), 'hide'));
    if (this.built.floor?.dimensions?.adjust[item.key]) this.bar.append(button(t('Reset position'), () => this.change({ reset: item.key }), 'reset'));
    if (this.plan?.hidden.length) this.bar.append(button(t('Show hidden dimensions'), () => this.change({ showAll: true }), 'show'));
  }

  private change(change: DimChange): void {
    const fi = this.ed.vp.floor, f = this.ed.raw.floors?.[fi];
    if (!f) return;
    const ids = (f.walls ?? []).map((w: any) => typeof w?.id === 'string' ? w.id : undefined);
    const dimensions = changeDimensions(f.dimensions, ids, change);
    if ('hide' in change) this.selected = null;
    this.ed.edit((d) => { applyCommands(d, [{ op: 'floor.set', floor: String(f.id), dimensions }]); });
    this.ed.vp.requestRender();
  }

  select(key: string | null): void {
    if (key === this.selected) return;
    this.selected = key;
    this.bar.replaceChildren();
    if (key === null) this.bar.hidden = true;
    this.draw();
    this.ed.vp.requestRender();
  }

  // --- the pointer (the Select tool asks only where no object is under it) -----------------------

  private at(ev: { clientX: number; clientY: number; pointerType?: string }): DimItem | null {
    if (!this.visible) return null;
    const p = this.ed.vp.floorPoint(ev);
    return p && dimAt(this.items, p[0] / this.built.mpp, -p[1] / this.built.mpp, ev.pointerType === 'touch' ? 14 : 6);
  }

  hover(ev: PointerEvent | null): boolean {
    const key = (ev && this.at(ev)?.key) ?? null;
    if (key !== this.over) { this.over = key; this.draw(); }
    return key !== null;
  }

  /** Take the drag from here? By touch only once it is selected, so a drag can still move the view. */
  down(ev: PointerEvent): boolean {
    const item = this.at(ev);
    if (!item || (ev.pointerType === 'touch' && this.selected !== item.key)) return false;
    const chain = this.plan!.chains.find((c) => c.key === item.key)!;
    this.press = { key: item.key, x: ev.clientX, y: ev.clientY, item, offset: chain.offset, patch: null };
    return true;
  }
  get dragging(): boolean { return !!this.press; }

  drag(ev: PointerEvent): void {
    const p = this.press;
    if (!p) return;
    const mpp = this.ed.vp.metresPerPixel(), i = p.item;
    const d = i.axis === 0 ? (p.y - ev.clientY) * mpp : (ev.clientX - p.x) * mpp;   // across the line, house metres
    const step = (v: number) => Math.round(v * 20) / 20;
    if (i.side) {
      const out = i.side === 'n' || i.side === 'e' ? d : -d;
      const tier = this.plan!.chains.find((c) => c.key === p.key)!.tier!;
      p.patch = { offset: step(Math.max(-(ROW + TIER * tier - 8) * mpp, Math.min(20, p.offset + out))) };
    } else {
      const [lo, hi] = i.range ?? [-Infinity, Infinity];
      p.patch = { at: Math.max(lo + 0.05, Math.min(hi - 0.05, step(i.across + d))) };
    }
    this.selected = p.key;
    this.stale = true;
    this.ed.vp.requestRender();
  }

  up(moved: boolean): void {
    const p = this.press;
    if (!p) return;
    this.press = null;
    // moved: the preview stays on screen until the rebuilt house is laid out
    if (moved && p.patch) this.change({ move: p.key, patch: p.patch });
    else { this.stale = true; this.ed.select(null); this.select(p.key); }
    this.ed.vp.requestRender();
  }

  cancel(): void {
    if (!this.press) return;
    this.press = null;
    this.stale = true;
    this.ed.vp.requestRender();
  }

  /** A tap that no object took: select the dimension there, or leave the selected one. */
  click(ev: PointerEvent): boolean {
    const item = this.at(ev);
    if (item) this.ed.select(null);
    this.select(item?.key ?? null);
    return !!item;
  }

  key(e: KeyboardEvent): boolean {
    if (!this.selected || !this.visible) return false;
    if (e.key === 'Escape') { this.select(null); return true; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
    this.change({ hide: this.selected, dropped: this.plan!.dropped });
    return true;
  }
}
