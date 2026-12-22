// The outlines of a multiple selection's other things (#209): their footprints, in the selection's own
// stroke. They are drawn again only when something changed, not at every step of a drag.
import { Group } from 'three';
import type { Editor, Selection } from './editor.ts';
import { selectionPrism } from './overlay.ts';
import { floorObjects, refOf, siteObjects, type P, type PlanObject } from './selection-set.ts';

/** The objects of the level being viewed, without the hidden ones and the plan's hidden layers. */
export function visibleObjects(ed: Editor): PlanObject[] {
  const house = ed.house, vp = ed.vp;
  if (!house || !ed.doc) return [];
  const floor = house.floors[vp.floor];
  const all = vp.site ? siteObjects(house) : floor ? floorObjects(ed.raw, floor, vp.floor) : [];
  return all.filter((o) => !ed.states.hides(o.ref) && !(vp.mode === 'plan' && o.layer !== 'site' && vp.hiddenLayers.has(o.layer)));
}

/** The footprints of selected things on this level, by ref. */
export function footprints(ed: Editor, sels: Selection[]): Map<string, P[][]> {
  const want = new Set(sels.map(refOf));
  return new Map(want.size ? visibleObjects(ed).filter((o) => want.has(o.ref)).map((o) => [o.ref, o.polys]) : []);
}

const drawn = new WeakMap<Editor, string>();
export function drawExtras(ed: Editor, extras: Selection[]): void {
  const vp = ed.vp;
  const key = extras.length && ed.house ? [ed.revision, ed.lastBuild?.revision, vp.mode, vp.site, vp.floor, ed.states.hidden, ...extras.map(refOf)].join('|') : '';
  if ((drawn.get(ed) ?? '') === key) return;
  drawn.set(ed, key);
  if (!key) return ed.overlay.set('selection-extra', null);
  const z = (vp.site ? ed.house!.site.grade : vp.floorZ()) + 0.02;
  const cut = vp.mode === 'plan' ? 0 : ed.house!.floors[vp.floor]?.cut ?? 0;
  const group = new Group();
  for (const [ref, polys] of footprints(ed, extras)) for (const p of polys) group.add(selectionPrism(p, z, /\.walls\[\d+\]$/.test(ref) ? z + cut : z));
  ed.overlay.set('selection-extra', group);
}
