// What the Heat loss, Wi-Fi and Zigbee reach and Cut and fill studies (#756) work out, off the page in the build worker
// (study-run.ts). They call the functions the command line calls, with its defaults, so the numbers are the same:
// `heatloss`, `coverage --tech radio --floor F` and `cutfill --zones`. test/studies.test.ts compares the two.
import { setDisplayUnits, type DisplayUnits } from '../core/display-units.ts';
import { heatLoss, type HeatEstimate } from '../core/heatloss.ts';
import { radioCoverage, type RadioReport } from '../core/radio.ts';
import type { House, Site } from '../core/spec.ts';
import { sitesCutFill, siteSurface, type SitesCutFill } from '../geom/cut-fill.ts';

/** `units`: the page's; the sentences about what is assumed have lengths in them. */
export type StudyAsk =
  | { kind: 'heat'; units: DisplayUnits; house: House }
  | { kind: 'radio'; units: DisplayUnits; house: House; floor: string }
  | { kind: 'earth'; units: DisplayUnits; from: Site; to: Site };

/** How much higher the second ground is, at the middles of squares over the plot; row by row from the south-west corner. */
export interface EarthMap { x0: number; y0: number; step: number; nx: number; ny: number; rise: Float32Array }
export type StudyAnswer =
  | { kind: 'heat'; heat: HeatEstimate }
  | { kind: 'radio'; radio: RadioReport }
  | { kind: 'earth'; earth: SitesCutFill; map: EarthMap };

/** For the picture only: at most about 20 000 squares, 0.25 m or more. */
function earthMap(from: Site, to: Site): EarthMap {
  const [x0, y0, x1, y1] = to.plot, a = siteSurface(from), b = siteSurface(to);
  const step = Math.max(0.25, Math.ceil(Math.sqrt(((x1 - x0) * (y1 - y0)) / 20000) * 20) / 20);
  const nx = Math.max(1, Math.ceil((x1 - x0) / step - 1e-9)), ny = Math.max(1, Math.ceil((y1 - y0) / step - 1e-9)), rise = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = Math.min(x1, x0 + (i + 0.5) * step), y = Math.min(y1, y0 + (j + 0.5) * step);
    rise[j * nx + i] = b(x, y) - a(x, y);
  }
  return { x0, y0, step, nx, ny, rise };
}

export function studyAnswer(ask: StudyAsk): StudyAnswer {
  setDisplayUnits(ask.units);
  if (ask.kind === 'heat') return { kind: 'heat', heat: heatLoss(ask.house) };
  if (ask.kind === 'radio') return { kind: 'radio', radio: radioCoverage(ask.house, { floor: ask.floor, full: true }) };
  return { kind: 'earth', earth: sitesCutFill(ask.from, ask.to, { zones: true }), map: earthMap(ask.from, ask.to) };
}
