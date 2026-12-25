// The review of traced walls (#590), part of the Underlay tool: what was found drawn over the picture, a list to keep
// or leave out each wall, and the commands that add the kept ones. The suggestions, their commands and their marks are
// those of a room scan (core/capture-suggest.ts). Nothing here changes the house; the tool commits the commands.
import * as THREE from 'three';
import { allOps, type Suggestion } from '../core/capture-suggest.ts';
import { showLength } from '../core/display-units.ts';
import type { Underlay } from '../core/spec.ts';
import { TRACE_LIKELY } from '../core/trace-plan.ts';
import { traceSuggestions, type TraceSet } from '../core/trace-suggest.ts';
import type { Traced } from './trace-run.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { polyline, wallPoly } from './overlay.ts';
import { t, tn } from './i18n.ts';

type P = [number, number];
const KEPT = '#0b9b6a', LEFT = '#c2410c', AT = '#1769e0';

export class TraceReview {
  readonly el = document.createElement('div');
  private set!: TraceSet;
  /** what the person chose, by where the wall is: it holds when the house changes under the review */
  private chosen = new Map<string, boolean>();
  private pointed: string | null = null;
  private rows = new Map<string, HTMLInputElement>();
  private summary = document.createElement('p');
  private addButton = document.createElement('button');

  /** `at3` lifts a floor point into the view; `changed` says the tool's own step text again. */
  constructor(private ed: Editor, readonly floor: string, private traced: Traced, u: Underlay, private at3: (p: P) => [number, number, number],
    private add: () => void, private changed: () => void) {
    this.el.className = 'underlay-step trace-review';
    this.follow(u);
  }

  private key = (s: Suggestion): string => `${s.source[0]?.index}:${s.data.from.map((v: number) => v.toFixed(1))}`;
  private keeps = (s: Suggestion): boolean => this.chosen.get(this.key(s)) ?? s.confidence >= TRACE_LIKELY;
  private get kept(): Suggestion[] { return this.set.suggestions.filter(this.keeps); }
  get count(): number { return this.kept.length; }
  get found(): number { return this.set.suggestions.length; }

  /** The house or the picture's place changed: the same tracing, suggested again. */
  follow(u: Underlay): void {
    this.set = traceSuggestions(this.ed.raw, this.floor, this.traced.trace, u, this.traced.picture, u.image);
    this.build();
    this.draw();
  }

  /** The commands for the kept walls: added with wall.add and marked guessed. */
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
    const { suggestions, trace } = this.set, facts: string[] = [];
    if (trace.gaps) facts.push(tn(trace.gaps, '{n} gap is left where a door or window may go. Draw a wall across it to put one in.', '{n} gaps are left where doors and windows may go. Draw a wall across one to put it in.'));
    if (trace.existing) facts.push(tn(trace.existing, '{n} wall is in the house already and is left as it is.', '{n} walls are in the house already and are left as they are.'));
    if (Math.abs(trace.turned) >= 0.3) facts.push(t('The picture lies {deg}° off straight. The walls are straightened, so they lie a little beside it: use Make horizontal first for a closer fit.', { deg: Math.abs(trace.turned).toFixed(1) }));
    this.summary.className = 'trace-summary';
    this.summary.setAttribute('role', 'status');
    const note = document.createElement('p');
    note.className = 'trace-facts';
    note.textContent = facts.join(' ');
    this.rows.clear();
    if (!suggestions.length) {
      this.summary.textContent = trace.existing ? t('No new walls: the house has all that were found.') : t('No walls found. Thick or double lines, mostly square to each other, can be traced. Check the scale and the crop.');
      this.el.replaceChildren(this.summary, note);
      return;
    }
    const list = document.createElement('ul');
    list.className = 'trace-list';
    list.setAttribute('aria-label', t('Suggested walls'));
    for (const [i, s] of suggestions.entries()) {
      const li = document.createElement('li'), label = document.createElement('label'), box = document.createElement('input'), key = this.key(s);
      box.type = 'checkbox';
      box.checked = this.keeps(s);
      box.dataset.trace = s.id;
      box.onchange = () => { this.chosen.set(key, box.checked); this.sync(); };
      li.onpointerenter = box.onfocus = () => this.point(key);
      li.onpointerleave = box.onblur = () => this.point(null);
      label.append(box, ` ${i + 1}. ${this.size(s)}`);
      if (s.confidence < TRACE_LIKELY) { const small = document.createElement('small'); small.textContent = t('unsure'); label.append(' ', small); }
      li.append(label);
      list.append(li);
      this.rows.set(key, box);
    }
    const all = (on: boolean) => { for (const s of suggestions) this.chosen.set(this.key(s), on); this.sync(); };
    this.addButton = this.button('', 'add', () => this.add());
    this.addButton.classList.add('on');
    const actions = document.createElement('div');
    actions.className = 'trace-actions';
    actions.append(this.addButton, this.button(t('Keep all'), 'all', () => all(true)), this.button(t('Leave all out'), 'none', () => all(false)));
    this.el.replaceChildren(this.summary, actions, list, note);
    this.sync();
  }

  private size = (s: Suggestion) => `${showLength(s.dims[0]!.value)} × ${showLength(s.data.thickness)}`;

  private sync(): void {
    for (const s of this.set.suggestions) { const box = this.rows.get(this.key(s)); if (box) box.checked = this.keeps(s); }
    this.summary.textContent = t('{kept} of {n} suggested walls kept.', { kept: this.count, n: this.found });
    this.addButton.textContent = tn(this.count, 'Add {n} wall', 'Add {n} walls');
    this.addButton.disabled = !this.count;
    this.draw();
    this.changed();
  }

  private point(key: string | null): void { if (key !== this.pointed) { this.pointed = key; this.draw(); } }

  /** The suggestion under a floor point, within `reach` metres of its face. */
  private near(p: P, reach: number): Suggestion | null {
    let best: Suggestion | null = null, least = reach;
    for (const s of this.set.suggestions) {
      const [a, b] = [s.data.from as P, s.data.to as P], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
      const d = Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy) - s.data.thickness / 2;
      if (d <= least) { least = d; best = s; }
    }
    return best;
  }
  hover(p: P | null, reach: number): void { const s = p && this.near(p, reach); this.point(s ? this.key(s) : null); }
  /** A click on a wall keeps it or leaves it out. */
  click(p: P, reach: number): void {
    const s = this.near(p, reach);
    if (!s) return;
    this.chosen.set(this.key(s), !this.keeps(s));
    this.pointed = this.key(s);
    this.sync();
    this.rows.get(this.key(s))?.closest('li')?.scrollIntoView({ block: 'nearest' });
  }

  /** As they would be built, running on at their ends. Kept walls are filled; one left out is an empty outline crossed through. */
  private draw(): void {
    const g = new THREE.Group();
    let pointed: Suggestion | null = null;
    for (const s of this.set.suggestions) {
      const at = this.key(s) === this.pointed, keep = this.keeps(s), from = s.data.from as P, to = s.data.to as P;
      if (at) pointed = s;
      const poly = wallPoly(from, to, s.data.thickness).map(this.at3), color = at ? AT : keep ? KEPT : LEFT;
      if (keep) {
        const fill = new THREE.BufferGeometry();
        fill.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => poly[i]!), 3));
        g.add(new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthTest: false, side: THREE.DoubleSide })));
      } else g.add(polyline([poly[0]!, poly[2]!], color), polyline([poly[1]!, poly[3]!], color));
      g.add(polyline(poly, color, true));
    }
    this.ed.overlay.set('tool-underlay', g);
    const m = pointed && this.at3([(pointed.data.from[0] + pointed.data.to[0]) / 2, (pointed.data.from[1] + pointed.data.to[1]) / 2]);
    this.ed.overlay.label('tool-trace', pointed && `${this.set.suggestions.indexOf(pointed) + 1}. ${this.size(pointed)}`, m ?? undefined);
  }

  close(): void { this.ed.overlay.set('tool-underlay', null); this.ed.overlay.label('tool-trace', null); }
}
