// "Suggest retaining walls" on the Site level (#383): the walls the core suggests beside steep ground, drawn on the
// plan and in 3D, with a list to keep or leave out each one and change its height, thickness and corners. Nothing in
// the house changes before the kept ones are added, in one undo step. The pattern is the traced-wall review's
// (trace-review.ts, #590). Not in the tool rail: the Ground section, the Fences tool and Ctrl/⌘+K open it.
import * as THREE from 'three';
import { displayUnits, showLength } from '../core/display-units.ts';
import type { P2 } from '../core/spec.ts';
import { checkSet, editSuggestion, suggestInSteps, THICKNESS, type WallSuggestion } from '../geom/retaining-suggest.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { applyCommands } from './commands.ts';
import { keepFocus, numberField } from './controls.ts';
import type { Editor } from './editor.ts';
import { ACCENT, marker, polyline, wallPoly } from './overlay.ts';
import { leastHeight, openEndText, pathRefusal, rejectedText, reviewCommands, reviewWalls, sizeText, sourceText, toWall, wallHeight, wallLine, wallThickness, whyText, withChoice, type Choice, type Reviewed, type Row } from './retain-logic.ts';
import { r3, snapGrid } from './snap.ts';
import { Tool } from './tool-base.ts';
import { docHouse } from './tool-roof.ts';
import { t, tn } from './i18n.ts';

const KEPT = '#0b9b6a', LEFT = '#c2410c', AT = '#1769e0';
/** With more walls than this only the one pointed at has its number on the plan. */
const NUMBERED = 40;
/** More walls than this are added a few at a time, so the page stays awake: each is checked against the whole house. */
const SLOW = 20, AT_ONCE = 2;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

const tools = new WeakMap<Editor, () => void>();
/** Whether there is ground to look at. */
export const hasTerrain = (ed: Editor): boolean => !!ed.raw?.site?.terrain;
/** Open the review (the Site level's). */
export const suggestRetaining = (ed: Editor): void => tools.get(ed)?.();

export class RetainingTool extends Tool {
  readonly name = 'retaining';
  readonly hint = t('Suggested retaining walls beside steep ground. Click one to keep it or leave it out.');
  private box: HTMLElement | null = null;
  private live = false;
  private found: Reviewed | null = null;
  private choices = new Map<string, Choice>();
  private source: unknown = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pointed: string | null = null;
  /** the wall whose fields and corners are open */
  private open: string | null = null;
  private note = '';
  private adding = false;
  /** walls that stopped the last Add, each with why: they stay kept until something is chosen anew */
  private held = new Map<string, string>();
  /** suggestions are being worked out: those in the list may be out of date */
  private looking = false;
  private grab: { id: string; corner: number; to: P2 } | null = null;
  private inputs = new Map<string, HTMLInputElement>();
  private summary = el('p', 'retain-summary');
  private said = el('p', 'retain-note');
  private addButton = el('button', 'on');

  constructor(ed: Editor, private setTool: (name: string) => void, private refresh: () => void) {
    super(ed);
    tools.set(ed, () => setTool(this.name));
    this.summary.setAttribute('role', 'status');
    this.said.setAttribute('role', 'status');
    this.addButton.type = 'button';
    this.addButton.dataset.retain = 'add';
    this.addButton.onclick = () => this.add();
    ed.on((what) => { if (what === 'doc' && this.live) this.look(); });
  }

  private get rows(): Row[] { return this.found?.rows ?? []; }
  private get count(): number { return this.rows.filter((r) => r.keep).length; }
  private row(id: string | null): Row | undefined { return this.rows.find((r) => r.id === id); }

  get guidance() {
    const step = !this.found ? t('Looking at the ground…') : !this.rows.length ? ''
      : this.open ? t('Drag a corner of the wall to move it.') : t('Click a wall to keep it or leave it out.|retaining');
    return { step, finish: this.count > 0, cancel: true };
  }

  // ---- the review's life ----

  /** The view changes between plan and 3D without asking for the options again: the review goes on. */
  activate(): void { super.activate(); this.live = true; if (this.box?.isConnected) this.look(); }

  deactivate(): void {
    this.live = false;
    this.grab = null;
    clearTimeout(this.timer);
    super.deactivate();
    this.clear();
  }

  options(into: HTMLElement): void {
    this.choices.clear();
    this.found = null;
    this.held.clear();
    this.open = this.pointed = null;
    this.note = '';
    this.source = this.ed.source;
    this.box = el('div', 'retain-review');
    into.append(this.box);
    this.build();
    this.look();
  }

  /** Suggest again, after this frame, so an edit shows first. What was chosen holds where the wall is still suggested. */
  private look(): void {
    clearTimeout(this.timer);
    this.looking = true;
    this.addButton.disabled = true;
    this.timer = setTimeout(() => {
      if (!this.live || !this.box?.isConnected) return;
      if (this.source !== this.ed.source) { this.source = this.ed.source; this.choices.clear(); this.found = null; }     // another house
      const house = docHouse(this.ed);
      if (!house || !hasTerrain(this.ed)) return this.show({ base: new Map(), rows: [] });
      // one solve of the ground at a time; a change of the house meanwhile starts again
      const steps = suggestInSteps(house), next = () => {
        if (!this.live || !this.box?.isConnected) return;
        const s = steps.next();
        if (s.done) this.show(reviewWalls(house, this.choices, s.value)); else this.timer = setTimeout(next);
      };
      next();
    }, 30);
  }

  private show(found: Reviewed): void {
    this.held.clear();
    const before = this.found;
    this.looking = false;
    this.found = found;
    this.note = '';
    if (before) {
      const gone = [...before.base.keys()].filter((id) => !this.found!.base.has(id)).length, fresh = [...this.found.base.keys()].filter((id) => !before.base.has(id)).length;
      this.note = [gone && tn(gone, 'The house changed: {n} suggestion no longer fits and is gone.', 'The house changed: {n} suggestions no longer fit and are gone.'),
        fresh && tn(fresh, '{n} suggestion is new.', '{n} suggestions are new.')].filter(Boolean).join(' ');
    }
    if (!this.row(this.open)) this.open = null;
    if (!this.row(this.pointed)) this.pointed = null;
    this.grab = null;
    this.build();
    if (!before) this.bringIntoView(this.rows);
  }

  private add(): void {
    const commands = reviewCommands(this.rows), n = commands.length;
    if (!n || this.adding || this.looking) return;
    // these walls together are what stands in the ground, not all that were suggested (#638)
    const house = docHouse(this.ed);
    this.held = house && this.found ? checkSet(house, this.rows.filter((r) => r.keep).map((r) => r.s), [...this.found.base.values()]) : new Map();
    if (this.held.size) {
      const names = this.rows.flatMap((r, i) => (this.held.has(r.id) ? [`${i + 1}. ${sourceText(r.s)}`] : [])).join(', ');
      this.note = t('Nothing was added. Leave out or change: {walls}. Or change what you left out or moved beside it.', { walls: names });
      this.build();
      this.box?.querySelector('.retain-list .held')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (n <= SLOW) return this.finish(n, (d) => { applyCommands(d, commands); });
    // many: made and checked on a copy, a few at a time, then put in the house as one change. A change of the house
    // meanwhile, or leaving the review, drops the copy
    const start = this.ed.doc!.toString(), copy = this.ed.doc!.clone(), box = this.box;
    let done = 0;
    this.adding = true;
    this.sync();
    const next = () => {
      if (!this.live || !box?.isConnected || this.ed.doc?.toString() !== start) { this.adding = false; if (this.live && box?.isConnected) this.sync(); return; }
      try { applyCommands(copy, commands.slice(done, done + AT_ONCE)); }
      catch (e) { this.adding = false; return this.finish(n, () => { throw e; }); }
      done += AT_ONCE;
      if (done < n) { this.summary.textContent = t('Adding {done} of {n} walls…', { done, n }); setTimeout(next); return; }
      this.adding = false;
      const made = copy.raw();
      this.finish(n, (d) => {
        d.set(['site', 'features'], made.site.features);
        if (JSON.stringify(d.raw()) !== JSON.stringify(made)) throw new Error('the walls could not be added');
      });
    };
    setTimeout(next);
  }

  /** One undo step; a refusal is the editor's toast and changes nothing. */
  private finish(n: number, change: Parameters<Editor['edit']>[0]): void {
    this.live = false;                    // the change made here is not one to follow
    if (!this.ed.edit(change)) { this.live = true; return this.sync(); }
    this.setTool('select');
    this.ed.toast(tn(n, '{n} retaining wall added. Check the ground beside it: undo takes the wall away again.', '{n} retaining walls added. Check the ground beside them: undo takes them all away again.'));
  }

  /** The set has changed: what stopped the last Add no longer stands. */
  private release(): boolean {
    if (!this.held.size) return false;
    this.held.clear();
    this.note = '';
    return true;
  }

  /** What the person says about a wall; the wall is worked out again. */
  private choose(id: string, c: Choice, rebuild = true): void {
    this.choices.set(id, { ...this.choices.get(id), ...c });
    if (this.release()) rebuild = true;
    const house = docHouse(this.ed), base = this.found?.base.get(id), i = this.rows.findIndex((r) => r.id === id);
    if (house && base && i >= 0) this.rows[i] = withChoice(house, base, this.choices.get(id)!);
    if (rebuild) this.build(); else this.sync();
  }

  // ---- the list ----

  private button(label: string, id: string, run: () => void): HTMLButtonElement {
    const b = el('button', '', label);
    b.type = 'button';
    b.dataset.retain = id;
    b.onclick = run;
    return b;
  }

  private build(): void {
    const box = this.box;
    if (!box) return;
    const refocus = keepFocus(box), list = box.querySelector('.retain-list'), top = list?.scrollTop ?? 0;
    this.inputs.clear();
    if (!this.rows.length) {
      this.summary.textContent = !this.found ? t('Looking at the ground…') : !hasTerrain(this.ed) ? t('The plot is flat. Give the ground its heights with the Terrain tool first.')
        : t('No retaining walls to suggest: no steep ground beside a flat pad, a path with set heights, a deck, a terrace or a ramp.');
      this.said.textContent = this.note;
      box.replaceChildren(this.summary, this.said);
      this.sync();
      return;
    }
    const ul = el('ul', 'retain-list');
    ul.setAttribute('aria-label', t('Suggested retaining walls'));
    ul.append(...this.rows.map((r, i) => this.item(r, i)));
    const all = (keep: boolean) => { for (const r of this.rows) this.choices.set(r.id, { ...this.choices.get(r.id), keep }); for (const r of this.rows) r.keep = keep && !r.s.rejected.length; if (this.release()) this.build(); else this.sync(); };
    const actions = el('div', 'retain-actions');
    actions.append(this.addButton, this.button(t('Keep all'), 'all', () => all(true)), this.button(t('Leave all out'), 'none', () => all(false)));
    box.replaceChildren(this.summary, actions, this.said, ul,
      el('p', 'retain-facts', t('A sketch from the shape of the ground, not an engineer\'s design: high walls need a professional\'s calculation. Walls left out are not remembered.')));
    ul.scrollTop = top;
    refocus();
    this.sync();
  }

  private item(r: Row, i: number): HTMLLIElement {
    const li = el('li'), label = el('label'), check = el('input'), words = el('span', 'retain-words'), open = this.open === r.id, choice = this.choices.get(r.id) ?? {};
    li.dataset.id = r.id;
    check.type = 'checkbox';
    check.id = `retain-keep-${r.id}`;
    check.disabled = !!r.s.rejected.length;
    check.onchange = () => this.choose(r.id, { keep: check.checked }, false);
    li.onpointerenter = check.onfocus = () => this.point(r.id);
    li.onpointerleave = check.onblur = () => this.point(null);
    words.append(el('b', '', `${i + 1}. ${sourceText(r.s)}`), ` ${sizeText(r.s)}`);
    label.append(check, words);
    const change = this.button(t('Change'), 'change', () => { this.open = open ? null : r.id; this.note = ''; this.build(); if (!open) { this.box?.querySelector('.retain-fields')?.scrollIntoView({ block: 'nearest' }); this.bringIntoView([r]); } });
    change.id = `retain-change-${r.id}`;
    change.setAttribute('aria-expanded', String(open));
    change.setAttribute('aria-label', t('Change wall {n}', { n: i + 1 }));
    const held = this.held.get(r.id);
    if (held) li.className = 'held';
    const why = [held ? rejectedText(held) : '', r.s.rejected.length ? t('It cannot be added:') + ' ' + r.s.rejected.map(rejectedText).join(' ') : '', whyText(r.s, !!choice.path && !r.lost.includes('path')), openEndText(r.s),
      r.lost.includes('path') ? t('The corners you moved no longer fit the ground: it is back where it was suggested.') : '', r.lost.includes('height') ? t('The height you gave no longer holds the ground: it is as suggested.') : ''];
    const small = el('small', r.s.rejected.length || held ? 'retain-why bad' : 'retain-why', why.filter(Boolean).join(' '));
    li.append(label, change, small);
    if (open) li.append(this.fields(r, choice));
    this.inputs.set(r.id, check);
    return li;
  }

  private fields(r: Row, choice: Choice): HTMLElement {
    const box = el('div', 'retain-fields'), shown = (m: number) => (displayUnits() === 'm' ? String(Math.round(m * 100) / 100) : String(m));
    const field = (label: string, key: 'height' | 'thickness', value: number, min: number, max?: number) => {
      const f = numberField({ unit: 'm', id: `retain-${key}`, label, value: shown(value), required: true, min, ...(max ? { max } : {}), size: 6, commit: (v) => this.choose(r.id, { [key]: v! }) });
      const l = el('label', '', label + ' ');
      l.append(...f.nodes);
      return l;
    };
    box.append(field(t('Height'), 'height', wallHeight(r.s), leastHeight(r.s)), field(t('Thickness'), 'thickness', wallThickness(r.s), ...THICKNESS));
    if (choice.path || choice.height !== undefined || choice.thickness !== undefined) {
      box.append(this.button(t('As suggested'), 'reset', () => this.choose(r.id, { path: undefined, height: undefined, thickness: undefined })));
    }
    return box;
  }

  private sync(): void {
    for (const r of this.rows) { const c = this.inputs.get(r.id); if (c) c.checked = r.keep; }
    if (this.rows.length) {
      this.summary.textContent = this.adding ? t('Adding {done} of {n} walls…', { done: 0, n: this.count }) : t('{kept} of {n} suggested retaining walls kept.', { kept: this.count, n: this.rows.length });
      this.said.textContent = this.note;
    }
    this.addButton.textContent = tn(this.count, 'Add {n} wall|retaining', 'Add {n} walls|retaining');
    this.addButton.disabled = !this.count || this.adding || this.looking;
    this.draw();
    this.refresh();
  }

  private point(id: string | null): void {
    if (id === this.pointed) return;
    this.pointed = id;
    this.draw();
  }

  // ---- on the plan and in 3D ----

  private get grade(): number { return this.ed.house?.site.grade ?? 0; }
  private ground(ev: PointerEvent): P2 | null { return this.vp.sitePoint(ev, this.ed.house?.site); }

  private near(ev: PointerEvent): Row | null {
    const p = this.ground(ev);
    let best: Row | null = null, least = this.tol(ev.pointerType === 'touch' ? 22 : 10);
    if (p) for (const r of this.rows) { const d = toWall(r.s, p) - wallThickness(r.s) / 2; if (d <= least) { least = d; best = r; } }
    return best;
  }

  hover(ev: PointerEvent): void { this.ov.track(ev); this.point(this.near(ev)?.id ?? null); }

  /** A click on a wall keeps it or leaves it out. */
  click(ev: PointerEvent): void {
    const r = this.near(ev);
    if (!r) return;
    this.ov.track(ev);
    this.pointed = r.id;
    if (r.s.rejected.length) { this.ov.note(r.s.rejected.map(rejectedText).join(' '), 'warning', 5000); this.draw(); }
    else this.choose(r.id, { keep: !r.keep }, false);
    this.inputs.get(r.id)?.closest('li')?.scrollIntoView({ block: 'nearest' });
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.count) { this.add(); return true; }
    if (e.key === 'Escape') { this.setTool('select'); return true; }
    return false;
  }

  /** A press on a corner of the open wall takes it. */
  down(ev: PointerEvent): boolean {
    const r = this.row(this.open), rect = this.vp.el.getBoundingClientRect();
    if (!r) return false;
    let corner = -1, least = ev.pointerType === 'touch' ? 24 : 12;
    r.s.path.forEach((p, i) => {
      const s = this.vp.toScreen(this.on(p, r.s, i)), d = Math.hypot(s[0] + rect.left - ev.clientX, s[1] + rect.top - ev.clientY);
      if (d <= least) { least = d; corner = i; }
    });
    if (corner < 0) return false;
    this.grab = { id: r.id, corner, to: r.s.path[corner]! };
    return true;
  }

  private moved(): P2[] | null {
    const g = this.grab, r = g && this.row(g.id);
    return g && r ? r.s.path.map((p, i): P2 => (i === g.corner ? g.to : p)) : null;
  }

  drag(ev: PointerEvent): void {
    const p = this.ground(ev);
    if (!this.grab || !p) return;
    this.ov.track(ev);
    this.grab.to = this.unsnapped(ev) ? [r3(p[0]), r3(p[1])] : snapGrid([p[0], p[1]], this.ed.gridStep);
    this.draw();
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const path = this.moved(), id = this.grab?.id, base = id && this.found?.base.get(id), house = docHouse(this.ed);
    this.grab = null;
    if (!moved || !path || !base || !house) return this.draw();
    try { editSuggestion(house, base, { path }); } catch (e) { this.ov.note(pathRefusal((e as Error).message), 'error', 6000); return this.draw(); }
    this.choose(id, { path });
  }

  cancel(): void { this.grab = null; if (this.live) this.draw(); }

  /** A corner in the view: on the site's plane in the plan, on the wall's top in 3D. */
  private on(p: P2, s: WallSuggestion, corner: number): [number, number, number] {
    if (this.vp.mode === 'plan') return [p[0], p[1], this.fz + 0.05];
    const at = wallLine(s).find((q) => q.p[0] === s.path[corner]![0] && q.p[1] === s.path[corner]![1]);
    return [p[0], p[1], this.grade + (at?.high ?? 0)];
  }

  /** The review lies over the foot of the view: move the view, not its zoom, so these walls are beside it, if they fit. */
  private bringIntoView(rows: Row[]): void {
    const view = this.vp.el.getBoundingClientRect(), bar = document.getElementById('context-bar')?.getBoundingClientRect(), pts = rows.flatMap((r) => r.s.path.map((p, i) => this.vp.toScreen(this.on(p, r.s, i))));
    if (!pts.length || !bar?.height) return;
    const shift = (at: number[], from: number, to: number) => {
      const low = Math.min(...at), high = Math.max(...at);
      return high - low > to - from ? 0 : low < from ? from - low : high > to ? to - high : 0;
    };
    const right = shift(pts.map((p) => p[0]), 24, view.width - 24), down = shift(pts.map((p) => p[1]), 84, bar.top - view.top - 24), m = this.vp.metresPerPixel();
    if (right || down) this.vp.panBy(-right * m, down * m);
  }

  private clear(): void {
    this.ed.overlay.set('tool-retaining', null);
    this.ed.overlay.clearLabels('tool-retaining:');
  }

  /** A kept wall is filled; one left out is an empty outline, crossed through on the plan. */
  private draw(): void {
    this.clear();
    if (!this.live || !this.rows.length) return;
    const g = new THREE.Group(), plan = this.vp.mode === 'plan', z = this.fz + 0.05;
    const quads = (at: [number, number, number][], color: string) => {
      const fill = new THREE.BufferGeometry();
      fill.setAttribute('position', new THREE.Float32BufferAttribute(at.flat(), 3));
      g.add(new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthTest: false, side: THREE.DoubleSide })));
    };
    for (const [n, r] of this.rows.entries()) {
      const s = r.s, at = r.id === this.pointed || r.id === this.open, color = at ? AT : r.keep ? KEPT : LEFT, line = wallLine(s), fill: [number, number, number][] = [];
      if (plan) {
        const ring = s.closed ? [...s.path, s.path[0]!] : s.path;
        for (let i = 1; i < ring.length; i++) {
          const q = wallPoly(ring[i - 1]!, ring[i]!, wallThickness(s)).map(([x, y]): [number, number, number] => [x, y, z]);
          if (r.keep) fill.push(q[0]!, q[1]!, q[2]!, q[0]!, q[2]!, q[3]!);
          else g.add(polyline([q[0]!, q[2]!], color), polyline([q[1]!, q[3]!], color));
          g.add(polyline(q, color, true));
        }
      } else {
        const low = line.map((q): [number, number, number] => [...q.p, this.grade + q.low]), high = line.map((q): [number, number, number] => [...q.p, this.grade + q.high]);
        if (r.keep) for (let i = 1; i < line.length; i++) fill.push(low[i - 1]!, low[i]!, high[i]!, low[i - 1]!, high[i]!, high[i - 1]!);
        g.add(polyline([...low, ...high.reverse()], color, true));
      }
      if (fill.length) quads(fill, color);
      if (r.id === this.open) for (const [i, p] of s.path.entries()) g.add(marker(this.on(p, s, i), ACCENT, plan ? 6 * this.vp.metresPerPixel() : Math.max(0.08, this.tol(6))));
      if (at || this.rows.length <= NUMBERED) {
        const a = line[Math.floor((line.length - 1) / 2)]!, b = line[Math.floor((line.length - 1) / 2) + 1]!, mid: P2 = [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2];
        this.ed.overlay.label(`tool-retaining:${r.id}`, at ? `${n + 1}. ${showLength(s.length)} × ${showLength(wallHeight(s))}` : String(n + 1), [...mid, plan ? z : this.grade + (a.high + b.high) / 2]);
      }
    }
    const path = this.moved(), r = this.row(this.grab?.id ?? null);
    if (path && r) {
      const grid = !plan && this.ed.house ? solveTerrain(this.ed.house.site) : null;
      const pts = path.map((p): [number, number, number] => [p[0], p[1], grid ? groundAt(grid, p[0], p[1]) + 0.05 : z]);
      g.add(polyline(pts, ACCENT, r.s.closed), marker(pts[this.grab!.corner]!, ACCENT, plan ? 7 * this.vp.metresPerPixel() : 0.12));
    }
    this.ed.overlay.set('tool-retaining', g);
  }
}
