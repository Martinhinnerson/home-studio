// The Selection menu in the floating tool bar and the notice that says what is hidden or locked, with the
// buttons that bring it back (#209). The notice stays on screen in every tool and view for as long as
// anything is hidden or locked. What the entries do is in selection-actions.ts.
import { isRoofLevel } from '../core/roof-level.ts';
import { ArrangeMenu } from './arrange-menu.ts';
import type { Draft, Editor } from './editor.ts';
import { menuPreview } from './menu-preview.ts';
import { hideDraft } from './removal.ts';
import { keyText, written } from './shortcuts.ts';
import { wallActions } from './tool-wall-edit.ts';
import { exitRoom, isolatedRoom } from './room-view.ts';
import * as actions from './selection-actions.ts';
import type { SelectTool } from './tools.ts';
import { msg, t, tn } from './i18n.ts';

const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const button = (text: string, run: () => void, key = '') => {
  const b = el('button', '', text) as HTMLButtonElement;
  b.type = 'button';
  if (key) b.append(el('kbd', '', key));
  b.onclick = run;
  return b;
};

export class SelectionBar {
  private open = button(t('Selection'), () => this.show(!!this.menu.hidden));
  private menu = el('div', 'menu');
  private notice = el('div', 'float pill');
  private arrange: ArrangeMenu;
  private walls: HTMLElement;     // offset, extend, trim of one selected wall (#433)
  private more = button('⋯', () => this.menuAt?.(this.more));     // the canvas menu by touch (#332)
  /** main.ts gives this: open the context menu at the button */
  menuAt: ((from: HTMLElement) => void) | null = null;
  private unpreview: () => void;
  /** where the last click was, for "Next object underneath" (a floor point: it stays right when the view moves) */
  private last: [number, number] | null = null;

  constructor(private ed: Editor, private select: SelectTool, private tool: () => string, private setTool: (name: string) => void) {
    this.open.id = 'selection-button';
    this.open.setAttribute('aria-haspopup', 'menu');
    this.open.setAttribute('aria-controls', 'selection-menu');
    this.open.title = t('Select more, hide, isolate, lock or copy the selection');
    this.menu.id = 'selection-menu';
    this.menu.setAttribute('role', 'menu');
    this.menu.setAttribute('aria-label', t('Selection'));
    this.menu.hidden = true;
    this.notice.id = 'object-states';
    this.notice.setAttribute('role', 'status');
    const bar = document.getElementById('context-bar')!;
    bar.insertBefore(this.open, document.getElementById('tool-options'));
    ed.vp.el.append(this.menu, this.notice);
    this.walls = wallActions(ed, 'wall-actions');
    this.walls.hidden = true;
    this.open.after(this.walls);
    this.arrange = new ArrangeMenu(ed, this.open, (copy) => this.drawLine(copy));
    this.more.id = 'more-actions';
    this.more.title = t('More actions');
    this.more.setAttribute('aria-label', t('More actions'));
    this.more.setAttribute('aria-haspopup', 'menu');
    this.open.after(this.more);
    this.menu.addEventListener('keydown', (e) => this.key(e));
    this.unpreview = menuPreview(ed, this.menu, (b) => this.preview(b.dataset.action));
    document.addEventListener('pointerdown', (e) => {
      if (!this.menu.hidden && !this.menu.contains(e.target as Node) && !this.open.contains(e.target as Node)) this.show(false);
      if (e.target === ed.vp.renderer.domElement) this.last = ed.doc ? ed.vp.floorPoint(e) : null;
    }, true);
    this.render();
  }

  /** "Mirror about a line…" (#210): the tool takes the selection as it is. */
  private drawLine(copy: boolean): void {
    const tool = this.mirrorTool?.();
    if (tool) tool.copy = copy;
    this.setTool('mirror-line');
  }
  /** main.ts gives it, so that the panel's "Keep a copy" goes along. */
  mirrorTool?: () => { copy: boolean };

  /** "4 selected: 2 walls, 2 items" */
  summary(): string {
    const words: Record<string, string> = { wall: 'wall', opening: 'opening', room: 'room', item: 'item', stair: 'stair', void: 'void', roof: 'roof', entry: 'other' };
    const n = new Map<string, number>();
    for (const s of this.ed.selected) n.set(words[s.kind], (n.get(words[s.kind]) ?? 0) + 1);
    const NAMES: Record<string, [string, string]> = { wall: [msg('{n} wall'), msg('{n} walls')], opening: [msg('{n} opening'), msg('{n} openings')], room: [msg('{n} room'), msg('{n} rooms')], item: [msg('{n} item'), msg('{n} items')], stair: [msg('{n} stair'), msg('{n} stairs')], void: [msg('{n} floor opening'), msg('{n} floor openings')], roof: [msg('{n} roof'), msg('{n} roofs')], other: [msg('{n} other'), msg('{n} other|many')] };
    return t('{count} selected: {list}', { count: this.ed.selected.length, list: [...n].map(([w, k]) => tn(k, ...NAMES[w]!)).join(', ') });
  }

  /** A shortcut's action ("sel:<name>" in shortcuts.ts). */
  run(name: string): void {
    const ed = this.ed;
    this.show(false);
    if (!ed.doc) return;
    if (name === 'type') actions.selectSameType(ed);
    else if (name === 'room') actions.selectInRoom(ed);
    else if (name === 'hide') actions.hideSelection(ed);
    else if (name === 'isolate') actions.isolateSelection(ed);
    else if (name === 'lock') actions.toggleLock(ed);
    else if (name === 'split') actions.splitAtJoints(ed);
    else if (name === 'restore') { actions.showAll(ed); actions.unlockAll(ed); }
    else if (name === 'next') this.next();
    else if (name === 'box') {
      if (this.tool() !== 'select') this.setTool('select');
      this.select.box.armed = true;
      ed.toast(t('Drag a box in the plan: to the right takes what is inside, to the left what it touches too.'));
    } else if (name === 'delete') document.getElementById('delete')!.click();
  }

  private next(): void {
    if (!this.last) return this.ed.toast(t('Click an object first.'));
    const [x, y] = this.ed.vp.toScreen([this.last[0], this.last[1], this.ed.vp.floorZ()]), r = this.ed.vp.el.getBoundingClientRect();
    actions.cycleAt(this.ed, { clientX: x + r.left, clientY: y + r.top });
  }

  /** What the menu's entry would do to the house (#340). */
  private preview(name: string | undefined): Draft | null {
    if (name === 'hide') return hideDraft(this.ed);
    const split = name === 'split' ? actions.splitPlan(this.ed) : null;
    return split && !('why' in split) ? split.cmds : null;
  }

  private show(on: boolean): void {
    if (on === !this.menu.hidden) return;
    if (!on) this.unpreview();
    const focused = this.menu.contains(document.activeElement);
    if (on) this.fill();
    this.menu.hidden = !on;
    this.open.setAttribute('aria-expanded', String(on));
    if (!on) { if (focused) this.open.focus(); return; }
    // above its button, inside the view
    const v = this.ed.vp.el.getBoundingClientRect(), b = this.open.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(b.left - v.left, v.width - this.menu.offsetWidth - 8)) + 'px';
    this.menu.style.bottom = v.bottom - b.top + 6 + 'px';
    this.menu.style.maxHeight = Math.max(120, b.top - v.top - 14) + 'px';
    this.menu.querySelector('button')?.focus();
  }

  /** The Selection menu's entries, also listed by the command palette (#217). */
  items(): { name: string; label: string; key: string; on: boolean }[] {
    const ed = this.ed;
    const item = (label: string, name: string, on = true) =>
      ({ name, label, key: ({ next: `${written('Alt')}-click`, box: `${written('Shift')}-drag` } as Record<string, string>)[name] ?? keyText(`sel:${name}`), on });
    return [item(t('All of this type'), 'type'), item(t('Everything in this room'), 'room', !!ed.selection && !!actions.selectionRoom(ed)),
      item(t('Add with a box'), 'box', ed.vp.mode === 'plan'), item(t('Next object underneath'), 'next', !!this.last),
      item(t('Hide'), 'hide'), item(t('Show only this'), 'isolate'), item(ed.selection && actions.allLocked(ed) ? t('Unlock') : t('Lock'), 'lock'),
      ...(ed.selected.some((s) => s.kind === 'wall') ? [item(t('Split at joints'), 'split')] : [])];
  }

  /** The other floors the selection can be copied to. */
  copyFloors(): { id: string; name: string; run: () => void }[] {
    const ed = this.ed, floors = (ed.raw?.floors ?? []).filter((f: unknown) => !isRoofLevel(f)) as { id: unknown; name?: string }[];
    if (floors.length < 2 || ed.vp.site || ed.vp.roof) return [];
    return floors.flatMap((f, i) => (i === ed.vp.floor ? [] : [{ id: String(f.id), name: String(f.name ?? f.id), run: () => { this.show(false); actions.copyToFloor(ed, String(f.id)); } }]));
  }

  /** Align, space out and mirror, while several things are selected. */
  arrangements() { return this.arrange.items(); }

  private fill(): void {
    const entry = (i: { name: string; label: string; key: string; on: boolean }) => {
      const b = button(i.label, () => this.run(i.name), i.key);
      b.setAttribute('role', 'menuitem');
      b.dataset.action = i.name;
      b.disabled = !i.on;
      return b;
    };
    this.menu.replaceChildren(el('div', 'head', t('Select')));
    for (const i of this.items()) {
      if (i.name === 'hide' || i.name === 'split') this.menu.append(el('hr'));
      this.menu.append(entry(i));
    }
    const floors = this.copyFloors();
    if (floors.length) {
      this.menu.append(el('hr'), el('div', 'head', t('Copy to floor')));
      for (const f of floors) {
        const b = button(f.name, f.run);
        b.setAttribute('role', 'menuitem');
        b.dataset.floor = f.id;
        this.menu.append(b);
      }
    }
  }

  private key(e: KeyboardEvent): void {
    e.stopPropagation();
    const all = [...this.menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); this.show(false); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus(); }
  }

  /** main.ts calls this with every status update: another tool, selection, model or lock. */
  render(): void {
    const { ed } = this, tool = this.tool();
    this.open.hidden = !ed.selection || tool !== 'select';
    if (this.open.hidden) this.show(false);
    this.more.hidden = this.open.hidden;
    this.walls.hidden = this.open.hidden || ed.selected.length !== 1 || ed.selection!.kind !== 'wall';
    this.arrange.render(!this.open.hidden && (ed.selected.length > 1 || actions.canMirror(ed)));
    const { hidden, locked, isolated } = ed.states;
    const room = isolatedRoom(ed);
    this.notice.hidden = !hidden && !locked && !room;
    const text = `${hidden}|${locked}|${isolated}|${room}`;
    if (this.notice.dataset.state === text) return;
    this.notice.dataset.state = text;
    this.notice.replaceChildren();
    if (room) this.notice.append(el('span', '', t('Showing only {name}', { name: room })), button(t('Show whole house'), () => { exitRoom(ed); }));
    if (hidden) this.notice.append(el('span', '', isolated ? t('Showing only a selection · {hidden} hidden', { hidden }) : t('{hidden} hidden', { hidden })), button(t('Show all'), () => actions.showAll(ed)));
    if (locked) this.notice.append(el('span', '', t('{locked} locked', { locked })), button(t('Unlock all'), () => actions.unlockAll(ed)));
  }
}
