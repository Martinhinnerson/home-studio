// The Contents tab (#215): the house as a tree (navigator-tree.ts), two-way with the plan and the 3D view. Built the
// first time it is opened; rows exist only for open branches, and a selection or a hidden thing only repaints them.
// Nothing here edits the house: hiding and locking are ObjectStates, as on the canvas. Level, group, room and part rows
// hide what is under them (#843); parts of the house are listed on top, and only their own menu edits the file.
// Under the tree: collections, circuits and the inventory (#868, contents-lists.ts).
import type { Editor, Selection } from './editor.ts';
import { elements, hiddenRef, hooks, showEntry, showRef } from './find-select.ts';
import { haveSwedish, swedishComing } from './lang/pack.ts';
import { buildIndex, type Index } from './house-search.ts';
import { fold } from './command-search.ts';
import { buildTree, filterTree, ofGround, refsUnder, type Node, type Tree } from './navigator-tree.ts';
import { MemberIndex, memberPaths, PART_LISTS, plannedRefs, srcOfPath } from '../core/house-parts.ts';
import type { Path } from '../core/document.ts';
import { anythingHidden, partMenu, partNamed, selectPart, showEverything } from './house-parts-ui.ts';
import { partShown, showParts } from './part-states-ui.ts';
import { ContentsLists } from './contents-lists.ts';
import { siteDetails } from './contents-detail.ts';
import { exitRoom } from './room-view.ts';
import { byRef, toggle } from './selection-actions.ts';
import { refOf } from './selection-set.ts';
import { icon } from './icons.ts';
import { t, tn } from './i18n.ts';

/** A filter shows this many rows at most. */
const MANY = 300;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

interface Row { el: HTMLElement; node: Node; name: string; /** its size, kind or height (things on the plot) */ detail: string; twist: HTMLElement; note: HTMLElement; acts: HTMLElement; eye?: HTMLButtonElement; lock?: HTMLButtonElement }

class Navigator {
  readonly el = el('div', 'nav');
  private input = el('input', 'nav-filter', { type: 'search', autocomplete: 'off', spellcheck: 'false' });
  private everything = el('button', 'nav-everything', { type: 'button' });
  /** the places and uids of what planned parts hold (#843) */
  private planned = new Set<string>();
  private list = el('div', 'nav-tree', { role: 'tree', 'aria-multiselectable': 'true' });
  private note = el('p', 'nav-note', { role: 'status' });
  private index: Index | null = null;
  private tree: Tree | null = null;
  private details: ReturnType<typeof siteDetails> | null = null;
  private lists: ContentsLists;
  private rows = new Map<Node, Row>();
  private visible: Node[] = [];
  private open = new Set<string>();
  private hadParts = false;        // the tree had a Parts group when last built
  private shut = new Set<string>();               // closed while a filter holds them open
  private filtered: ReturnType<typeof filterTree> = null;
  private current: string | null = null;          // the row the keyboard is on
  private marked = new Set<Node>();
  private lead: string | null = null;
  private session = -1;
  private stale = true;
  private painted = '';
  private locks = new Set<string>();
  private typed = '';
  private typedAt = 0;
  private own = false;                            // the selection being made came from a row
  private due: ReturnType<typeof setTimeout> | undefined;

  constructor(private ed: Editor) {
    this.input.placeholder = t('Filter');
    this.input.setAttribute('aria-label', t('Filter the contents'));
    this.list.setAttribute('aria-label', t('Contents of the house'));
    this.everything.textContent = t('Show everything');
    this.everything.title = t('Show everything that is hidden in the view, and forget what this browser keeps hidden for the house');
    this.everything.onclick = () => { showEverything(this.ed); this.states(); };
    this.lists = new ContentsLists(ed);
    this.el.append(this.input, this.everything, this.list, this.note, this.lists.el);
    ed.on((what) => {
      if (what === 'status') return;
      if (what === 'doc') {
        this.stale = true;
        // after the last of a burst of edits (a held arrow key): the whole list is made again
        clearTimeout(this.due);
        this.due = setTimeout(() => this.fresh(), 120);
        return;
      }
      if (!this.el.isConnected || this.stale) return;
      this.states();
      if (what === 'selection') this.selection(!this.own);
    });
    // plan layers and the plan/3D switch change classes on the viewport, and tell nobody else
    const watch = new MutationObserver(() => { if (this.el.isConnected && !this.stale) this.states(); });
    for (const x of [ed.vp.el, document.querySelector('#views'), document.querySelector('#show-list')]) {
      if (x) watch.observe(x, { attributes: true, attributeFilter: ['class'], subtree: x !== ed.vp.el });
    }
    this.input.addEventListener('input', () => { this.shut.clear(); this.words(); this.filter(); this.el.closest('#panel-body')?.scrollTo({ top: 0 }); });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && this.visible.length) { e.preventDefault(); this.focus(this.visible[0]!); }
      else if (e.key === 'Escape' && this.input.value) { e.preventDefault(); e.stopPropagation(); this.input.value = ''; this.filter(); }
    });
    this.list.addEventListener('click', (e) => this.click(e));
    this.list.addEventListener('dblclick', (e) => {
      const n = this.nodeAt(e.target);
      if (n?.entry && !(e.target as Element).closest('button, .nav-twist')) this.go(n);
    });
    this.list.addEventListener('keydown', (e) => this.key(e));
    this.list.addEventListener('pointerover', (e) => this.hover(this.nodeAt(e.target)));
    this.list.addEventListener('pointerleave', () => this.hover(null));
    this.list.addEventListener('focusin', (e) => {
      const n = this.nodeAt(e.target);
      if (!n) return;
      this.rove(n);
      if ((e.target as Element).matches(':focus-visible')) this.hover(n);
    });
    this.list.addEventListener('focusout', (e) => { if (!this.list.contains(e.relatedTarget as globalThis.Node | null)) this.hover(null); });
  }

  /** The filter finds things in Swedish too, once those words are here (#910): the index is then made again. */
  private words(): void {
    if (!this.input.value.trim()) return;
    const again = () => { if (this.swedish !== haveSwedish()) { this.stale = true; this.fresh(); } };
    if (!swedishComing(this, again)) again();
  }

  private swedish = false;      // whether the index has the Swedish words

  private fresh(): void { if (this.stale && this.el.isConnected) this.build(); }

  /** The tab has just been put in the panel. */
  show(): void {
    this.lists.update();
    if (this.stale) return this.build();
    this.painted = '';                        // anything may have happened meanwhile
    this.states();
    this.lead = null;
    this.selection(true);
  }

  private build(): void {
    const t0 = performance.now(), found = elements(this.ed);
    this.stale = false;
    const focused = this.list.contains(document.activeElement);
    this.rows.clear();
    this.marked.clear();
    if (!found) {
      this.index = this.tree = null;
      this.visible = [];
      this.list.replaceChildren();
      return;
    }
    this.swedish = haveSwedish();
    this.index = buildIndex(found.house, this.ed.raw, found.els);
    this.tree = buildTree(found.house, this.index);
    this.planned = plannedRefs(found.house);
    this.details = siteDetails(found.house);
    this.index_ = null;
    if (this.session !== this.ed.session) {       // another house: from the start, open at the shown floor
      this.session = this.ed.session;
      this.open = new Set([`level:${this.shownLevel()}`]);
      this.hadParts = false;
      this.input.value = '';
      this.current = null;
      this.lead = null;
    }
    // the parts (#843) are few and on top: open when they first appear, e.g. after Make a part…; closed stays closed
    const parts = this.tree.byId.has('parts');
    if (parts && !this.hadParts) this.open.add('parts');
    this.hadParts = parts;
    this.filtered = filterTree(this.tree, this.index, this.input.value);
    this.locks = this.ed.states.lockedRefs(this.ed.raw);
    this.painted = this.signature();
    this.everything.hidden = !anythingHidden(this.ed);
    this.render();
    this.selection(true);
    if (focused) this.rows.get(this.tree.byId.get(this.current ?? '')!)?.el.focus({ preventScroll: true });
    this.el.dataset.built = String(Math.round(performance.now() - t0));      // for the browser test's timings
  }

  private shownLevel(): string {
    const vp = this.ed.vp;
    return vp.site ? 'site' : vp.roof ? 'roof' : vp.floors[vp.floor]?.id ?? '';
  }

  // --- rows -------------------------------------------------------------------------------------

  private isOpen(n: Node): boolean { return n.children.length > 0 && (this.filtered ? !this.shut.has(n.id) && n.children.some((c) => this.filtered!.keep.has(c)) : this.open.has(n.id)); }
  private kids(n: Node): Node[] { return this.filtered ? n.children.filter((c) => this.filtered!.keep.has(c)) : n.children; }

  /** The rows of the open branches, in order; a row already made is moved, not made again. */
  private render(): void {
    if (!this.tree) return;
    const out: HTMLElement[] = [], visible: Node[] = [];
    let left = 0;
    const walk = (nodes: Node[], depth: number) => {
      const list = this.filtered ? nodes.filter((n) => this.filtered!.keep.has(n)) : nodes;
      list.forEach((n, i) => {
        if (this.filtered && visible.length >= MANY) { if (this.filtered.matches.has(n)) left++; }
        else {
          const row = this.row(n), a = row.el;
          a.style.setProperty('--depth', String(depth));
          a.setAttribute('aria-level', String(depth + 1));
          a.setAttribute('aria-posinset', String(i + 1));
          a.setAttribute('aria-setsize', String(list.length));
          const open = this.isOpen(n);
          if (this.kids(n).length) a.setAttribute('aria-expanded', String(open));
          else a.removeAttribute('aria-expanded');
          row.twist.replaceChildren(...(this.kids(n).length ? [icon(open ? 'down' : 'right')] : []));
          out.push(a);
          visible.push(n);
        }
        if (this.isOpen(n)) walk(n.children, depth + 1);
      });
    };
    walk(this.tree.roots, 0);
    const had = this.list.contains(document.activeElement);
    this.visible = visible;
    // only what moved is touched, so the focused row stays focused
    let at = this.list.firstChild;
    for (const a of out) {
      if (a === at) at = at.nextSibling;
      else this.list.insertBefore(a, at);
    }
    while (at) { const next = at.nextSibling; at.remove(); at = next; }
    this.note.textContent = this.filtered && !visible.length ? t('No matches.') : left ? t('{n} more are not listed.', { n: left }) : '';
    this.note.hidden = !this.note.textContent;
    const now = visible.find((n) => n.id === this.current) ?? visible.find((n) => this.marked.has(n)) ?? visible[0];
    if (now) this.rove(now);
    if (had && !this.list.contains(document.activeElement) && now) this.rows.get(now)!.el.focus({ preventScroll: true });
  }

  private row(n: Node): Row {
    let row = this.rows.get(n);
    if (row) return row;
    const a = el('div', 'nav-row', { role: 'treeitem', tabindex: '-1', 'data-id': n.id });
    const twist = el('span', 'nav-twist', { 'aria-hidden': 'true' }), name = el('span', 'nav-name'), note = el('span', 'nav-note-of'), acts = el('span', 'nav-acts');
    name.textContent = n.title;
    a.append(twist, name);
    if (n.entities.length) {
      const ha = el('span', 'nav-ha', { title: n.entities.join(', '), 'aria-hidden': 'true' });
      a.append(ha);
    }
    const detail = n.entry ? this.details?.(n.entry) : '';
    if (detail) { const d = el('span', 'nav-detail'); d.textContent = detail; a.append(d); }
    a.append(note);
    if (n.children.length || n.part) {
      const count = el('span', 'nav-count', { title: tn(n.count, '{n} thing', '{n} things') });
      count.textContent = String(n.count);
      a.append(count);
    }
    row = { el: a, node: n, name: n.title, detail: detail ?? '', twist, note, acts };
    const button = (act: string, pic: string, label: string) => {
      const b = el('button', 'icon-btn nav-act', { type: 'button', tabindex: '-1', 'data-act': act, title: label, 'aria-label': label });
      b.append(icon(pic));
      acts.append(b);
      return b;
    };
    if (!n.entry) {
      // a level, group or part: one eye for all that is under it (#843)
      row.eye = button('eye', 'eye', t('Hide {name}', { name: n.title }));
      if (n.part) {
        const more = button('part', 'pencil', t('Part {name}: built, rename, add or take out the selection, remove', { name: n.title }));
        more.setAttribute('aria-haspopup', 'menu');
      }
      a.append(acts);
    }
    if (n.entry) {
      button('go', 'fit', t('Go to {name}', { name: n.title }));
      row.eye = button('eye', 'eye', t('Hide {name}', { name: n.title }));
      if (!ofGround(n.entry)) row.lock = button('lock', 'unlock', t('Lock {name}', { name: n.title }));
      a.append(acts);
    }
    a.setAttribute('aria-selected', String(this.marked.has(n)));
    this.rows.set(n, row);
    this.paint(row);
    return row;
  }

  // --- marks --------------------------------------------------------------------------------------

  private layerOff(n: Node): boolean {
    const vp = this.ed.vp;
    return !!n.layer && vp.hiddenLayers.has(n.layer) && (vp.drafting || n.layer === 'electrical');
  }
  private hidden(n: Node): boolean { return !!n.entry && hiddenRef(this.ed, n.entry.ref); }
  private locked(n: Node): boolean {
    const ref = n.entry?.ref;
    // a door or window is held by its wall's lock
    return !!ref && this.locks.size > 0 && (this.locks.has(ref) || this.locks.has(ref.replace(/\.(openings|electrical)\[\d+\]$/, '')));
  }
  private selectionOf(n: Node): Selection | null { return n.entry?.ref ? byRef(this.ed, n.entry.ref) : null; }

  /** Where the things a level, group, room or part row's eye hides are (#843). `own`: a room's row, the room alone. */
  private pathsOf(n: Node, own = false): Path[] {
    const doc = this.ed.doc, raw = this.ed.raw;
    if (!doc) return [];
    const index = () => (this.index_ ??= new MemberIndex(raw));
    if (n.part) return memberPaths(raw, n.part, index());
    if (n.id === 'parts') return n.children.flatMap((c) => (c.part ? memberPaths(raw, c.part, index()) : []));
    const out = new Map<string, Path>();
    const put = (p: Path | null | undefined) => { if (p && p[4] !== 'openings') out.set(p.join('/'), p); };
    for (const ref of refsUnder(n, own)) {
      if (/\.\w+\[\d+\]$/.test(ref)) { try { put(doc.pathOf(ref)); } catch { /* gone */ } }
      else put(doc.findItem(ref)?.path);
    }
    // a whole floor: its walls and all the rest that is not listed
    const level = /^level:(.+)$/.exec(n.id)?.[1];
    const fi = level && level !== 'site' && level !== 'roof' ? (raw?.floors ?? []).findIndex((f: any) => String(f?.id) === level) : -1;
    if (fi >= 0) for (const l of PART_LISTS.floor) (Array.isArray(raw.floors[fi][l]) ? raw.floors[fi][l] : []).forEach((_: unknown, i: number) => put(['floors', fi, l, i]));
    return [...out.values()];
  }
  private index_: MemberIndex | null = null;
  /** How many of a row's things are hidden, of how many. */
  private shownOf(n: Node, own = false): { all: number; hidden: number; paths: Path[] } {
    const { raw, states } = this.ed;
    if (n.id === 'parts') return n.children.map((c) => this.shownOf(c)).reduce((a, b) => ({ all: a.all + b.all, hidden: a.hidden + b.hidden, paths: [...a.paths, ...b.paths] }), { all: 0, hidden: 0, paths: [] });
    // what is not in the house as it is shown (#935) is neither hidden nor shown; a planned part that is not shown is hidden whole
    const whole = this.pathsOf(n, own), off = !!n.part && states.off.includes(n.part.id), all = Math.max(whole.length, 1);
    if (off) return { all, hidden: all, paths: whole };
    const paths = whole.filter((p) => !states.out(srcOfPath(raw, p) ?? undefined));
    if (n.part && states.switches(n.part.id) && !paths.length) return { all, hidden: 0, paths };
    return { all: paths.length, hidden: paths.filter((p) => this.ed.states.hides(srcOfPath(raw, p) ?? undefined)).length, paths };
  }
  /** Not in the house as it is shown: a part replaces it, or it is in a planned part that is not shown (#935). */
  private away(n: Node): boolean { return !!n.entry && this.ed.states.out(n.entry.ref); }
  private isPlanned(n: Node): boolean {
    return n.part ? n.part.built === false : !!n.entry?.ref && this.planned.has(n.entry.ref);
  }

  private paint(row: Row): void {
    const n = row.node, states: string[] = [];
    const hidden = this.hidden(n), off = !hidden && this.layerOff(n);
    const planned = this.isPlanned(n);
    row.el.classList.toggle('nav-planned', planned);
    if (planned) states.push(t('planned|part'));
    const locked = this.locked(n);
    let within = 0;
    if (this.ed.states.hidden || this.ed.states.room) {
      const count = (x: Node) => { for (const c of x.children) { if (c.entry && c.entry.group !== 'rooms' && this.hidden(c) && !this.away(c)) within++; count(c); } };
      count(n);
    }
    const by = this.away(n) ? this.ed.states.outBy(n.entry!.ref!) : null;
    if (by) states.push(by.replaced ? t('replaced by {name}', { name: by.part.name }) : t('not shown|part'));
    else if (hidden) states.push(t('hidden'));
    if (off) states.push(t('its layer is off'));
    if (locked) states.push(t('locked'));
    if (within) states.push(t('Hidden: {n}', { n: within }));
    row.el.classList.toggle('nav-hidden', hidden || off);
    row.el.classList.toggle('nav-locked', locked);
    row.note.textContent = within ? t('Hidden: {n}', { n: within }) : n.part?.built === false ? t('Planned|part') : by?.replaced ? t('Replaced|part') : '';
    row.el.setAttribute('aria-label', [row.name, ...(row.detail ? [row.detail] : []), ...(n.children.length ? [tn(n.count, '{n} thing', '{n} things')] : []), ...(n.entities.length ? [t('linked to Home Assistant')] : []), ...states].join(', '));
    const group = !n.entry || (n.entry.group === 'rooms' && !by);
    if (row.eye && group) {
      // a level, group, part or room: everything under it; some hidden is "mixed", and a click shows all
      const c = this.shownOf(n), some = c.hidden > 0, all = some && c.hidden === c.all;
      const room = !!n.entry;
      const label = n.part && this.ed.states.switches(n.part.id) && (all || !some) ? all ? t('Show {name}, without what it replaces', { name: row.name }) : t('Show today’s house where {name} will be', { name: row.name })
        : some ? t('Show all of {name}', { name: row.name })
        : room ? t('Hide {name} and what is in it (Alt: the room only). Its walls stay: other rooms share them.', { name: row.name })
        : t('Hide all of {name}', { name: row.name });
      row.eye.hidden = !c.all && !(room && (hidden || n.hideable));
      row.eye.title = label;
      row.eye.setAttribute('aria-label', label);
      row.eye.setAttribute('aria-pressed', all ? 'true' : some ? 'mixed' : 'false');
      row.eye.classList.toggle('nav-on', some);
      row.eye.classList.toggle('nav-mixed', some && !all);
      row.eye.replaceChildren(icon(some ? 'eye-off' : 'eye'));
      if (!room && all) states.push(t('hidden'));
      row.el.setAttribute('aria-label', [row.name, ...(n.children.length || n.part ? [tn(n.count, '{n} thing', '{n} things')] : []), ...states].join(', '));
    } else if (row.eye) {
      const unseen = hidden || off, can = by ? this.ed.states.switches(by.part.id) : unseen || n.hideable;
      const label = !unseen ? t('Hide {name}', { name: row.name }) : off ? t('Show {name}: its plan layer is off', { name: row.name })
        : by ? by.replaced ? t('Show {name}: today’s house, without {part}', { name: row.name, part: by.part.name }) : t('Show {name}: {part}, without what it replaces', { name: row.name, part: by.part.name }) : t('Show {name}', { name: row.name });
      row.eye.hidden = !can;
      row.eye.title = label;
      row.eye.setAttribute('aria-label', label);
      row.eye.classList.toggle('nav-on', unseen);
      row.eye.replaceChildren(icon(unseen ? 'eye-off' : 'eye'));
    }
    if (row.lock) {
      const label = locked ? t('Unlock {name}', { name: row.name }) : t('Lock {name}', { name: row.name });
      row.lock.title = label;
      row.lock.setAttribute('aria-label', label);
      row.lock.classList.toggle('nav-on', locked);
      row.lock.replaceChildren(icon(locked ? 'lock' : 'unlock'));
    }
  }

  private signature(): string {
    const s = this.ed.states, vp = this.ed.vp;
    return `${s.version}|${s.locked}|${vp.drafting}|${[...vp.hiddenLayers].join()}|${vp.hiddenBuildings.size}`;
  }
  private states(): void {
    this.everything.hidden = !anythingHidden(this.ed);
    const now = this.signature();
    if (now === this.painted) return;
    this.painted = now;
    this.index_ = null;
    this.locks = this.ed.states.lockedRefs(this.ed.raw);
    for (const row of this.rows.values()) this.paint(row);
  }

  private nodeFor(s: Selection): Node | undefined {
    const by = this.tree!.byRef;
    return by.get(refOf(s)) ?? (s.src ? by.get(s.src) : undefined);
  }

  /** Mark what is selected. With `follow`, open the branch of a newly leading thing and scroll to it; never focus. */
  private selection(follow: boolean): void {
    if (!this.tree) return;
    const next = new Set(this.ed.selected.map((s) => this.nodeFor(s)).filter((n): n is Node => !!n));
    for (const n of this.marked) if (!next.has(n)) this.rows.get(n)?.el.setAttribute('aria-selected', 'false');
    this.marked = next;
    const first = this.ed.selection ? this.nodeFor(this.ed.selection) : undefined;
    const fresh = !!first && first.id !== this.lead;
    this.lead = first?.id ?? null;
    if (follow && fresh) {
      let opened = false;
      for (let at = first.parent; at; at = at.parent) if (!this.isOpen(at)) { this.open.add(at.id); this.shut.delete(at.id); opened = true; }
      if (opened) this.render();
      if (!this.list.contains(document.activeElement) && this.visible.includes(first)) this.rove(first);
    }
    for (const n of next) this.rows.get(n)?.el.setAttribute('aria-selected', 'true');
    if (follow && fresh) this.scrollTo(first);
  }

  /** Into view within the panel only, below the filter. */
  private scrollTo(n: Node): void {
    const a = this.rows.get(n)?.el, body = this.el.closest<HTMLElement>('#panel-body');
    if (!a?.isConnected || !body) return;
    const r = a.getBoundingClientRect(), b = body.getBoundingClientRect(), top = b.top + this.input.offsetHeight + 8;
    if (r.top < top) body.scrollTop -= top - r.top;
    else if (r.bottom > b.bottom) body.scrollTop += r.bottom - b.bottom + 8;
  }

  // --- acting ---------------------------------------------------------------------------------

  private nodeAt(target: EventTarget | null): Node | null {
    const id = (target as Element | null)?.closest?.<HTMLElement>('.nav-row')?.dataset.id;
    if (id) this.fresh();                       // never act on a row of the house as it was
    return id ? this.tree?.byId.get(id) ?? null : null;
  }

  /** Outline it as pointing at it on the canvas would: only what is drawn on the shown level. */
  private hover(n: Node | null): void {
    const seen = n?.entry && n.entry.level === this.shownLevel() && !this.hidden(n) && !this.layerOff(n);
    this.ed.hover(seen ? this.selectionOf(n) : null);
  }

  private rove(n: Node): void {
    const old = this.current ? this.rows.get(this.tree!.byId.get(this.current)!) : undefined;
    for (const x of [old, ...[...this.list.querySelectorAll<HTMLElement>('[tabindex="0"].nav-row')].map((a) => this.rows.get(this.tree!.byId.get(a.dataset.id!)!))]) {
      if (!x) continue;
      x.el.tabIndex = -1;
      for (const b of x.acts.children) (b as HTMLElement).tabIndex = -1;
    }
    this.current = n.id;
    const row = this.rows.get(n);
    if (!row) return;
    row.el.tabIndex = 0;
    for (const b of row.acts.children) (b as HTMLElement).tabIndex = 0;
  }

  private focus(n: Node): void {
    const a = this.rows.get(n)!.el;
    this.rove(n);
    a.focus({ preventScroll: true });
    this.scrollTo(n);
    this.hover(n);
  }

  private expand(n: Node, on: boolean): void {
    if (this.filtered) { if (on) this.shut.delete(n.id); else this.shut.add(n.id); }
    else if (on) this.open.add(n.id); else this.open.delete(n.id);
    this.render();
    this.selection(false);
  }

  /** A click on a row: what a click on the thing does, without moving the camera sideways. Its floor is shown. */
  private select(n: Node, add: boolean): void {
    const e = n.entry!;
    const by = this.away(n) ? this.ed.states.outBy(e.ref!) : null;
    if (by) return this.ed.toast(!this.ed.states.switches(by.part.id) ? t('{part} has replaced {name}.', { name: n.title, part: by.part.name })
      : by.replaced ? t('{part} replaces {name}. Its eye button shows today’s house.', { name: n.title, part: by.part.name }) : t('{part} is not shown. Its eye button shows it.', { part: by.part.name }));
    if (this.hidden(n) || this.layerOff(n)) return this.ed.toast(t('{name} is hidden. Its eye button shows it.', { name: n.title }));
    this.own = true;
    try {
      if (e.level !== this.shownLevel()) { hooks.goTo(e.level!); add = false; }      // several things are on one level
      const s = this.selectionOf(n);
      if (!s) return this.ed.toast(t('That cannot be selected on screen.'));
      hooks.setTool('select');
      if (add) toggle(this.ed, s); else this.ed.select(s);
    } finally { this.own = false; }
  }

  /** Go there: show its level (and it, if hidden), select and frame it. */
  private go(n: Node): void {
    this.own = true;
    try { showEntry(this.ed, n.entry!); } finally { this.own = false; }
    this.states();
  }

  /** A level, group, part or room row's eye (#843): hide all under it, or when any is hidden, show all. */
  private eyeAll(n: Node): void {
    let { hidden, paths } = this.shownOf(n);
    // planned parts that replace something (#935): shown in place of today's house, or not
    const own = n.part ? [n.part.id] : n.id === 'parts' ? n.children.map((c) => c.part!.id) : [], ids = own.filter((id) => this.ed.states.switches(id));
    if (ids.length && !(hidden && n.part && partShown(this.ed, n.part.id))) {
      showParts(this.ed, ids, !!hidden);
      if (n.part) { this.ed.toast(hidden ? t('{name} is shown, without what it replaces.', { name: n.title }) : t('Today’s house is shown, without {name}.', { name: n.title })); return this.states(); }
      paths = hidden ? paths : n.children.filter((c) => !ids.includes(c.part!.id)).flatMap((c) => this.shownOf(c).paths);
      if (!paths.length) return this.states();
    }
    if (!paths.length) return this.ed.toast(t('There is nothing to hide in {name}.', { name: n.title }));
    if (hidden) {
      if (this.ed.states.room) exitRoom(this.ed);
      this.ed.states.showPaths(this.ed.raw, paths);
      this.ed.rebuild();
    } else {
      const n0 = this.ed.states.hidePaths(this.ed.raw, paths);
      const rest = this.ed.selected.filter((x) => !hiddenRef(this.ed, refOf(x)));
      if (rest.length !== this.ed.selected.length) this.ed.select(rest[0] ?? null, rest.slice(1));
      this.ed.rebuild();
      this.ed.toast(tn(n0, 'Hid {name}: {n} thing. “Show everything” in Contents brings it back.', 'Hid {name}: {n} things. “Show everything” in Contents brings them back.', { name: n.title }));
    }
    this.states();
  }

  private eye(n: Node, alt = false): void {
    if (!n.entry || (n.entry.group === 'rooms' && !alt && !this.away(n))) return this.eyeAll(n);
    const s = this.selectionOf(n);
    if (!s) return this.ed.toast(t('That cannot be selected on screen.'));
    if (this.hidden(n) || this.layerOff(n)) {
      const said = [...showRef(this.ed, s, n.entry!.ref!), hooks.reveal(s)].filter(Boolean);
      if (said.length) this.ed.toast(said.join(' '));
    } else {
      if (!this.ed.states.hide(this.ed.raw, [s])) return;
      const rest = this.ed.selected.filter((x) => !hiddenRef(this.ed, refOf(x)));
      if (rest.length !== this.ed.selected.length) this.ed.select(rest[0] ?? null, rest.slice(1));
      this.ed.rebuild();
      this.ed.toast(t('Hid {name}. “Show all” brings it back.', { name: n.title }));
    }
    this.states();
  }

  private lock(n: Node): void {
    const s = this.selectionOf(n);
    if (!s) return this.ed.toast(t('That cannot be selected on screen.'));
    if (this.ed.states.isLocked(s.path)) {
      this.ed.states.unlock([s]);
      if (this.ed.states.isLocked(s.path)) return this.ed.toast(t('{what} still locked with its wall or door.', { what: n.title }));
    } else this.ed.states.lock(this.ed.raw, [s]);
    this.ed.emit('selection');
    this.states();
  }

  private click(e: MouseEvent): void {
    const n = this.nodeAt(e.target);
    if (!n) return;
    const act = (e.target as Element).closest<HTMLElement>('button')?.dataset.act;
    this.rove(n);
    if (act === 'go') return this.go(n);
    if (act === 'eye') return this.eye(n, e.altKey);
    if (act === 'part' && n.part) { const p = partNamed(this.ed, n.part.id); if (p) partMenu(this.ed, p, (e.target as Element).closest('button')!, () => this.states()); return; }
    if (n.part && !(e.target as Element).closest('.nav-twist')) { const p = partNamed(this.ed, n.part.id); if (p) { this.own = true; try { selectPart(this.ed, p); } finally { this.own = false; } } return; }
    if (act === 'lock') return this.lock(n);
    if ((e.target as Element).closest('.nav-twist') || !n.entry) { if (this.kids(n).length) this.expand(n, !this.isOpen(n)); return; }
    this.select(n, e.shiftKey || e.ctrlKey || e.metaKey);
  }

  private key(e: KeyboardEvent): void {
    const n = this.nodeAt(e.target);
    if (!n) return;
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    // a row's button: Enter and Space press it, and nothing on the canvas hears them
    if ((e.target as Element).closest('button') && (e.key === 'Enter' || e.key === ' ')) return e.stopPropagation();
    const i = this.visible.indexOf(n);
    const to = (x: Node | undefined) => { if (x) this.focus(x); };
    const part = n.part && (e.key === ' ' || e.key === 'Enter') ? partNamed(this.ed, n.part.id) : undefined;
    if (part) { this.own = true; try { selectPart(this.ed, part); } finally { this.own = false; } }
    else if (e.key === ' ' && !this.typing()) { if (n.entry) this.select(n, add); else if (this.kids(n).length) this.expand(n, !this.isOpen(n)); }
    else if (e.key === 'Enter') { if (n.entry) this.go(n); else if (this.kids(n).length) this.expand(n, !this.isOpen(n)); }
    else if (e.ctrlKey || e.metaKey || e.altKey) return;           // Ctrl+K, undo ... as anywhere
    else if (e.key === 'ArrowDown') to(this.visible[i + 1]);
    else if (e.key === 'ArrowUp') to(this.visible[i - 1]);
    else if (e.key === 'Home') to(this.visible[0]);
    else if (e.key === 'End') to(this.visible.at(-1));
    else if (e.key === 'ArrowRight') { if (this.isOpen(n)) to(this.kids(n)[0]); else if (this.kids(n).length) this.expand(n, true); }
    else if (e.key === 'ArrowLeft') { if (this.isOpen(n)) this.expand(n, false); else to(n.parent); }
    else if (e.key.length === 1) this.typeAhead(e.key, i);
    else return;                                                   // Delete, Escape, Tab: as anywhere
    e.preventDefault();
    e.stopPropagation();
  }

  private typing(): boolean { return !!this.typed && performance.now() - this.typedAt < 700; }
  /** Letters typed in a row find the next row whose name starts with them. */
  private typeAhead(key: string, from: number): void {
    this.typed = (this.typing() ? this.typed : '') + fold(key);
    this.typedAt = performance.now();
    const all = this.visible.length, start = this.typed.length > 1 ? from : from + 1;
    for (let k = 0; k < all; k++) {
      const x = this.visible[(start + k) % all]!;
      if (fold(x.title).startsWith(this.typed)) return this.focus(x);
    }
  }

  /** A row by its id, with the branches above it and its own open; null when the house has none. */
  bring(id: string): HTMLElement | null {
    this.fresh();
    const n = this.tree?.byId.get(id);
    if (!n) return null;
    if (this.filtered && !this.filtered.keep.has(n)) { this.input.value = ''; this.filter(); }
    for (let at: Node | undefined = n; at; at = at.parent) if (at.children.length) { this.open.add(at.id); this.shut.delete(at.id); }
    this.render();
    this.rove(n);
    return this.rows.get(n)?.el ?? null;
  }

  private filter(): void {
    if (!this.tree || !this.index) return;
    this.filtered = filterTree(this.tree, this.index, this.input.value);
    this.render();
    this.selection(false);
  }
}

const made = new WeakMap<Editor, Navigator>();
let last: Navigator | undefined;
/** A row of the tree on screen, its branch opened: 'level:site', 'ground:site' (#868). */
export const contentsRow = (id: string): HTMLElement | null => (last?.el.isConnected ? last.bring(id) : null);
/** Put the tree in the panel's body; a tree already there is left alone, with its focus and scroll. */
export function showNavigator(ed: Editor, into: HTMLElement): void {
  let nav = made.get(ed);
  if (!nav) made.set(ed, nav = new Navigator(ed));
  last = nav;
  if (nav.el.parentElement === into) return;
  into.replaceChildren(nav.el);
  nav.show();
}
