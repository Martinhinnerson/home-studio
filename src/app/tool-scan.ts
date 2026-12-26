// The review of a room scan against the open house (#389): File > Open file (or a drop) with a scan starts it. The scan
// lies over the plan, laid on the house's own walls (core/scan-fit.ts) or put there by hand; the panel lists what it found,
// floor by floor, as new, different or the same. New things are ticked, changes to what the house has are not. "Add" is one
// step of undo through the edit commands (core/scan-review.ts); until then nothing in the house changes.
// Choices are kept while the page lives, so looking away with another tool and opening the scan again goes on where it was.
import * as THREE from 'three';
import { showArea, showLength } from '../core/display-units.ts';
import { FITS, fitScan, floorStack, nudgeScan, storeysOf, type ScanFit } from '../core/scan-fit.ts';
import { reviewScan, runStaged, stageScan, takenOf, type ScanNote, type ScanReview, type ScanThing, type Shown, type Staged } from '../core/scan-review.ts';
import { placeCapture } from '../io/capture-import.ts';
import { inPoly } from '../core/capture-rooms.ts';
import { DEFAULTS } from '../core/normalize.ts';
import type { Editor } from './editor.ts';
import { polyline, wallPoly } from './overlay.ts';
import { h } from './panel.ts';
import { QUANTITY } from './panel-history.ts';
import { counted, lost, refusedLine, say, thingName, type ScanFile } from './scan-open.ts';
import type { P } from './snap.ts';
import { outerNote } from './trace-review.ts';
import { onAxis, Tool } from './tool-base.ts';
import { t, tn } from './i18n.ts';

const KEPT = '#0b9b6a', LEFT = '#c2410c', AT = '#1769e0', SAME = '#7a8794';
export interface ScanHost {
  /** the review is over: the Select tool and the ordinary panel */
  done(): void;
  /** show this floor of the house */
  show(floor: string): void;
  /** draw the panel again: the review has begun */
  panel(): void;
  asHouse(scan: ScanFile): void;
}
interface State {
  scan: ScanFile; session: number; place: ScanFit; review: ScanReview;
  /** what the person ticked or unticked */
  chosen: Map<string, boolean>;
  /** was the scan laid on the house by itself */
  laid: 'fits' | 'beside' | 'hand';
}

export class ScanTool extends Tool {
  readonly name = 'scan';
  readonly hint = t('Drag the scan to move it, or use the arrow keys. Click a thing to keep it or leave it out. Escape ends without changing the house.');
  readonly panel = document.createElement('div');
  private state: State | null = null;
  private last: { key: string; session: number; place: ScanFit; chosen: Map<string, boolean>; laid: State['laid'] } | null = null;
  private pointed: string | null = null;
  /** a floor only the scan has, drawn over the one on screen */
  private upstairs: string | null = null;
  private grab: { from: P; by: P } | null = null;
  private boxes = new Map<string, HTMLInputElement>();
  private busy = false;
  private summary = h('p', { role: 'status', class: 'scan-summary' });
  private add = h('button', { type: 'button', class: 'primary', 'data-scan': 'add' }) as HTMLButtonElement;

  constructor(ed: Editor, private host: ScanHost) {
    super(ed);
    this.panel.className = 'scan-review';
    this.add.onclick = () => this.take();
    ed.on?.((what) => {
      if (!this.state || this.busy) return;
      if (ed.alternative) return void (this.end(), queueMicrotask(() => this.host.done()));      // only looked at; the choices are kept (#388)
      if (what === 'doc' && ed.session !== this.state.session) return void (this.drop(), queueMicrotask(() => this.host.done()));
      if (what === 'doc') this.follow();
    });
  }

  get guidance() { return this.state ? { step: t('Room scan: see the list, then add what is right.'), finish: false, cancel: true } : null; }
  get holdsPreview(): boolean { return true; }

  // ---- beginning and ending --------------------------------------------------------------------------------

  start(scan: ScanFile): void {
    const raw = this.ed.raw, key = JSON.stringify(scan.cap), before = this.last?.key === key && this.last.session === this.ed.session ? this.last : null;
    let place = before?.place, laid = before?.laid ?? 'fits';
    if (!place || !(raw.floors ?? []).some((f: any) => String(f.id) === place!.floor)) {
      const fit = fitScan(raw, scan.cap);
      if (fit && fit.share >= FITS) place = fit;
      else { place = this.beside(scan, fit?.rotate ?? 0); laid = 'beside'; }
    }
    this.pointed = this.upstairs = null;
    this.state = { scan, session: this.ed.session, place, laid, chosen: new Map(before?.chosen), review: { things: [], floors: [], warnings: [] } };
    this.follow();
    this.host.show(place.floor);
    this.host.panel();
  }
  /** The review ends; what was chosen is remembered. True when there was one. */
  end(): boolean {
    const was = !!this.state;
    if (this.state) this.last = { key: JSON.stringify(this.state.scan.cap), session: this.state.session, place: this.state.place, laid: this.state.laid, chosen: this.state.chosen };
    this.drop();
    return was;
  }
  private drop(): void {
    this.state = this.grab = null;
    this.clear();
    this.panel.replaceChildren();
  }
  private clear(): void { this.ed.overlay.set('tool-scan', null); this.ed.overlay.label('tool-scan', null); }
  activate(): void { super.activate(); this.upstairs = null; this.draw(); this.sync(); }
  deactivate(): void { this.clear(); super.deactivate(); }

  /** Nothing to lay it on: to the right of what is on the floor, a metre away; an empty floor has it at the origin. */
  private beside(scan: ScanFile, rotate: number): ScanFit {
    const floors: any[] = this.ed.raw.floors ?? [], shown = floors[this.ed.floorIndex], floor = String((shown?.kind === 'roof' ? floorStack(this.ed.raw)[0] : shown)?.id);
    const ends = placeCapture(scan.cap, rotate, 0, 0).walls.flatMap((w) => [w.from, w.to]), min = (k: 0 | 1, l: P[]) => Math.min(...l.map((p) => p[k]));
    const house = floors.flatMap((f) => (f.walls ?? []).flatMap((w: any): P[] => (Array.isArray(w) ? [[w[0], w[1]], [w[2], w[3]]] : w?.from && w?.to ? [w.from, w.to] : [])));
    const to: P = house.length ? [Math.max(...house.map((p) => p[0])) + 1, min(1, house)] : [0, 0];
    return { floor, rotate, dx: to[0] - min(0, ends), dy: to[1] - min(1, ends), share: 0 };
  }

  /** The house changed, or the scan was moved: compared again. */
  private follow(): void {
    const s = this.state;
    if (!s) return;
    if (!floorStack(this.ed.raw, s.place.floor).some((f) => String(f.id) === s.place.floor)) { this.drop(); queueMicrotask(() => this.host.done()); return; }
    s.review = reviewScan(this.ed.raw, s.scan.cap, s.place, s.place.floor, say);
    this.build();
    this.draw();
  }
  private move(place: ScanFit, laid: State['laid']): void {
    this.state!.place = place;
    this.state!.laid = laid;
    this.follow();
  }
  private keeps = (x: ScanThing): boolean => this.state!.chosen.get(x.key) ?? x.keep;
  private get taken(): ScanThing[] { return this.state ? takenOf(this.state.review.things, this.keeps) : []; }
  private toggle(x: ScanThing, on = !this.keeps(x)): void {
    if (x.state === 'same' || x.barred) return;
    this.state!.chosen.set(x.key, on);
    this.sync();
    this.draw();
  }

  // ---- the panel -------------------------------------------------------------------------------------------

  private button(label: string, id: string, run: () => void): HTMLButtonElement {
    const b = h('button', { type: 'button', 'data-scan': id }, label) as HTMLButtonElement;
    b.onclick = run;
    return b;
  }

  private build(): void {
    const s = this.state!, { things, floors, warnings } = s.review, had = this.panel.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.scan : undefined;
    const open = new Set([...this.panel.querySelectorAll<HTMLDetailsElement>('details[open]')].map((d) => d.dataset.floor));
    this.boxes.clear();
    const said = s.laid === 'beside' ? t('The scan does not look like a room this house has. Drag it to its place in the plan, or turn it.')
      : s.laid === 'hand' ? t('The scan lies where you put it.') : t('The scan was laid on the walls of the house. Check in the plan that it lies right.');
    const place = h('div', { class: 'scan-place' }, h('p', s.laid === 'beside' ? { class: 'scan-warn', role: 'alert' } : {}, said));
    const stack = floorStack(this.ed.raw, s.place.floor), all = (this.ed.raw.floors ?? []).filter((f: any) => f?.kind !== 'roof');
    if (all.length > 1) {
      const pick = h('select', { id: 'scan-floor', 'data-scan': 'floor' }) as HTMLSelectElement;
      for (const f of all) pick.add(new Option(String(f.name ?? f.id), String(f.id)));
      pick.value = s.place.floor;
      pick.onchange = () => { this.host.show(pick.value); this.move({ ...s.place, floor: pick.value }, s.laid); };
      place.append(h('label', { for: 'scan-floor' }, storeysOf(s.scan.cap).length > 1 ? t('Lowest scanned floor') : t('Scanned floor')), pick);
    }
    const turn = this.button(t('Turn 90°'), 'turn', () => this.turn()), fit = this.button(t('Lay on the walls'), 'fit', () => this.lay());
    fit.disabled = !stack.some((f) => f.walls?.length);
    place.append(h('div', { class: 'actions' }, turn, fit));

    const parts: HTMLElement[] = floors.map((f) => {
      const own = things.filter((x) => x.floor === f.id), group = (state: ScanThing['state']) => own.filter((x) => x.state === state);
      const head = h('h4', {}, f.name, f.isNew ? h('small', {}, ' ' + t('new floor')) : ''), section = h('section', { 'data-floor': f.id }, head);
      if (floors.length > 1) head.append(' ', this.button(t('Show'), `show:${f.id}`, () => this.show(f.id, f.isNew)));
      const list = (title: string, rows: ScanThing[], more: HTMLElement[] = []) => { if (rows.length) section.append(h('h5', {}, title), ...more, h('ul', {}, ...rows.map((x) => this.row(x)))); };
      const fresh = group('new'), all = (on: boolean) => () => { for (const x of fresh) if (!x.barred) s.chosen.set(x.key, on); this.sync(); this.draw(); };
      list(t('New'), fresh, fresh.length > 2 ? [h('div', { class: 'actions' }, this.button(t('Keep all'), `all:${f.id}`, all(true)), this.button(t('Leave all out'), `none:${f.id}`, all(false)))] : []);
      list(t('Differs from the house'), group('differs'), [h('p', { class: 'sub' }, t('Tick what the scan has right. The rest stays as it is.'))]);
      const same = group('same');
      if (same.length) {
        const fold = h('details', { 'data-floor': f.id }, h('summary', {}, tn(same.length, '{n} already the same', '{n} already the same')), h('p', { class: 'sub' }, t('To within {length}, as near as a scan comes.', { length: showLength(0.05) })), h('ul', {}, ...same.map((x) => this.row(x)))) as HTMLDetailsElement;
        fold.open = open.has(f.id);
        section.append(fold);
      }
      return section;
    });
    const { changed, out } = lost(warnings), outer = outerNote(s.review.outside), facts = [...changed, ...(outer ? [outer] : []), ...(out.length ? [`${t('Left out')}: ${out.join(', ')}.`] : [])];
    this.panel.replaceChildren(h('h3', {}, t('Room scan')), h('p', { class: 'sub scan-name' }, s.scan.name), this.summary, place, ...parts, ...facts.map((f) => h('p', { class: 'sub' }, f)),
      h('div', { class: 'actions scan-acts' }, this.add, this.button(t('Cancel'), 'cancel', () => this.host.done())),
      h('p', { class: 'sub' }, t('The scan stays on this computer. What is added is marked as guessed until you measure it.')),
      this.button(t('Open as a new house instead'), 'as-house', () => this.host.asHouse(s.scan)));
    this.sync();
    if (had) [...this.panel.querySelectorAll<HTMLElement>('[data-scan]')].find((e) => e.dataset.scan === had)?.focus({ preventScroll: true });
  }

  private row(x: ScanThing): HTMLLIElement {
    const li = h('li', {}) as HTMLLIElement, words = [thingName(x), this.sizes(x)].filter(Boolean).join(', '), notes = [...x.notes.map(noteWords), ...(x.confirmed.length ? [t('confirmed in the house')] : [])];
    const small = notes.length ? [h('small', {}, notes.join(' · '))] : [];
    if (x.state === 'same') li.append(h('span', { tabindex: '0' }, thingName(x)));
    else {
      const box = h('input', { type: 'checkbox', 'data-scan': x.key }) as HTMLInputElement;
      box.onchange = () => this.toggle(x, box.checked);
      this.boxes.set(x.key, box);
      li.append(h('label', {}, box, h('span', {}, words, ...small)));
    }
    li.onpointerenter = () => this.point(x);
    li.onpointerleave = () => this.point(null);
    li.addEventListener('focusin', () => this.point(x));
    li.addEventListener('focusout', () => this.point(null));
    return li;
  }
  private sizes(x: ScanThing): string {
    const len = (v: number, what: Shown['what']) => (what === 'area' ? showArea(v) : showLength(v));
    if (x.state === 'new') return x.s.kind === 'opening' && x.shows.length > 1 ? x.shows.filter((d) => d.what !== 'sill').map((d) => showLength(d.scan)).join(' × ') : x.shows[0] ? len(x.shows[0].scan, x.shows[0].what) : '';
    return x.shows.map((d) => (d.what === 'moved' ? t('{length} from where the house has it', { length: showLength(d.scan) })
      : t('{what}: {now} in the house, {scan} in the scan', { what: (QUANTITY[d.what] ?? d.what).toLowerCase(), now: len(d.now!, d.what), scan: len(d.scan, d.what) }))).join('; ');
  }

  /** The ticks, the sum and the Add button, as chosen now. */
  private sync(): void {
    const s = this.state;
    if (!s) return;
    const taken = new Set(this.taken), by = new Map(s.review.things.map((x) => [x.key, x])), n = (st: ScanThing['state']) => s.review.things.filter((x) => x.state === st).length;
    const stuck = (x: ScanThing): boolean => x.barred || x.needs.some((k) => { const y = by.get(k)!; return !this.keeps(y) || stuck(y); });
    for (const [key, box] of this.boxes) { const x = by.get(key)!; box.checked = taken.has(x); box.disabled = stuck(x); }
    const add = [...taken].filter((x) => x.state === 'new').length, change = taken.size - add;
    this.summary.textContent = [tn(n('new'), '{n} new', '{n} new|several'), tn(n('differs'), '{n} differs', '{n} differ'), tn(n('same'), '{n} the same', '{n} the same|several')].join(' · ');
    this.add.textContent = add && change ? t('Add {n} and change {m}', { n: add, m: change }) : change ? tn(change, 'Change {n} thing', 'Change {n} things') : tn(add, 'Add {n} thing', 'Add {n} things');
    this.add.disabled = !taken.size;
  }

  private show(floor: string, isNew: boolean): void {
    if (!isNew) this.host.show(floor);
    this.upstairs = isNew ? floor : null;
    this.draw();
  }

  // ---- where it lies ----------------------------------------------------------------------------------------

  private turn(): void {
    const s = this.state!, p = s.place, ends = placeCapture(s.scan.cap, p.rotate, p.dx, p.dy).walls.flatMap((w) => [w.from, w.to]);
    const mid = ([0, 1] as const).map((k) => (Math.min(...ends.map((e) => e[k])) + Math.max(...ends.map((e) => e[k]))) / 2) as P;
    // about its middle: (dx, dy) goes round the same point
    this.move({ ...p, rotate: ((p.rotate + 270) % 360) - 180, dx: mid[0] - (p.dy - mid[1]), dy: mid[1] + (p.dx - mid[0]) }, 'hand');
  }
  private lay(): void {
    const s = this.state!, fit = fitScan(this.ed.raw, s.scan.cap, s.place.floor);
    if (fit && fit.share >= FITS) this.move(fit, 'fits');
    else this.ov.note(t('No walls on this floor look like the scan.'), 'error', 5000);
  }
  private shift(by: P, snap: boolean): void {
    const s = this.state!, p = { ...s.place, dx: s.place.dx + by[0], dy: s.place.dy + by[1] };
    this.move(snap ? nudgeScan(this.ed.raw, s.scan.cap, p, p.floor) : p, 'hand');
  }

  down(ev: PointerEvent): boolean {
    const p = this.pointerPoint(ev);
    if (!p || !this.state || !this.hit(p, this.tolAt(p)) && !this.over(p)) return false;
    this.grab = { from: p, by: [0, 0] };
    return true;
  }
  drag(ev: PointerEvent): void {
    const p = this.pointerPoint(ev), g = this.grab;
    if (!p || !g) return;
    const to = ev.shiftKey ? onAxis(g.from, p) : p;
    g.by = [to[0] - g.from[0], to[1] - g.from[1]];
    this.draw();
  }
  up(ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    if (moved && g) this.shift(g.by, !this.unsnapped(ev));
    else this.click(ev);
  }
  cancel(): void { this.grab = null; this.draw(); }
  click(ev: PointerEvent): void {
    const p = this.pointerPoint(ev), x = p && this.state && this.hit(p, this.tolAt(p));
    if (!x) return;
    this.pointed = x.key;
    this.toggle(x);
    this.boxes.get(x.key)?.closest('li')?.scrollIntoView({ block: 'nearest' });
  }
  hover(ev: PointerEvent): void { const p = this.pointerPoint(ev); if (p) this.point(this.hit(p, this.tolAt(p))); }
  key(e: KeyboardEvent): boolean {
    if (!this.state) return false;
    if (e.key === 'Escape') { this.host.done(); return true; }
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P>)[e.key];
    if (!way) return false;
    const step = e.shiftKey ? 1 : 0.05;
    this.shift([way[0] * step, way[1] * step], false);
    return true;
  }

  // ---- in the plan ------------------------------------------------------------------------------------------

  private get visible(): ScanThing[] {
    const floor = this.upstairs ?? this.floorId;
    return this.state?.review.things.filter((x) => x.floor === floor && x.s.kind !== 'floor') ?? [];
  }
  private over(p: P): boolean { return this.visible.some((x) => x.s.kind === 'room' && inPoly(p, x.s.data.points)); }
  /** The thing under a floor point: an opening before its wall, a wall before a piece of furniture. */
  private hit(p: P, reach: number): ScanThing | null {
    const near = (x: ScanThing): number => {
      const o = outline(x, this.wallOf(x));
      return o ? (inPoly(p, o) ? 0 : Math.min(...o.map((a, i) => toSegment(p, a, o[(i + 1) % o.length]!)))) : Infinity;
    };
    for (const kind of ['opening', 'wall', 'object'] as const) {
      const list = this.visible.filter((x) => x.s.kind === kind && x.state !== 'same').map((x) => ({ x, d: near(x) })).sort((a, b) => a.d - b.d);
      if (list[0] && list[0].d <= (kind === 'object' ? 0 : reach)) return list[0].x;
    }
    return null;
  }
  private wallOf = (x: ScanThing): { from: P; to: P; thick: number } | null => {
    if (x.s.kind !== 'opening') return null;
    const w = this.state!.review.things.find((y) => y.s.kind === 'wall' && y.floor === x.floor && (y.s.data.id === x.s.data.wall || y.s.data.ref === x.s.data.wall));
    return w ? { from: w.s.data.from, to: w.s.data.to, thick: thickOf(w) } : null;
  };
  private point(x: ScanThing | null): void { const key = x?.key ?? null; if (key !== this.pointed) { this.pointed = key; this.draw(); } }

  private draw(): void {
    const s = this.state;
    if (!s || !this.vp || this.vp.site || this.vp.roof) return this.clear();
    const g = new THREE.Group(), taken = new Set(this.taken), dz = 0.05;
    let shown: ScanThing | null = null;
    const line = (pts: P[], color: string, closed = false) => g.add(polyline(pts.map((p) => this.at3(p, dz)), color, closed));
    for (const x of this.visible) {
      const at = x.key === this.pointed, on = taken.has(x), color = at ? AT : x.state === 'same' ? SAME : on ? KEPT : LEFT;
      if (at) shown = x;
      if (x.s.kind === 'room') { if (at || x.state !== 'same') line(x.s.data.points, color, true); continue; }
      const poly = outline(x, this.wallOf(x));
      if (!poly) continue;
      line(poly, color, true);
      if (x.state === 'same') continue;
      if (on) {
        const f = new THREE.BufferGeometry();
        f.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => this.at3(poly[i]!, dz)), 3));
        g.add(new THREE.Mesh(f, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: x.s.kind === 'wall' ? 0.5 : 0.25, depthTest: false, side: THREE.DoubleSide })));
      } else { line([poly[0]!, poly[2]!], color); line([poly[1]!, poly[3]!], color); }
      if (x.s.kind === 'opening' && x.s.data.kind === 'window') line([mid(poly[0]!, poly[3]!), mid(poly[1]!, poly[2]!)], color);
    }
    if (this.grab) g.position.set(this.grab.by[0], this.grab.by[1], 0);
    this.ed.overlay.set('tool-scan', g);
    const o = shown && (shown.s.kind === 'room' ? shown.s.data.points as P[] : outline(shown, this.wallOf(shown)));
    const c = o && o.reduce((m, p): P => [m[0] + p[0] / o.length, m[1] + p[1] / o.length], [0, 0] as P);
    this.ed.overlay.label('tool-scan', shown && [thingName(shown), this.sizes(shown)].filter(Boolean).join(', '), c && !this.grab ? this.at3(c, dz) : undefined);
  }

  // ---- adding -----------------------------------------------------------------------------------------------

  private take(): void {
    const s = this.state, doc = this.ed.doc, things = this.taken;
    if (!s || !doc || !things.length) return;
    const staged = stageScan(doc, things);
    if (staged.refused.length || staged.measured.length) return this.ask(staged, things);
    this.finish(staged, things, []);
  }

  /** What the house would not take, and the confirmed measurements that would change: as when an alternative is chosen (#388). */
  private ask(staged: Staged, things: ScanThing[]): void {
    const { refused, measured } = staged, left = things.length - refused.length, from = this.ed.doc!.toString(), parts: HTMLElement[] = [];
    const cancel = h('button', { type: 'button', 'data-act': 'cancel' }, t('Cancel')) as HTMLButtonElement, go = h('button', { type: 'button', class: 'primary', 'data-act': 'scan-ok' }, t('Add the rest')) as HTMLButtonElement;
    if (!refused.length) go.textContent = t('Change them');
    if (refused.length) parts.push(h('p', {}, t('The house cannot take these, so they are left out:')), h('ul', {}, ...refused.map((r) => h('li', {}, refusedLine(r)))));
    if (measured.length) {
      // a place is told as bare numbers in metres: here in the person's own units
      const placed = (v: string) => (v.startsWith('[') ? v.replace(/-?\d+(\.\d+)?/g, (n) => showLength(+n, () => n)) : v);
      const box = h('input', { type: 'checkbox', 'data-act': 'unlock' }) as HTMLInputElement;
      go.disabled = true;
      box.onchange = () => { go.disabled = !box.checked; };
      parts.push(h('div', { class: 'alt-measured' }, h('p', {}, t('These measurements are confirmed, and it changes them:')),
        h('ul', {}, ...measured.map((v) => h('li', {}, `${v.id} · ${QUANTITY[v.quantity] ?? v.quantity}: ${placed(v.from)} → ${placed(v.to)}`))),
        h('label', {}, box, t('Change them anyway. They are then no longer confirmed.'))));
    }
    if (!left) go.hidden = true;
    const dialog = h('dialog', { class: 'sheet-dialog ask-dialog alt-dialog', 'aria-labelledby': 'scan-ask-title' }, h('h3', { id: 'scan-ask-title' }, t('Add from the scan')),
      h('div', { class: 'alt-parts' }, ...parts), h('div', { class: 'actions' }, cancel, go)) as HTMLDialogElement;
    cancel.onclick = () => dialog.close();
    go.onclick = () => {
      dialog.close();
      if (this.state && this.ed.doc?.toString() === from) this.finish(staged, things, [...new Set(measured.map((v) => `${v.id}:${v.quantity}`))]);
    };
    dialog.onkeydown = dialog.onkeyup = (e) => e.stopPropagation();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    (go.hidden || go.disabled ? cancel : go).focus();
  }

  private finish(staged: Staged, things: ScanThing[], unlock: string[]): void {
    this.busy = true;
    let ok = false;
    try { ok = this.ed.edit((d) => runStaged(d, staged, unlock)); } finally { this.busy = false; }
    if (!ok) return;                                  // the editor has said why; the review stays
    const refused = new Set(staged.refused.map((r) => r.thing)), done = things.filter((x) => !refused.has(x)), added = done.filter((x) => x.state === 'new'), changed = done.length - added.length;
    this.host.done();
    this.last = null;
    this.ed.toast([added.length ? t('Added from the scan: {list}.', { list: counted(added).join(', ') }) : '', changed ? tn(changed, '{n} thing changed to what the scan says.', '{n} things changed to what the scan says.') : '', t('Undo takes it back.')].filter(Boolean).join(' '));
  }
}

const noteWords = (n: ScanNote): string => ({ unsure: t('unsure'), 'near-wall': t('close to a wall the house has'), 'other-opening': t('something else is in its place'), 'in-room': t('the house has a room there'), 'near-item': t('something stands there already') })[n];
const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const thickOf = (x: ScanThing): number => x.s.data.thickness ?? DEFAULTS.wall;
/** Four corners of a wall, an opening or a piece of furniture on the plan. */
function outline(x: ScanThing, wall: { from: P; to: P; thick: number } | null): P[] | null {
  const D = x.s.data;
  if (x.s.kind === 'wall') return wallPoly(D.from, D.to, thickOf(x));
  if (x.s.kind === 'object') {
    const a = (D.rot * Math.PI) / 180, [w, d] = D.size as number[], c = Math.cos(a), n = Math.sin(a);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as P[]).map(([p, q]): P => [D.at[0] + (c * p * w!) / 2 - (n * q * d!) / 2, D.at[1] + (n * p * w!) / 2 + (c * q * d!) / 2]);
  }
  if (x.s.kind !== 'opening') return null;
  const half = x.s.dims[0]!.value / 2, [ux, uy] = wall ? unit(wall.from, wall.to) : [1, 0];
  return wallPoly([D.at[0] - ux * half, D.at[1] - uy * half], [D.at[0] + ux * half, D.at[1] + uy * half], (wall?.thick ?? DEFAULTS.wall) + 0.06, 0, half * 2);
}
const unit = (a: P, b: P): P => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
function toSegment(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy);
}
