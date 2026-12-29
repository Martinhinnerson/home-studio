// The plan's automatic dimensions while editing (#434, B6 #229): an SVG over the drawn plan, laid out by
// plan-autodims-layout.ts from the same chains and `dimensions` settings as the exported drawing. Off by default.
// With the Select tool, where no object is under the pointer: click a dimension to select it, drag it further
// out or in, hide it; hidden ones come back. Each change is one floor.set, one undo step.
// Saved dimensions that follow the house (#440, core/linked-dims.ts) are shown here whether the automatic ones
// are on or not: drag the offset, change offset and text in the bar, delete, or link a broken one again.
// So are a floor's fixed `plan_dimensions` (#920, free-dims.ts) while the Dimensions layer is on: drag the offset,
// change it in the bar, delete.

import { planDimensions, type PlanDims } from '../core/auto-dims.ts';
import { buildingBounds } from '../export/drawing.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import type { DimSettings } from '../core/dims-settings.ts';
import type { LinkedDim } from '../core/linked-dims.ts';
import type { Floor } from '../core/spec.ts';
import { applyCommands } from './commands.ts';
import type { Editor } from './editor.ts';
import { floorWalls } from './edits.ts';
import { planScene } from './plan-pick.ts';
import { typeLength } from './type-length.ts';
import { chainSpan, linkedSpan, type SpanOr } from './type-length-logic.ts';
import { t } from './i18n.ts';
import { changeDimensions, dimAt, isSaved, layoutDims, ROW, TIER, FONT, type Box, type DimChange, type DimItem, type SavedDim } from './plan-autodims-layout.ts';
import { editFree, freeDims, type FreeChange } from './free-dims.ts';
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
  private press: { key: string; type: boolean; figure: number | null; x: number; y: number; item: DimItem; offset: number; patch: { offset?: number; at?: number } | null } | null = null;
  /** "Link again" in a broken dimension's bar (the Dimension tool takes it from here, main.ts). */
  relink: (id: string) => void = () => {};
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

  /** The floor's fixed dimensions are shown (the Dimensions layer, tool-dimension.ts showDimensions). */
  private freeOn = true;
  set showFree(on: boolean) { if (on !== this.freeOn) { this.freeOn = on; this.stale = true; this.ed.vp.requestRender(); } }

  /** Shown now: in the drawn plan of a floor, switched on or with saved or fixed dimensions on it. */
  get visible(): boolean {
    const vp = this.ed.vp, floor = this.ed.stateHouse?.floors[vp.floor];
    return vp.drafting && !vp.site && !vp.roof && !vp.filming && !this.ed.alternative && !!floor && (this.on || !!floor.dimensions?.linked?.length || this.free().length > 0);
  }

  private saved(floor: Floor | null): LinkedDim[] { return (floor?.dimensions?.linked ?? []) as LinkedDim[]; }
  /** The fixed dimensions of the floor shown, as written (#920). */
  private free(): SavedDim[] { return this.freeOn ? freeDims(this.ed.raw?.floors?.[this.ed.vp.floor]?.plan_dimensions) : []; }

  private render(): void {
    const vp = this.ed.vp;
    this.toggle.closest('label')!.hidden = vp.site || vp.roof;
    if (!this.visible) {
      this.svg.style.display = 'none';
      this.bar.hidden = this.restore.hidden = true;
      this.group.replaceChildren();
      this.items = [];
      this.selected = this.over = this.press = null;
      this.stale = true;
      return;
    }
    this.svg.style.display = '';
    const floor = this.ed.stateHouse!.floors[vp.floor], mpp = vp.metresPerPixel();
    const names = (document.querySelector('#room-labels') as HTMLInputElement | null)?.checked !== false && !vp.hiddenLayers.has('rooms');
    if (this.stale || floor !== this.built.floor || names !== this.built.names || Math.abs(mpp / this.built.mpp - 1) > 0.04) this.layout(floor, mpp, names);
    const [x, y] = vp.toScreen([0, 0, vp.floorZ()]);
    this.group.setAttribute('transform', `translate(${r(x)} ${r(y)}) scale(${this.built.mpp / mpp})`);
    this.placeBar(x, y, this.built.mpp / mpp);
  }

  private settings(floor: Floor): DimSettings {
    const s = floor.dimensions ?? { hide: [], adjust: {}, chains: [] };
    const p = this.press;
    return p?.patch && !isSaved(p.item) ? { ...s, adjust: { ...s.adjust, [p.key]: { ...s.adjust[p.key], ...(p.patch.at !== undefined ? { offset: 0 } : {}), ...p.patch } } } : s;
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
    const p = this.press;
    const linked = [...this.saved(floor), ...this.free()].map((d) => p?.patch && p.key === d.id ? { ...d, offset: p.patch.offset! } : d);
    const ext = buildingBounds(floor);
    this.items = layoutDims(this.on && this.plan.ext ? this.plan : { ...this.plan, chains: [] }, ext.every(Number.isFinite) ? ext : [0, 0, 0, 0], linked, { mpp, width, avoid });
    if (this.selected && !this.items.some((i) => i.key === this.selected)) this.selected = null;
    this.restore.hidden = !this.on || !this.plan.hidden.length;
    this.draw();
  }

  private draw(): void {
    this.group.innerHTML = this.items.map((i) => {
      const cls = (i.broken ? ' broken' : '') + (i.own ? ' own' : '') + (isSaved(i) ? ' linked' : '') + (i.key === this.selected ? ' selected' : i.key === this.over ? ' over' : '');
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
    const field = typeLength(this.ed).rect;
    const left = parseFloat(this.bar.style.left), top = parseFloat(this.bar.style.top);
    if (field && left < field.right && left + w > field.left && top < field.bottom && top + h > field.top)
      this.bar.style.top = clamp(field.bottom + 8 + h < H ? field.bottom + 8 : field.top - h - 8, H - h) + 'px';
  }

  private fillBar(item: DimItem): void {
    const button = (text: string, run: () => void, id: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.dataset.act = id;
      b.onclick = run;
      return b;
    };
    const name = document.createElement('span');
    this.bar.dataset.key = item.key;
    if (item.kind === 'linked') return this.fillSaved(item, name, button);
    if (item.kind === 'free') return this.fillFree(item, name, button);
    name.textContent = t('Dimension {length}', { length: lengthLabel(item.length) });
    this.bar.replaceChildren(name, button(t('Hide'), () => this.change({ hide: item.key, dropped: this.plan!.dropped }), 'hide'));
    if (this.built.floor?.dimensions?.adjust[item.key]) this.bar.append(button(t('Reset position'), () => this.change({ reset: item.key }), 'reset'));
    if (this.plan?.hidden.length) this.bar.append(button(t('Show hidden dimensions'), () => this.change({ showAll: true }), 'show'));
  }

  private fillSaved(item: DimItem, name: HTMLSpanElement, button: (text: string, run: () => void, id: string) => HTMLButtonElement): void {
    const d = this.saved(this.built.floor).find((x) => x.id === item.key);
    if (!d) return;
    const remove = button(t('Delete'), () => this.command({ op: 'dimension.remove', id: d.id }), 'delete');
    if (item.broken) {
      // the end that no longer resolves, by what it named
      const ref = d.broken?.startsWith('b') ? d.b : d.a, gone = d.broken?.includes('gone');
      name.textContent = !gone ? t('Broken: what it measured has changed.') : 'wall' in ref ? t('Broken: the wall it measured is gone.')
        : 'opening' in ref ? t('Broken: the opening it measured is gone.') : t('Broken: the room it measured is gone.');
      return this.bar.replaceChildren(name, button(t('Link again'), () => this.relink(d.id), 'relink'), remove);
    }
    const length = lengthLabel(item.length);
    name.textContent = d.text === undefined ? t('Dimension {length}', { length }) : t('Own text, measured {length}', { length });
    const field = (label: string, input: HTMLInputElement) => {
      const l = document.createElement('label');
      l.append(label, input);
      return l;
    };
    const text = document.createElement('input');
    text.type = 'text';
    text.dataset.act = 'text';
    text.value = d.text ?? '';
    text.placeholder = length;
    text.onchange = () => this.command({ op: 'dimension.set', id: d.id, text: text.value.trim() || null });
    const offset = document.createElement('input');
    offset.type = 'number';
    offset.step = '0.05';
    offset.dataset.act = 'offset';
    offset.value = String(d.offset);
    offset.onchange = () => { if (Number.isFinite(offset.valueAsNumber)) this.command({ op: 'dimension.set', id: d.id, offset: offset.valueAsNumber }); };
    this.bar.replaceChildren(name, field(t('Text'), text), field(t('Offset (m)'), offset));
    if (d.text !== undefined) this.bar.append(button(t('Show measured value'), () => this.command({ op: 'dimension.set', id: d.id, text: null }), 'measured'));
    this.bar.append(remove);
  }

  /** A fixed dimension (#920): its length, the offset, delete. Its ends are fixed points, so it says it does not follow. */
  private fillFree(item: DimItem, name: HTMLSpanElement, button: (text: string, run: () => void, id: string) => HTMLButtonElement): void {
    name.textContent = t('Dimension {length}', { length: lengthLabel(item.length) });
    name.title = t('This dimension will not follow the house.');
    const offset = document.createElement('input');
    offset.type = 'number';
    offset.step = '0.05';
    offset.dataset.act = 'offset';
    offset.value = String(item.offset);
    offset.onchange = () => { if (Number.isFinite(offset.valueAsNumber)) this.editFree(item.key, { offset: offset.valueAsNumber }); };
    const field = document.createElement('label');
    field.append(t('Offset (m)'), offset);
    this.bar.replaceChildren(name, field, button(t('Delete'), () => this.editFree(item.key, { remove: true }), 'delete'));
  }

  /** One change of a fixed dimension, one undo step. */
  private editFree(key: string, change: FreeChange): void {
    if ('remove' in change) this.select(null);
    const fi = this.ed.vp.floor;
    this.ed.edit((d) => { editFree(d, fi, key, change); });
    this.ed.vp.requestRender();
  }

  /** One dimension.set or dimension.remove, one undo step. */
  private command(command: { op: 'dimension.set' | 'dimension.remove'; [field: string]: unknown }): void {
    if (command.op === 'dimension.remove') this.select(null);
    this.ed.edit((d) => { applyCommands(d, [command]); });
    this.ed.vp.requestRender();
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
  down(ev: PointerEvent, savedOnly = false): boolean {
    const item = this.at(ev);
    if (!item || (savedOnly && !isSaved(item)) || (ev.pointerType === 'touch' && this.selected !== item.key)) return false;
    const offset = isSaved(item) ? item.offset! : this.plan!.chains.find((c) => c.key === item.key)!.offset;
    this.press = { key: item.key, type: !savedOnly, figure: this.figureAt(ev, item), x: ev.clientX, y: ev.clientY, item, offset, patch: null };
    return true;
  }
  get dragging(): boolean { return !!this.press; }

  drag(ev: PointerEvent): void {
    const p = this.press;
    if (!p) return;
    const mpp = this.ed.vp.metresPerPixel(), i = p.item;
    const d = i.axis === 0 ? (p.y - ev.clientY) * mpp : (ev.clientX - p.x) * mpp;   // across the line, house metres
    const step = (v: number) => Math.round(v * 20) / 20;
    if (isSaved(i)) {
      if (i.broken) return;                                      // nothing to measure from: link it again first
      const across = (ev.clientX - p.x) * mpp * i.normal![0] + (p.y - ev.clientY) * mpp * i.normal![1];
      p.patch = { offset: step(p.offset + across) };
    } else if (i.side) {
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
    if (moved && p.patch) {
      if (p.item.kind === 'linked') this.command({ op: 'dimension.set', id: p.key, offset: p.patch.offset });
      else if (p.item.kind === 'free') this.editFree(p.key, { offset: p.patch.offset! });
      else this.change({ move: p.key, patch: p.patch });
    }
    else {
      this.stale = true; this.ed.select(null); this.select(p.key);
      if (p.type && p.figure !== null) this.type(p.item, p.figure);
    }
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
    const figure = item && this.figureAt(ev, item);
    if (item && figure !== null) this.type(item, figure);
    return !!item;
  }

  /** The segment of the number under the pointer, or null (on a line only). */
  private figureAt(ev: { clientX: number; clientY: number; pointerType?: string }, item: DimItem): number | null {
    const p = this.ed.vp.floorPoint(ev);
    if (!p) return null;
    const x = p[0] / this.built.mpp, y = -p[1] / this.built.mpp, slack = ev.pointerType === 'touch' ? 10 : 3;
    const i = item.figures.findIndex((f) => x >= f.box[0] - slack && x <= f.box[2] + slack && y >= f.box[1] - slack && y <= f.box[3] + slack);
    return i < 0 ? null : item.figures[i]!.seg ?? 0;
  }

  /** Type a new length in the number's place (#453). */
  private type(item: DimItem, seg: number): void {
    const vp = this.ed.vp, floor = this.built.floor;
    if (!floor || item.broken || item.kind === 'free') return;     // fixed ends: nothing to resize (#920)
    let span: SpanOr | null = null;
    if (item.kind === 'linked') {
      const d = this.saved(floor).find((x) => x.id === item.key);
      if (d?.p) span = linkedSpan(d.id, item.length, d.p[0], d.p[1]);
    } else {
      const chain = this.plan?.chains.find((c) => c.key === item.key);
      if (chain) span = chainSpan(chain, seg, item.across, String(this.ed.raw.floors[vp.floor].id), floorWalls(this.ed.raw, vp.floor), planScene(this.ed.raw, null, vp.floor, (src) => this.ed.states.out(src)).openings);
    }
    if (!span) return;
    if ('refused' in span) return this.ed.toast(span.refused);
    typeLength(this.ed).open(span, () => this.select(null));
    vp.requestRender();
  }

  key(e: KeyboardEvent): boolean {
    if (!this.selected || !this.visible) return false;
    if (e.key === 'Escape') { this.select(null); return true; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
    const kind = this.items.find((i) => i.key === this.selected)?.kind;
    if (kind === 'linked') this.command({ op: 'dimension.remove', id: this.selected });
    else if (kind === 'free') this.editFree(this.selected, { remove: true });
    else this.change({ hide: this.selected, dropped: this.plan!.dropped });
    return true;
  }
}
