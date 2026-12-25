// The underlay in the plan (#224): drawn under the rooms, walls and items, never taking pointer events,
// and the Underlay tool that adds, calibrates, moves, fades, locks, hides and removes it.
import * as THREE from 'three';
import type { Underlay } from '../core/spec.ts';
import { UNDERLAY_OPACITY, alignLine, corners, moveBy, scaleByPoints, underlayPathProblem, type Placement, type Pt } from '../core/underlay.ts';
import { lengthInput } from './length-input.ts';
import { applyCommands } from './commands.ts';
import { planBounds } from './plan.ts';
import { ACCENT, marker, polyline } from './overlay.ts';
import { Tool } from './tool-base.ts';
import { heldMessage, storeImage } from './underlay-files.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { Editor } from './editor.ts';
import { msg, t } from './i18n.ts';

export interface Picture { url: string; aspect: number }     // aspect: height / width
type Loaded = Picture | 'loading' | 'missing';

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** The image's transform inside the plan's house-coordinate group (y up, so the picture is flipped back). */
export const imageTransform = (p: Placement) => `translate(${p.at[0]} ${p.at[1]}) rotate(${p.rot}) scale(1 -1)`;

/** SVG put before the plan drawing. A missing picture keeps its place as a dashed frame with its path. */
export function underlaySvg(u: Underlay, picture: Picture | 'missing'): string {
  const w = u.width, h = u.width * (picture === 'missing' ? 0.707 : picture.aspect);
  const box = `x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"`;
  const inner = picture === 'missing'
    ? `<rect ${box} fill="none" stroke="#b3541e" stroke-width=".03" stroke-dasharray=".2 .15"/><text text-anchor="middle" font-family="system-ui, sans-serif" font-size=".22" fill="#8a3d12">${esc(t('Image missing: {name}', { name: u.image }))}</text>`
    : `<image class="underlay-image" href="${esc(picture.url)}" ${box} preserveAspectRatio="none" opacity="${u.opacity}"/>`;
  return `<g transform="scale(1 -1)" class="plan-underlay" pointer-events="none"><g class="underlay-place" transform="${imageTransform(u)}">${inner}</g></g>`;
}

async function decode(bytes: Uint8Array): Promise<Picture> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw e; }
  return { url, aspect: img.naturalHeight / img.naturalWidth };       // decode() applies the EXIF orientation
}

type Mode = 'scale' | 'horizontal' | 'vertical' | 'move' | null;

export class UnderlayTool extends Tool {
  readonly name = 'underlay';
  readonly hint = t('Trace over a plan image or scan. It is never part of the model or exported drawings.');
  private mode: Mode = null;
  private pts: Pt[] = [];
  private grab: { from: Pt; place: Placement; to: Placement } | null = null;
  private el: HTMLElement | null = null;
  private active = false;
  private hidden = false;
  private note = '';
  private cache = new WeakMap<ReadFile, Map<string, Loaded>>();
  private told = new Set<string>();

  /** `redraw` draws the plan again; `plan` switches to the plan view. */
  constructor(ed: Editor, private redraw: () => void, private showPlan: () => void) {
    super(ed);
    ed.on?.((what) => { if (what === 'doc') this.render(); });
  }

  /** From the document, not the built house: the build lags behind quick edits. */
  private get underlay(): Underlay | undefined {
    const u = this.ed.raw?.floors?.[this.vp.floor]?.underlay;
    // a path the file format refuses is never read
    if (!u || underlayPathProblem(u.image) || !(u.width > 0)) return undefined;
    return { image: u.image, at: u.at ?? [0, 0], width: u.width, rot: u.rot ?? 0, opacity: u.opacity ?? UNDERLAY_OPACITY, locked: u.locked === true };
  }

  /** The plan's underlay markup (before the drawing); '' when there is none to show. */
  markup(): string {
    const u = this.underlay;
    const show = !!u && !this.hidden && !this.vp.site;
    this.vp.el.classList.toggle('has-underlay', show);
    if (!show) return '';
    const picture = this.picture(u.image);
    return picture === 'loading' ? '' : underlaySvg(u, picture);
  }

  private picture(path: string): Loaded {
    const source = this.ed.source;
    if (!source) return 'missing';
    const read = source.readFile;
    let byPath = this.cache.get(read);
    if (!byPath) this.cache.set(read, byPath = new Map());
    let hit = byPath.get(path);
    if (hit) return hit;
    byPath.set(path, hit = 'loading');
    read(path).then(decode).then((p): Loaded => p, (): Loaded => 'missing').then((p) => {
      byPath.set(path, p);
      if (p === 'missing' && !this.told.has(path)) {
        this.told.add(path);
        this.ed.toast(t('Plan image missing: {path}. The calibration is kept; put the file back and reopen, or choose Replace image.', { path }));
      }
      this.redraw();
      this.render();
    });
    return hit;
  }

  get guidance() {
    const u = this.underlay, n = this.pts.length;
    let step: string;
    if (!u) step = t('Add a picture of a floor plan to trace over.');
    else if (!this.vp.drafting) step = t('Show the plan with Drawing on to see the image.');
    else if (u.locked) step = t('The image is locked. Unlock it to calibrate or move it.');
    else if (this.mode === 'scale') step = n === 0 ? t('Set scale: click the first end of a known distance.') : n === 1 ? t('Click the other end.') : t('Enter the real distance and press Apply.');
    else if (this.mode === 'horizontal' || this.mode === 'vertical') step = t(this.mode === 'vertical' ? (n ? msg('Make vertical: click a second point along a line that should be vertical.') : msg('Make vertical: click two points along a line that should be vertical.')) : (n ? msg('Make horizontal: click a second point along a line that should be horizontal.') : msg('Make horizontal: click two points along a line that should be horizontal.')));
    else if (this.mode === 'move') step = t('Drag the image into place.');
    else step = t('Set the scale first, then straighten and move the image, and lock it.');
    return { step, finish: false, cancel: this.mode !== null };
  }

  activate(): void {
    super.activate();
    this.active = true;
    // a picture that was missing may have been put back since
    const read = this.ed.source?.readFile, byPath = read && this.cache.get(read);
    for (const [k, v] of byPath ?? []) if (v === 'missing') byPath!.delete(k);
    this.redraw();
    this.render();
  }

  deactivate(): void {
    this.active = false;
    this.reset();
    this.note = '';
    super.deactivate();
  }

  private reset(): void {
    this.cancel();
    this.mode = null;
    this.pts = [];
    this.ed.overlay.set('tool-underlay', null);
  }

  options(el: HTMLElement): void {
    this.el = document.createElement('span');
    this.el.className = 'underlay-options';
    el.append(this.el);
    this.render();
  }

  private button(label: string, run: () => void, opts: { on?: boolean; disabled?: boolean; id: string }): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.underlay = opts.id;
    b.disabled = !!opts.disabled;
    if (opts.on !== undefined) { b.classList.toggle('on', opts.on); b.setAttribute('aria-pressed', String(opts.on)); }
    b.onclick = () => { run(); b.blur(); };
    return b;
  }

  private check(label: string, id: string, checked: boolean, run: (on: boolean) => void): HTMLLabelElement {
    const l = document.createElement('label'), c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = checked;
    c.dataset.underlay = id;
    c.onchange = () => run(c.checked);
    l.append(c, ' ' + label);
    return l;
  }

  private render(): void {
    const el = this.el;
    if (!el || !this.active || !el.isConnected) return;
    const u = this.underlay;
    if (this.mode) el.dataset.mode = this.mode;          // a narrow screen then shows only that mode's controls
    else delete el.dataset.mode;
    el.replaceChildren(this.button(u ? t('Replace image…') : t('Add image…'), () => this.pickFile(), { id: 'add' }));
    if (u) {
      const locked = u.locked;
      const mode = (label: string, m: Exclude<Mode, null>) => this.button(label, () => {
        const on = this.mode !== m;
        this.reset();
        this.mode = on ? m : null;
        this.render();
      }, { id: m, on: this.mode === m, disabled: locked || this.hidden });
      const fade = document.createElement('input');
      Object.assign(fade, { type: 'range', min: '0.05', max: '1', step: '0.05', value: String(u.opacity) });
      fade.dataset.underlay = 'opacity';
      fade.setAttribute('aria-label', t('Image opacity'));
      fade.oninput = () => this.vp.el.querySelector('#plan-paper .underlay-image')?.setAttribute('opacity', fade.value);
      fade.onchange = () => this.set({ opacity: Number(fade.value) });
      const fadeLabel = document.createElement('label');
      fadeLabel.append(t('Fade '), fade);
      el.append(mode(t('Set scale'), 'scale'), mode(t('Make horizontal'), 'horizontal'), mode(t('Make vertical'), 'vertical'), mode(t('Move'), 'move'), fadeLabel,
        this.check(t('Lock'), 'locked', locked, (on) => { this.reset(); this.set({ locked: on }); }),
        this.check(t('Hide'), 'hidden', this.hidden, (on) => { this.reset(); this.hidden = on; this.redraw(); this.render(); }),
        this.button(t('Remove'), () => { this.reset(); this.commit([{ op: 'underlay.remove', floor: this.floorId }]); this.note = ''; this.redraw(); this.render(); }, { id: 'remove' }));
      if (this.mode === 'scale' && this.pts.length === 2) el.append(this.distanceForm());
    }
    const held = u && this.ed.source?.held?.[u.image];
    const message = u && held ? heldMessage(u.image, held)
      : u && this.ed.source && this.cache.get(this.ed.source.readFile)?.get(u.image) === 'missing'
        ? t('Image missing: {image}. The calibration is kept: put the file back and reopen the house, or choose Replace image.', { image: u.image }) : this.note;
    if (message) {
      const s = document.createElement('span');
      s.className = 'underlay-note';
      s.setAttribute('role', 'status');
      s.textContent = message;
      el.append(s);
    }
    this.vp.resize();        // the bar may have changed height
  }

  private distanceForm(): HTMLFormElement {
    const form = document.createElement('form'), input = document.createElement('input'), label = document.createElement('label');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.size = 8;
    input.placeholder = 'e.g. 3.6 m';
    input.dataset.underlay = 'distance';
    label.append(t('Real distance '), input);
    const apply = document.createElement('button');
    apply.textContent = t('Apply');
    apply.dataset.underlay = 'apply';
    form.append(label, apply);
    form.onsubmit = (e) => {
      e.preventDefault();
      const r = lengthInput(input.value);
      if (!r.ok || !(r.metres > 0)) return this.ed.toast(r.ok ? t('The distance must be more than 0.') : r.message);
      this.calibrate((p) => scaleByPoints(p, this.pts[0], this.pts[1], r.metres));
    };
    queueMicrotask(() => input.focus());
    return form;
  }

  private set(fields: Record<string, unknown>): void {
    this.commit([{ op: 'underlay.set', floor: this.floorId, ...fields }]);
    this.redraw();
    this.render();
  }

  private calibrate(fn: (p: Placement) => Placement): void {
    const u = this.underlay;
    if (!u || u.locked) return;
    let next: Placement;
    try { next = fn(u); } catch (e) { return this.ed.toast((e as Error).message); }
    this.reset();
    this.set({ at: next.at, width: next.width, rot: next.rot });
  }

  private pickFile(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
    input.onchange = () => { const f = input.files?.[0]; if (f) void this.add(f); };
    input.click();
  }

  /** Store the picked image and point the floor's underlay at it, keeping any calibration. */
  async add(file: File): Promise<void> {
    const source = this.ed.source, doc = this.ed.doc, floor = this.floorId;
    if (!source || !doc) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const stored = await storeImage(source, file.name, bytes);
      const picture = await decode(bytes);
      URL.revokeObjectURL(picture.url);
      // another house or floor may have been opened meanwhile
      if (source !== this.ed.source || floor !== this.floorId) return;
      this.showPlan();
      this.reset();
      this.hidden = false;
      const fields: Record<string, unknown> = { image: stored.path };
      const f = this.ed.house?.floors[this.vp.floor];
      if (f && !this.underlay) {
        const [x0, y0, x1, y1] = planBounds(f);
        Object.assign(fields, { at: [(x0 + x1) / 2, (y0 + y1) / 2], width: Math.max(10, x1 - x0 + 2) });
      }
      this.note = stored.written ? t('Image kept as {path}. Save the house to keep its placement.', { path: stored.path }) : '';
      if (!stored.written) this.ed.toast(heldMessage(stored.path, file.name));
      this.set(fields);
    } catch (e) {
      this.ed.toast((e as Error).message || t('Could not read that image.'));
    }
  }

  private usable(): Underlay | null {
    const u = this.underlay;
    return u && !u.locked && !this.hidden && this.vp.drafting && !this.vp.site ? u : null;
  }

  down(ev: PointerEvent): boolean {
    const u = this.usable(), p = u && this.mode === 'move' ? this.vp.floorPoint(ev) : null;
    if (!u || !p) return false;
    const place = { at: u.at, width: u.width, rot: u.rot };
    this.grab = { from: p, place, to: place };
    return true;
  }

  private preview(p: Placement): void {
    this.vp.el.querySelector('#plan-paper .underlay-place')?.setAttribute('transform', imageTransform(p));
  }

  drag(ev: PointerEvent): void {
    const p = this.vp.floorPoint(ev);
    if (!this.grab || !p) return;
    this.grab.to = moveBy(this.grab.place, this.grab.from, p);
    this.preview(this.grab.to);
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    if (g && moved) this.set({ at: g.to.at });
  }

  cancel(): void {
    if (this.grab) this.preview(this.grab.place);
    this.grab = null;
  }

  click(ev: PointerEvent): void {
    if (!this.usable() || !this.mode || this.mode === 'move') return;
    const p = this.vp.floorPoint(ev);
    if (!p) return;
    if (this.pts.length === 2) this.pts = [];
    this.pts.push(p);
    this.showPoints();
    if (this.pts.length === 2 && this.mode !== 'scale') {
      const [a, b] = this.pts, to = this.mode;
      return this.calibrate((u) => alignLine(u, a, b, to));
    }
    this.render();
  }

  private showPoints(): void {
    const g = new THREE.Group(), size = this.tol(4);
    for (const p of this.pts) g.add(marker(this.at3(p, 0.05), ACCENT, size));
    if (this.pts.length === 2) g.add(polyline(this.pts.map((p) => this.at3(p, 0.05)), ACCENT));
    this.ed.overlay.set('tool-underlay', g);
  }

  key(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape' || !this.mode) return false;
    this.reset();
    this.render();
    return true;
  }

  /** The corners of the image as drawn now, for Fit; null when none is shown. */
  get shownOutline(): Pt[] | null {
    return this.vp.mode === 'plan' && this.vp.drafting && !this.vp.site && !this.hidden ? this.outline : null;
  }

  /** The image's corners in house metres (for checks). */
  get outline(): Pt[] | null {
    const u = this.underlay, pic = u && this.ed.source && this.cache.get(this.ed.source.readFile)?.get(u.image);
    return u && pic && typeof pic === 'object' ? corners(u, pic.aspect) : null;
  }
}
