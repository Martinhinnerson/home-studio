// The trail under the inspector's title (#338), in place of the plain floor line. Each step selects what it names
// and outlines it while pointed at; one that cannot be selected says why.
import type { Editor, Selection } from './editor.ts';
import { describe, floorName } from './inspector.ts';
import { byRef } from './selection-actions.ts';
import { floorObjects, refOf, type PlanObject } from './selection-set.ts';
import { ancestors, shared } from './trail.ts';
import { t } from './i18n.ts';

/** `toFloor`: show the floor (null: the site) with nothing selected, and the House tab. */
export function trail(ed: Editor, s: Selection, toFloor: (fi: number | null) => void): HTMLElement {
  const nav = document.createElement('nav');
  nav.className = 'trail';
  nav.setAttribute('aria-label', t('Where it is'));
  const list = nav.appendChild(document.createElement('ol'));
  const step = (child: HTMLElement) => list.appendChild(document.createElement('li')).append(child);
  const here = (text: string) => {
    const x = document.createElement('span');
    x.textContent = text;
    x.tabIndex = -1;
    x.setAttribute('aria-current', 'location');
    step(x);
  };
  const button = (text: string, go: () => void, why: string | null, over?: Selection) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', text);
    if (why) { b.setAttribute('aria-disabled', 'true'); b.title = why; }
    else b.title = t('Select {name}', { name: text });
    b.onclick = (ev) => {
      if (why) return;
      const keyboard = ev.detail === 0;
      go();
      if (keyboard) document.querySelector<HTMLElement>('#properties .trail [aria-current]')?.focus();
    };
    if (over && !why) {
      b.onmouseenter = b.onfocus = () => ed.hover(over);
      b.onmouseleave = b.onblur = () => ed.hover(null);
    }
    step(b);
  };

  // One floor's things share their ancestors; things on different floors share only what the first one stands on.
  const several = ed.selected.length > 1;
  const onFloor = s.path[0] === 'floors', fi = onFloor ? Number(s.path[1]) : null;
  const together = !several || ed.selected.every((x) => (x.path[0] === 'floors' ? Number(x.path[1]) : null) === fi);
  if (together) {
    const root = fi === null ? t('Whole plot') : floorName(ed, s);
    button(root, () => toFloor(fi), null);
    const floor = fi === null ? null : ed.house?.floors[fi];
    let refs: string[] = [], objects: PlanObject[] = [];
    if (floor) {
      objects = floorObjects(ed.raw, floor, fi!);
      refs = shared(ed.selected.map((x) => ancestors(ed.raw, floor, fi!, x, objects)));
    }
    for (const ref of refs) {
      const up = byRef(ed, ref);
      if (up) button(describe(ed, up).title, () => ed.select(up), unreachable(ed, ref, objects.find((o) => o.ref === ref)), up);
    }
  }
  if (!several) here(describe(ed, s).title);
  return nav;

  function unreachable(ed: Editor, ref: string, object?: PlanObject): string | null {
    if (ed.states.hides(ref)) return ed.states.room ? t('Not shown while only {name} is shown', { name: ed.states.room.name }) : t('Hidden. “Show all” brings it back.');
    if (object && object.layer !== 'site' && ed.vp.mode === 'plan' && ed.vp.hiddenLayers.has(object.layer)) return t('Its layer is switched off in Layers');
    return null;
  }
}

/** What the old floor line said beyond the floor and the trail: the type of a named thing, which side, a height. */
export function beyondTrail(ed: Editor, s: Selection, where: string): string {
  const said = new Set([floorName(ed, s), t('Whole plot'), t('Room')]);
  return where.split(' · ').filter((p) => p && !said.has(p) && !(s.kind === 'opening' && p.startsWith('in '))).join(' · ');
}
