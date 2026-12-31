// A kitchen from an online kitchen planner, put into the open house (#1028, after #1025): File > Open file (or a drop)
// with the planner's project file starts it while a house is open. The kitchen is shown where it fits best on the floor
// on screen (the most cabinet backs against walls, io/kitchen-planner.ts) without changing the house; the bar turns it by
// quarters, it can be dragged or moved with the arrow keys, and "Put it in" adds it as one step of undo. Escape ends
// without a change.
// the reader comes with import() when a planner file is opened (main.ts): only its types here, so the shell stays small
import type { Fit, PlannerKitchen, PlannerPart, PlannerUnit } from '../io/kitchen-planner.ts';
type Lib = typeof import('../io/kitchen-planner.ts');
import { applyCommands, type EditCommand } from './commands.ts';
import { markedElements } from '../core/certainty.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { optionBar } from './option-bar.ts';
import type { P } from './snap.ts';
import { Tool } from './tool-base.ts';

export interface KitchenHost {
  /** the import is over: back to the Select tool */
  done(): void;
  /** show the bar again */
  options(): void;
}
interface State { lib: Lib; kitchen: PlannerKitchen; file: string; session: number; floor: number; turn: Fit['turn']; shift: [number, number]; against: number; of: number; replace: boolean; byHand: boolean; kept: string[]; said: string }

const TURNS = [0, 90, 180, 270] as const;
/** The name of a material made of the planner's colours (#1029), in the house's words. */
export function materialName(part: PlannerPart): string {
  return { fronts: t('Kitchen fronts'), wall_fronts: t('Wall unit fronts'), worktop: t('Worktop'), plinth: t('Plinth') }[part];
}
/** What each piece is called in the house: the house's own words for it (UI language at the time of import). */
export function pieceName(u: PlannerUnit, fridges: number): string {
  if (u.linear === 'worktop') return t('Worktop');
  if (u.linear === 'plinth') return t('Plinth');
  if (u.linear === 'riser') return t('Riser over the tall cabinets');
  if (u.unit === 'tall_fridge') return fridges ? t('Tall cabinet for a freezer') : t('Tall cabinet for a fridge');
  if (u.sink) return t('Sink cabinet');
  if (u.hob && u.unit !== 'base_oven') return t('Drawers under the hob');
  if (u.unit === 'panel' && u.size[0] <= 0.03) return t('Cover panel');
  if (u.microwave) return t('Tall cabinet for an oven and a microwave');
  return ({
    base_drawers: t('Drawer cabinet'), base_door: t('Base cabinet'), base_dishwasher: t('Dishwasher'), base_oven: t('Base cabinet with oven and hob'), base_corner: t('Corner cabinet'),
    wall_door: t('Wall cabinet'), tall_oven: t('Tall cabinet for an oven'), tall_larder: t('Larder cabinet'), panel: t('Filler'), worktop: t('Worktop in the corner'),
  } as Record<string, string>)[u.unit] ?? t('Cabinet');
}

export class KitchenTool extends Tool {
  readonly name = 'kitchen';
  readonly hint = t('Drag the kitchen to move it, or use the arrow keys. Escape ends without changing the house.');
  private state: State | null = null;
  private grab: { from: P; shift: [number, number] } | null = null;

  constructor(ed: Editor, private host: KitchenHost) {
    super(ed);
    ed.on?.((what) => {
      const s = this.state;
      if (!s) return;
      if (ed.alternative || (what === 'doc' && ed.session !== s.session)) { this.state = null; ed.hold(null); queueMicrotask(() => host.done()); }
    });
  }

  get holdsPreview(): boolean { return true; }
  /** The bar's own two buttons put the kitchen in and leave it out (#1046). */
  get guidance() { return this.state ? { step: this.state.said, finish: true, cancel: true, does: t('Put it in') } : null; }
  get active(): boolean { return !!this.state; }

  /** Begin with a read kitchen on the floor `floor` (its index): placed where it fits best, or in the middle of the floor. */
  start(lib: Lib, kitchen: PlannerKitchen, file: string, floor: number): void {
    this.state = { lib, kitchen, file, session: this.ed.session, floor, turn: 0, shift: [0, 0], against: 0, of: 0, replace: true, byHand: false, kept: [], said: '' };
    if (!this.fit()) this.middle();
    this.show();
  }

  private rects() {
    const f = this.ed.shownHouse?.floors[this.state!.floor];
    return (f?.walls ?? []).map((w) => w.rect);
  }
  /** The best place for one turn, or for any; false when it fits nowhere against the walls. */
  private fit(turn?: Fit['turn']): boolean {
    const s = this.state!, f = s.lib.fitKitchen(s.kitchen, this.rects(), undefined, turn === undefined ? TURNS : [turn]);
    if (!f) return false;
    Object.assign(s, { turn: f.turn, shift: f.shift, against: f.against, of: f.of, byHand: false });
    return true;
  }
  /** No wall to stand against: the middle of the kitchen on the middle of the floor's walls. */
  private middle(): void {
    const s = this.state!, r = this.rects(), us = s.kitchen.units;
    const mid = (xs: number[]) => (Math.min(...xs) + Math.max(...xs)) / 2;
    const fx = r.length ? mid(r.flatMap((q) => [q[0], q[2]])) : 0, fy = r.length ? mid(r.flatMap((q) => [q[1], q[3]])) : 0;
    s.shift = [round(fx - mid(us.map((u) => u.at[0]))), round(fy - mid(us.map((u) => u.at[1])))];
    s.against = 0;
  }

  private ops(): EditCommand[] {
    const s = this.state!, floor = this.ed.shownHouse?.floors[s.floor];
    let fridges = 0;
    return s.lib.kitchenOps(s.kitchen, s, { floor: floor?.id ?? '', items: floor?.furniture ?? [], replace: s.replace, prefix: 'kitchen',
      held: heldItems(this.ed.raw), kept: (ids) => { s.kept = ids; },
      names: (u) => pieceName(u, u.unit === 'tall_fridge' ? fridges++ : 0), materials: Object.keys(this.ed.doc?.raw().materials ?? {}), materialName }) as unknown as EditCommand[];
  }
  private show(): void {
    const s = this.state;
    if (!s) return;
    const ops = this.ops();
    this.ed.hold({ key: `kitchen ${s.file} ${s.turn} ${s.shift} ${s.replace} ${this.ed.revision}`, apply: (d) => { applyCommands(d, ops, false, { maxOps: ops.length }); } });
    s.said = this.words();
    this.host.options();
  }

  options(el: HTMLElement): void {
    const s = this.state;
    if (!s) return;
    const bar = optionBar(el);
    bar.chips({ id: 'kitchen-turn', label: t('Turn'), value: String(s.turn), options: TURNS.map((n) => ({ value: String(n), label: `${n}°` })),
      onPick: (v) => { const turn = Number(v) as Fit['turn']; if (!this.fit(turn)) { s.turn = turn; this.middle(); } this.show(); } });
    bar.toggle({ id: 'kitchen-replace', label: t('Replace the kitchen units it covers'), checked: s.replace, onChange: (on) => { s.replace = on; this.show(); } });
  }
  /** What came from the file and how it stands, for the bar. */
  private words(): string {
    const s = this.state!, n = String(s.kitchen.units.length), file = s.file;
    return (s.byHand ? t('{n} pieces from {file}, placed by hand.', { n, file }) : s.against
      ? t('{n} pieces from {file}; {a} of {b} cabinets have their back against a wall.', { n, file, a: String(s.against), b: String(s.of) })
      : t('{n} pieces from {file}. No place on this floor has the cabinets against walls: move it by hand.', { n, file }))
      + (s.replace && s.kept.length ? ' ' + t('{n} confirmed kitchen units stay where they are.', { n: String(s.kept.length) }) : '') + this.inWalls();
  }
  /** A word when a piece stands in or beyond a wall where it is now. */
  private inWalls(): string {
    const s = this.state!, n = s.lib.piecesInWalls(s.kitchen, s, this.rects()).length;
    return n ? ' ' + t('{n} pieces stand in a wall here: move or turn it.', { n: String(n) }) : '';
  }

  private take(): void {
    const s = this.state;
    if (!s) return;
    const ops = this.ops(), left = s.kitchen.left;
    this.ed.hold(null);
    if (!this.ed.edit((d) => { applyCommands(d, ops, false, { maxOps: ops.length }); })) return this.show();
    this.state = null;
    this.ed.toast(left.length ? t('The kitchen is in. Left out: {what}. Undo takes it out.', { what: left.join('; ') }) : t('The kitchen is in. Undo takes it out.'));
    this.host.done();
  }
  /** Ends without changing the house. */
  end(): void {
    if (!this.state) return;
    this.state = null;
    this.ed.hold(null);
    this.host.done();
  }
  cancel(): void { this.end(); }
  deactivate(): void { super.deactivate(); if (this.state) { this.state = null; this.ed.hold(null); } }

  // ---- moving it by hand ----------------------------------------------------------------------------------------
  private inside(p: P): boolean {
    const s = this.state!, r = (s.turn * Math.PI) / 180, c = Math.round(Math.cos(r)), n = Math.round(Math.sin(r));
    const at = s.kitchen.units.map((u) => [u.at[0] * c - u.at[1] * n + s.shift[0], u.at[0] * n + u.at[1] * c + s.shift[1]]);
    const xs = at.map((a) => a[0]!), ys = at.map((a) => a[1]!), m = 0.4;
    return p[0] >= Math.min(...xs) - m && p[0] <= Math.max(...xs) + m && p[1] >= Math.min(...ys) - m && p[1] <= Math.max(...ys) + m;
  }
  down(ev: PointerEvent): boolean {
    const p = this.pointerPoint(ev);
    if (!this.state || !p || !this.inside(p)) return false;
    this.grab = { from: p, shift: [...this.state.shift] };
    return true;
  }
  drag(ev: PointerEvent): void {
    const p = this.pointerPoint(ev), g = this.grab, s = this.state;
    if (!p || !g || !s) return;
    s.shift = [round(g.shift[0] + p[0] - g.from[0]), round(g.shift[1] + p[1] - g.from[1])];
    s.against = 0;
    s.byHand = true;
    this.show();
  }
  up(): void { this.grab = null; }
  key(e: KeyboardEvent): boolean {
    const s = this.state;
    if (!s) return false;
    if (e.key === 'Escape') { this.end(); return true; }
    if (e.key === 'Enter') { this.take(); return true; }
    const step = e.shiftKey ? 0.1 : 0.01, d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] } as Record<string, [number, number]>)[e.key];
    if (!d) return false;
    s.shift = [round(s.shift[0] + d[0]), round(s.shift[1] + d[1])];
    s.against = 0;
    s.byHand = true;
    this.show();
    return true;
  }
}
/** The ids of the things the owner confirmed something of (#1028): Replace leaves them. */
function heldItems(raw: unknown): Set<string> {
  try { return new Set(markedElements(raw).filter((e) => e.kind === 'item' && e.confirmed.size).map((e) => e.id)); } catch { return new Set(); }
}
const round = (v: number) => Math.round(v * 1000) / 1000;
