// The Contents tab (#215): the house as a tree (navigator-tree.ts), two-way with the plan and the 3D view. Built the
// first time it is opened; rows exist only for open branches, and a selection or a hidden thing only repaints them.
// Nothing here edits the house: hiding and locking are ObjectStates, as on the canvas.
import type { Editor, Selection } from './editor.ts';
import { elements, hiddenRef, hooks, showEntry, showRef } from './find-select.ts';
import { buildIndex, type Index } from './house-search.ts';
import { fold } from './command-search.ts';
import { buildTree, filterTree, type Node, type Tree } from './navigator-tree.ts';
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

interface Row { el: HTMLElement; node: Node; name: string; twist: HTMLElement; note: HTMLElement; acts: HTMLElement; eye?: HTMLButtonElement; lock?: HTMLButtonElement }

class Navigator {
  readonly el = el('div', 'nav');
  private input = el('input', 'nav-filter', { type: 'search', autocomplete: 'off', spellcheck: 'false' });
  private list = el('div', 'nav-tree', { role: 'tree', 'aria-multiselectable': 'true' });
  private note = el('p', 'nav-note', { role: 'status' });
  private index: Index | null = null;
  private tree: Tree | null = null;
  private rows = new Map<Node, Row>();
  private visible: Node[] = [];
  private open = new Set<string>();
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
    this.el.append(this.input, this.list, this.note);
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
    for (const x of [ed.vp.el, document.querySelector('#views'), document.querySelector('#display-options')]) {
      if (x) watch.observe(x, { attributes: true, attributeFilter: ['class'], subtree: x !== ed.vp.el });
    }
    this.input.addEventListener('input', () => { this.shut.clear(); this.filter(); this.el.closest('#panel-body')?.scrollTo({ top: 0 }); });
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

  private fresh(): void { if (this.stale && this.el.isConnected) this.build(); }

  /** The tab has just been put in the panel. */
  show(): void {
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
    this.index = buildIndex(found.house, this.ed.raw, found.els);
    this.tree = buildTree(found.house, this.index);
    if (this.session !== this.ed.session) {       // another house: from the start, open at the shown floor
      this.session = this.ed.session;
      this.open = new Set([`level:${this.shownLevel()}`]);
      this.input.value = '';
      this.current = null;
      this.lead = null;
    }
    this.filtered = filterTree(this.tree, this.index, this.input.value);
    this.locks = this.ed.states.lockedRefs(this.ed.raw);
    this.painted = this.signature();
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
    a.append(note);
    if (n.children.length) {
      const count = el('span', 'nav-count', { title: tn(n.count, '{n} thing', '{n} things') });
      count.textContent = String(n.count);
      a.append(count);
    }
    row = { el: a, node: n, name: n.title, twist, note, acts };
    if (n.entry) {
      const button = (act: string, pic: string, label: string) => {
        const b = el('button', 'icon-btn nav-act', { type: 'button', tabindex: '-1', 'data-act': act, title: label, 'aria-label': label });
        b.append(icon(pic));
        acts.append(b);
        return b;
      };
      button('go', 'fit', t('Go to {name}', { name: n.title }));
      row.eye = button('eye', 'eye', t('Hide {name}', { name: n.title }));
      row.lock = button('lock', 'unlock', t('Lock {name}', { name: n.title }));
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

  private paint(row: Row): void {
    const n = row.node, states: string[] = [];
    const hidden = this.hidden(n), off = !hidden && this.layerOff(n);
    const locked = this.locked(n);
    let within = 0;
    if (this.ed.states.hidden || this.ed.states.room) {
      const count = (x: Node) => { for (const c of x.children) { if (c.entry && c.entry.group !== 'rooms' && this.hidden(c)) within++; count(c); } };
      count(n);
    }
    if (hidden) states.push(t('hidden'));
    if (off) states.push(t('its layer is off'));
    if (locked) states.push(t('locked'));
    if (within) states.push(t('Hidden: {n}', { n: within }));
    row.el.classList.toggle('nav-hidden', hidden || off);
    row.el.classList.toggle('nav-locked', locked);
    row.note.textContent = within ? t('Hidden: {n}', { n: within }) : '';
    row.el.setAttribute('aria-label', [row.name, ...(n.children.length ? [tn(n.count, '{n} thing', '{n} things')] : []), ...(n.entities.length ? [t('linked to Home Assistant')] : []), ...states].join(', '));
    if (row.eye) {
      const unseen = hidden || off, can = unseen || n.hideable;
      const label = !unseen ? t('Hide {name}', { name: row.name }) : off ? t('Show {name}: its plan layer is off', { name: row.name }) : t('Show {name}', { name: row.name });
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
    return `${s.version}|${s.locked}|${vp.drafting}|${[...vp.hiddenLayers].join()}`;
  }
  private states(): void {
    const now = this.signature();
    if (now === this.painted) return;
    this.painted = now;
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

  private eye(n: Node): void {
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
    if (act === 'eye') return this.eye(n);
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
    if (e.key === ' ' && !this.typing()) { if (n.entry) this.select(n, add); else if (this.kids(n).length) this.expand(n, !this.isOpen(n)); }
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

  private filter(): void {
    if (!this.tree || !this.index) return;
    this.filtered = filterTree(this.tree, this.index, this.input.value);
    this.render();
    this.selection(false);
  }
}

const made = new WeakMap<Editor, Navigator>();
/** Put the tree in the panel's body; a tree already there is left alone, with its focus and scroll. */
export function showNavigator(ed: Editor, into: HTMLElement): void {
  let nav = made.get(ed);
  if (!nav) made.set(ed, nav = new Navigator(ed));
  if (nav.el.parentElement === into) return;
  into.replaceChildren(nav.el);
  nav.show();
}
