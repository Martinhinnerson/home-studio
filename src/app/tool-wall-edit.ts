// Offset, extend and trim the selected wall (#433). Not a button of its own: it starts from the selected wall's
// actions (context bar and inspector) and goes back to Select when done. The commands are wall.offset,
// wall.extend and wall.trim (src/core/ops/wall-edit.ts). What is shown is a trial of the very command a click
// commits, run on a copy with the editor's own checks (rules, locks, confirmed measurements), so the preview
// is the result, and a refusal is said in plain words before anything is clicked.
import { askYes } from './ask-dialog.ts';
import { showLength } from '../core/display-units.ts';
import * as THREE from 'three';
import { applyCommands, type EditCommand } from './commands.ts';
import { HouseDocument } from './document.ts';
import type { Editor } from './editor.ts';
import { chainOf, trimConflicts, type Conflict } from '../core/ops/wall-edit.ts';
import { assertCertainty, takeGrantedUnlocks } from '../core/certainty.ts';
import type { RoomChange } from '../core/room-repair.ts';
import { constraintSnap, enforceConstraints, releaseGone } from '../core/constraints.ts';
import { lengthInput } from './length-input.ts';
import { floorWalls } from './edits.ts';
import { extendedWallPlan, planNeedsAsk, trimmedWallPlan } from './room-choices.ts';
import { roomsFollow } from './room-ask.ts';
import { ACCENT, polyline, prismEdges, wallPoly } from './overlay.ts';
import { optionBar, type LengthField } from './option-bar.ts';
import { wallShape, dist, project, r3, wallAt, type P, type WallLine } from './snap.ts';
import { Tool } from './tool-base.ts';
import { FloatInput } from './tool-input.ts';
import { roomShape, shapeRings } from './tool-logic.ts';
import { ERROR, OK, WARN } from './tool-overlay.ts';
import { t, tn } from './i18n.ts';

export type WallOp = 'offset' | 'extend' | 'trim';

const starters = new WeakMap<Editor, (op: WallOp) => void>();
/** Start one of the three on the selected wall. */
export function startWallEdit(ed: Editor, op: WallOp): void { starters.get(ed)?.(op); }

const names = (): [WallOp, string, string][] => [
  ['offset', t('Offset|wall'), t('A parallel wall, or move this one sideways')],
  ['extend', t('Extend|wall'), t('Run an end on to meet another wall')],
  ['trim', t('Trim|wall'), t('Cut a wall where another meets it and remove one part')],
];

/** The three actions as buttons, for the context bar and the inspector. */
export function wallActions(ed: Editor, cls: string): HTMLElement {
  const box = document.createElement('div');
  box.className = cls;
  for (const [op, label, title] of names()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.dataset.wallOp = op;
    b.onclick = () => startWallEdit(ed, op);
    box.append(b);
  }
  return box;
}

/** A command's refusal in the editor's words; one not known here is shown as it is. */
export function plainRefusal(message: string): string {
  if (/runs parallel/.test(message)) return t('Those walls run parallel: they never meet.');
  if (/past its ends|does not reach/.test(message)) return t('The two walls would miss each other: extend that wall first.');
  if (/already reaches/.test(message)) return t('This end already reaches that far. Use Trim to shorten the wall.');
  if (/not inside it/.test(message)) return t('There is nothing to cut off there.');
  if (/across the cut/.test(message)) return t('A door or window is in the way of the cut. Move it first, or cut elsewhere.');
  if (/shorter than 5 cm/.test(message)) return t('A wall would be shorter than 5 cm at that distance.');
  if (/would lie on/.test(message)) return t('There is already a wall there.');
  if (/at least 1 cm/.test(message)) return t('The distance must be at least 1 cm.');
  if (/strand|does not fit/.test(message)) return t('A door or window would no longer fit in its wall.');
  if (/is confirmed/.test(message)) return t('A measurement marked confirmed (✓) would change, so this is not done.');
  return message;
}

type Trial = { ok: true; raw: any; change: Record<string, any> } | { ok: false; message: string };

/** What a click would do: the command, or why there is none. */
interface Plan {
  cmd: EditCommand | null;
  trial: Trial | null;
  /** the measure beside the drawing */
  tag: string;
  tagAt: P;
  /** what goes with it: rooms, openings, joined walls */
  says: string[];
  /** openings a trim takes away, and what they are bound to */
  lost: Conflict[];
  bound: string;
  refusal: string | null;
  /** what the trim takes away, or where a refused offset would go */
  ghost: [P, P][];
  /** what an extend or trim does to the rooms */
  rooms?: RoomChange | null;
}

/** A wall part as a see-through area: it reads over the selection's outline, which hides a line drawn along it. */
function area(poly: P[], z: number, color: string): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)))),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  mesh.position.z = z;
  return mesh;
}

/** Both ends of \`b\` lie on the line of \`a\`. */
const onOneLine = (a: WallLine, b: WallLine): boolean => [b.from, b.to].every((p) => Math.abs(project(p, a).d) < 0.002);
/** What a longer wall has beyond the wall it was, on the same line. */
function added(a: WallLine, b: WallLine): [P, P][] {
  return ([[a.from, b.from], [a.to, b.to]] as [P, P][]).filter(([old, now]) => dist(old, now) > 0.001 && (project(now, a).t < -0.001 || project(now, a).t > dist(a.from, a.to) + 0.001));
}

const openingList = (list: Conflict[]): string => ([['door', (n: number) => tn(n, '{n} door', '{n} doors')], ['window', (n: number) => tn(n, '{n} window', '{n} windows')], ['open', (n: number) => tn(n, '{n} opening', '{n} openings')]] as const)
  .flatMap(([kind, say]) => { const n = list.filter((c) => c.kind === kind).length; return n ? [say(n)] : []; }).join(', ');

export class WallEditTool extends Tool {
  readonly name = 'wall-edit';
  get hint(): string {
    return this.op === 'offset' ? t('Point or type a distance.')
      : this.op === 'extend' ? t('Point at a wall or a wall end.')
        : t('Point at the part to cut away.');
  }
  get guidance() {
    return { step: this.hint, finish: !!this.plan?.cmd && !this.plan.refusal, cancel: true };
  }
  private op: WallOp = 'offset';
  private src = '';
  private chain = false;
  private copy = true;
  /** a typed offset distance; null: as far as the pointer */
  private distance: number | null = null;
  private side: 'left' | 'right' = 'left';
  private at: P | null = null;
  private alt = false;
  private plan: Plan | null = null;
  private dragging = false;
  private active = false;
  private bar: HTMLElement | null = null;
  private field: LengthField | null = null;
  private input: FloatInput | null = null;
  private lastEv: { clientX: number; clientY: number } | null = null;
  private cache: { text: string; key: string; trial: Trial } | null = null;

  constructor(ed: Editor, private setTool: (name: string) => void) {
    super(ed);
    starters.set(ed, (op) => this.start(op));
    ed.on((what) => {
      if (!this.active || (what !== 'selection' && what !== 'doc')) return;
      // another thing selected, or the wall gone: the action is over
      if (!this.target()) return void queueMicrotask(() => { if (this.active && !this.target()) this.setTool('select'); });
      if (what === 'doc') this.refresh();
    });
  }

  private start(op: WallOp): void {
    const s = this.ed.selection;
    if (this.ed.selected.length !== 1 || s?.kind !== 'wall' || !s.src) return;
    this.op = op;
    this.src = s.src;
    this.chain = false;
    this.copy = true;
    this.distance = null;
    this.side = 'left';
    this.at = null;
    this.plan = null;
    if (this.active) { this.clear(); this.build(); this.refresh(); }
    this.setTool(this.name);
  }

  /** The wall acted on, while it is still the selection. */
  private target(): WallLine | null {
    if (this.ed.selected.length !== 1 || this.ed.selection?.src !== this.src) return null;
    return floorWalls(this.ed.raw, this.vp.floor).find((w) => w.src === this.src) ?? null;
  }

  activate(): void {
    super.activate();
    this.active = true;
    if (!this.target()) return void queueMicrotask(() => this.setTool('select'));
    this.refresh();
  }

  deactivate(): void {
    this.active = false;
    this.dragging = false;
    this.plan = null;
    this.bar = null;
    this.input?.close();
    super.deactivate();
  }

  options(el: HTMLElement): void { this.bar = el; this.build(); }

  private build(): void {
    const el = this.bar, w = this.target();
    if (!el || !w) return;
    const bar = optionBar(el);
    bar.chips({ id: 'wall-op', label: t('Wall action'), value: this.op, options: names().map(([value, label, title]) => ({ value, label, title })),
      onPick: (v) => { this.op = v as WallOp; this.distance = null; this.plan = null; this.clear(); this.build(); this.refresh(); this.ed.emit('status'); } });
    this.field = null;
    if (this.op !== 'offset') return;
    const n = chainOf(this.ed.raw, this.vp.floor, w.index).walls.length;
    if (n > 1) bar.chips({ id: 'wall-op-chain', label: t('Which walls'), value: this.chain ? 'chain' : 'one',
      options: [{ value: 'one', label: t('This wall') }, { value: 'chain', label: t('Joined walls ({n})', { n }) }],
      onPick: (v) => { this.chain = v === 'chain'; this.refresh(); } });
    bar.chips({ id: 'wall-op-copy', label: t('Copy or move'), value: this.copy ? 'copy' : 'move',
      options: [{ value: 'copy', label: t('Copy') }, { value: 'move', label: t('Move') }],
      onPick: (v) => { this.copy = v === 'copy'; this.refresh(); } });
    this.field = bar.number({ id: 'wall-op-distance', label: t('distance'), unit: 'm', step: 0.05, min: 0.01, value: this.distance === null ? '' : String(this.distance),
      onInput: (v) => { this.distance = +v > 0 ? +v : null; this.refresh(); } });
    this.field.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.apply(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.setTool('select'); }
    });
  }

  // ---- what a click would do ----------------------------------------------------------------------

  /** The command on a copy of the house, with the checks an edit of the editor makes. */
  private trial(cmd: EditCommand): Trial {
    const text = this.ed.doc!.toString(), key = JSON.stringify(cmd) + this.ed.states.locked;
    if (this.cache?.text === text && this.cache.key === key) return this.cache.trial;
    let trial: Trial;
    try {
      const doc = this.ed.doc!.clone(), rules = constraintSnap(doc);
      const change = applyCommands(doc, [cmd])[0] as Record<string, any>;
      if (rules) { releaseGone(doc, rules); enforceConstraints(doc, rules); }
      this.ed.states.guard(doc.raw());
      assertCertainty(this.ed.raw, doc.raw(), takeGrantedUnlocks(doc));
      trial = { ok: true, raw: doc.raw(), change };
    } catch (e) { trial = { ok: false, message: (e as Error).message }; }
    this.cache = { text, key, trial };
    return trial;
  }

  private planFor(w: WallLine, p: P | null): Plan | null {
    return this.op === 'offset' ? this.planOffset(w, p) : p && (this.op === 'extend' ? this.planExtend(w, p) : this.planTrim(w, p));
  }

  private blank(tagAt: P, refusal: string | null = null): Plan {
    return { cmd: null, trial: null, tag: '', tagAt, says: [], lost: [], bound: '', refusal, ghost: [] };
  }

  private planOffset(w: WallLine, p: P | null): Plan | null {
    const c = chainOf(this.ed.raw, this.vp.floor, w.index), own = c.walls.find((x) => x.wi === w.index)!;
    const segments: [P, P][] = this.chain ? c.walls.map((_, i) => [c.pts[i]!, c.pts[(i + 1) % c.pts.length]!]) : [own.rev ? [w.to, w.from] : [w.from, w.to]];
    let away = 0;
    if (p) {
      // the nearest of the walls, and which side of the run the pointer is on
      let best = Infinity, run = 0;
      for (const [a, b] of segments) {
        const L = dist(a, b) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], along = (p[0] - a[0]) * u[0]! + (p[1] - a[1]) * u[1]!;
        const across = u[0]! * (p[1] - a[1]) - u[1]! * (p[0] - a[0]), d = Math.hypot(Math.max(0, -along, along - L), across);
        if (d < best) { best = d; run = across; }
      }
      if (Math.abs(run) > 1e-6) this.side = (own.rev ? -run : run) > 0 ? 'left' : 'right';
      const g = this.alt ? 0 : this.ed.gridStep;
      away = r3(g ? Math.round(Math.abs(run) / g) * g : Math.abs(run));
    }
    const d = this.distance ?? away;
    const L = dist(w.from, w.to) || 1, k = (this.side === 'left' ? d : -d) / L;
    const by: P = [-(w.to[1] - w.from[1]) * k, (w.to[0] - w.from[0]) * k];
    const tagAt: P = [(w.from[0] + w.to[0]) / 2 + by[0], (w.from[1] + w.to[1]) / 2 + by[1]];
    if (d < 0.01) return this.blank(tagAt);
    const cmd: EditCommand = { op: 'wall.offset', wall: w.src, distance: d, side: this.side, ...(this.chain ? { chain: true } : {}), ...(this.copy ? {} : { copy: false }) };
    const plan = { ...this.blank(tagAt), cmd, trial: this.trial(cmd) };
    plan.tag = `${showLength(d)}`;
    if (!plan.trial.ok) return { ...plan, refusal: plainRefusal(plan.trial.message), ghost: [[[w.from[0] + by[0], w.from[1] + by[1]], [w.to[0] + by[0], w.to[1] + by[1]]]] };
    const raw = this.ed.raw.floors[this.vp.floor], walls = this.chain ? c.walls.map((x) => x.wi) : [w.index];
    if (this.copy) {
      if (walls.some((i) => raw.walls[i]?.openings?.length)) plan.says.push(t('Doors and windows are not copied.'));
    } else {
      const moved: string[] = plan.trial.change.moved ?? [];
      const carried = walls.reduce((n, i) => n + (raw.walls[i]?.openings?.length ?? 0), 0);
      const others = Math.max(0, moved.length - walls.length);
      if (others) plan.says.push(tn(others, '{n} joined wall follows', '{n} joined walls follow'));
      if (carried) plan.says.push(tn(carried, '{n} opening goes along', '{n} openings go along'));
    }
    return plan;
  }

  private planExtend(w: WallLine, p: P): Plan | null {
    const walls = this.walls, L = dist(w.from, w.to);
    if (L < 1e-6) return null;
    if (w.arc) return this.blank(p, t('A curved wall cannot be extended. Drag its end instead.'));
    const u: P = [(w.to[0] - w.from[0]) / L, (w.to[1] - w.from[1]) / L];
    const along = (q: P) => (q[0] - w.from[0]) * u[0] + (q[1] - w.from[1]) * u[1];
    /** Where the wall's line meets another's, as metres from its from; null when parallel or past that wall's ends. */
    const meets = (o: WallLine): { s: number; within: boolean } | null => {
      const v: P = [o.to[0] - o.from[0], o.to[1] - o.from[1]], len = Math.hypot(v[0], v[1]), den = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(den) / (len || 1) < 1e-3) return null;
      const k = ((o.from[0] - w.from[0]) * u[1] - (o.from[1] - w.from[1]) * u[0]) / den;
      return { s: ((o.from[0] - w.from[0]) * v[1] - (o.from[1] - w.from[1]) * v[0]) / den, within: k * len > -0.01 && k * len < len + 0.01 };
    };
    const tol = this.tolAt(p), hit = wallAt(p, walls.filter((o) => o.src !== w.src), tol);
    const own = wallAt(p, [w], tol);
    let end: 'from' | 'to', target: WallLine;
    // on the selected wall itself (its end half) the nearest wall ahead is taken; on another wall, that one
    if (hit && !(own && Math.abs(own.d) <= Math.abs(hit.d) && along(p) > 0.15 && along(p) < L - 0.15)) {
      target = hit.wall;
      const m = meets(target);
      end = (m ? m.s : along(p)) > L / 2 ? 'to' : 'from';
    } else if (own) {
      end = along(p) > L / 2 ? 'to' : 'from';
      const ahead = walls.flatMap((o) => {
        const m = o.src === w.src ? null : meets(o);
        const by = m && m.within ? (end === 'to' ? m.s - L : -m.s) : 0;
        return by > 0.001 ? [{ o, by }] : [];
      }).sort((a, b) => a.by - b.by)[0];
      if (!ahead) return this.blank(w[end], t('There is no wall ahead of this end to meet.'));
      target = ahead.o;
    } else return null;
    const cmd: EditCommand = { op: 'wall.extend', wall: w.src, end, to: target.src };
    const plan = { ...this.blank(w[end]), cmd, trial: this.trial(cmd) };
    if (!plan.trial.ok) return { ...plan, refusal: plainRefusal(plan.trial.message), ghost: [[target.from, target.to]] };
    const change = plan.trial.change;
    plan.tag = `+${showLength(Number(change.by))}`;
    plan.tagAt = change.at;
    const others = (change.moved?.length ?? 1) - 1;
    if (others > 0) plan.says.push(tn(others, '{n} joined wall follows', '{n} joined walls follow'));
    plan.rooms = extendedWallPlan(this.ed.doc!, this.floorId, end === 'to' ? w.from : w.to, change.at);
    return plan;
  }

  private planTrim(w: WallLine, p: P): Plan | null {
    if (w.arc) return this.blank(p, t('A curved wall cannot be trimmed. Drag its end instead.'));
    const pr = project(p, w), tol = this.tolAt(p), L = pr.len;
    if (L < 1e-6 || Math.abs(pr.d) > w.thickness / 2 + tol || pr.t < -tol || pr.t > L + tol) return null;
    const u: P = [(w.to[0] - w.from[0]) / L, (w.to[1] - w.from[1]) / L];
    // where other walls meet or cross this one, between its ends
    const cuts = this.walls.flatMap((o) => {
      if (o.src === w.src) return [];
      const v: P = [o.to[0] - o.from[0], o.to[1] - o.from[1]], len = Math.hypot(v[0], v[1]), den = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(den) / (len || 1) < 1e-3) return [];
      const k = ((o.from[0] - w.from[0]) * u[1] - (o.from[1] - w.from[1]) * u[0]) / den;
      const s = ((o.from[0] - w.from[0]) * v[1] - (o.from[1] - w.from[1]) * v[0]) / den;
      return k * len > -0.01 && k * len < len + 0.01 && s > 0.05 && s < L - 0.05 ? [{ s, o }] : [];
    }).sort((a, b) => a.s - b.s);
    if (!cuts.length) return this.blank(p, t('No other wall meets this one between its ends, so there is nothing to cut off.'));
    const first = cuts[0]!, last = cuts.at(-1)!;
    const before = pr.t < first.s, after = pr.t > last.s;
    if (!before && !after) return this.blank(p, t('Point at a piece at one of the wall’s ends. A middle piece cannot be trimmed away.'));
    const cut = before ? first : last, keep = before ? 'to' : 'from';
    const gone: [P, P] = before ? [w.from, [w.from[0] + u[0] * cut.s, w.from[1] + u[1] * cut.s]] : [[w.from[0] + u[0] * cut.s, w.from[1] + u[1] * cut.s], w.to];
    const cmd: EditCommand = { op: 'wall.trim', wall: w.src, at: cut.o.src, keep, drop_openings: true };
    let trial = this.trial(cmd), bound = '';
    if (!trial.ok) {
      bound = /would drop (.*); pass drop_refs/.exec(trial.message)?.[1] ?? '';
      if (bound) { cmd.drop_refs = true; trial = this.trial(cmd); }
    }
    const length = dist(...gone);
    const plan: Plan = { ...this.blank([(gone[0][0] + gone[1][0]) / 2, (gone[0][1] + gone[1][1]) / 2]), cmd, trial, bound, tag: `−${showLength(length)}`, ghost: [gone] };
    if (!trial.ok) return { ...plan, refusal: plainRefusal(trial.message) };
    plan.rooms = trimmedWallPlan(this.ed.doc!, this.floorId, w.index, gone);
    try { plan.lost = trimConflicts(this.ed.doc!, { fi: this.vp.floor, wi: w.index }, { fi: this.vp.floor, wi: cut.o.index }, keep); } catch { /* the trial speaks for itself */ }
    if (plan.lost.length) plan.says.push(t('Removed with that part: {list}', { list: openingList(plan.lost) }));
    if (bound) plan.says.push(t('Also removes the links to {bound}: you are asked first.', { bound }));
    const stay = trial.change.detached?.length ?? 0;
    if (stay) plan.says.push(tn(stay, '{n} wall joined to the removed part stays where it is', '{n} walls joined to the removed part stay where they are'));
    return plan;
  }

  /** The rooms are a question here: asked after the wall is changed (#451). */
  private asks(plan: Plan): boolean { return !!plan.rooms && planNeedsAsk(this.ed.doc!, plan.rooms); }

  /** What the rooms do, in words. */
  private roomSays(change: Record<string, any>): string[] {
    const rooms: any[] = this.ed.raw.floors[this.vp.floor].rooms ?? [];
    const name = (key: string) => String(rooms.find((r) => String(r?.key) === key)?.name ?? key);
    const out: string[] = [], r = change.rooms;
    if (Array.isArray(r)) out.push(tn(r.length, '{n} room follows', '{n} rooms follow'));
    for (const s of r?.split ?? []) out.push(t('{room} is split in two', { room: name(s.key) }));
    for (const m of r?.merged ?? []) out.push(t('{rooms} become one room: {into}', { rooms: [m.into, ...m.from].map(name).join(' + '), into: name(m.into) }));
    if (change.rooms_left?.length) out.push(t('Does not follow: {rooms}', { rooms: change.rooms_left.map(name).join(', ') }));
    return out;
  }

  // ---- drawing ------------------------------------------------------------------------------------

  private clear(): void {
    this.ov.clear('edit');
    this.ov.clearNote();
  }

  private refresh(): void {
    const w = this.active ? this.target() : null;
    if (!w) return;
    this.plan = this.planFor(w, this.at);
    this.show(w);
    this.ed.emit('status');      // the Finish button of the guide
  }

  private show(w: WallLine): void {
    this.ov.clear('edit');
    const plan = this.plan, z = this.fz;
    const outline = (from: P, to: P, thick: number, color: string, up = 0.05) => prismEdges(wallPoly(from, to, thick), z, z + up, color);
    if (this.op === 'offset' && this.chain) {
      const g = new THREE.Group(), all = this.allWalls;
      for (const x of chainOf(this.ed.raw, this.vp.floor, w.index).walls) { const o = all.find((o) => o.index === x.wi); if (o) g.add(outline(o.from, o.to, o.thickness + 0.04, OK)); }
      this.ov.set('edit-chain', g);
    }
    if (!plan) return this.ov.note(null);
    if (plan.ghost.length) {
      const g = new THREE.Group();
      for (const [a, b] of plan.ghost) g.add(area(wallPoly(a, b, w.thickness + 0.04), z + 0.09, ERROR), outline(a, b, w.thickness + 0.04, ERROR, 0.08));
      this.ov.set('edit-ghost', g);
    }
    const says = plan.trial?.ok ? [...plan.says, ...this.roomSays(plan.trial.change), ...(this.asks(plan) ? [t('You are asked what the rooms keep.')] : [])] : plan.says;
    if (plan.trial?.ok && !plan.refusal) this.showResult(plan.trial.raw);
    this.ov.tag('edit-tag', plan.tag || null, this.at3(plan.tagAt, 0.1), plan.refusal ? 'error' : 'dim');
    this.ov.note(plan.refusal ?? (says.join(' · ') || null), plan.refusal ? 'error' : plan.lost.length || plan.bound ? 'warning' : 'info');
  }

  /** The walls as they will be (new and changed), their openings and the rooms that change. */
  private showResult(raw: any): void {
    const fi = this.vp.floor, z = this.fz;
    const same = new Set(this.allWalls.map((w) => `${w.index}:${w.from}:${w.to}`));
    const walls = new THREE.Group(), openings = new THREE.Group(), rooms = new THREE.Group();
    for (const w of floorWalls(raw, fi)) {
      if (same.has(`${w.index}:${w.from}:${w.to}`)) continue;
      walls.add(prismEdges(wallShape(w, w.thickness + 0.02), z, z + 0.08, ACCENT));
      // a wall where there was none is filled too: a copy, or where it moves to
      if (!this.allWalls.some((o) => o.index === w.index && onOneLine(o, w))) walls.add(area(wallShape(w), z + 0.08, ACCENT));
      else for (const part of added(this.allWalls.find((o) => o.index === w.index)!, w)) walls.add(area(wallPoly(...part, w.thickness + 0.02), z + 0.08, ACCENT));
      for (const o of raw.floors[fi].walls[w.index]?.openings ?? []) {
        const width = +(o.width ?? (o.type === 'door' ? 0.9 : 1.2)), off = +(o.offset ?? 0);
        openings.add(prismEdges(wallShape(w, w.thickness + 0.06, off, off + width), z, z + 0.4, WARN));
      }
    }
    const old = new Map((this.ed.raw.floors[fi].rooms ?? []).map((r: any) => [String(r?.key), JSON.stringify([r?.rects, r?.points])]));
    for (const r of raw.floors[fi].rooms ?? []) {
      if (old.get(String(r?.key)) === JSON.stringify([r?.rects, r?.points])) continue;
      const shape = roomShape(r);
      for (const ring of shape ? shapeRings(shape) : []) rooms.add(polyline(ring.map((p) => this.at3(p, 0.03)), OK, true));
    }
    this.ov.set('edit-walls', walls);
    this.ov.set('edit-openings', openings);
    this.ov.set('edit-rooms', rooms);
  }

  // ---- pointer and keys ---------------------------------------------------------------------------

  private point(ev: PointerEvent | MouseEvent): void {
    this.lastEv = { clientX: ev.clientX, clientY: ev.clientY };
    this.alt = ev.altKey;
    this.at = this.pointerPoint(ev);
    this.ov.track(ev);
    this.refresh();
  }

  hover(ev: PointerEvent): void {
    this.point(ev);
    this.input?.isOpen && this.input.moveTo(ev);
  }

  /** An offset may be dragged out from the wall; elsewhere a drag moves the view. */
  down(ev: PointerEvent): boolean {
    const w = this.target(), p = this.pointerPoint(ev);
    if (this.op !== 'offset' || !w || !p) return false;
    const chain = this.chain ? new Set(chainOf(this.ed.raw, this.vp.floor, w.index).walls.map((x) => x.wi)) : new Set([w.index]);
    this.dragging = !!wallAt(p, this.allWalls.filter((o) => chain.has(o.index)), this.tolAt(p, ev.pointerType === 'touch' ? 24 : 12));
    return this.dragging;
  }
  drag(ev: PointerEvent): void { if (this.dragging) this.point(ev); }
  up(ev: PointerEvent, moved: boolean): void {
    this.dragging = false;
    if (!moved) return this.click(ev);
    this.point(ev);
    if (ev.pointerType !== 'touch') this.apply();
  }
  cancel(): void {                             // an offset dragged out and given up is not left to Finish (#866)
    if (!this.dragging) return;
    this.dragging = false;
    this.at = null;
    this.plan = null;
    this.clear();
  }

  click(ev: PointerEvent): void {
    // a finger has no hover: the first tap shows what would happen, the same again (or Finish) does it
    const shown = JSON.stringify(this.plan?.cmd ?? null);
    this.point(ev);
    if (ev.pointerType === 'touch' && JSON.stringify(this.plan?.cmd ?? null) !== shown) return;
    this.apply();
  }

  /** Commit what is shown, one undo step, and go back to Select. */
  private async apply(): Promise<void> {
    const plan = this.plan, w = this.target();
    if (!w || !plan) return;
    if (plan.refusal) return this.ov.note(plan.refusal, 'error', 6000);
    if (!plan.cmd || !plan.trial?.ok) return;
    if (plan.lost.length || plan.bound) {
      const what = [plan.lost.length ? openingList(plan.lost) : '', plan.bound ? t('the links to {bound}', { bound: plan.bound }) : ''].filter(Boolean).join(', ');
      if (!await askYes(t('Cut away this part and remove {what}?', { what }), t('OK'), true)) return;
    }
    const ask = this.asks(plan) ? plan.rooms! : null;
    const says = [...plan.says.filter((s) => s !== t('Doors and windows are not copied.')), ...(ask ? [] : this.roomSays(plan.trial.change))];
    const copies: string[] = plan.trial.change.new ?? [];
    const own = this.chain && copies.length ? chainOf(this.ed.raw, this.vp.floor, w.index).walls.findIndex((x) => x.wi === w.index) : 0;
    this.active = false;                  // the changes below are this action's own
    // when the rooms are a question the wall changes on its own, and the answers go into the same undo step
    const done = this.commit([ask ? { ...plan.cmd, rooms: false } as EditCommand : plan.cmd]);
    this.active = true;
    if (!done) return this.refresh();
    this.input?.close();
    // copies are appended to the floor's walls: select by the place (a change may name a wall by its id)
    const index = copies.length ? floorWalls(this.ed.raw, this.vp.floor).length - copies.length + Math.max(0, own) : w.index;
    const sel = this.ed.selectionFrom({ src: floorWalls(this.ed.raw, this.vp.floor)[index]?.src ?? this.src });
    this.setTool('select');
    if (sel) this.ed.select(sel);
    if (says.length) this.ed.toast(says.join(' · '));
    if (ask) roomsFollow(this.ed, ask);
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') { this.setTool('select'); return true; }
    if (e.key === 'Enter') { this.apply(); return true; }
    if (this.op === 'offset' && !e.ctrlKey && !e.metaKey && !e.altKey && /^[0-9.,]$/.test(e.key)) {
      this.input ??= new FloatInput(this.vp.el, t('distance, e.g. 1.2 or 80 cm'), {
        input: (text) => {
          const r = text.trim() ? lengthInput(text, { min: 0.01 }) : null;
          this.input?.error(r && !r.ok ? r.message : null);
          this.distance = r?.ok ? r.metres : null;
          if (this.field) this.field.set(this.distance === null ? '' : String(this.distance));
          this.refresh();
        },
        enter: (text) => { const r = lengthInput(text, { min: 0.01 }); if (r.ok) this.apply(); else this.input?.error(r.message); return false; },
        close: () => {},
      }, 'wall-offset');
      this.input.open(e.key, this.lastEv);
      return true;
    }
    return false;
  }
}
