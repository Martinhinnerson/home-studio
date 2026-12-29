// The area totals people are asked for (#882): "Areas" under This house in the House tab, a small table per building,
// and "Counts as" in a room's Properties. The sums and the rules behind them are geom/area-totals.ts.
import { showArea } from '../core/display-units.ts';
import { floorTitle } from '../core/outbuild.ts';
import type { House } from '../core/spec.ts';
import { areaTotals, askAbout, type AreaTotals, type Counts, type RoomCount } from '../geom/area-totals.ts';
import type { Editor } from './editor.ts';
import { msg, t } from './i18n.ts';
import { area as rounded, otherName } from './limit-words.ts';
import { collapsible } from './panel-layout.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';       // the text as it is now: ed.house follows a moment later

const area = (m2: number): string => showArea(m2, (a) => `${a.toFixed(1)} m²`);
const NAMES: Record<Counts, string> = { living: msg('Living area'), secondary: msg('Secondary area'), none: msg('Not counted') };
const AUTO: Record<RoomCount['auto'], string> = { living: msg('Automatic: living area'), secondary: msg('Automatic: secondary area'), both: msg('Automatic: partly living, partly secondary') };

/** Folded until opened; the sums are only worked out then. */
export function areasSection(ed: Editor): HTMLElement {
  const fold = collapsible(h('details', { class: 'house-more areas', 'data-house-more': 'areas' }) as HTMLDetailsElement, 'house:areas');
  fold.append(h('summary', {}, t('Areas|house')));
  const body = h('div', { class: 'areas-body' });
  fold.append(body);
  const fill = () => { const house = fold.open && !body.childElementCount ? docHouse(ed) : null; if (house) body.append(...content(ed, house)); };
  fold.addEventListener('toggle', fill);
  fill();
  return fold;
}

function content(ed: Editor, house: House): HTMLElement[] {
  const all = areaTotals(house);
  if (!all.length) return [h('p', { class: 'sub' }, t('Draw a room first. Then its areas are here.'))];
  const planned = house.parts?.some((p) => p.built === false);
  return [
    ...all.flatMap((a) => building(ed, house, a, all.length > 1)),
    h('p', { class: 'sub', 'data-areas-rule': '' }, t('Estimated from the drawing after the Swedish standard SS 21054. It is not a certified measurement.'), planned ? ' ' + t('Planned parts are counted.') : ''),
    h('details', { class: 'areas-how' }, h('summary', {}, t('How it is counted')), h('ul', {}, ...[
      t('Living and secondary area: inside the outer walls. Inner walls and stairs count, openings in the floor do not.'),
      t('Under a sloping ceiling: the floor with at least 1.9 m of height, and 0.6 m further.'),
      t('Below the ground: secondary area. On a floor partly below it, living area reaches 6 m in from an outer wall that is free of the ground.'),
      t('Gross area: every floor to the outside of its outer walls.'),
      t('Footprint: the outside of the building on the ground. Roofs, balconies and floors that stick out count when they are low and deep enough.'),
      t('Not checked: whether a room can be reached from inside. Openings in floors, and where the ground meets a wall, are approximate.'),
    ].map((s) => h('li', {}, s)))),
  ];
}

function building(ed: Editor, house: House, a: AreaTotals, several: boolean): HTMLElement[] {
  const row = (label: string, value: number, key: string) => h('tr', { 'data-area': key }, h('th', { scope: 'row' }, label), h('td', {}, area(value)));
  const table = h('table', { class: 'areas-table', 'data-building': a.building ?? '', 'aria-label': otherName(a.building) }, ...(several ? [h('caption', {}, otherName(a.building))] : []),
    h('tbody', {}, row(t('Living area'), a.living, 'living'), row(t('Secondary area'), a.secondary, 'secondary'), row(t('Footprint|measured'), a.footprint, 'footprint'), row(t('Gross area|measured'), a.gross, 'gross')));
  const notes: (string | Node)[][] = [], names = (l: RoomCount[]) => l.map((r) => r.name).join(', ');
  const title = (id: string) => floorTitle(house.floors.find((f) => f.id === id)!);
  for (const f of a.floors) {
    if (f.stands === 'under') notes.push([t('{floor} is below the ground, so it is secondary area.', { floor: title(f.floor) })]);
    if (f.stands === 'slope') notes.push([t('{floor} is partly below the ground, so it is divided.', { floor: title(f.floor) })]);
  }
  const marked = (c: Counts) => a.rooms.filter((r) => r.given === c);
  if (marked('secondary').length) notes.push([t('Set as secondary area: {rooms}.', { rooms: names(marked('secondary')) })]);
  if (marked('living').length) notes.push([t('Set as living area: {rooms}.', { rooms: names(marked('living')) })]);
  if (marked('none').length) notes.push([t('Not counted: {rooms}.', { rooms: names(marked('none')) })]);
  const ask = askAbout(a);
  if (ask.length) {
    notes.push([t('Garages, boiler rooms and glazed verandas are usually secondary area. Here they count as living until you choose “Counts as” for:'), ' ', ...ask.flatMap((r, i) => {
      const b = h('button', { type: 'button', class: 'link', 'data-area-room': r.src }, r.name) as HTMLButtonElement;
      b.onclick = () => ed.select(ed.selectionFrom({ src: r.src }));
      return i ? [', ', b] : [b];
    })]);
  }
  if (a.footprintParts.length) {
    notes.push([t('The footprint includes what sticks out: {parts}.', { parts: a.footprintParts.map((p) => `${p.name || t('balcony')} ${area(p.area)}`).join(', ') })]);
  }
  if (a.limitFootprint) notes.push([a.limitFootprint.eaves ? t('Limits and setbacks go by {area}, the outer walls with the eaves.', { area: rounded(a.limitFootprint.area) }) : t('Limits and setbacks go by {area}, the outer walls alone.', { area: rounded(a.limitFootprint.area) })]);
  if (a.wholeGross !== undefined) notes.push([t('Designs are compared by a gross area of {area}, which also has the floor under a low ceiling and the openings.', { area: rounded(a.wholeGross) })]);
  if (a.approximate.includes('angled')) notes.push([t('Some outer walls are curved or at an angle: these figures come from the rooms and walls, and are less exact.')]);
  if (a.approximate.includes('no-walls')) notes.push([t('A floor has no outer walls: it is measured by its rooms.')]);
  return [table, ...(notes.length ? [h('ul', { class: 'areas-notes' }, ...notes.map((n) => h('li', {}, ...n)))] : [])];
}

/** How a room counts, in words; 'both' is a floor partly under the ground. */
export const countsWords = (v: string) => (v in NAMES ? t(NAMES[v as Counts]) : v === 'both' ? t('Partly living, partly secondary') : v);

/** The choice in a room's Properties. `src`: the room's place, "ground.rooms[1]". */
export function countsAsSelect(house: House | null, src: string, now: unknown, set: (v: Counts | null) => void): HTMLSelectElement {
  const auto = house ? areaTotals(house).flatMap((a) => a.rooms).find((r) => r.src === src)?.auto ?? 'living' : 'living';
  const pick = h('select', { 'aria-label': t('Counts as'), 'data-counts-as': '' }) as HTMLSelectElement;
  pick.append(new Option(t(AUTO[auto]), ''), ...(['living', 'secondary', 'none'] as const).map((c) => new Option(t(NAMES[c]), c)));
  pick.value = typeof now === 'string' && now in NAMES ? now : '';
  pick.onchange = () => set((pick.value || null) as Counts | null);
  return pick;
}
