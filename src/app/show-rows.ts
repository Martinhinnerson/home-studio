// Which rows of the Show list (#755) work where, and what a grey one says. The list is the same in every view: a row
// that does nothing here is grey, says why in a few words, and `needs` is where Switch goes. No DOM: test/show-rows.test.ts.
import { missingFor, type Needs } from './command-go.ts';
import { msg } from './i18n.ts';

export const SHOW_ROWS = ['whole', 'roof', 'auto', 'xray', 'walls-hidden', 'below', 'plot', 'map', 'building', 'neighbours', 'distance', 'christmas', 'realistic', 'drawing', 'layers', 'lens', 'grid'] as const;
export type ShowRow = (typeof SHOW_ROWS)[number];

export interface ShowState {
  mode: string;                 // 'plan' or 'floor' (3D)
  split?: boolean;              // side by side: the walls' rows act on its 3D pane
  site: boolean;
  roof: boolean;
  drawing: boolean;             // the drawn plan, not the rendered one
  wholeWalls: boolean;
  showContext: boolean;         // the garden and the floors below
  hasRoof: boolean;
  placed: boolean;              // the house has its place on the map
  hasNeighbours: boolean;
  hasParcel: boolean;           // the house has a property line (#865)
  christmas: boolean;           // in season
  liningUp?: boolean;           // "Line up with the map" (#763) draws the map and the neighbours itself
  /** Live is on (#831), at this of its floors: the rows it borrows act on its picture. */
  live?: string | null;
  plain: 'small' | 'weak' | null;   // why this screen or device keeps the plain light
}

export interface RowNow {
  /** Why it is grey here, a text for t(); none: it works. */
  why?: string;
  /** Where it does work: what Switch goes to. */
  needs?: Needs;
  /** The house must be placed on the map first. */
  place?: true;
  /** There are no neighbouring buildings to show: they can be fetched (#794). */
  fetch?: true;
  /** A choice that is kept for where it works: it says why it does nothing here and can still be switched (#864). */
  can?: true;
  /** What the picture shows whatever the switch says, as at the roof level, where the walls are always whole. */
  shown?: boolean;
}

/** In words, what of `needs` is not on screen. */
export function whereWords(lack: Needs): string {
  if (lack.level === 'site') return msg('On the whole plot');
  if (lack.level === 'floor') return lack.view === 'floor' ? msg('On a floor in 3D') : lack.view === 'plan' ? msg('On a floor plan') : msg('On a floor only');
  return lack.view === 'plan' ? msg('Plan only') : msg('3D only');
}

export function rowNow(row: ShowRow, s: ShowState): RowNow {
  const outside = s.site || s.roof;
  const at = (needs: Needs, always?: string): RowNow | null => {
    const lack = missingFor(s, needs);
    if (!lack.level && !lack.view) return null;
    // only the level is wrong, and there it is shown whatever is chosen
    return always && lack.level && !lack.view ? { why: always, needs, shown: true } : { why: whereWords(lack), needs };
  };
  const walls: Needs = s.split ? { level: 'floor' } : { level: 'floor', view: 'floor' };
  if (s.live) {
    if (row === 'whole' && s.live === 'outdoor') return { why: msg('Always whole here'), shown: true };
    if (row === 'auto') return s.live === 'outdoor' ? { why: msg('On a floor only'), can: true } : s.wholeWalls ? {} : { why: msg('Turn on Whole walls first'), can: true };
    if (row === 'whole' || row === 'lens') return {};
  }
  switch (row) {
    case 'lens': return s.split ? {} : at({ view: 'floor' }) ?? {};
    case 'whole': return at(walls, msg('Always whole here')) ?? {};
    case 'auto': { const now = at(walls) ?? (s.wholeWalls ? {} : { why: msg('Turn on Whole walls first') }); return now.why ? { ...now, can: true } : now; }
    // the roof is a level of the floor list: on the whole plot it is always there, on a floor never
    case 'roof': return !s.hasRoof ? { why: msg('No roof yet'), shown: false } : s.site ? { why: msg('Always shown here'), needs: { level: 'floor' }, shown: true } : { shown: s.roof };
    case 'plot': {
      if (!s.hasParcel) return { why: msg('No property line yet') };
      const now = at({ level: 'site' });
      return now ? { ...now, can: true } : {};
    }
    case 'xray': return at({ view: 'floor' }) ?? {};
    case 'walls-hidden': return at({ level: 'floor' }) ?? {};
    case 'below': return at({ level: 'floor', view: 'floor' }, msg('Always shown here')) ?? {};
    // the land and the water are round every house, also one with no place on the map (#894)
    case 'distance':
      return s.mode === 'plan' && !s.site ? { why: msg('3D or the whole plot'), needs: { view: 'floor' } } : s.mode !== 'plan' && !outside && !s.showContext ? { why: msg('Turn on the garden first') } : {};
    case 'map': case 'neighbours': case 'christmas': {
      if (row !== 'christmas' && s.liningUp) return { why: msg('Shown while you line up with the map') };
      if (row === 'christmas' && !s.christmas) return { why: msg('From Advent to 13 January') };
      if (row === 'neighbours' && !s.hasNeighbours) return { why: msg('None saved for this house'), fetch: true };
      if (row !== 'christmas' && !s.placed) return { why: msg('Not on the map yet'), place: true };
      if (row === 'christmas' ? s.mode === 'plan' : s.mode === 'plan' && !s.site) return { why: row === 'christmas' ? msg('3D only') : msg('3D or the whole plot'), needs: { view: 'floor' } };
      return s.mode !== 'plan' && !outside && !s.showContext ? { why: msg('Turn on the garden first') } : {};
    }
    case 'realistic': return at({ view: 'floor' }) ?? (s.plain ? { why: s.plain === 'small' ? msg('Needs a larger screen') : msg('This device is too weak') } : {});
    case 'drawing': case 'layers': return at({ view: 'plan' }) ?? {};
    // the building the home is in (#917): the plan has its outline; the row is there only when the home is in one
    case 'building': return s.mode !== 'plan' && !outside && !s.showContext ? { why: msg('Turn on the garden first'), can: true } : {};
    case 'grid': return {};
  }
}
