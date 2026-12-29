// "How far round the house" (#894): one choice for how far the neighbours, the ground with its map and the open water
// are drawn, in Show ▸ Around it and in Live. Kept in this browser as its neighbours are (render-map.ts), never in the
// house. Under it: that the saved buildings do not reach that far, with a button that asks and then fetches them
// (neighbour-rows.ts), and that only the nearest are drawn where there are very many.
import { lenText } from '../core/display-units.ts';
import { reachOf } from '../core/neighbour-merge.ts';
import { contextBuildings } from '../core/geo.ts';
import { AROUND_STEPS, contextReach, MOST_NEIGHBOURS, neighboursWithin } from '../viewer/around.ts';
import { NEIGHBOUR_FADE, plotRing } from '../viewer/neighbours.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { neighbourFileVersion } from './neighbour-file.ts';
import { contents, fetchNeighbours } from './neighbour-rows.ts';
import { h } from './panel.ts';
import { MOST_RADIUS } from './place-map-data.ts';
import { setAroundDistance, surroundChoice } from './render-map.ts';

/** What is said under the choice: buildings missing further out than `reach`, or more of them than are drawn. */
export interface AroundNote { reach?: number; total?: number }

const notes = new WeakMap<object, { key: string; note: Promise<AroundNote> }>();
/** Read from the house's own file; nothing is fetched. */
export function aroundNote(ed: Editor): Promise<AroundNote> {
  const source = ed.source, s = ed.house?.site, { distance, neighbours } = surroundChoice();
  if (!source || !s?.context || !s.geo || !neighbours) return Promise.resolve({});
  const { geo, plot, context } = s, key = JSON.stringify([context, geo, plot, s.parcel?.outline, distance, neighbourFileVersion()]), last = notes.get(source);
  if (last?.key === key) return last.note;
  const note = contents(source, context).then((file): AroundNote => {
    const reach = Math.round(reachOf(file, geo));
    const { total } = neighboursWithin(contextBuildings(file, geo, { plot, radius: contextReach(distance, geo.anchor, plot) }), plotRing({ parcel: s.parcel?.outline, plot, footprint: s.footprint }), distance ?? NEIGHBOUR_FADE);
    return { ...(distance !== null && reach < Math.min(distance, MOST_RADIUS) && { reach }), ...(total > MOST_NEIGHBOURS && { total }) };
  }).catch(() => ({}));                                        // House settings ▸ Place on map says that it cannot be read
  notes.set(source, { key, note });
  return note;
}

export interface DistanceRow { label: HTMLElement; select: HTMLSelectElement; note: HTMLElement; fill(): void }

/** The label, the choice and the note under it. `mark`: the panel's own data attribute; `fetched`: a new file is there. */
export function distanceRow(ed: Editor, mark: 'data-around' | 'data-surround', fetched: () => void = () => {}): DistanceRow {
  const select = h('select', { [mark]: 'distance' }) as HTMLSelectElement;
  const label = h('label', { title: t('How far from the edge of the plot the neighbouring buildings, the ground, its map and open water are drawn before they fade out. Standard: each its usual distance. Kept in this browser.') }, t('How far round the house'));
  const note = h('div', { class: 'around-note muted', role: 'status', [mark]: 'distance-note', hidden: '' });
  select.setAttribute('aria-label', t('How far round the house'));
  select.onchange = () => setAroundDistance(select.value ? Number(select.value) : null);
  let turn = 0;
  const fill = (): void => {
    const { distance } = surroundChoice();
    const steps = [...new Set([...AROUND_STEPS, ...(distance === null ? [] : [distance])])].sort((a, b) => a - b);
    const options = [['', t('Standard')], ...steps.map((m) => [String(m), lenText(m, 0)])] as [string, string][];
    if ([...select.options].map((o) => o.value + o.text).join() !== options.map(([v, l]) => v + l).join()) select.replaceChildren(...options.map(([v, l]) => new Option(l, v)));
    select.value = distance === null ? '' : String(distance);
    const mine = ++turn;
    void aroundNote(ed).then(({ reach, total }) => {
      if (mine !== turn) return;
      const parts: (Node | string)[] = [];
      if (reach !== undefined) {
        const go = h('button', { type: 'button', class: 'link', [mark]: 'fetch-further' }, t('Fetch further out…')) as HTMLButtonElement;
        go.onclick = () => void fetchNeighbours(ed).then((ok) => { fill(); if (ok) fetched(); });
        parts.push(t('Neighbouring buildings are saved only {reach} from the house.', { reach: lenText(reach, 0) }), ' ', go);
      }
      if (total !== undefined) parts.push(`${parts.length ? ' ' : ''}${t('Only the nearest {n} of {total} neighbouring buildings are drawn.', { n: MOST_NEIGHBOURS, total })}`);
      note.replaceChildren(...parts);
      note.hidden = !parts.length;
    });
  };
  fill();
  return { label, select, note, fill };
}
