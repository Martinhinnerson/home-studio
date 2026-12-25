// Names on the site plan that can be read at any zoom (#608). They are written in metres, so with a whole plot in view
// they came out about 5 px high. In the editor a name is now between MIN_PX and MAX_PX on the screen; where two would lie
// over each other the lesser one waits until there is room. Only what is on the screen changes: every drawing that is
// exported keeps its sizes in metres (plan-site.ts).

export const MIN_PX = 11, MAX_PX = 17;
const GAP = 3;            // px of clear paper between two names
const WIDE = 0.56;        // a letter's usual width, of the font size

/** A name as the drawing has it: its middle on the base line, height in metres, turned `deg`, and how much it matters. */
export interface SiteName { x: number; y: number; text: string; size: number; deg?: number; rank: number }

/** The font size in metres at this zoom, and whether it shows. The first in rank gets its place; equals keep their order. */
export function arrangeNames(names: readonly SiteName[], metresPerPixel: number): { size: number; shown: boolean }[] {
  const out = names.map((n) => ({ size: Math.min(Math.max(n.size, MIN_PX * metresPerPixel), MAX_PX * metresPerPixel), shown: false }));
  const taken: [number, number, number, number][] = [];
  for (const i of names.map((_, k) => k).sort((a, b) => names[b]!.rank - names[a]!.rank || a - b)) {
    const n = names[i]!, s = out[i]!.size, a = ((n.deg ?? 0) * Math.PI) / 180, cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
    const w = n.text.length * WIDE * s, gap = (GAP / 2) * metresPerPixel;
    // the letters stand on the base line: their middle is a third of the size above it
    const cx = n.x - Math.sin(a) * s * 0.33, cy = n.y + Math.cos(a) * s * 0.33, hw = (w * cos + s * sin) / 2 + gap, hh = (w * sin + s * cos) / 2 + gap;
    const box: typeof taken[number] = [cx - hw, cy - hh, cx + hw, cy + hh];
    if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
    taken.push(box);
    out[i]!.shown = true;
  }
  return out;
}

/** What a text of the drawing is worth: the house, its other buildings, areas by their size, things; heights last. */
function rankOf(el: SVGTextElement, size: number): number {
  if (el.hasAttribute('data-terrain-label')) return -1;
  if (el.hasAttribute('data-contour-label')) return -2;
  const own = Number(el.dataset.rank ?? 0);
  return size * 1000 + Math.min(own, 9999) / 1000;
}

/** Sets the names of the site plan in `paper` for the zoom. Call after every render: it does its work once per drawing and zoom step. */
export class SiteNames {
  private drawing: Element | null = null;
  private zoom: number | null = null;
  private names: { el: SVGTextElement; name: SiteName; stroke: number }[] = [];

  place(paper: SVGSVGElement, metresPerPixel: number): void {
    const drawing = paper.firstElementChild;
    if (drawing !== this.drawing) {
      this.drawing = drawing;
      this.zoom = null;
      this.names = [...(drawing?.querySelectorAll<SVGTextElement>('text') ?? [])].flatMap((el) => {
        const t = el.getAttribute('transform') ?? '', at = /translate\((\S+) (\S+)\)/.exec(t), size = Number(el.getAttribute('font-size'));
        if (!at || !(size > 0)) return [];
        // the drawing is flipped, and the text back again: a turn in the file runs the other way
        const deg = -Number(/rotate\((\S+)\)/.exec(t)?.[1] ?? 0);
        return [{ el, stroke: Number(el.getAttribute('stroke-width') ?? 0) / size, name: { x: Number(at[1]), y: Number(at[2]), text: el.textContent ?? '', size, deg, rank: rankOf(el, size) } }];
      });
    }
    const zoom = Math.ceil(Math.log(metresPerPixel) / Math.log(1.05));
    if (zoom === this.zoom) return;
    this.zoom = zoom;
    arrangeNames(this.names.map((n) => n.name), 1.05 ** zoom).forEach(({ size, shown }, i) => {
      const { el, stroke } = this.names[i]!;
      el.setAttribute('font-size', String(+size.toFixed(4)));
      el.setAttribute('stroke-width', String(+(size * stroke).toFixed(4)));
      el.style.display = shown ? '' : 'none';
    });
  }
}
