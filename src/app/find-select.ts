// What Find and the collections share (#427): names for things as people read them, Home Assistant's states, and
// selecting a list of element ids on screen. Selecting never edits the house.
import { Box3, Vector3 } from 'three';
import type { House } from '../core/spec.ts';
import { houseElements, snapshotStates, type Element, type Filter } from '../core/spatial-filter.ts';
import { elementRef } from './collection-data.ts';
import type { Editor, Selection } from './editor.ts';
import { haEntities } from './ha-data.ts';
import type { Entry } from './house-search.ts';
import { bringBack } from './part-states-ui.ts';
import { exitRoom } from './room-view.ts';
import { byRef } from './selection-actions.ts';
import { refOf } from './selection-set.ts';
import { docHouse } from './tool-roof.ts';
import { t, tn } from './i18n.ts';

/** What main.ts does for Find: show a floor ('site': the garden, 'roof') and take a tool; switch on the plan layer of a
 *  selection (returns what to say, or ''); list where a material is used. */
export interface FindHooks { goTo: (floor: string) => void; shownFloor: () => string | undefined; setTool: (name: string) => void; reveal: (s: Selection) => string; material: (id: string) => void }
export let hooks: FindHooks;
export const setHooks = (h: FindHooks): void => { hooks = h; };

/** The house as it is now (ed.house is the last built one) and its elements. */
export function elements(ed: Editor): { house: House; els: Element[] } | null {
  const house = docHouse(ed);
  if (!house) return null;
  let els = elementsOf.get(house);
  if (!els) elementsOf.set(house, els = houseElements(house, ed.raw));        // the tree and the lists under it read them for the same house
  return { house, els };
}
const elementsOf = new WeakMap<House, Element[]>();

export const usesStates = (f: Filter): boolean => !!f.state?.length || (!!f.with && usesStates(f.with)) || (!!f.without && usesStates(f.without));

let states: Map<string, string> | undefined, asked = false;
/** Entity states from the server's entity list, when there is one. `loaded` runs once they arrive. */
export function haStates(loaded: () => void): Map<string, string> | undefined {
  if (!asked) {
    asked = true;
    void haEntities().then((snapshot) => { if (snapshot) { states = snapshotStates([snapshot]); loaded(); } });
  }
  return states;
}

export const floorName = (ed: Editor, id: string): string => (id === 'site' ? t('Whole plot') : String(docHouse(ed)?.floors.find((f) => f.id === id)?.name ?? id));
export const roomName = (els: Element[], id: string): string => els.find((e) => e.id === id)?.name ?? id;

const KIND: Record<string, string> = { window: t('Window'), door: t('Door'), opening: t('Opening'), lamp: t('Lamp'), room: t('Room'), sensor: t('Sensor'), device: t('Device') };
/** A thing's own name, else its type, else what it is. */
export function elementName(ed: Editor, e: { id: string; kind: string; name: string }): string {
  const item = ed.doc?.findItem(e.id)?.item as { name?: string; type?: string; kind?: string } | undefined;
  if (item) return String(item.name ?? (e.kind === 'lamp' ? KIND.lamp : String(item.kind ?? item.type ?? e.id).replace(/_/g, ' ')));
  return e.name === e.id || /^[a-z_]+\.[a-z0-9_]+$/.test(e.name) ? KIND[e.kind] ?? e.id : e.name;   // never an entity
}
/** "Kitchen · Ground floor" */
export const placeOf = (ed: Editor, els: Element[], e: { id: string; floor: string; room?: string }): string =>
  [e.room && e.room !== e.id ? roomName(els, e.room) : undefined, floorName(ed, e.floor)].filter(Boolean).join(' · ');

function selectionOf(ed: Editor, e: Element): Selection | null {
  if (!ed.doc) return null;
  // a room's own temperature or humidity binding shows as its room
  const ref = elementRef(ed.doc, e) ?? e.src?.replace(/(\.rooms\[\d+\])\..*$/, '$1');
  return ref ? byRef(ed, ref) : null;
}

/** The selected things as element ids, and how many of them a collection cannot hold (walls, stairs, roofs…). */
export function selectedIds(ed: Editor, els: Element[]): { ids: string[]; other: number } {
  if (!ed.selected.length) return { ids: [], other: 0 };
  const byKey = new Map<string, string>();
  for (const e of els) { const ref = ed.doc && elementRef(ed.doc, e); if (ref) byKey.set(ref, e.id); }
  const ids: string[] = [];
  let other = 0;
  for (const s of ed.selected) { const id = byKey.get(refOf(s)); if (id) ids.push(id); else other++; }
  return { ids, other };
}

function take(ed: Editor, sels: Selection[]): void {
  hooks.setTool('select');
  ed.select(sels[0] ?? null, sels.slice(1));
}

/** Show the thing's floor, select it and frame it with some of the house around it. */
export function showOne(ed: Editor, e: Element): void {
  hooks.goTo(e.floor);
  const sel = selectionOf(ed, e);
  if (!sel) return ed.toast(t('That cannot be selected on screen.'));
  take(ed, [sel]);
  const z = ed.vp.floorZ(), [x, y] = e.at;
  ed.vp.frame(new Box3(new Vector3(x - 3, y - 3, z), new Vector3(x + 3, y + 3, z + 1)));
}

/** Hidden itself, or with the wall it is on. */
export const hiddenRef = (ed: Editor, ref: string | undefined): boolean => ed.states.hides(ref) || ed.states.hides(ref?.replace(/\.(openings|electrical)\[\d+\]$/, ''));

/** Show a hidden thing again, only it, without touching what else is hidden; an isolated room is left first. Returns
 *  what to say. */
export function showRef(ed: Editor, sel: Selection, ref: string): string[] {
  const said: string[] = [];
  const back = bringBack(ed, ref);      // not in the house as it is shown: today's or the planned one (#935)
  if (back) said.push(back);
  if (ed.states.out(ref)) return said;
  const hidden = () => hiddenRef(ed, ref);
  if (hidden() && ed.states.room) { exitRoom(ed); said.push(t('The whole house is shown again.')); }
  if (hidden()) {
    ed.states.show(ed.raw, sel.path[4] ? sel.path.slice(0, 4) : sel.path);
    ed.rebuild();
    said.push(t('It was hidden and is shown again.'));
  }
  return said;
}

/** A search result: show its level, make it visible, select it and frame it. The house is not edited. */
export function showEntry(ed: Editor, e: Entry): void {
  if (e.material) return hooks.material(e.material);
  if (!e.level || !e.ref) return;
  hooks.goTo(e.level);
  const sel = byRef(ed, e.ref);
  if (!sel) return ed.toast(t('That cannot be selected on screen.'));
  const said = showRef(ed, sel, e.ref);
  take(ed, [sel]);
  said.push(hooks.reveal(sel));
  if (e.box) {
    // some of the house around it, more for something large
    const [x0, y0, x1, y1] = e.box, x = (x0 + x1) / 2, y = (y0 + y1) / 2, hx = Math.max(3, (x1 - x0) / 2 + 0.6), hy = Math.max(3, (y1 - y0) / 2 + 0.6);
    const z = ed.vp.floorZ();
    ed.vp.frame(new Box3(new Vector3(x - hx, y - hy, z), new Vector3(x + hx, y + hy, z + (e.level === 'roof' ? 4 : 1))));
  }
  const text = said.filter(Boolean).join(' ');
  if (text) ed.toast(text);
}

/** A normal multiple selection of those on the shown floor; says how many are elsewhere. With none here, the floor
 *  with the most of them is shown first. */
export function showMany(ed: Editor, list: Element[]): void {
  if (!list.length) return ed.toast(t('There is nothing to select.'));
  let floor = hooks.shownFloor(), moved = false;
  if (!list.some((e) => e.floor === floor)) {
    const count = (f: string) => list.filter((e) => e.floor === f).length;
    floor = list.map((e) => e.floor).sort((a, b) => count(b) - count(a))[0]!;
    moved = true;
  }
  hooks.goTo(floor!);
  const here = list.filter((e) => e.floor === floor), sels = here.map((e) => selectionOf(ed, e)).filter((s): s is Selection => !!s);
  take(ed, sels);
  const away = list.length - here.length;
  const said = [moved ? t('{n} selected on {floor}', { n: sels.length, floor: floorName(ed, floor!) }) : t('{n} selected', { n: sels.length })];
  if (away) said.push(tn(away, '{n} is on other floors', '{n} are on other floors'));
  ed.toast(said.join(' · '));
}
