import { displayUnits, showLength } from '../core/display-units.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import type { HouseDocument } from './document.ts';
import type { Editor } from './editor.ts';
import { Tool } from './tools.ts';
import { CATALOGUE, footprint, insertFurniture } from './catalogue.ts';
import { snapGrid, snapToWalls, r3, type P } from './snap.ts';
import { rememberPlaced } from './library.ts';
import { putInHouse } from './my-models.ts';
import type { ModelSpec } from '../core/model-spec.ts';
import { prismEdges, polyline, DRAW } from './overlay.ts';
import { t } from './i18n.ts';

export class PlaceTool extends Tool {
  readonly name = 'place';
  readonly hint = t('Click to place · R rotates · Alt disables snapping · Esc cancels');
  private item = CATALOGUE[0];
  private rotation = 0;
  private z = 0;
  private pointer: PointerEvent | null = null;
  private repeat = false;
  private extra: Record<string, unknown> | undefined;
  private piece: { id: string; spec: ModelSpec } | null = null;

  constructor(ed: Editor, private finish: () => void) { super(ed); }

  /** `piece`: one of the person's own (#418); its description goes into the house with the first one placed. */
  choose(type: string, extra?: Record<string, unknown>, piece: { id: string; spec: ModelSpec } | null = null): void {
    this.extra = extra;
    this.piece = piece;
    this.item = CATALOGUE.find(x => x.type === type) ?? CATALOGUE[0];
    if (piece) this.item = { ...this.item, name: piece.spec.name, size: piece.spec.size };
    this.pointer = null;
    this.rotation = this.z = 0;
    this.repeat = false;
  }

  deactivate(): void { this.pointer = null; super.deactivate(); }

  options(el: HTMLElement): void {
    el.innerHTML = `<strong></strong><button>${t('Rotate')}</button><label>${t('Base (m)')} <input type="number" step="0.01"></label><label><input type="checkbox"> ${t('Repeat')}</label><button>${t('Cancel')}</button>`;
    el.querySelector('strong')!.textContent = t(this.item.name);
    const [rotate, cancel] = el.querySelectorAll('button');
    rotate.onclick = () => this.rotate(90);
    cancel.onclick = () => this.finish();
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

  private point(ev: PointerEvent): P | null {
    const p = this.vp.site ? this.vp.sitePoint(ev, this.ed.house?.site) : this.vp.floorPoint(ev, this.fz + this.z);
    if (!p) return null;
    let at = snapGrid(p, ev.altKey ? 0 : this.ed.gridStep);
    const [w,d] = this.item.size;
    if (!this.vp.site && !ev.altKey) at = snapToWalls(at, [w,d], this.rotation, this.walls, this.tol(14));
    return [r3(at[0]),r3(at[1])];
  }

  hover(ev: PointerEvent): void {
    this.pointer = ev;
    const p = this.point(ev);
    if (!p) { this.ed.live([]); return this.ed.overlay.clearTool(); }
    this.ed.live({ key: `place ${this.vp.site ? 'site' : this.floorId} ${this.item.type} ${this.piece?.id ?? ''} ${p} ${this.rotation} ${this.z} ${JSON.stringify(this.extra ?? {})}`, apply: (d) => this.insert(d, p) });
    const site = this.vp.site ? this.ed.house?.site : undefined;
    const grid = this.vp.mode !== 'plan' && site?.terrain && solveTerrain(site);
    const z = (grid ? groundAt(grid, ...p) : this.fz) + this.z;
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
    return insertFurniture(d, this.vp.site ? 'site' : this.vp.floor, this.item.type, p, this.rotation, this.z, extra, this.piece?.spec.name);
  }

  click(ev: PointerEvent): void {
    const p = this.point(ev);
    if (!p) return;
    let uid = '';
    if (!this.ed.edit(d => { uid = this.insert(d, p); })) return;
    rememberPlaced(this.item.type, this.extra, this.piece?.id);   // only a finished placement (#341)
    this.ed.select(this.ed.selectionFrom({ uid }));
    if (!this.repeat) this.finish();
  }
}
