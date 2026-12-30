import { displayUnits, showLength } from '../core/display-units.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import type { HouseDocument } from './document.ts';
import type { Editor } from './editor.ts';
import { Tool } from './tools.ts';
import { CATALOGUE, footprint, insertFurniture, placeable } from './catalogue.ts';
import { gardenThing } from './garden-things.ts';
import { kitchenThing } from './kitchen-things.ts';
import { besideUnit } from './unit-snap.ts';
import { joinBeside } from './kitchen-join.ts';
import { modelName } from './model-names.ts';
import { snapGrid, snappedToWalls, r3, type P } from './snap.ts';
import { guideLayer } from './guide-layer.ts';
import { footprintToGuides } from './tool-item-snap.ts';
import { rememberPlaced } from './library.ts';
import { putInHouse } from './my-models.ts';
import type { ModelSpec } from '../core/model-spec.ts';
import { prismEdges, polyline, DRAW } from './overlay.ts';
import { keepModel, type PlacedFile } from './own-model-ui.ts';
import { ownExtra, sizeIn, UNITS, type FileUnit } from './own-model.ts';
import { t } from './i18n.ts';
import { offerBelongs } from './belongs-ui.ts';

const isLibrary = (model: unknown) => typeof model === 'string' && model.startsWith('lib:');

export class PlaceTool extends Tool {
  readonly name = 'place';
  readonly hint = t('Click to place · R rotates · Alt disables snapping · Esc cancels');
  private item: NonNullable<ReturnType<typeof placeable>> = CATALOGUE[0];
  private rotation = 0;
  private z = 0;
  private pointer: PointerEvent | null = null;
  private repeat = false;
  private extra: Record<string, unknown> | undefined;
  private piece: { id: string; spec: ModelSpec } | null = null;
  private file: PlacedFile | null = null;
  private unit: FileUnit = 'm';

  constructor(ed: Editor, private finish: () => void) { super(ed); }

  /** `piece`: one of the person's own (#418); its description goes into the house with the first one placed. */
  choose(type: string, extra?: Record<string, unknown>, piece: { id: string; spec: ModelSpec } | null = null): void {
    this.extra = extra;
    this.piece = piece;
    this.file = null;
    // another of a model file the house has: drawn in the same way
    const like = typeof extra?.model === 'string' && /\.glb$/i.test(extra.model) ? this.sameModel(extra.model) : undefined;
    if (like?.keep_materials !== undefined) this.extra = { keep_materials: like.keep_materials, ...extra };
    else if (typeof like?.material === 'string') this.extra = { material: like.material, ...extra };
    this.item = placeable(type) ?? CATALOGUE[0];
    if (piece) this.item = { ...this.item, name: piece.spec.name, size: piece.spec.size };
    // a library model stands with its own size and name, not its type's (a box's)
    else if (Array.isArray(extra?.size) && extra.size.length === 3) this.item = { ...this.item, size: extra.size as [number, number, number], ...(isLibrary(extra.model) ? { name: modelName(String(extra.model)) } : {}) };
    this.pointer = null;
    this.rotation = 0;
    // what hangs on a wall or from a ceiling starts at its usual height, which the Base field then shows
    const usual = extra?.z ?? kitchenThing(type)?.extra.z;
    this.z = typeof usual === 'number' ? usual : 0;
    if (extra?.z !== undefined) { const { z: _, ...rest } = extra; this.extra = rest; }
    this.repeat = false;
  }

  /** A model file of the person's own (#343). */
  chooseFile(file: PlacedFile): void {
    this.choose('box');
    this.file = file;
    this.setUnit(file.unit);
  }

  /** Show it where a file was let go, before the pointer moves again. */
  showAt(at?: PointerEvent): void { if (at) this.hover(at); }

  private setUnit(unit: FileUnit): void {
    this.unit = unit;
    const size = sizeIn(this.file!.extent, unit);
    this.item = { ...this.item, name: this.file!.name, size };
    this.extra = ownExtra(this.file!, size);
  }

  private sameModel(model: string): any {
    const raw = this.ed.raw;
    return [...(raw?.floors ?? []).flatMap((f: any) => f?.furniture ?? []), ...(raw?.site?.outdoor ?? [])].find((x: any) => x?.model === model);
  }

  deactivate(): void { this.pointer = null; super.deactivate(); }

  options(el: HTMLElement): void {
    el.innerHTML = `<strong></strong><button>${t('Rotate')}</button><label>${t('Base (m)')} <input type="number" step="0.01"></label><label><input type="checkbox"> ${t('Repeat')}</label><button>${t('Cancel')}</button>`;
    el.querySelector('strong')!.textContent = t(this.item.name);
    const [rotate, cancel] = el.querySelectorAll('button');
    rotate.onclick = () => this.rotate(90);
    cancel.onclick = () => this.finish();
    if (this.file) {            // glTF says metres; many files are not
      const label = document.createElement('label'), unit = document.createElement('select'), size = document.createElement('output');
      const names: Record<FileUnit, string> = { m: t('metres'), cm: t('centimetres'), mm: t('millimetres'), in: t('inches') };
      for (const u of Object.keys(UNITS) as FileUnit[]) unit.append(new Option(names[u], u, false, u === this.unit));
      const show = () => { size.textContent = this.item.size.map((v) => showLength(v)).join(' × '); };
      unit.onchange = () => { this.setUnit(unit.value as FileUnit); show(); unit.blur(); if (this.pointer) this.hover(this.pointer); };
      size.className = 'file-size';
      show();
      label.append(t('File is in') + ' ', unit);
      el.querySelector('strong')!.after(...(this.file.unitKnown ? [] : [label]), size);
    }
    const [base, repeat] = el.querySelectorAll('input');
    base.value = String(this.z);
    repeat.checked = this.repeat;
    repeat.onchange = () => { this.repeat = repeat.checked; repeat.blur(); };
    base.onchange = () => {
      if (Number.isFinite(base.valueAsNumber)) this.z = r3(base.valueAsNumber);
      base.value = String(this.z);
      if (this.pointer) this.hover(this.pointer);
    };
  }

  private rotate(by: number): void {
    this.rotation = (this.rotation + by + 360) % 360;
    if (this.pointer) this.hover(this.pointer);
  }

  key(ev: KeyboardEvent): boolean {
    if (ev.key === 'Escape') this.finish();
    else if (ev.key.toLowerCase() === 'r') this.rotate(ev.shiftKey ? -90 : 90);
    else return false;
    return true;
  }

  /** A garden thing while a floor is shown (the level changed after it was picked): it stands at the plot. */
  private get elsewhere(): boolean { return !this.vp.site && !!gardenThing(this.item.type) && !this.file && !this.piece; }

  private point(ev: PointerEvent): P | null {
    if (this.elsewhere) return null;
    const p = this.vp.site ? this.vp.sitePoint(ev, this.ed.house?.site) : this.vp.floorPoint(ev, this.fz + this.z);
    if (!p) return null;
    let at = snapGrid(p, ev.altKey ? 0 : this.ed.gridStep);
    const [w,d] = this.item.size;
    let on: string[] = [];
    if (!this.vp.site && !ev.altKey) {
      const s = snappedToWalls(at, [w,d], this.rotation, this.walls, this.tol(14));
      const guides = guideLayer(this.ed).shown(), g = guides.length ? footprintToGuides({ id: '', at: [p[0], p[1]], size: [w,d], rot: this.rotation }, { at: s.at, ...(s.x ? { x: { by: 'x' } } : {}), ...(s.y ? { y: { by: 'y' } } : {}) },
        guides, { tolerance: this.tolAt(p) }) : null;     // construction guides (#376)
      at = g?.at ?? s.at;
      on = g?.guides.map((x) => x.id) ?? [];
      if (!g && this.item.type.startsWith('kitchen_unit')) at = besideUnit(this.ed.raw?.floors?.[this.vp.floor]?.furniture ?? [], at, this.item.size, this.rotation, this.z) ?? at;     // #937
    }
    guideLayer(this.ed).highlight(on);
    return [r3(at[0]),r3(at[1])];
  }

  hover(ev: PointerEvent): void {
    this.pointer = ev;
    const p = this.point(ev);
    if (!p) { this.ed.live([]); return this.ed.overlay.clearTool(); }
    this.ed.live({ key: `place ${this.vp.site ? 'site' : this.floorId} ${this.item.type} ${this.piece?.id ?? ''} ${p} ${this.rotation} ${this.z} ${JSON.stringify(this.extra ?? {})}`, apply: (d) => this.insert(d, p) });
    const site = this.vp.site ? this.ed.house?.site : undefined;
    const grid = this.vp.mode !== 'plan' && site?.terrain && solveTerrain(site);
    const z = (grid ? groundAt(grid, ...p) : this.vp.site ? (site?.grade ?? 0) : this.fz) + this.z;
    const poly = footprint(p, this.item.size, this.rotation);
    const top = z + this.item.size[2];
    const ghost = prismEdges(poly, z, top, DRAW);
    // The front of a built-in piece faces local +Y.
    ghost.add(polyline([poly[2],poly[3]].map(([x,y]) => [x,y,top])));
    this.ed.overlay.set('tool-place', ghost);
    this.ed.overlay.label('tool-pos', this.item.name + ' · ' + this.rotation + '° · ' + (displayUnits() === 'm' ? p.join(', ') + ' m' : p.map((v) => showLength(v)).join(', ')), [p[0],p[1],top]);
  }

  private insert(d: HouseDocument, p: P): string {
    const extra = this.piece ? { ...this.extra, model: putInHouse(d, this.piece.id, this.piece.spec), size: this.piece.spec.size } : this.extra;
    const uid = insertFurniture(d, this.vp.site ? 'site' : this.vp.floor, this.item.type, p, this.rotation, this.z, extra, this.piece?.spec.name ?? this.file?.name ?? (isLibrary(extra?.model) ? this.item.name : undefined));
    if (!this.vp.site && this.item.type.startsWith('kitchen_unit')) joinBeside(d, this.vp.floor, uid);   // into the run of the one beside it (#945)
    return uid;
  }

  click(ev: PointerEvent): void {
    if (this.elsewhere) return void this.ed.toast(t('Trees and garden things are placed at Whole plot.'));
    const p = this.point(ev);
    if (!p) return;
    let uid = '';
    if (!this.ed.edit(d => { uid = this.insert(d, p); })) return;
    rememberPlaced(this.item.type, gardenThing(this.item.type) ? undefined : this.extra, this.piece?.id);   // only a finished placement (#341)
    if (this.file) void keepModel(this.ed, this.file).catch((e) => this.ed.toast((e as Error).message));
    this.ed.select(this.ed.selectionFrom({ uid }));
    if (this.vp.site) offerBelongs(this.ed, uid);   // #857
    if (!this.repeat) this.finish();
  }
}
