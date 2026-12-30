// The Paint tool: a colour or material onto a wall face, a room's floor or an item. A wall face is
// painted per segment (#47): the face as seen from one room, up to wall junctions and full-height openings, as a
// full-height band of the wall's finish (never a part of its own), through the command layer
// (`wall.paint`, one undo step). Alt-click, or "Whole wall line", paints the whole face as before.
// Shift-click picks a material up.
import { showLength } from '../core/display-units.ts';
import { materialField } from './materials-library.ts';
import { swatchColor } from './panel.ts';
import { materialName } from './inherited-field.ts';
import { ceilingWords, floorWords, itemWords, undoStep, wallWords } from './paint-shown.ts';
import { roomsOf } from '../core/material-catalogue.ts';
import type { HouseDocument } from '../core/document.ts';
import { setItemMaterial, setRoomCeiling, setRoomFloor } from './edits.ts';
import { DRAW, prismEdges } from './overlay.ts';
import { faceSide, project, type P, type WallLine } from './snap.ts';
import { palettePicker } from './palette-picker.ts';
import { Tool } from './tool-base.ts';
import type { House, Wall } from '../core/spec.ts';
import { faceSegmentAt, sideNormal, type FaceSegment, type FaceSide } from '../geom/face-segment.ts';
import { analyzeWalls, type WallGraph } from '../geom/wall-graph.ts';
import { msg, t } from './i18n.ts';

const RECENT_COLOURS = 'studio-recent-colours';
const RECENT_LIMIT = 8;
const HEX = /^#[0-9a-f]{6}$/i;

function loadRecentColours(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_COLOURS) ?? '[]');
    return Array.isArray(saved)
      ? saved.filter((value): value is string => typeof value === 'string' && HEX.test(value)).slice(0, RECENT_LIMIT)
      : [];
  } catch {
    return [];
  }
}

/** A wall face under the pointer: the wall, its side and how far along it (metres from `from`). */
const SETS: Record<string, string> = { Linen: msg('Linen|colours'), Jewel: msg('Jewel|colours'), Grove: msg('Grove|colours'), Clay: msg('Clay|colours'), Mist: msg('Mist|colours'), Graphite: msg('Graphite|colours') };
interface FaceHit { wall: WallLine; side: FaceSide; t: number }

/** The material showing on a face value at `t` metres along it: the last full-height band there, else the face's own. */
function materialAt(v: unknown, t: number): string | null {
  if (typeof v === 'string') return v;
  if (!Array.isArray(v)) return null;
  let base: string | null = null, band: string | null = null;
  for (const e of v) {
    if (typeof e === 'string') base = e;
    else if (e && typeof e === 'object' && e.z === undefined && typeof e.material === 'string') {
      const lo = typeof e.offset === 'number' ? e.offset : -Infinity;
      const hi = typeof e.width === 'number' ? (typeof e.offset === 'number' ? e.offset : 0) + e.width : Infinity;
      if (lo <= t && t <= hi) band = e.material;
    }
  }
  return band ?? base;
}

export class PaintTool extends Tool {
  readonly name = 'paint';
  readonly hint = t('Click a wall face to paint the section bounded by wall junctions and full-height openings (Alt-click: the whole wall line), a room\'s floor to set its floor (or its ceiling, when that is ticked), an item to set its material. Shift-click picks a material up.');
  material = '#c8d6e5';
  /** Paint whole wall faces (the wall line through every room), as Alt-click does. */
  wholeLine = false;
  /** A click in a room paints its ceiling, not its floor (#892): no view of the editor shows a ceiling to click. */
  ceilings = false;
  private sampling = false;
  private sampleButton: HTMLButtonElement | null = null;

  private setSampling(active: boolean): void {
    this.sampling = active;
    this.sampleButton?.setAttribute('aria-pressed', String(active));
    this.vp.el.style.cursor = active ? 'crosshair' : '';
    if (active) {
      this.ov.set('paint-face', null);
      this.ov.tag('paint-face', null);
      this.ed.toast(t('Click a wall, floor or object to sample its material.'));
    }
  }

  key(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape' || !this.sampling) return false;
    this.setSampling(false);
    return true;
  }
  private graph: { house: House; fi: number; g: WallGraph } | null = null;
  private recentColours = loadRecentColours();
  onPick: ((m: string) => void) | null = null;

  options(el: HTMLElement): void {
    el.innerHTML = `<h3>${t('Paint')}</h3>
      <p>${t('Choose a colour, then click a wall face, floor or item. A wall face is painted up to wall junctions and full-height openings; Alt-click paints the whole wall line. Shift-click or touch and hold to sample.')}</p>
      <button type="button" id="paint-sample" aria-pressed="false">${t('Sample material')}</button>
      <label class="check"><input type="checkbox" id="paint-whole"> ${t('Whole wall line')}</label>
      <label class="check" style="white-space:nowrap"><input type="checkbox" id="paint-ceiling"> ${t('Ceiling, not floor')}</label>
      <div class="palettes"><fieldset class="paint-recent"><legend>${t('Recent')}</legend><div></div></fieldset></div>
      <label for="paint-mat">${t('Material or hex colour')}</label>
      <div class="paint-input">
      <input type="color" id="paint-color" title="${t('Custom colour')}"></div>`;
    const field = materialField(this.ed, { id: 'paint-mat', label: t('Material or hex colour'), value: this.material, size: 12,
      commit: (value) => {
        this.material = HEX.test(value) ? value.toLowerCase() : value || this.material;
        this.rememberColour(this.material);
        sync();
      } });
    const m = field.input, c = el.querySelector<HTMLInputElement>('#paint-color')!;
    m.title = t('A material, or a colour as #rrggbb');
    el.querySelector('.paint-input')!.prepend(field.nodes[0]!);
    el.querySelector('.paint-input')!.append(field.nodes[1]!);
    const whole = el.querySelector<HTMLInputElement>('#paint-whole')!;
    const sample = el.querySelector<HTMLButtonElement>('#paint-sample')!;
    this.sampleButton = sample;
    sample.setAttribute('aria-pressed', String(this.sampling));
    sample.onclick = () => this.setSampling(!this.sampling);
    whole.checked = this.wholeLine;
    whole.onchange = () => { this.wholeLine = whole.checked; };
    const lid = el.querySelector<HTMLInputElement>('#paint-ceiling')!;
    lid.checked = this.ceilings;
    lid.onchange = () => { this.ceilings = lid.checked; };
    const picker = palettePicker(this.ed, { onPick: (id, colour) => { this.take(id, colour.name ?? colour.code); } });
    el.querySelector('.palettes')!.before(picker.el);
    const buttons = new Map<string, HTMLButtonElement>();
    for (const [english, colours] of Object.entries({
      Linen: ['#f6f3eb', '#e9dfce', '#d2bd9f', '#b09a80', '#665649'],
      Jewel: ['#f3e5c7', '#166560', '#ae394b', '#eab342', '#263e48'],
      Grove: ['#e9eadb', '#bbc7af', '#758568', '#485b47', '#293d36'],
      Clay: ['#faede0', '#e7b599', '#c57353', '#994c38', '#603f38'],
      Mist: ['#eef1f0', '#c8d6e5', '#96b3bc', '#597782', '#323f50'],
      Graphite: ['#fafafa', '#dadad7', '#a5a39e', '#636562', '#2a2c2b'],
    })) {
      const row = document.createElement('fieldset');
      const legend = document.createElement('legend');
      const name = t(SETS[english]!);
      legend.textContent = name;
      row.append(legend);
      for (const colour of colours) {
        const button = document.createElement('button');
        button.title = name + ' ' + colour;
        button.setAttribute('aria-label', button.title);
        button.style.background = colour;
        button.onclick = () => this.take(colour);
        buttons.set(colour, button);
        row.append(button);
      }
      el.querySelector('.palettes')!.append(row);
    }
    const recent = el.querySelector<HTMLFieldSetElement>('.paint-recent')!;
    const recentSwatches = recent.querySelector('div')!;
    const sync = () => {
      field.set(this.material);
      const colour = swatchColor(this.ed, this.material);
      c.value = HEX.test(colour) ? colour : '#000000';
      recent.hidden = !this.recentColours.length;
      recentSwatches.replaceChildren(...this.recentColours.map(hex => {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = hex;
        button.setAttribute('aria-label', hex);
        button.setAttribute('aria-pressed', String(hex === this.material.toLowerCase()));
        button.style.background = hex;
        button.onclick = () => {
          this.take(hex);
          recentSwatches.querySelector<HTMLButtonElement>(`[title="${hex}"]`)?.focus();
        };
        return button;
      }));
      for (const [hex, button] of buttons) button.setAttribute('aria-pressed', String(hex === this.material.toLowerCase()));
    };
    sync();
    m.addEventListener('keydown', ev => ev.stopPropagation());
    c.oninput = () => { this.material = c.value; sync(); };
    c.onchange = () => this.rememberColour(c.value);
    this.onPick = () => sync();
  }

  /** The wall face under the pointer (3D: the wall's objects, or a window in it; plan: the side of
   *  the wall the pointer is on, near misses included, an opening counting as its host wall). */
  private faceAt(ev: PointerEvent | MouseEvent): FaceHit | null {
    if (this.vp.drafting) {
      const h = this.ed.planPick(ev, { hidden: ['openings'] });
      if (!h || h.layer !== 'walls' || !h.src) return null;
      const w = this.walls.find((x) => x.src === h.src);
      return w ? { wall: w, side: faceSide(h.p, w), t: project(h.p, w).t } : null;
    }
    const hit = this.ed.ready ? this.vp.pick(ev) : null;
    if (!hit?.extras.wallPart) return null;
    const w = this.ed.wallAtPoint(String(hit.extras.floor), hit.point);
    if (!w) return null;
    const p: P = [hit.point[0], hit.point[1]];
    return { wall: w.wall, side: faceSide(p, w.wall), t: project(p, w.wall).t };
  }

  /** The built walls of the hit wall's floor, their graph and the wall's index in them. */
  private built(src: string): { walls: Wall[]; g: WallGraph; index: number; floor: House["floors"][number] } | null {
    const house = this.ed.house;
    if (!house) return null;
    const fi = house.floors.findIndex((f) => f.walls.some((w) => w.src === src));
    if (fi < 0) return null;
    if (!this.graph || this.graph.house !== house || this.graph.fi !== fi) this.graph = { house, fi, g: analyzeWalls(house.floors[fi].walls) };
    const floor = house.floors[fi];
    const { walls } = floor;
    return { walls, floor, g: this.graph.g, index: walls.findIndex((w) => w.src === src) };
  }

  /** The part of the face a click there paints: its segment, or the whole face (Alt or "Whole wall line"). */
  segment(h: FaceHit, whole: boolean): FaceSegment | null {
    const b = this.built(h.wall.src);
    if (!b || b.index < 0) return null;
    const length = b.g.segments[b.index].length;
    if (whole) return { wall: b.index, side: h.side, a: 0, b: length, length, whole: true, atStart: true, atEnd: true, by: [null, null] };
    return faceSegmentAt(b.walls, b.index, h.side, h.t, b.floor, b.g) ?? null;
  }

  hover(ev: PointerEvent): void {
    if (this.sampling) return;
    const h = this.faceAt(ev);
    const seg = h && this.segment(h, ev.altKey || this.wholeLine);
    if (!h || !seg) { this.ov.set('paint-face', null); this.ov.tag('paint-face', null); return; }
    const b = this.built(h.wall.src)!;
    const s = b.g.segments[b.index], N = sideNormal(s.dir, h.side), half = s.thickness / 2;
    const a = seg.atStart ? -s.ext[0] : seg.a, e = seg.atEnd ? s.length + s.ext[1] : seg.b;
    const at = (u: number, off: number): [number, number] => [s.a[0] + s.dir[0] * u + N[0] * off, s.a[1] + s.dir[1] * u + N[1] * off];
    const poly = [at(a, half), at(e, half), at(e, half + 0.03), at(a, half + 0.03)];
    this.ov.set('paint-face', prismEdges(poly, this.fz + 0.01, this.fz + (b.walls[b.index]?.height ?? b.floor.height) - 0.01, DRAW));
    const mid = at((a + e) / 2, half + 0.05);
    this.ov.tag('paint-face', `${seg.whole ? t('whole face') : t('this part|wall')} · ${showLength((e - a))}`, [mid[0], mid[1], this.fz + 0.1], 'plain');
  }

  /** The face segment last painted (for checks). */
  lastPainted: { src: string; side: FaceSide; a: number; b: number; whole: boolean } | null = null;

  private paintFace(h: FaceHit, ev: PointerEvent): void {
    const doc = this.ed.doc!;
    const raw = doc.get(doc.pathOf(h.wall.src)) as any;
    if (this.sampling || ev.shiftKey) return this.take(materialAt(raw?.finish?.[h.side], h.t) ?? raw?.material ?? 'wall');
    const whole = ev.altKey || this.wholeLine;
    if (!whole && !this.segment(h, false)) return;
    const room = this.roomAt(h), step = this.ed.doc!.toString();
    const changes = this.commit([{ op: 'wall.paint', wall: h.wall.src, side: h.side, material: this.material, ...(whole ? {} : { at: h.t }) }]);
    if (!changes) return;
    this.rememberColour(this.material);
    const c = changes[0] ?? {};
    this.lastPainted = { src: h.wall.src, side: h.side, a: c.a, b: c.b, whole: !!c.whole };
    this.ed.select(this.ed.selectionFrom({ src: h.wall.src }));
    this.ed.toast(wallWords(h.side, whole, room, materialName(this.ed.raw, this.material), !!raw?.outer), this.ed.doc!.toString() === step ? undefined : undoStep(this.ed));
  }

  /** The room a wall face looks into, just off the clicked place. */
  private roomAt(h: FaceHit): string | null {
    const b = this.built(h.wall.src), house = this.ed.house;
    if (!b || !house || b.index < 0) return null;
    const s = b.g.segments[b.index]!, N = sideNormal(s.dir, h.side), off = s.thickness / 2 + 0.06;
    const p: [number, number] = [s.a[0] + s.dir[0] * h.t + N[0] * off, s.a[1] + s.dir[1] * h.t + N[1] * off];
    return roomsOf(house, house.floors.indexOf(b.floor)).find((r) => r.contains(p))?.label ?? null;
  }

  sampleAt(ev: PointerEvent): void {
    this.click(new PointerEvent('pointerdown', { clientX: ev.clientX, clientY: ev.clientY, shiftKey: true }));
  }

  click(ev: PointerEvent): void {
    if (!this.ed.ready) return;
    const h = this.faceAt(ev);
    if (h) return this.paintFace(h, ev);
    const doc = this.ed.doc!;
    let sel;
    if (this.vp.drafting) {
      const p = this.ed.planPick(ev, { hidden: ['openings'] });
      sel = p ? this.ed.selectionFromPlan(p) : null;
    } else {
      const hit = this.vp.pick(ev);
      sel = hit ? this.ed.selectionFrom(hit.extras, hit.point) : null;
    }
    if (!sel) return;
    const sample = this.sampling || ev.shiftKey || ev.altKey, name = materialName(this.ed.raw, this.material);
    if (sel.kind === 'room' && sel.src) {
      const room = doc.get(sel.path) as any, called = String(room?.name || room?.key || '');
      if (sample) return this.take(String(this.ceilings ? room?.ceiling ?? 'ceiling' : room?.floor ?? 'wood_floor'));
      if (this.ceilings) this.apply((d) => setRoomCeiling(d, sel.src!, this.material), ceilingWords(called, name));
      else this.apply((d) => setRoomFloor(d, sel.src!, this.material), floorWords(called, name));
    } else if (sel.kind === 'item' && sel.uid) {
      if (sample) return this.take(String((doc.get(sel.path) as any)?.material ?? ''));
      this.apply((d) => setItemMaterial(d, sel.uid!, this.material), itemWords(doc.get(sel.path) as any, name));
    }
  }

  /** One painted floor or item: said in words, with Undo when something changed. */
  private apply(fn: (d: HouseDocument) => void, words: string): void {
    const before = this.ed.doc!.toString();
    if (!this.ed.edit(fn)) return;
    this.rememberColour(this.material);
    this.ed.toast(words, this.ed.doc!.toString() === before ? undefined : undoStep(this.ed));
  }

  deactivate(): void {
    this.setSampling(false);
    this.sampleButton = null;
    this.graph = null;
    super.deactivate();
  }

  private rememberColour(material: string): void {
    const hex = swatchColor(this.ed, material).toLowerCase();
    if (!HEX.test(hex) || hex === this.recentColours[0]) return;
    this.recentColours = [hex, ...this.recentColours.filter(value => value !== hex)].slice(0, RECENT_LIMIT);
    try { localStorage.setItem(RECENT_COLOURS, JSON.stringify(this.recentColours)); } catch { /* storage unavailable */ }
    this.onPick?.(this.material);
  }

  private take(m: string, label = materialName(this.ed.raw, m)): void {
    if (!m) {
      if (this.sampling) this.ed.toast(t('This object has no explicit material to sample.'));
      return;
    }
    if (this.sampling) this.setSampling(false);
    this.material = m;
    this.rememberColour(m);
    this.onPick?.(m);
    this.ed.toast(t('Paint with {label}', { label }));
    globalThis.document?.dispatchEvent(new Event('studio:picked'));      // the phone's sheet drops (#577)
  }
}
