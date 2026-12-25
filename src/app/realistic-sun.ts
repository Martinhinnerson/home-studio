// "Direct sun by window" in the Realistic panel (#415): Render's own list (render-sun.ts) for the date of the
// panel and the floor shown, folded until asked for. Worked out only while it is open, and again only when the
// date, the place or the walls and roofs change; a click on a window selects it. View only.

import { wallFrame, houseBox, type DayStudy, type WindowSun } from '../core/sun-study.ts';
import type { House } from '../core/spec.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { sunPlace, shadeNote, windowList, windowStudy } from './render-sun.ts';
import { sunKey } from './realistic-light.ts';
import { t } from './i18n.ts';

export interface SunList {
  el: HTMLElement;
  /** The date or the house may have changed. */
  refresh(): void;
  /** Cheap enough for every frame: list another floor's windows when the view has gone to one. */
  follow(): void;
}

/** `held`: the view is being dragged, or the panel is not on screen, so wait. `count`: told each time the hours are worked out. */
export function sunList(ed: Editor, view: { date: () => string; floor: () => string; held: () => boolean; count: () => void }): SunList {
  const rows = h('div', { class: 'sun-windows', 'data-real': 'windows' });
  const el = h('details', { class: 'sun-list', 'data-real': 'sun' }, h('summary', {}, t('Direct sun by window')), rows,
    h('p', { class: 'muted' }, shadeNote())) as HTMLDetailsElement;
  let key = '', drawn = '', study: DayStudy | null = null;
  const house = (): House | null => (ed.alternative ? ed.drawnHouse : ed.house) ?? null;
  const refresh = () => {
    if (!el.open || view.held()) return;
    const now = house();
    if (!now) { key = drawn = ''; rows.replaceChildren(); return; }
    const place = sunPlace(now.site), next = sunKey(now, view.date(), place);
    if (next !== key) { key = next; drawn = ''; study = windowStudy(now, view.date(), place); view.count(); }
    const floor = view.floor();
    if (drawn === floor) return;
    drawn = floor;
    rows.replaceChildren(...(study ? windowList(now, study, floor, (w) => pickWindow(ed, now, w)) : []));
  };
  el.addEventListener('toggle', refresh);
  return { el, refresh, follow: () => { if (el.open && drawn !== view.floor()) refresh(); } };
}

/** Select a window of the list: the file's opening under its middle, else its wall. */
export function pickWindow(ed: Editor, house: House, w: WindowSun): void {
  const at = /\.walls\[(\d+)\]\.ops\[(\d+)\]$/.exec(w.id), floor = house.floors.find((f) => f.id === w.floor);
  const wall = at ? floor?.walls[Number(at[1])] : undefined, op = wall?.ops[Number(at![2])];
  if (!ed.doc || !floor || !wall || !op) return;
  const [x, y] = wallFrame(wall, houseBox(floor)).at((op.a + op.b) / 2);
  const z = floor.z + ((op.sill ?? floor.sill) + (op.head ?? floor.head)) / 2;
  let index = -1;
  try { index = ed.openingAtPoint(w.wall, ed.doc.get(ed.doc.pathOf(w.wall)), [x, y, z]); } catch { return; }   // the file has changed under it
  ed.select(index >= 0 ? ed.openingSel(w.wall, index) : ed.selectionFrom({ src: w.wall }));
}
