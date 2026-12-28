// The underlay in the plan (#224): drawn under the rooms, walls and items, never taking pointer events,
// and the Underlay tool that adds, calibrates, moves, fades, locks, hides and removes it.
import * as THREE from 'three';
import type { Floor, Underlay } from '../core/spec.ts';
import { MIN_PAIR, NO_CROP, UNDERLAY_OPACITY, alignLine, corners, cropDrag, drawnWidth, parseSource, sourceName, sourceProblem, fromImage, lineUp, moveBy, scaleByPoints, toImage, underlayPathProblem, type Crop, type PdfSource, type Placement, type Pt } from '../core/underlay.ts';
import { imperial, showLength } from '../core/display-units.ts';
import { wallSvg } from './plan-walls.ts';
import { floorWalls } from './edits.ts';
import { bestSnap, buildSnapContext } from './snap.ts';
import { straightFrom } from './straight.ts';
import { lengthInput } from './length-input.ts';
import { applyCommands } from './commands.ts';
import { planBounds } from './plan.ts';
import { ACCENT, marker, polyline } from './overlay.ts';
import { Tool } from './tool-base.ts';
import { runTrace, type TraceRun } from './trace-run.ts';
import { TraceReview } from './trace-review.ts';
import { mayAddFiles } from './hosted.ts';
import { heldMessage, storeImage, storePdf } from './underlay-files.ts';
import { isPdf, paperSize } from './pdf-page.ts';
import { pickPdfPage, type PickedPage } from './pdf-dialog.ts';
import type { Source } from './files.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { Editor } from './editor.ts';
import { msg, t, tn } from './i18n.ts';
import { isMapImage, mapCreditSvg, mapPicture, offersMap, underlayFromMap } from './underlay-map.ts';

export interface Picture { url: string; aspect: number }     // aspect: height / width
type Loaded = Picture | 'loading' | 'missing';

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** The image's transform inside the plan's house-coordinate group (y up, so the picture is flipped back). */
export const imageTransform = (p: Placement) => `translate(${p.at[0]} ${p.at[1]}) rotate(${p.rot}) scale(1 -1)`;

const box = (u: Underlay, aspect: number) => {
  const w = u.width, h = u.width * aspect;
  return { w, h, at: `x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"` };
};

/** The picture itself, about its centre: only the kept part, and with `whole` the cut part faintly too. */
function pictureSvg(u: Underlay, picture: Picture, whole = false): string {
  const { w, h, at } = box(u, picture.aspect);
  const image = (opacity: number, cls: string) => `<image class="${cls}" href="${esc(picture.url)}" ${at} preserveAspectRatio="none" opacity="${opacity}"/>`;
  if (!u.crop?.some((v) => v > 0)) return image(u.opacity, 'underlay-image');
  const [l, t, r, b] = u.crop;
  const kept = `x="${-w / 2 + l * w}" y="${-h / 2 + t * h}" width="${(1 - l - r) * w}" height="${(1 - t - b) * h}"`;
  const view = `${-w / 2 + l * w} ${-h / 2 + t * h} ${(1 - l - r) * w} ${(1 - t - b) * h}`;
  return (whole ? image(u.opacity * 0.35, 'underlay-cut') : '') + `<svg ${kept} viewBox="${view}" preserveAspectRatio="none" overflow="hidden">${image(u.opacity, 'underlay-image')}</svg>`;
}

/** SVG put before the plan drawing. A missing picture keeps its place as a dashed frame with its path. */
export function underlaySvg(u: Underlay, picture: Picture | 'missing', whole = false): string {
  let inner: string;
  if (picture === 'missing') {
    inner = `<rect ${box(u, 0.707).at} fill="none" stroke="#b3541e" stroke-width=".03" stroke-dasharray=".2 .15"/><text text-anchor="middle" font-family="system-ui, sans-serif" font-size=".22" fill="#8a3d12">${esc(t('Image missing: {name}', { name: u.image }))}</text>`;
  } else inner = pictureSvg(u, picture, whole) + mapCreditSvg(u, picture.aspect);
  return `<g transform="scale(1 -1)" class="plan-underlay" pointer-events="none"><g class="underlay-place" transform="${imageTransform(u)}">${inner}</g></g>`;
}

/** Another floor shown faintly underneath (#225): its picture and its walls, to see or to line up with. */
export function referenceSvg(floor: Floor | null, u: Underlay | undefined, picture: Picture | null, strong: boolean): string {
  const image = u && picture ? `<g class="underlay-place" transform="${imageTransform(u)}">${pictureSvg({ ...u, opacity: Math.min(u.opacity, strong ? 0.8 : 0.3) }, picture).replaceAll('underlay-image', 'reference-image')}</g>` : '';
  // without the walls' own ids and classes: nothing may take these for the viewed floor's
  const walls = floor ? `<g class="reference-walls" opacity="${strong ? 0.7 : 0.25}">${wallSvg(floor).replace(/ (data-[a-z-]+|class)="[^"]*"/g, '')}</g>` : '';
  return image || walls ? `<g class="plan-reference" pointer-events="none"><g transform="scale(1 -1)">${image}${walls}</g></g>` : '';
}

async function decode(bytes: Uint8Array): Promise<Picture> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw e; }
  return { url, aspect: img.naturalHeight / img.naturalWidth };       // decode() applies the EXIF orientation
}

type Mode = 'scale' | 'horizontal' | 'vertical' | 'move' | 'crop' | 'lineup' | 'trace' | null;
/** A crop handle: -1 left or top, 1 right or bottom, 0 neither. */
type Handle = [-1 | 0 | 1, -1 | 0 | 1];
const HANDLES: Handle[] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
/** A crop handle's place in the picture, as fractions from its left and top. */
const handleAt = ([l, t, r, b]: Crop, [hx, hy]: Handle): Pt =>
  [hx < 0 ? l : hx > 0 ? 1 - r : (l + 1 - r) / 2, hy < 0 ? t : hy > 0 ? 1 - b : (t + 1 - b) / 2];
/** A floor other than the viewed one that has something to show. */
interface Other { index: number; id: string; name: string; z: number }
const FROM = ACCENT, TO = '#0b9b6a';
/** Drawing scales offered for a PDF page, 1:n; with feet and inches, the architectural ones too. */
const RATIOS = [20, 50, 100, 200, 500], IMPERIAL_RATIOS = [24, 48, 96, 192];


/** The system's picker for a plan picture or PDF. Must be called from the person's own click. */
export function pickPlanFile(then: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf';
  input.onchange = () => { const f = input.files?.[0]; if (f) then(f); };
  void mayAddFiles().then((yes) => { if (yes) input.click(); });
}

export class UnderlayTool extends Tool {
  readonly name = 'underlay';
  readonly hint = t('Trace over a plan image, scan or PDF page. It is never part of the model or exported drawings.');
  private mode: Mode = null;
  private pts: Pt[] = [];
  private grab: { from: Pt; place: Placement; to: Placement } | null = null;
  private cropping: { handle: Handle; from: Crop; to: Crop } | null = null;
  private showOther = false;                  // session only, like `hidden`
  private otherId: string | null = null;      // the chosen reference floor; null: the one below, else above
  private keepScale = true;                   // a set scale is never changed without being asked
  // tracing (#590): asking whether the scale is right, then running, then the review
  private tracing: { floor: string; picture: string; run?: TraceRun; review?: TraceReview } | null = null;
  private scaled = '';                        // the picture and width whose scale was set while this page is open
  private el: HTMLElement | null = null;
  private active = false;
  private hidden = false;
  private note = '';
  private cache = new WeakMap<ReadFile, Map<string, Loaded>>();
  private told = new Set<string>();
  private pdfs = new WeakMap<Source, Map<string, Uint8Array>>();   // PDFs opened here, kept while the page lives

  /** `redraw` draws the plan again; `plan` switches to the plan view; `refresh` says the step text again. */
  constructor(ed: Editor, private redraw: () => void, private showPlan: () => void, private refresh: () => void = () => {}) {
    super(ed);
    ed.on?.((what) => {
      if (what === 'status') this.sayHeld();
      if (what !== 'doc') return;
      // points picked on the picture as it lay mean nothing once the house has changed (undo, another edit)
      if (this.mode === 'lineup' && this.pts.length) { this.pts = []; this.showPoints(); this.redraw(); }
      if (this.mode === 'trace') this.followTrace();
      this.render();
      if (this.mode === 'crop') queueMicrotask(() => this.showCrop());
    });
  }

  /** The floors that can serve as a reference: with a picture or walls, other than the viewed one. */
  private get others(): Other[] {
    const floors: any[] = this.ed.raw?.floors ?? [];
    return floors.flatMap((f, index) => {
      if (index === this.vp.floor || !(f?.underlay || f?.walls?.length)) return [];
      const built = this.ed.house?.floors[index];
      const id = String(f.id ?? `floor${index}`);
      return [{ index, id, name: String(built?.name || f.name || id), z: Number(built?.z ?? f.z) || 0 }];
    });
  }

  /** The chosen reference floor, else the nearest below the viewed one, else the nearest above. */
  private get other(): Other | undefined {
    const all = this.others, z = Number(this.ed.house?.floors[this.vp.floor]?.z ?? this.ed.raw?.floors?.[this.vp.floor]?.z) || 0;
    return all.find((o) => o.id === this.otherId)
      ?? all.filter((o) => o.z < z).sort((a, b) => b.z - a.z)[0]
      ?? all.filter((o) => o.z >= z).sort((a, b) => a.z - b.z)[0];
  }

  private placed(index: number): Underlay | undefined {
    const u = this.ed.raw?.floors?.[index]?.underlay;
    // a path the file format refuses is never read
    if (!u || underlayPathProblem(u.image) || !(u.width > 0)) return undefined;
    return { image: u.image, at: u.at ?? [0, 0], width: u.width, rot: u.rot ?? 0, opacity: u.opacity ?? UNDERLAY_OPACITY, locked: u.locked === true, ...(Array.isArray(u.crop) && u.crop.length === 4 ? { crop: u.crop as Crop } : {}), ...(sourceProblem(u.source) ? {} : { source: u.source as string }), ...(typeof u.credit === 'string' && u.credit ? { credit: u.credit } : {}) };
  }

  /** The third and fourth point are picked on the other floor. */
  private get pickingOther(): boolean { return this.mode === 'lineup' && this.pts.length >= 2; }

  /** The plan's underlay markup (before the drawing); '' when there is none to show. */
  markup(): string {
    if (this.tracing && this.tracing.floor !== this.floorId) queueMicrotask(() => this.followTrace());      // another floor is shown
    const u = this.underlay, other = this.other, picking = this.pickingOther;
    let reference = '';
    if (other && (this.showOther || picking) && !this.vp.site) {
      const ref = this.placed(other.index), picture = ref && this.picture(ref.image);
      reference = referenceSvg((this.ed.drawnHouse ?? this.ed.house)?.floors[other.index] ?? null, ref, typeof picture === 'object' ? picture : null, picking);
    }
    const show = !!u && !this.hidden && !this.vp.site && !picking;
    this.vp.el.classList.toggle('has-underlay', show || !!reference);
    this.vp.el.classList.toggle('underlay-picking', picking);
    if (!show) return reference;
    const picture = this.picture(u.image);
    return reference + (picture === 'loading' ? '' : underlaySvg(u, picture, this.mode === 'crop'));
  }

  /** From the document, not the built house: the build lags behind quick edits. */
  private get underlay(): Underlay | undefined { return this.placed(this.vp.floor); }

  private picture(path: string): Loaded {
    const source = this.ed.source;
    if (!source) return 'missing';
    const read = source.readFile;
    let byPath = this.cache.get(read);
    if (!byPath) this.cache.set(read, byPath = new Map());
    let hit = byPath.get(path);
    if (hit) return hit;
    byPath.set(path, hit = 'loading');
    if (isMapImage(path)) this.told.add(path);          // an aerial photo fetched each time (#693) says itself why it is missing
    (isMapImage(path) ? mapPicture(path, (m) => this.ed.toast(m)) : read(path)).then(decode).then((p): Loaded => p, (): Loaded => 'missing').then((p) => {
      byPath.set(path, p);
      if (p === 'missing' && !this.told.has(path)) {
        this.told.add(path);
        this.ed.toast(t('Plan image missing: {path}. The calibration is kept; put the file back and reopen, or choose Replace image.', { path }));
      }
      this.redraw();
      this.render();
      if (this.mode === 'crop') this.showCrop();
    });
    return hit;
  }

  get guidance() {
    const u = this.underlay, n = this.pts.length;
    let step: string;
    if (!u) step = t('Add a picture of a floor plan to trace over.');
    else if (!this.vp.drafting) step = t('Show the plan with Drawn plan on to see the image.');
    else if (this.mode === 'trace') {
      const review = this.tracing?.review;
      return { step: review ? (review.found ? t('Click a wall, door or window to keep it or leave it out.') : '') : this.tracing?.run ? t('Looking for walls in the picture…') : t('Tracing measures by the picture\'s scale, so it must be right.'),
        finish: !!review?.count, cancel: true };
    }
    else if (u.locked) step = t('The image is locked. Unlock it to calibrate or move it.');
    else if (this.mode === 'scale') step = n === 0 ? t('Set scale: click the first end of a known distance.') : n === 1 ? t('Click the other end.') : t('Enter the real distance and press Apply.');
    else if (this.mode === 'horizontal' || this.mode === 'vertical') step = t(this.mode === 'vertical' ? (n ? msg('Make vertical: click a second point along a line that should be vertical.') : msg('Make vertical: click two points along a line that should be vertical.')) : (n ? msg('Make horizontal: click a second point along a line that should be horizontal.') : msg('Make horizontal: click two points along a line that should be horizontal.')));
    else if (this.mode === 'move') step = t('Drag the image into place.');
    else if (this.mode === 'crop') step = t('Drag an edge or corner to cut the picture. The scale and place stay.');
    else if (this.mode === 'lineup') {
      const floor = this.other?.name ?? '';
      step = n === 0 ? t('Line up: click a clear point on this floor\'s picture, for example a stair corner.')
        : n === 1 ? t('Click a second point on this floor\'s picture, far from the first.')
        : n === 2 ? t('Click the first point again, this time on {floor}.', { floor })
        : t('Click the second point on {floor}.', { floor });
    }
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
    const drawn = this.mode === 'crop' || this.mode === 'lineup';
    this.reset();
    if (drawn) this.redraw();
    this.note = '';
    super.deactivate();
  }

  private reset(): void {
    this.cancel();
    this.endTrace();
    this.mode = null;
    this.pts = [];
    this.vp.el.classList.remove('underlay-picking');
    this.ed.overlay.set('tool-underlay', null);
  }

  private toggle(m: Exclude<Mode, null>): void {
    const on = this.mode !== m;
    this.reset();
    this.mode = on ? m : null;
    this.redraw();
    this.render();
    this.showCrop();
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
    if (offersMap(this.vp.floors, this.vp.floor, this.ed.house?.site.grade)) el.append(this.button(t('From map…'), () => void underlayFromMap(this.ed, this.floorId, () => { this.reset(); this.hidden = false; this.showPlan(); this.redraw(); this.render(); }), { id: 'map' }));
    if (u && this.pdfOf(u)) el.append(this.button(t('Choose another page'), () => void this.anotherPage(), { id: 'page', disabled: u.locked }), this.scaleChoice(u.locked));
    if (u) {
      const locked = u.locked;
      const mode = (label: string, m: Exclude<Mode, null>) => this.button(label, () => this.toggle(m), { id: m, on: this.mode === m, disabled: locked || this.hidden });
      const fade = document.createElement('input');
      Object.assign(fade, { type: 'range', min: '0.05', max: '1', step: '0.05', value: String(u.opacity) });
      fade.dataset.underlay = 'opacity';
      fade.setAttribute('aria-label', t('Image opacity'));
      fade.oninput = () => this.vp.el.querySelector('#plan-paper .underlay-image')?.setAttribute('opacity', fade.value);
      fade.onchange = () => this.set({ opacity: Number(fade.value) });
      const fadeLabel = document.createElement('label');
      fadeLabel.append(t('Fade '), fade);
      el.append(mode(t('Set scale'), 'scale'), mode(t('Make horizontal'), 'horizontal'), mode(t('Make vertical'), 'vertical'), mode(t('Move'), 'move'), mode(t('Crop'), 'crop'), this.button(t('Trace walls'), () => this.toggleTrace(), { id: 'trace', on: this.mode === 'trace', disabled: this.hidden || !this.shownPicture }),
        ...(this.other ? [mode(t('Line up with another floor'), 'lineup')] : []), fadeLabel,
        this.check(t('Lock'), 'locked', locked, (on) => { this.reset(); this.set({ locked: on }); }),
        this.check(t('Hide'), 'hidden', this.hidden, (on) => { this.reset(); this.hidden = on; this.redraw(); this.render(); }),
        this.button(t('Remove'), () => { this.reset(); this.commit([{ op: 'underlay.remove', floor: this.floorId }]); this.note = ''; this.redraw(); this.render(); }, { id: 'remove' }));
      if (this.mode === 'scale' && this.pts.length === 2) el.append(this.distanceForm());
      if (this.mode === 'crop') el.append(this.step(this.button(t('Whole picture'), () => { this.set({ crop: [...NO_CROP] }); this.showCrop(); }, { id: 'uncrop', disabled: !u.crop?.some((v) => v > 0) })));
      if (this.mode === 'trace') el.append(this.traceStep(u));
      if (this.mode === 'lineup') el.append(this.step(...this.floorChoice(), this.check(t('Keep scale'), 'keep-scale', this.keepScale, (on) => { this.keepScale = on; })));
    }
    const other = this.other;
    if (other && this.mode !== 'lineup') {
      const row = document.createElement('span');
      row.className = 'underlay-ref';
      row.append(this.check(t('Show {floor} underneath', { floor: other.name }), 'other', this.showOther, (on) => { this.showOther = on; this.redraw(); this.render(); }), ...this.floorChoice());
      if (!this.mode) el.append(row);
    }
    const held = u && this.ed.source?.held?.[u.image];
    const message = u && held ? this.heldNote(u.image)
      : u && this.ed.source && this.cache.get(this.ed.source.readFile)?.get(u.image) === 'missing'
        ? t('Image missing: {image}. The calibration is kept: put the file back and reopen the house, or choose Replace image.', { image: u.image }) : this.note;
    if (message) {
      const s = document.createElement('span');
      s.className = held ? 'underlay-note held' : 'underlay-note';
      s.setAttribute('role', 'status');
      s.textContent = message;
      el.append(s);
    }
    this.refresh();
    this.vp.resize();        // the bar may have changed height
  }

  private heldNote(image: string): string { return heldMessage('picture', this.ed.drafts.keeps(image)); }

  /** The draft was written, or could not be: the note about a held picture says which (#709). */
  private sayHeld(): void {
    const note = document.querySelector('.underlay-options .underlay-note'), image = this.underlay?.image;
    if (!note || !image) return;
    if (!this.ed.source?.held?.[image]) { if (note.classList.contains('held')) this.render(); return; }      // saved since (#714)
    const text = this.heldNote(image);
    if (note.textContent === text) return;
    note.textContent = text;
    this.vp.resize();
  }

  private step(...children: HTMLElement[]): HTMLElement {
    const s = document.createElement('span');
    s.className = 'underlay-step';
    s.append(...children);
    return s;
  }

  /** Which floor is the reference, asked only when there is more than one. */
  private floorChoice(): HTMLElement[] {
    const all = this.others;
    if (all.length < 2) return [];
    const label = document.createElement('label'), select = document.createElement('select');
    select.dataset.underlay = 'floor';
    for (const o of all) select.add(new Option(o.name, o.id));
    select.value = this.other!.id;
    select.onchange = () => {
      this.otherId = select.value;
      if (this.pts.length > 2) this.pts.length = 2;     // a point already picked was on the other floor
      this.showPoints();
      this.redraw();
      this.render();
    };
    label.append(t('Other floor') + ' ', select);
    return [label];
  }

  private distanceForm(): HTMLFormElement {
    const form = document.createElement('form'), input = document.createElement('input'), label = document.createElement('label');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.size = 8;
    input.placeholder = t('e.g. 3.6 m');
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
      this.calibrate((p) => { const next = scaleByPoints(p, this.pts[0], this.pts[1], r.metres); queueMicrotask(() => { this.scaled = this.scaleKey; }); return next; });
    };
    queueMicrotask(() => input.focus());
    return form;
  }

  // ---- tracing (#590) ----

  private get scaleKey(): string { const u = this.underlay; return u ? `${u.image} ${u.width}` : ''; }
  /** What a tracing was made of: another picture, scale or crop ends its review; its place and turn only move it. */
  private get traceKey(): string { const u = this.underlay; return u ? JSON.stringify([u.image, u.width, u.crop ?? NO_CROP]) : ''; }

  private toggleTrace(): void {
    if (this.mode === 'trace') { this.reset(); this.redraw(); this.render(); return; }
    const u = this.underlay;
    this.reset();
    if (!u) return;
    this.note = '';
    this.mode = 'trace';
    this.tracing = { floor: this.floorId, picture: this.traceKey };
    // a locked picture was calibrated, as the tool's own steps say; else the person is asked, never guessed for
    if (u.locked || this.scaled === this.scaleKey) this.startTrace(); else this.render();
  }

  private startTrace(): void {
    const u = this.underlay, pic = this.shownPicture, mine = this.tracing;
    if (!u || !pic || !mine) return;
    this.scaled = this.scaleKey;
    mine.run = runTrace(u, pic.url);
    this.render();
    const stop = (message: string) => { if (this.tracing !== mine) return; this.reset(); this.note = message; this.render(); };
    mine.run.done.then((traced) => {
      const now = this.underlay;
      if (this.tracing !== mine || !now) return;
      mine.review = new TraceReview(this.ed, mine.floor, traced, now, (p) => this.at3(p, 0.05), () => this.addTraced(), () => this.refresh());
      this.render();
    }).catch((e) => stop((e as Error).message));
  }

  /** The house changed under the review, or another floor is shown. */
  private followTrace(): void {
    const mine = this.tracing, u = this.underlay;
    if (!mine) return;
    if (mine.floor !== this.floorId || !u || mine.picture !== this.traceKey) {
      this.reset();
      if (mine.review) this.note = t('The picture has changed. Trace the walls again.');
      return this.render();
    }
    mine.review?.follow(u);
  }

  private endTrace(): void {
    this.tracing?.run?.cancel();
    this.tracing?.review?.close();
    this.tracing = null;
  }

  private addTraced(): void {
    const review = this.tracing?.review;
    if (!review?.count) return;
    const n = review.count, m = review.openings, gaps = review.gaps, commands = review.commands(), kept = this.tracing;
    this.tracing = null;                  // the change made here is not one to follow
    if (!this.commit(commands, commands.length)) { this.tracing = kept; return this.render(); }
    review.close();
    this.reset();
    this.redraw();
    this.note = [tn(n, '{n} wall added, marked as guessed: measure it and confirm it.', '{n} walls added, marked as guessed: measure them and confirm them.'),
      m ? tn(m, '{n} opening is in them: check its kind and height.', '{n} openings are in them: check their kind and height.') : '',
      gaps ? t('Gaps are left: draw a wall across one, then place the door or window in it.') : ''].filter(Boolean).join(' ');
    this.render();
  }

  private traceStep(u: Underlay): HTMLElement {
    if (this.tracing?.review) return this.tracing.review.el;
    const text = document.createElement('span');
    text.setAttribute('role', 'status');
    if (this.tracing?.run) { text.textContent = t('Looking for walls…'); return this.step(text); }
    text.textContent = t('As the scale is set, the whole picture is {width} wide. Is that right?', { width: showLength(u.width) });
    return this.step(text, this.button(t('Yes, find the walls'), () => this.startTrace(), { id: 'trace-start' }), this.button(t('Set scale'), () => this.toggle('scale'), { id: 'trace-scale' }));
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
    pickPlanFile((f) => void this.add(f));
  }

  /** Store the picked image, or a page of the picked PDF, and point the floor's underlay at it, keeping any
   *  calibration. */
  async add(file: File, picked?: PickedPage): Promise<void> {
    const source = this.ed.source, floor = this.floorId;
    if (!source || !this.ed.doc) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isPdf(bytes)) await this.addPage(source, floor, file.name, bytes, picked);
      else await this.use(source, floor, file.name, bytes);
    } catch (e) {
      this.ed.toast((e as Error).message || t('Could not read that image.'));
    }
  }

  private async addPage(source: Source, floor: string, fileName: string, bytes: Uint8Array, chosen?: PickedPage): Promise<void> {
    const picked = chosen ?? await pickPdfPage(bytes, fileName);
    if (!picked || source !== this.ed.source || floor !== this.floorId) return;
    const file = await storePdf(source, fileName, bytes) ?? sourceName(fileName);
    this.remember(source, file, bytes);
    await this.use(source, floor, this.pageName(file, picked.page, picked.pages), picked.png, { source: `${file}#page=${picked.page}` });
  }

  /** What a page's picture is called: the PDF's name, with the page where there are several. */
  private pageName(file: string, page: number, pages: number): string {
    const stem = file.split('/').pop()!.replace(/\.pdf$/i, '');
    return `${stem}${pages > 1 ? ` page ${page}` : ''}.pdf`;
  }

  private async use(source: Source, floor: string, fileName: string, bytes: Uint8Array, extra: Record<string, unknown> = {}): Promise<void> {
    const stored = await storeImage(source, fileName, bytes);
    const picture = await decode(bytes);
    URL.revokeObjectURL(picture.url);
    // another house or floor may have been opened meanwhile
    if (source !== this.ed.source || floor !== this.floorId) return;
    this.showPlan();
    this.reset();
    this.hidden = false;
    const fields: Record<string, unknown> = { image: stored.path, ...extra };
    // a crop was made for the picture it cut: another picture starts whole
    if (this.underlay?.crop && this.underlay.image !== stored.path) fields.crop = [...NO_CROP];
    // a house just made from this picture (#715) is not built yet: its floor is read from the text
    const f = (this.ed.house ?? this.ed.doc?.house({ dir: '.' }))?.floors[this.vp.floor];
    if (f && !this.underlay) {
      const [x0, y0, x1, y1] = planBounds(f);
      Object.assign(fields, { at: [(x0 + x1) / 2, (y0 + y1) / 2], width: Math.max(10, x1 - x0 + 2) });
    }
    this.note = stored.written ? t('Image kept as {path}. Save the house to keep its placement.', { path: stored.path }) : '';
    this.set(fields);
    if (!stored.written) void this.ed.drafts.flush();      // at once: the note waits to hear that it is kept
  }

  private remember(source: Source, file: string, bytes: Uint8Array): void {
    let mine = this.pdfs.get(source);
    if (!mine) this.pdfs.set(source, mine = new Map());
    mine.set(file, bytes);
  }

  /** The underlay's PDF page, when the PDF may be had: kept beside the house, or opened in this page. */
  private pdfOf(u: Underlay): PdfSource | null {
    if (!u.source || !this.ed.source) return null;
    const pdf = parseSource(u.source);
    return pdf.stored || this.pdfs.get(this.ed.source)?.has(pdf.file) ? pdf : null;
  }

  /** The viewed underlay's PDF, read; null (and said) when it is not there. */
  private async pdfBytes(): Promise<{ u: Underlay; pdf: PdfSource; bytes: Uint8Array } | null> {
    const u = this.underlay, source = this.ed.source, pdf = u && this.pdfOf(u);
    if (!u || !source || !pdf) return null;
    const bytes = this.pdfs.get(source)?.get(pdf.file) ?? await source.readFile(pdf.file).catch(() => null);
    if (!bytes) { this.ed.toast(t('The PDF is not here: {path}. Put it back, or choose Replace image and pick it.', { path: pdf.file })); return null; }
    return { u, pdf, bytes };
  }

  /** Another page of the same PDF. A page of the same paper size keeps position, scale and turn exactly. */
  private async anotherPage(): Promise<void> {
    const source = this.ed.source, floor = this.floorId, had = await this.pdfBytes();
    if (!source || !had) return;
    try {
      const picked = await pickPdfPage(had.bytes, had.pdf.file.split('/').pop()!, had.pdf.page);
      if (!picked || picked.page === had.pdf.page || source !== this.ed.source || floor !== this.floorId || this.underlay?.locked) return;
      const was = picked.currentSize, same = !!was && Math.abs(was[0] - picked.size[0]) < 1 && Math.abs(was[1] - picked.size[1]) < 1;
      // other paper: the same metres per centimetre of paper, which the person is asked to check
      const width = same || !was ? {} : { width: had.u.width * picked.size[0] / was[0] };
      await this.use(source, floor, this.pageName(had.pdf.file, picked.page, picked.pages), picked.png, { source: `${had.pdf.file}#page=${picked.page}`, ...width });
      if (!same) this.ed.toast(t('This page has another paper size: check the scale against a known distance.'));
    } catch (e) { this.ed.toast((e as Error).message); }
  }

  /** The person says what the page was drawn at; the width follows from its paper size. Never guessed. */
  private async drawnAt(ratio: number): Promise<void> {
    const source = this.ed.source, floor = this.floorId, had = await this.pdfBytes();
    if (!source || !had) return;
    try {
      const [points] = await paperSize(had.bytes, had.pdf.page);
      if (source !== this.ed.source || floor !== this.floorId || this.underlay?.locked) return;
      this.reset();
      const width = drawnWidth(points, ratio);
      this.set({ width });
      this.scaled = this.scaleKey;
      this.ed.toast(t('At 1:{n} the page is {width} wide. Check it against a known distance.', { n: ratio, width: showLength(width) }));
    } catch (e) { this.ed.toast((e as Error).message); }
  }

  private scaleChoice(locked: boolean): HTMLLabelElement {
    const label = document.createElement('label'), select = document.createElement('select');
    label.className = 'underlay-drawn';
    select.dataset.underlay = 'drawn';
    select.disabled = locked || this.hidden;
    select.setAttribute('aria-label', t('Drawing scale of the PDF page'));
    select.add(new Option(t('Drawn at…'), ''));
    for (const n of [...RATIOS, ...(imperial() ? IMPERIAL_RATIOS : [])].sort((a, b) => a - b)) select.add(new Option(`1:${n}`, String(n)));
    select.onchange = () => { const n = Number(select.value); select.value = ''; if (n) void this.drawnAt(n); };
    label.append(select);
    return label;
  }

  private usable(): Underlay | null {
    const u = this.underlay;
    return u && !u.locked && !this.hidden && this.vp.drafting && !this.vp.site ? u : null;
  }

  /** The picture of the viewed floor, decoded; null while it loads or when it is missing. */
  private get shownPicture(): Picture | null {
    const u = this.underlay, pic = u && this.ed.source && this.cache.get(this.ed.source.readFile)?.get(u.image);
    return pic && typeof pic === 'object' ? pic : null;
  }

  down(ev: PointerEvent): boolean {
    const u = this.usable();
    if (!u || (this.mode !== 'move' && this.mode !== 'crop')) return false;
    const p = this.vp.floorPoint(ev);
    if (!p) return false;
    if (this.mode === 'crop') {
      const pic = this.shownPicture, crop = u.crop ?? NO_CROP;
      if (!pic) return false;
      const reach = this.tol(ev.pointerType === 'touch' ? 24 : 12);
      let best: Handle | null = null, near = reach;
      for (const h of HANDLES) {
        const q = fromImage(u, pic.aspect, handleAt(crop, h)), d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (d <= near) { near = d; best = h; }
      }
      if (!best) return false;           // the view pans as usual
      this.cropping = { handle: best, from: [...crop], to: [...crop] };
      return true;
    }
    const place = { at: u.at, width: u.width, rot: u.rot };
    this.grab = { from: p, place, to: place };
    return true;
  }

  private preview(p: Placement): void {
    this.vp.el.querySelector('#plan-paper .underlay-place')?.setAttribute('transform', imageTransform(p));
  }

  private previewCrop(crop: Crop): void {
    const u = this.underlay, pic = this.shownPicture, g = this.vp.el.querySelector('#plan-paper .plan-underlay .underlay-place');
    if (!u || !pic || !g) return;
    g.innerHTML = pictureSvg({ ...u, crop }, pic, true);
    this.showCrop(crop);
  }

  /** The kept part's outline and its eight handles. */
  private showCrop(draft?: Crop): void {
    const u = this.underlay, pic = this.shownPicture;
    if (this.mode !== 'crop') return;
    if (!u || !pic || !this.usable()) return this.ed.overlay.set('tool-underlay', null);
    const crop = draft ?? u.crop ?? NO_CROP, g = new THREE.Group(), size = this.tol(6);
    g.add(polyline(corners(u, pic.aspect, crop).map((p) => this.at3(p, 0.05)), ACCENT, true));
    for (const h of HANDLES) g.add(marker(this.at3(fromImage(u, pic.aspect, handleAt(crop, h)), 0.05), ACCENT, size));
    this.ed.overlay.set('tool-underlay', g);
  }

  drag(ev: PointerEvent): void {
    const p = this.vp.floorPoint(ev), u = this.underlay, pic = this.shownPicture;
    if (!p) return;
    if (this.cropping && u && pic) {
      const c = this.cropping;
      c.to = cropDrag(c.from, c.handle[0], c.handle[1], toImage(u, pic.aspect, p));
      return this.previewCrop(c.to);
    }
    if (!this.grab) return;
    this.grab.to = moveBy(this.grab.place, this.grab.from, p);
    this.preview(this.grab.to);
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const g = this.grab, c = this.cropping;
    this.grab = null;
    this.cropping = null;
    if (g && moved) this.set({ at: g.to.at });
    if (c && moved && c.to.some((v, i) => v !== c.from[i])) { this.set({ crop: c.to }); this.showCrop(); }
    else if (c) this.previewCrop(c.from);
  }

  cancel(): void {
    if (this.grab) this.preview(this.grab.place);
    if (this.cropping) this.previewCrop(this.cropping.from);
    this.grab = null;
    this.cropping = null;
  }

  hover(ev: PointerEvent): void {
    this.tracing?.review?.hover(this.vp.floorPoint(ev), this.tol(6));
  }

  click(ev: PointerEvent): void {
    if (this.mode === 'trace') {
      const p = this.vp.floorPoint(ev);
      if (p) this.tracing?.review?.click(p, this.tol(ev.pointerType === 'touch' ? 20 : 8));
      return;
    }
    if (!this.usable() || !this.mode || this.mode === 'move' || this.mode === 'crop') return;
    let p = this.vp.floorPoint(ev);
    if (!p) return;
    if (this.mode === 'lineup') return this.lineUpClick(ev, p);
    if (this.pts.length === 2) this.pts = [];
    if (this.mode === 'scale' && this.pts[0] && ev.shiftKey) p = straightFrom(this.pts[0], p);      // a known distance along a straight line (#849)
    this.pts.push(p);
    this.showPoints();
    if (this.pts.length === 2 && this.mode !== 'scale') {
      const [a, b] = this.pts, to = this.mode as 'horizontal' | 'vertical';
      return this.calibrate((u) => alignLine(u, a, b, to));
    }
    this.render();
  }

  /** Two points on this picture, then the same two on the other floor: the fourth applies, as one step. */
  private lineUpClick(ev: PointerEvent, p: Pt): void {
    const other = this.other;
    if (!other) return;
    // on the other floor the ends and crossings of its walls pull the point; Alt takes it as clicked
    if (this.pts.length >= 2 && !ev.altKey) {
      const c = bestSnap(p, buildSnapContext({ walls: floorWalls(this.ed.raw, other.index), rooms: [], grid: 0 }), { tolerance: this.tolAt(p, 10) });
      if (c && (c.kind === 'endpoint' || c.kind === 'intersection')) p = [c.point[0], c.point[1]];
    }
    const first = this.pts.length === 1 ? this.pts[0] : this.pts.length === 3 ? this.pts[2] : null;
    if (first && Math.hypot(p[0] - first[0], p[1] - first[1]) < MIN_PAIR) return this.ed.toast(t('The two points are in the same place. Click a point further away.'));
    this.pts.push(p);
    if (this.pts.length === 4) return this.applyLineUp(other);
    this.showPoints();
    if (this.pts.length === 2) this.redraw();      // the other floor comes forward
    this.render();
  }

  private applyLineUp(other: Other): void {
    const u = this.underlay;
    if (!u || u.locked) return;
    const [a, b, c, d] = this.pts, keep = this.keepScale;
    const next = lineUp(u, [a, b], [c, d], keep);
    this.reset();
    this.showOther = true;              // so the result can be checked
    this.set({ at: next.at, width: next.width, rot: next.rot });
    const here = Math.hypot(b[0] - a[0], b[1] - a[1]), there = here * next.factor;
    if (keep && Math.abs(next.factor - 1) > 0.01) this.ed.toast(t('Scale kept. The two points are {here} apart on this picture and {there} on {floor}.', { here: showLength(here), there: showLength(there), floor: other.name }));
    else if (!keep && Math.abs(next.factor - 1) > 0.001) this.ed.toast(t('Lined up and rescaled: the picture was {before} wide and is now {after}.', { before: showLength(u.width), after: showLength(next.width) }));
  }

  private showPoints(): void {
    const g = new THREE.Group(), size = this.tol(4);
    this.pts.forEach((p, i) => g.add(marker(this.at3(p, 0.05), this.mode === 'lineup' && i >= 2 ? TO : FROM, size)));
    for (let i = 0; i + 1 < this.pts.length; i += 2) g.add(polyline([this.pts[i], this.pts[i + 1]].map((p) => this.at3(p, 0.05)), i ? TO : FROM));
    this.ed.overlay.set('tool-underlay', g);
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.tracing?.review?.count) { this.addTraced(); return true; }
    if (e.key !== 'Escape' || !this.mode) return false;
    this.reset();
    this.redraw();
    this.render();
    return true;
  }

  /** The corners of the pictures as drawn now, for Fit; null when none is shown. */
  get shownOutline(): Pt[] | null {
    if (this.vp.mode !== 'plan' || !this.vp.drafting || this.vp.site) return null;
    const own = this.hidden ? null : this.outline;
    // another floor's picture is framed too while it is shown
    const other = this.pickingOther || this.showOther ? this.other : undefined, ref = other && this.placed(other.index);
    const pic = ref && this.ed.source && this.cache.get(this.ed.source.readFile)?.get(ref.image);
    const theirs = ref && pic && typeof pic === 'object' ? corners(ref, pic.aspect, ref.crop) : null;
    return own || theirs ? [...own ?? [], ...theirs ?? []] : null;
  }

  /** The corners of the image's kept part (all of it while cropping) in house metres. */
  get outline(): Pt[] | null {
    const u = this.underlay, pic = this.shownPicture;
    return u && pic ? corners(u, pic.aspect, this.mode === 'crop' ? NO_CROP : u.crop) : null;
  }
}
