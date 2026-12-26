// The review of traced walls (#590), part of the Underlay tool: what was found drawn over the picture, a list to keep
// or leave out each wall, and the commands that add the kept ones. The suggestions, their commands and their marks are
// those of a room scan (core/capture-suggest.ts). Nothing here changes the house; the tool commits the commands.
// Doors, windows and passages in the gaps (#612) are listed under their wall: each can be left out or made another kind.
import * as THREE from 'three';
import { allOps, type Suggestion } from '../core/capture-suggest.ts';
import { showLength } from '../core/display-units.ts';
import type { Underlay } from '../core/spec.ts';
import { markOuter, type OuterMarks } from '../core/outer-walls.ts';
import { openingsThatDoNotFit } from '../core/trace-fit.ts';
import { openingWord, TRACE_LIKELY } from '../core/trace-plan.ts';
import { traceSuggestions, type TraceSet } from '../core/trace-suggest.ts';
import type { Traced } from './trace-run.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { polyline, wallPoly } from './overlay.ts';
import { t, tn } from './i18n.ts';

type P = [number, number];
const KEPT = '#0b9b6a', LEFT = '#c2410c', AT = '#1769e0';

/** What is said about walls that may be outer walls but are not marked (#678). */
export function outerNote(o: OuterMarks | undefined): string {
  if (!o) return '';
  return [o.unmarked.length ? tn(o.unmarked.length, '{n} wall may be an outer wall but is not marked, for what is behind it does not show. Check its Kind once it is added.', '{n} walls may be outer walls but are not marked, for what is behind them does not show. Check their Kind once they are added.') : '',
    o.courts.length ? tn(o.courts.length, '{n} closed area has walls as thick as the outer ones. If it is a courtyard, make its walls outer walls.', '{n} closed areas have walls as thick as the outer ones. If they are courtyards, make their walls outer walls.') : ''].filter(Boolean).join(' ');
}

export class TraceReview {
  readonly el = document.createElement('div');
  private set!: TraceSet;
  /** what the person chose, by where the wall is: it holds when the house changes under the review */
  private chosen = new Map<string, boolean>();
  /** openings made another kind than the picture suggested */
  private kinds = new Map<string, string>();
  private pointed: string | null = null;
  private rows = new Map<string, HTMLInputElement>();
  /** each wall's word for an outer wall, by key */
  private outers = new Map<string, HTMLElement>();
  private outside = document.createElement('p');
  private summary = document.createElement('p');
  private addButton = document.createElement('button');
  /** why the last change of kind was not taken */
  private refused = '';

  /** `at3` lifts a floor point into the view; `changed` says the tool's own step text again. */
  constructor(private ed: Editor, readonly floor: string, private traced: Traced, u: Underlay, private at3: (p: P) => [number, number, number],
    private add: () => void, private changed: () => void) {
    this.el.className = 'underlay-step trace-review';
    this.follow(u);
  }

  private key = (s: Suggestion): string => (s.kind === 'opening' ? `o${s.source[0]?.index}` : `${s.source[0]?.index}:${s.data.from.map((v: number) => v.toFixed(1))}`);
  private keeps = (s: Suggestion): boolean => this.chosen.get(this.key(s)) ?? s.confidence >= TRACE_LIKELY;
  private get walls(): Suggestion[] { return this.set.suggestions.filter((s) => s.kind === 'wall'); }
  private openingsOf = (w: Suggestion): Suggestion[] => this.set.suggestions.filter((s) => s.kind === 'opening' && s.data.on === w.id);
  private wallOf = (o: Suggestion): Suggestion => this.set.suggestions.find((s) => s.id === o.data.on)!;
  /** The opening as it would be added: the kind chosen; only a door swings. */
  private as(o: Suggestion): Suggestion {
    const kind = this.kinds.get(this.key(o));
    return kind ? { ...o, data: { ...o.data, kind, swing: kind === 'door' ? o.data.swing : undefined } } : o;
  }
  /** the walls kept, then the openings kept on them */
  private get kept(): Suggestion[] {
    const walls = this.walls.filter(this.keeps);
    return [...walls, ...walls.flatMap((w) => this.openingsOf(w).filter(this.keeps).map((o) => this.as(o)))];
  }
  get count(): number { return this.walls.filter(this.keeps).length; }
  get openings(): number { return this.kept.length - this.count; }
  get found(): number { return this.walls.length; }

  /** The house or the picture's place changed: the same tracing, suggested again. */
  follow(u: Underlay): void {
    this.set = traceSuggestions(this.ed.raw, this.floor, this.traced.trace, u, this.traced.picture, u.image);
    this.build();
    this.draw();
  }

  /** The commands for the kept walls and openings: added with wall.add and opening.add and marked guessed. */
  commands(): EditCommand[] { return allOps({ ...this.set, suggestions: this.kept }, this.ed.raw) as EditCommand[]; }
  get gaps(): number { return this.set.trace.gaps; }

  private button(label: string, id: string, run: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.trace = id;
    b.onclick = run;
    return b;
  }

  private build(): void {
    const { trace } = this.set, suggestions = this.walls, facts: string[] = [];
    if (trace.gaps) facts.push(tn(trace.gaps, '{n} gap is left where a door or window may go. Draw a wall across it to put one in.', '{n} gaps are left where doors and windows may go. Draw a wall across one to put it in.'));
    if (trace.existing) facts.push(tn(trace.existing, '{n} wall is in the house already and is left as it is.', '{n} walls are in the house already and are left as they are.'));
    if (Math.abs(trace.turned) >= 0.3) facts.push(t('The picture lies {deg}° off straight. The walls are straightened, so they lie a little beside it: use Make horizontal first for a closer fit.', { deg: Math.abs(trace.turned).toFixed(1) }));
    this.summary.className = 'trace-summary';
    this.summary.setAttribute('role', 'status');
    const note = document.createElement('p');
    note.className = 'trace-facts';
    note.textContent = facts.join(' ');
    this.rows.clear();
    this.outers.clear();
    this.outside.className = 'trace-facts';
    if (!suggestions.length) {
      this.summary.textContent = trace.existing ? t('No new walls: the house has all that were found.') : t('No walls found. Thick or double lines, mostly square to each other, can be traced. Check the scale and the crop.');
      this.el.replaceChildren(this.summary, note);
      return;
    }
    const list = document.createElement('ul');
    list.className = 'trace-list';
    list.setAttribute('aria-label', t('Suggested walls'));
    for (const [i, w] of suggestions.entries()) {
      list.append(this.row(w, `${i + 1}. ${this.size(w)}`, w.confidence < TRACE_LIKELY ? t('unsure') : ''));
      for (const o of this.openingsOf(w)) {
        const li = this.row(o, this.openingName(i, o), this.word(o.confidence)), pick = document.createElement('select'), key = this.key(o);
        li.className = 'trace-opening';
        pick.dataset.traceKind = o.id;
        pick.setAttribute('aria-label', t('Kind of {name}', { name: this.openingName(i, o) }));
        for (const [value, text] of this.kindNames()) pick.add(new Option(text, value));
        pick.value = this.as(o).data.kind;
        pick.onchange = () => this.setKind(o, pick.value);
        pick.onfocus = () => this.point(key);
        li.append(pick);
        list.append(li);
      }
    }
    const all = (on: boolean) => { for (const s of this.set.suggestions) this.chosen.set(this.key(s), on); this.sync(); };
    this.addButton = this.button('', 'add', () => this.add());
    this.addButton.classList.add('on');
    const actions = document.createElement('div');
    actions.className = 'trace-actions';
    actions.append(this.addButton, this.button(t('Keep all'), 'all', () => all(true)), this.button(t('Leave all out'), 'none', () => all(false)));
    this.el.replaceChildren(this.summary, actions, list, note, this.outside);
    this.sync();
  }

  private size = (s: Suggestion) => `${showLength(s.dims[0]!.value)} × ${showLength(s.data.thickness)}`;
  private kindNames = (): [string, string][] => [['door', t('Door')], ['window', t('Window')], ['open', t('Opening')]];
  private openingName = (wall: number, o: Suggestion) => `${wall + 1}${String.fromCharCode(97 + this.openingsOf(this.wallOf(o)).indexOf(o) % 26)}. ${showLength(o.dims[0]!.value)}`;
  private word = (confidence: number) => ({ clear: t('clear'), likely: t('likely'), unsure: t('unsure') })[openingWord(confidence)];

  private row(s: Suggestion, text: string, word: string): HTMLLIElement {
    const li = document.createElement('li'), label = document.createElement('label'), box = document.createElement('input'), key = this.key(s);
    box.type = 'checkbox';
    box.dataset.trace = s.id;
    box.onchange = () => { this.chosen.set(key, box.checked); this.sync(); };
    li.onpointerenter = box.onfocus = () => this.point(key);
    li.onpointerleave = box.onblur = () => this.point(null);
    label.append(box, ` ${text}`);
    if (s.kind === 'wall') { const outer = document.createElement('small'); label.append(' ', outer); this.outers.set(key, outer); }
    if (word) { const small = document.createElement('small'); small.textContent = word; label.append(' ', small); }
    li.append(label);
    this.rows.set(key, box);
    return li;
  }

  /** Another kind, when the house takes it there. */
  private setKind(o: Suggestion, kind: string): void {
    const key = this.key(o), had = this.kinds.get(key);
    this.kinds.set(key, kind);
    this.chosen.set(key, true);
    const fits = !openingsThatDoNotFit(this.ed.raw, { ...this.set, suggestions: this.kept }).has(o.source[0]!.index);
    this.refused = fits ? '' : t('That kind does not fit this wall.');
    if (!fits) { if (had) this.kinds.set(key, had); else this.kinds.delete(key); }
    const pick = this.el.querySelector<HTMLSelectElement>(`[data-trace-kind="${o.id}"]`);
    if (pick) pick.value = this.as(o).data.kind;
    this.sync();
  }

  private sync(): void {
    markOuter(this.ed.raw, this.set, (s) => this.keeps(s));          // told by the walls that are kept
    this.outside.textContent = outerNote(this.set.outside);
    for (const w of this.walls) this.outers.get(this.key(w))!.textContent = w.data.outer ? t('outer wall') : '';
    for (const s of this.set.suggestions) {
      const box = this.rows.get(this.key(s));
      if (!box) continue;
      const gone = s.kind === 'opening' && !this.keeps(this.wallOf(s));
      box.checked = !gone && this.keeps(s);
      box.disabled = gone;
    }
    const all = this.set.suggestions.filter((s) => s.kind === 'opening').length, walls = tn(this.count, '{n} wall', '{n} walls');
    this.summary.textContent = [t('{kept} of {n} suggested walls kept.', { kept: this.count, n: this.found }),
      all ? t('{kept} of {n} doors and windows kept.', { kept: this.openings, n: all }) : '', this.refused].filter(Boolean).join(' ');
    this.addButton.textContent = this.openings ? t('Add {walls} and {openings}', { walls, openings: tn(this.openings, '{n} opening', '{n} openings') }) : tn(this.count, 'Add {n} wall', 'Add {n} walls');
    this.addButton.disabled = !this.count;
    this.draw();
    this.changed();
  }

  private point(key: string | null): void { if (key !== this.pointed) { this.pointed = key; this.draw(); } }

  /** An opening's stretch of its wall, metres from `from`. */
  private span = (o: Suggestion): [number, number] => [o.data.centre - o.dims[0]!.value / 2, o.data.centre + o.dims[0]!.value / 2];

  /** The suggestion under a floor point, within `reach` metres of its face: an opening of a kept wall before the wall. */
  private near(p: P, reach: number): Suggestion | null {
    let best: Suggestion | null = null, least = reach, at = 0;
    for (const s of this.walls) {
      const [a, b] = [s.data.from as P, s.data.to as P], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
      const d = Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy) - s.data.thickness / 2;
      if (d <= least) { least = d; best = s; at = u * Math.sqrt(L2); }
    }
    if (!best || !this.keeps(best)) return best;
    return this.openingsOf(best).find((o) => { const [a, b] = this.span(o); return at >= a && at <= b; }) ?? best;
  }
  hover(p: P | null, reach: number): void { const s = p && this.near(p, reach); this.point(s ? this.key(s) : null); }
  /** A click on a wall or an opening keeps it or leaves it out. */
  click(p: P, reach: number): void {
    const s = this.near(p, reach);
    if (!s) return;
    this.chosen.set(this.key(s), !this.keeps(s));
    this.pointed = this.key(s);
    this.sync();
    this.rows.get(this.key(s))?.closest('li')?.scrollIntoView({ block: 'nearest' });
  }

  /** As they would be built, running on at their ends. Kept walls are filled, broken where a kept opening is; a door
   *  shows its swing, a window its line. One left out is an empty outline crossed through. */
  private draw(): void {
    const g = new THREE.Group();
    let pointed: Suggestion | null = null;
    const fill = (poly: [number, number, number][], color: string) => {
      const f = new THREE.BufferGeometry();
      f.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => poly[i]!), 3));
      g.add(new THREE.Mesh(f, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthTest: false, side: THREE.DoubleSide })));
    };
    const cross = (poly: [number, number, number][], color: string) => g.add(polyline([poly[0]!, poly[2]!], color), polyline([poly[1]!, poly[3]!], color));
    for (const s of this.walls) {
      const at = this.key(s) === this.pointed, keep = this.keeps(s), from = s.data.from as P, to = s.data.to as P, thick = s.data.thickness as number;
      if (at) pointed = s;
      const L = Math.hypot(to[0] - from[0], to[1] - from[1]), color = at ? AT : keep ? KEPT : LEFT;
      const part = (u0: number, u1: number) => wallPoly(from, to, thick, u0, u1).map(this.at3);
      const whole = part(-thick / 2, L + thick / 2);
      g.add(polyline(whole, color, true));
      if (!keep) cross(whole, color);
      let start = -thick / 2;
      for (const o of [...this.openingsOf(s)].sort((p, q) => p.data.centre - q.data.centre)) {
        const [a, b] = this.span(o), own = this.key(o) === this.pointed, on = keep && this.keeps(o), tint = own ? AT : on ? KEPT : LEFT;
        if (own) pointed = o;
        const hole = part(a, b);
        g.add(polyline(hole, tint, true));
        if (!on) { if (keep) cross(hole, tint); continue; }
        fill(part(start, a), color);
        start = b;
        const D = this.as(o).data, ux = (to[0] - from[0]) / L, uy = (to[1] - from[1]) / L, point = (u: number, v = 0): P => [from[0] + ux * u - uy * v, from[1] + uy * u + ux * v];
        if (D.kind === 'window') g.add(polyline([point(a), point(b)].map(this.at3), tint));
        if (D.kind !== 'door') continue;
        if (!D.swing) { g.add(polyline([point(a, thick / 4), point(b, thick / 4)].map(this.at3), tint)); continue; }
        // the leaf standing open, and the quarter circle its tip runs on
        const way = ({ n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0], left: [-uy, ux], right: [uy, -ux] } as Record<string, P>)[D.swing.opens]!;
        const hinge = point(D.swing.hinge === 'start' ? a : b), shut = D.swing.hinge === 'start' ? 1 : -1, r = b - a;
        const swing = Array.from({ length: 13 }, (_, k): P => { const q = (k / 12) * Math.PI / 2, c = Math.cos(q) * r * shut, n = Math.sin(q) * r; return [hinge[0] + ux * c + way[0] * n, hinge[1] + uy * c + way[1] * n]; });
        g.add(polyline([hinge, ...swing.reverse()].map(this.at3), tint));
      }
      if (keep) fill(part(start, L + thick / 2), color);
    }
    this.ed.overlay.set('tool-underlay', g);
    const shown = pointed as Suggestion | null, wall = shown && (shown.kind === 'opening' ? this.wallOf(shown) : shown);
    const [a, b] = wall ? [wall.data.from as P, wall.data.to as P] : [[0, 0] as P, [0, 0] as P];
    const where: P = shown?.kind === 'opening' ? shown.data.at : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const text = shown && (shown.kind === 'opening' ? `${this.kindNames().find(([k]) => k === this.as(shown).data.kind)![1]} ${this.openingName(this.walls.indexOf(wall!), shown)}` : `${this.walls.indexOf(shown) + 1}. ${this.size(shown)}`);
    this.ed.overlay.label('tool-trace', text, shown ? this.at3(where) : undefined);
  }

  close(): void { this.ed.overlay.set('tool-underlay', null); this.ed.overlay.label('tool-trace', null); }
}
