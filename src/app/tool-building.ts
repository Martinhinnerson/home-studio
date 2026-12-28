// The Site level's Building tool (#602): draw a box, or place a building from a template or from another house file.
// The outline follows the pointer; a click puts it there, on the ground, as one undo step. The new building is then
// chosen, so it can be moved, turned, copied or deleted right away (site-building.ts). Logic in building-add-logic.ts.
// #797: or a carport, a flat roof on posts (canopy.add), centred where it is clicked and selected afterwards.
import * as THREE from 'three';
import { fieldLength, fieldUnit, pairText, showLength } from '../core/display-units.ts';
import { mainFloors } from '../core/outbuild.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { shedCommands, shedRing, SHED } from './shed-add.ts';
import { boxOf, buildingParams, buildingTemplates, drawnCommand, fileName, freeName, importCommand, placed, readShape, tooSmall, type Shape, type Source } from './building-add-logic.ts';
import type { Editor } from './editor.ts';
import { inlineError } from './controls.ts';
import { t } from './i18n.ts';
import { errorText, paramLabel, readParam, TEMPLATE_TEXT } from './new-house.ts';
import { optionBar } from './option-bar.ts';
import { DRAW, polyline } from './overlay.ts';
import { siteBuildings } from './site-building.ts';
import { templateSay } from './template-say.ts';
import { r3, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { carportCommand, carportRect, freeRoofName, PIECE_SIZE } from './piece-logic.ts';
import { piecePick, rectRing, selectChange } from './tool-pieces.ts';
import { docHouse } from './tool-roof.ts';

type Mode = 'draw' | 'template' | 'file' | 'carport' | 'shed';
/** The template questions the bar has room for; the rest keep the template's own answers. */
const ASKED = ['width', 'depth', 'storeys'];

export class BuildingTool extends Tool {
  readonly name = 'building';
  private mode: Mode = 'draw';
  private title = '';                       // typed by the person; '' takes the source's
  private height = 2.4;
  private rot = 0;
  private template = buildingTemplates()[0]!.id;
  private typed: Record<string, Record<string, string>> = {};
  private file: { text: string; name: string } | null = null;
  private shape: Shape | null = null;
  private from: P | null = null;            // the first corner of a box
  private dragged = false;
  private at: P | null = null;
  private live = false;                     // this tool is the chosen one
  private along: 'x' | 'y' = 'y';           // a carport's long side

  constructor(ed: Editor, private readonly setTool: (name: string) => void) { super(ed); }

  get hint(): string {
    if (this.mode === 'draw') return t('Drag a rectangle where the building goes, or click two corners.');
    if (this.mode === 'file' && !this.file) return t('Choose another house file. Its house can be placed on this plot.');
    if (this.mode === 'carport') return t('Click where the middle of the carport goes. It stands on posts on the ground there; change its size, height and material in Properties.');
    if (this.mode === 'shed') return t('Click where the middle of the shed goes. It is one room with a door, standing on the ground there.');
    return t('Click where the middle of the building goes. It stands on the ground there.');
  }
  get guidance() {
    return this.from ? { step: t('Click the opposite corner.'), finish: false, cancel: true } : null;
  }
  get sketching(): boolean { return false; }

  // --- the option bar ------------------------------------------------------------------------------------

  private bar: HTMLElement | null = null;
  options(el: HTMLElement): void {
    this.bar = el;
    const bar = optionBar(el);
    if (piecePick.want === 'carport') { this.mode = 'carport'; piecePick.want = null; }
    bar.chips({ id: 'building-from', label: t('Start from'), value: this.mode, options: [
      { value: 'draw', label: t('Draw a box') }, { value: 'template', label: t('Template') }, { value: 'file', label: t('House file') },
      { value: 'carport', label: t('Carport'), title: t('A roof on posts over a parking place') },
      { value: 'shed', label: t('Shed'), title: t('A small house of one room with a door') }],
    onPick: (v) => { this.mode = v as Mode; this.reset(); this.options(el); } });
    if (this.mode === 'carport') {
      bar.chips({ id: 'carport-along', label: t('Long side'), value: this.along, options: [{ value: 'x', label: t('along x') }, { value: 'y', label: t('along y') }],
        onPick: (v) => { this.along = v as 'x' | 'y'; this.ghost(); } });
      bar.hint(this.hint);
      return void this.ghost();
    }
    if (this.mode === 'template') {
      bar.select({ id: 'building-template', label: t('Template'), value: this.template, options: buildingTemplates().map((x) => [x.id, TEMPLATE_TEXT[x.id]?.[0] ?? x.name]),
        onChange: (v) => { this.template = v; this.options(el); } });
      for (const p of buildingParams(this.template).filter((x) => ASKED.includes(x.name))) {
        const text = this.typed[this.template]?.[p.name] ?? (p.unit === 'm' ? fieldLength(Number(p.default)) : String(p.default));
        const input = document.createElement('input'), label = document.createElement('label');
        input.type = 'text'; input.inputMode = p.type === 'integer' ? 'numeric' : 'decimal'; input.id = `building-${p.name}`; input.style.width = '4em'; input.value = text;
        const error = inlineError(input);
        input.onchange = () => {
          const r = readParam(p, input.value);
          error.set(r.ok ? '' : r.message);
          if (r.ok) { (this.typed[this.template] ??= {})[p.name] = input.value; this.load(); }
        };
        label.append(paramLabel(p), ' ', input, ...(p.unit === 'm' && fieldUnit() ? [' ' + fieldUnit()] : []), error.el);
        el.append(label);
      }
    }
    if (this.mode === 'file') {
      const pick = document.createElement('input');
      pick.type = 'file'; pick.accept = '.yaml,.yml'; pick.hidden = true; pick.id = 'building-file';
      pick.onchange = async () => { const f = pick.files?.[0]; if (f) this.take(await f.text(), f.name); };
      el.append(pick);
      bar.button({ id: 'building-choose', label: this.file ? t('Choose another…') : t('Choose a house file…'), onClick: () => pick.click() });
      if (this.file) { const s = document.createElement('span'); s.className = 'building-source'; s.textContent = this.file.name; el.append(s); }
    }
    if (this.mode === 'draw') bar.number({ id: 'building-height', label: t('Wall height'), unit: 'm', step: 0.1, min: 1.5, max: 12, value: String(this.height), onInput: (v) => { if (v) this.height = Number(v); } });
    else bar.number({ id: 'building-rot', label: t('Turned'), unit: '°', step: 15, min: -360, max: 360, value: String(this.rot), onInput: (v) => { this.rot = Number(v) || 0; this.ghost(); } });
    const name = document.createElement('input'), label = document.createElement('label');
    name.type = 'text'; name.id = 'building-name'; name.maxLength = 60; name.style.width = '9em'; name.value = this.title; name.placeholder = this.suggested();
    name.oninput = () => { this.title = name.value.trim(); };
    label.append(t('Name'), ' ', name);
    el.append(label);
    bar.hint(this.hint);
    this.load();
  }

  private suggested(): string {
    if (this.mode === 'shed') return t('Shed');
    return this.mode === 'draw' ? t('Building') : this.mode === 'template' ? TEMPLATE_TEXT[this.template]?.[0] ?? this.template : this.file?.name ?? t('Building');
  }

  private source(): Source | null {
    if (this.mode === 'draw' || this.mode === 'shed') return null;
    if (this.mode === 'file') return this.file && { kind: 'file', text: this.file.text };
    const params: Record<string, number | string> = {};
    for (const p of buildingParams(this.template)) {
      const s = this.typed[this.template]?.[p.name], r = s === undefined ? null : readParam(p, s);
      if (r?.ok && r.value !== undefined) params[p.name] = r.value;
    }
    return { kind: 'template', id: this.template, params };
  }

  /** Reads what is to be placed; a file with nothing in it, or one that is no house file, is said and left out. */
  private load(): void {
    const s = this.source();
    this.shape = null;
    if (s) try { this.shape = readShape(s, t('This house file has no walls to place.')); this.ov.clearNote(); } catch (e) {
      this.ov.note(t('That cannot be placed: {why}', { why: errorText((e as Error).message) }), 'error', 8000);
      if (s.kind === 'file') this.file = null;
    }
    this.ghost();
  }

  /** A house file's text, from the picker (or a test). */
  take(text: string, file: string): void {
    this.file = { text, name: fileName(text, file) };
    this.load();
    if (this.file && this.shape?.others) this.ed.toast(t('Only the house itself is placed. The other buildings in that file stay behind.'));
    if (this.live && this.bar?.isConnected) this.options(this.bar);      // read after another tool was chosen: its bar stays
  }

  // --- the pointer ---------------------------------------------------------------------------------------

  private point(ev: PointerEvent): P | null {
    const p = this.vp.sitePoint(ev, this.ed.house?.site);
    if (!p) return null;
    const step = this.unsnapped(ev) ? 0 : this.ed.gridStep;
    return step > 0 ? [r3(Math.round(p[0] / step) * step), r3(Math.round(p[1] / step) * step)] : [r3(p[0]), r3(p[1])];
  }

  private lines(rings: P[][]): THREE.Group {
    const site = this.ed.house!.site, grid = this.vp.mode !== 'plan' && site.terrain && solveTerrain(site), g = new THREE.Group();
    for (const ring of rings) g.add(polyline(ring.map((p) => [p[0], p[1], (grid ? groundAt(grid, p[0], p[1]) : site.grade) + 0.12]), DRAW, true));
    return g;
  }

  private ghost(): void {
    const at = this.at, s = this.shape;
    if (!at || !this.ed.house) return;
    if (this.from) {
      const r = boxOf(this.from, at);
      this.ov.set('building-ghost', this.lines([[[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]]]));
      this.ov.tag('building-size', pairText(r[2] - r[0], r[3] - r[1]), [r[2], r[3], this.ed.house.site.grade + 0.12], 'dim');
    } else if (this.mode === 'carport') {
      const r = carportRect(at, this.along), z = this.ed.house.site.grade + 0.12;
      this.ov.set('building-ghost', this.lines([rectRing(r, z).map(([x, y]) => [x, y] as P)]));
      this.ov.tag('building-size', pairText(PIECE_SIZE.carport.width, PIECE_SIZE.carport.length), [r[2], r[3], z], 'dim');
    } else if (this.mode === 'shed') {
      const z = this.ed.house.site.grade + 0.12;
      this.ov.set('building-ghost', this.lines([shedRing(at, this.rot)]));
      this.ov.tag('building-size', pairText(SHED.width, SHED.depth), [at[0], at[1], z], 'dim');
    } else if (s && this.mode !== 'draw') {
      this.ov.set('building-ghost', this.lines(placed(s, at, this.rot)));
      this.ov.tag('building-size', pairText(s.size[0], s.size[1]), [at[0], at[1], this.ed.house.site.grade + 0.12], 'dim');
    } else { this.ov.clear('building-'); this.ov.tag('building-size', null); }
  }

  hover(ev: PointerEvent): void { this.ov.track(ev); this.at = this.point(ev); this.ghost(); }

  down(ev: PointerEvent): boolean {
    if (this.mode !== 'draw' || !this.ready()) return false;
    const p = this.point(ev);
    if (!p) return false;
    this.dragged = !this.from;
    this.from ??= p;
    this.at = p;
    return true;
  }
  drag(ev: PointerEvent): void { this.hover(ev); }
  up(ev: PointerEvent, moved: boolean): void {
    const p = this.point(ev), a = this.from;
    if (!p || !a) return;
    // the first of two clicks: the other corner comes next
    if (!moved && this.dragged) { this.dragged = false; this.at = p; this.ghost(); return; }
    const rect = boxOf(a, p);
    this.reset();
    if (tooSmall(rect)) return void this.ov.note(t('Draw a bigger rectangle: at least {length} each way.', { length: showLength(1) }), 'warning', 4000);
    this.write(drawnCommand(this.naming(), rect, this.height));
  }

  click(ev: PointerEvent): void {
    if (!this.ready()) return;
    const p = this.point(ev), s = this.source();
    if (!p || this.mode === 'draw') return;
    if (this.mode === 'carport') return this.carport(p);
    if (this.mode === 'shed') return this.shed(p);
    if (!s || !this.shape) return void this.ov.note(this.hint, 'info', 4000);
    this.write(importCommand(this.naming(), s, p, this.rot));
  }

  private ready(): boolean {
    if (mainFloors(this.ed.house?.floors ?? []).some((f) => f.walls.length)) return true;
    this.ov.note(t('Draw the house first, on its ground floor. Then other buildings can stand beside it.'), 'info', 6000);
    return false;
  }
  /** A carport centred on p: one undo step, then selected with the Select tool. */
  private carport(p: P): void {
    const h = docHouse(this.ed), cmd = h && carportCommand(h, p, freeRoofName(h, t('Carport')), this.along);
    if (!cmd) return;
    const done = this.commit([cmd]);
    if (!done) return;
    this.setTool('select');
    selectChange(this.ed, done);
    this.ed.toast(t('{name} added', { name: String((cmd as unknown as Record<string, unknown>).name) }));
  }
  /** A shed centred on p (#861): one undo step, then chosen on the plot. */
  private shed(p: P): void {
    const name = this.naming();
    if (!this.commit(shedCommands(this.ed.raw ?? { floors: [] }, name, p, this.rot))) return;
    this.title = '';
    this.setTool('select');
    siteBuildings(this.ed).pick(name);
    this.ed.toast(t('{name} added', { name }));
  }
  private naming(): string { return freeName(this.ed.raw ?? { floors: [] }, this.title || this.suggested()); }

  private write(command: ReturnType<typeof importCommand>): void {
    const done = this.commit([command], undefined, templateSay());
    if (!done) return;
    const name = String((command as unknown as Record<string, unknown>).building ?? (command as unknown as Record<string, unknown>).name);
    const left = (done[0] as { dropped?: unknown; needs?: string[] } | undefined);
    this.title = '';
    this.setTool('select');
    siteBuildings(this.ed).pick(name);
    this.ed.toast(left?.needs?.length ? t('{name} added. It uses model files that are not here yet: {files}', { name, files: left.needs.join(', ') })
      : this.mode === 'file' ? t('{name} added. Its plot and its links to Home Assistant stayed behind.', { name }) : t('{name} added', { name }));
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.from) { this.reset(); return true; }
    return false;
  }
  cancel(): void {
    if (this.from && !this.dragged) { this.at = this.from; return this.ghost(); }   // clicked before this drag: it stays (#866)
    this.reset();
  }
  private reset(): void { this.from = null; this.dragged = false; this.ov.clear('building-'); this.ov.tag('building-size', null); }
  activate(): void { this.live = true; super.activate(); }
  deactivate(): void { this.live = false; this.reset(); this.at = null; super.deactivate(); }
}
