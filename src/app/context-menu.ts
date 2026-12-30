// The canvas context menu (#332): right click, the Menu key or Shift+F10, and the "more" button in the tool bar
// (touch: a long press already drags). Right dragging still moves the view. Which entries apply is in
// context-entries.ts; every one of them runs the action the rest of the editor uses.
import { menuEntries, typeAhead, type Entry, type MenuContext } from './context-entries.ts';
import type { EditCommand } from './commands.ts';
import { flipCommands, flipDoor } from './door-flip.ts';
import type { Draft, Editor, Selection } from './editor.ts';
import { itemPlace } from './edits.ts';
import { MOVE_PX } from './gesture.ts';
import { isPointSelection } from './electrical-view.ts';
import { menuPreview } from './menu-preview.ts';
import { isPlantingPath } from './planting-logic.ts';
import { placeSafeMenu } from './safe-area.ts';
import { hideDraft } from './removal.ts';
import { exitRoom, isIsolated, isolateRoom } from './room-view.ts';
import * as actions from './selection-actions.ts';
import { visibleObjects } from './selection-draw.ts';
import { refOf } from './selection-set.ts';
import { startWallEdit } from './tool-wall-edit.ts';
import { automatable } from './automation-start.ts';
import { t } from './i18n.ts';
import { pointEdit } from './point-edit.ts';
import { copyRoofCommands, selectedRoof } from './roof-actions.ts';
import { keyText, written } from './shortcuts.ts';
import { canEditPiece, editPiece } from './piece-open.ts';
import { replaceable, startReplace } from './replace-item.ts';
import { drawableUid, makeDrawnArea } from './drawn-area.ts';
import { dropCommands, dropPieces, hanging } from './drop-piece.ts';
import { canMakeComponent, makeComponentFromSelection } from './component-actions.ts';

export interface MenuDeps {
  /** the canvas takes a menu now: the Select tool, no drag, render or typed length */
  ready: () => boolean;
  tool: () => string;
  /** what a click at this point would take, floors and ground too */
  thingAt: (ev: MouseEvent) => Selection | null;
  duplicate: () => void;
  turn: (deg: number) => void;
  remove: () => void;
  fit: () => void;
  fitSelection: () => void;
  /** null: nothing was copied */
  paste: null | ((at: PointerEvent | null) => void);
  canPaste: () => boolean;
  measure: () => void;
  /** start an automation draft from the selected thing (#286) */
  automate: () => void;
  properties: () => void;
  mergeRoom: () => void;
  splitRoom: () => void;
  /** a door or window on the wall under the pointer; returns why not */
  addOpening: (kind: 'door' | 'window', at: PointerEvent) => string | null;
  selectionAction: (name: string) => void;
  /** what turn, Delete and Paste would run, previewed while the entry is pointed at (#340) */
  turned: (deg: number) => EditCommand[];
  deletion: () => Draft | null;
  pasted: (at: PointerEvent | null) => EditCommand[] | null;
}


/** `preview`: what running it would do, for an entry that changes geometry, at once and undoably (#340) */
interface Action { label: string; key?: string; run: () => void; preview?: () => Draft | null }

export interface ContextMenu {
  /** close when the tool, view, floor or selection is not what the menu was opened on */
  sync(): void;
  close(): void;
  /** at a button (the tool bar's "more"), for the selection */
  openAt(el: HTMLElement): void;
  /** the same actions for the command palette (#217): which apply to the selection now, and which a lock holds */
  commands(ids: string[]): { id: string; label: string; key?: string; run: () => void; applies: boolean; held: boolean }[];
}

export function mountContextMenu(ed: Editor, deps: MenuDeps): ContextMenu {
  const canvas = ed.vp.renderer.domElement;
  const menu = document.createElement('div');
  menu.id = 'context-menu';
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', t('Actions'));
  menu.hidden = true;
  document.body.append(menu);
  let pointed: PointerEvent | null = null;       // the click the menu was opened at
  const unpreview = menuPreview(ed, menu, (b) => action(b.dataset.action!, pointed).preview?.() ?? null);
  let opened = '', byPointer = false, typed = '', typedAt = 0;

  const signature = () => [deps.tool(), ed.vp.mode, ed.vp.floor, ed.vp.site, ed.vp.roof, ed.session, ...ed.selected.map(refOf)].join('|');

  function close(focus = menu.contains(document.activeElement)): void {
    if (menu.hidden) return;
    unpreview();
    menu.hidden = true;
    menu.replaceChildren();
    if (focus) {
      if (byPointer) canvas.dataset.pointer = '';          // no keyboard focus ring after a mouse or touch
      canvas.focus({ preventScroll: true });
    }
  }

  function context(on: MenuContext['on'], at: PointerEvent | null): MenuContext {
    const sels = on === 'selection' ? ed.selected : [], s = sels[0];
    const value: any = s && sels.length === 1 ? ed.doc!.get(s.path) : null;
    const walls = new Set(sels.filter((x) => x.kind === 'wall').map(refOf));
    const copies = (x: Selection) => !ed.vp.roof && x.kind !== 'room' && x.kind !== 'roof' && !isPlantingPath(x.path)
      && (x.kind !== 'opening' || walls.has(x.wall!)) && (isPointSelection(x) || !!x.uid || /^[^.\s]+\.\w+\[\d+\](\.openings\[\d+\])?$/.test(refOf(x)));
    const held = sels.filter((x) => ed.states.isLocked(x.path)).length;
    const roof = on === 'selection' ? selectedRoof(ed) : null;
    const edit = sels.length === 1 ? pointEdit(ed) : undefined, pts = edit?.points();
    return {
      on,
      kinds: sels.map((x) => x.kind),
      opening: s?.kind === 'opening' ? String(value?.type ?? 'window') : undefined,
      duplicable: sels.some(copies) || (!!roof && !roof.follows),
      turnable: (!!roof && !roof.follows) || !!value && sels.length === 1 && ((s!.kind === 'item' && !!s!.uid && !!itemPlace(value)) || !!edit?.turnable()),
      point: (pts && (at && edit!.under(at) || (pts.chosen !== null ? 'point' : null))) || undefined,
      fewest: !!pts && pts.count <= pts.min,
      locked: !held ? 'none' : held === sels.length ? 'all' : 'some',
      level: ed.vp.site ? 'site' : ed.vp.roof ? 'roof' : 'floor',
      hidden: ed.states.hidden,
      isolated: !!ed.states.room,
      thisRoom: !!s && isIsolated(ed, s),
      canPaste: deps.canPaste(),
      atPoint: !!at,
      automatable: on === 'selection' && sels.length === 1 && automatable(ed, s!),
      piece: on === 'selection' && canEditPiece(ed),
      replaceable: on === 'selection' && !!replaceable(ed),
      droppable: on === 'selection' && hanging(ed).length > 0,
      drawable: on === 'selection' && !!drawableUid(ed),
      componentable: on === 'selection' && canMakeComponent(ed),
    };
  }

  function action(id: string, at: PointerEvent | null): Action {
    const s = ed.selection!;
    const turn = (deg: number) => () => deps.turn(deg);
    const flip = (what: 'hinge' | 'swing') => () => flipCommands(ed, what);
    const split = () => { const p = actions.splitPlan(ed); return 'why' in p ? null : p.cmds; };
    const opening = (kind: 'door' | 'window') => () => { const why = deps.addOpening(kind, at!); if (why) ed.toast(why); };
    switch (id) {
      case 'paste': return { label: t('Paste'), key: written('Mod+V'), run: () => deps.paste?.(at), preview: () => deps.pasted(at) };
      case 'fit': return { label: ed.vp.site ? t('Fit the whole plot') : t('Fit the floor'), key: keyText('fit'), run: deps.fit };
      case 'show-all': return { label: t('Show all'), run: () => actions.showAll(ed) };
      case 'whole-house': return { label: t('Show whole house'), key: 'Esc', run: () => { exitRoom(ed); } };
      case 'measure': return { label: t('Measure'), key: keyText('tool:measure'), run: deps.measure };
      case 'isolate-room': return { label: t('Isolate room'), run: () => { isolateRoom(ed, s); } };
      case 'rename': return { label: t('Rename'), run: () => { deps.properties(); const i = document.getElementById(`prop-${[...s.path, 'name'].join('-')}`) as HTMLInputElement | null; i?.focus(); i?.select(); } };
      case 'split-room': return { label: t('Split room'), run: deps.splitRoom };
      case 'merge-room': return { label: t('Merge with…'), run: deps.mergeRoom };
      case 'add-door': return { label: t('Add door here'), run: opening('door') };
      case 'add-window': return { label: t('Add window here'), run: opening('window') };
      case 'offset': return { label: t('Offset|wall'), run: () => startWallEdit(ed, 'offset') };
      case 'extend': return { label: t('Extend|wall'), run: () => startWallEdit(ed, 'extend') };
      case 'trim': return { label: t('Trim|wall'), run: () => startWallEdit(ed, 'trim') };
      case 'split-joints': return { label: t('Split at joints'), run: () => deps.selectionAction('split'), preview: split };
      case 'flip-hinge': return { label: t('Flip hinge'), key: 'X', run: () => { flipDoor(ed, 'hinge'); }, preview: flip('hinge') };
      case 'flip-swing': return { label: t('Flip swing'), key: written('Shift+X'), run: () => { flipDoor(ed, 'swing'); }, preview: flip('swing') };
      case 'select-wall': return { label: t('Select wall'), run: () => ed.select(ed.selectionFrom({ src: s.wall })) };
      case 'add-point': return { label: t('Add a point here'), run: () => pointEdit(ed)?.add(at) };
      case 'remove-point': return { label: t('Remove this point'), key: 'Del', run: () => pointEdit(ed)?.remove(at) };
      case 'turn': return { label: t('Turn 90°'), key: 'R', run: turn(90), preview: () => deps.turned(90) };
      case 'turn-back': return { label: t('Turn −90°'), key: written('Shift+R'), run: turn(-90), preview: () => deps.turned(-90) };
      case 'duplicate': return { label: t('Duplicate'), key: written('Mod+D'), run: deps.duplicate, preview: () => selectedRoof(ed) ? copyRoofCommands(ed) : actions.duplicateCommands(ed) };
      case 'delete': return { label: t('Delete'), key: 'Del', run: deps.remove, preview: deps.deletion };
      case 'hide': return { label: t('Hide'), key: keyText('sel:hide'), run: () => deps.selectionAction('hide'), preview: () => hideDraft(ed) };
      case 'isolate': return { label: t('Show only this'), key: keyText('sel:isolate'), run: () => deps.selectionAction('isolate') };
      case 'lock': return { label: t('Lock'), key: keyText('sel:lock'), run: () => deps.selectionAction('lock') };
      case 'unlock': return { label: t('Unlock'), key: keyText('sel:lock'), run: () => deps.selectionAction('lock') };
      case 'edit-roof': return { label: t('Edit roof'), run: () => ed.openRoof(s) };
      case 'edit-piece': return { label: t('Edit piece…'), run: () => editPiece(ed) };
      case 'drop-down': return { label: t('Put it down'), run: () => dropPieces(ed, hanging(ed)), preview: () => dropCommands(hanging(ed)) };
      case 'make-drawn': return { label: t('Make it a drawn area'), run: () => makeDrawnArea(ed, drawableUid(ed)!) };
      case 'replace': return { label: t('Replace with…'), run: () => startReplace(ed) };
      case 'make-component': return { label: t('Make a component from this…'), run: () => { void makeComponentFromSelection(ed); } };
      case 'automate': return { label: t('Automation with this…'), run: deps.automate };
      case 'frame': return { label: t('Fit the selection'), key: keyText('fit-selection'), run: deps.fitSelection };
      default: return { label: t('Properties'), run: deps.properties };
    }
  }

  function item(e: Entry, at: PointerEvent | null): HTMLButtonElement {
    const a = action(e.id, at);
    const b = document.createElement('button');
    b.type = 'button';
    b.tabIndex = -1;
    b.setAttribute('role', 'menuitem');
    b.dataset.action = e.id;
    const label = document.createElement('span');
    label.className = 'menu-label';
    label.textContent = a.label;
    b.append(label);
    if (a.key) { const k = document.createElement('kbd'); k.textContent = a.key; b.append(k); }
    if (e.held) {                                    // still reached by the keyboard, so the reason can be read
      b.setAttribute('aria-disabled', 'true');
      b.title = t('Locked. Unlock it to change it.');
    }
    b.onclick = () => {
      if (e.held) return;
      close(true);
      a.run();
    };
    return b;
  }

  /** Show the menu at (x, y) of the window; `at` is the click, when the pointer opened it. */
  function open(on: MenuContext['on'], x: number, y: number, at: PointerEvent | null, pointer: boolean): void {
    close(false);
    const entries = menuEntries(context(on, at));
    let group = entries[0]?.group;
    for (const e of entries) {
      if (e.group !== group) { menu.append(document.createElement('hr')); group = e.group; }
      menu.append(item(e, at));
    }
    byPointer = pointer;
    pointed = at;
    opened = signature();
    typed = '';
    menu.hidden = false;
    menu.style.left = menu.style.top = '0px';
    const p = placeSafeMenu(x, y, menu.offsetWidth, menu.offsetHeight);
    menu.style.left = p.left + 'px';
    menu.style.top = p.top + 'px';
    menu.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }

  // --- right click: a press that does not travel. A right drag stays the camera's -----------------
  let press: { id: number; x: number; y: number; travel: number } | null = null;
  canvas.addEventListener('pointerdown', (ev) => {
    press = ev.button === 2 && ev.buttons === 2 && ed.doc && !ed.error && deps.ready() ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY, travel: 0 } : null;
  });
  const travel = (ev: PointerEvent) => { if (press?.id === ev.pointerId) press.travel = Math.max(press.travel, Math.hypot(ev.clientX - press.x, ev.clientY - press.y)); };
  window.addEventListener('pointermove', travel, true);
  window.addEventListener('pointerup', (ev) => {
    travel(ev);
    const p = press;
    if (!p || p.id !== ev.pointerId || ev.button !== 2) return;
    press = null;
    if (p.travel > MOVE_PX || !deps.ready()) return;
    const thing = deps.thingAt(ev);
    if (thing) {
      const ref = refOf(thing);
      if (!ed.selected.some((x) => refOf(x) === ref)) ed.select(thing);
    }
    open(thing ? 'selection' : 'empty', ev.clientX, ev.clientY, ev, true);
  }, true);
  window.addEventListener('pointercancel', () => { press = null; }, true);
  menu.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // --- the Menu key and Shift+F10: at the selection ----------------------------------------------
  function atSelection(): [number, number] {
    const rect = canvas.getBoundingClientRect(), refs = new Set(ed.selected.map(refOf));
    const points = visibleObjects(ed).filter((o) => refs.has(o.ref)).flatMap((o) => o.polys.flat());
    if (!points.length) return [rect.left + rect.width / 2, rect.top + rect.height / 2];
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const [x, y] = ed.vp.toScreen([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, ed.vp.floorZ()]);
    return [rect.left + Math.max(0, Math.min(x, rect.width)), rect.top + Math.max(0, Math.min(y, rect.height))];
  }
  window.addEventListener('keydown', (e) => {
    if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target !== canvas && e.target !== document.body) return;      // a field or button keeps the browser's menu
    if (!ed.doc || ed.error || !deps.ready()) return;
    e.preventDefault();
    e.stopPropagation();
    open(ed.selection ? 'selection' : 'empty', ...atSelection(), null, false);
  }, true);

  // --- the menu's own keys ------------------------------------------------------------------------
  menu.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) return close(true);          // undo, save and the like: the editor's
    e.stopPropagation();
    const all = [...menu.querySelectorAll<HTMLButtonElement>('button')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (k: number) => { e.preventDefault(); all[(k + all.length) % all.length]?.focus(); };
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(true); }
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      typed = performance.now() - typedAt < 600 ? typed + e.key : e.key;
      typedAt = performance.now();
      const next = typeAhead(all.map((b) => b.querySelector('.menu-label')!.textContent!), i, typed);
      if (next >= 0) all[next]!.focus();
    }
    // Enter and Space press the focused button themselves
  });
  menu.addEventListener('keyup', (e) => e.stopPropagation());

  // --- what closes it -----------------------------------------------------------------------------
  const outside = (ev: Event) => !menu.hidden && !menu.contains(ev.target as Node);
  document.addEventListener('pointerdown', (ev) => { if (outside(ev)) close(); }, true);
  for (const type of ['wheel', 'scroll']) document.addEventListener(type, (ev) => { if (outside(ev)) close(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => close());
  window.addEventListener('blur', () => close(false));
  menu.addEventListener('focusout', (ev) => { if (ev.relatedTarget && !menu.contains(ev.relatedTarget as Node)) close(false); });
  ed.on((what) => { if (what === 'doc') close(); });       // an edit, undo or redo

  return {
    sync: () => { if (!menu.hidden && (signature() !== opened || !deps.ready())) close(); },
    close: () => close(),
    commands: (ids) => {
      const entries = ed.doc && ed.selection ? menuEntries(context('selection', null)) : [];
      return ids.map((id) => {
        const e = entries.find((x) => x.id === id);
        return { id, ...action(id, null), applies: !!e, held: !!e?.held };
      });
    },
    openAt: (el) => {
      if (!menu.hidden) return close(true);
      if (!ed.selection || !deps.ready()) return;
      const r = el.getBoundingClientRect();
      open('selection', r.left, r.top - 4, null, true);
    },
  };
}
