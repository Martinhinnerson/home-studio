// The plan's room tags keep off furniture, symbols, door swings and each other (#571): geom/label-spot.ts says
// where, this measures the tags and moves them. Placed again when the floor changes, or when a zoom leaves a tag
// with its spot taken; kept still while something is dragged.
import type { Floor, P2 } from '../core/spec.ts';
import type { RoomGeometry } from '../geom/room-geometry.ts';
import { floorObstacles, placeTags, type Obstacle, type TagSize, type TagSpot, type TagWant } from '../geom/label-spot.ts';
import type { Overlay } from './overlay.ts';
import type { Viewport } from './viewport.ts';
import { symbolAt } from './electrical-view.ts';

export interface RoomTag { name: string; geometry: RoomGeometry }

/** The ways of writing a tag, best first: as usual, smaller, then without the area. */
const WAYS = [[], ['compact'], ['bare'], ['compact', 'bare']];
const MARGIN = 3;   // px of clear paper round a tag

export class RoomTags {
  private floor: Floor | null = null;
  private tags: RoomTag[] = [];
  private frozen = false;
  private obstacles: Obstacle[] | null = null;   // found once per change of the floor, not per zoom
  private spots = new Map<string, TagSpot>();
  private signature = '';
  private placedAt: number | null = null;      // the zoom step the tags were placed for; null: place again
  private sizes = new Map<string, { w: number; h: number }[]>();
  /** How long the last placing took, ms (for tests). */
  took = 0;

  constructor(private overlay: Overlay, private vp: Viewport) {
    overlay.beforePlace = () => this.place();
  }

  set(floor: Floor, tags: RoomTag[], frozen: boolean): void {
    this.floor = floor;
    this.tags = tags;
    this.frozen = frozen;
    this.placedAt = null;
    this.obstacles = null;
  }

  private find(floor: Floor): Obstacle[] {
    const hidden = this.vp.hiddenLayers;
    return floorObstacles(floor, {
      items: !hidden.has('items'), devices: !hidden.has('devices'), openings: !hidden.has('openings'), stairs: !hidden.has('stairs'),
      electrical: hidden.has('electrical') ? [] : (floor.electrical ?? []).map((p) => symbolAt(p) as P2),
    });
  }

  /** A tag's size on the screen in each way of writing it. Null while the plan is not laid out. */
  private measure(el: HTMLDivElement): { w: number; h: number }[] | null {
    const key = el.className.replace(/ (compact|bare)\b/g, '') + '\n' + el.innerHTML;
    let sizes = this.sizes.get(key);
    if (sizes) return sizes;
    sizes = WAYS.map((way) => {
      el.classList.remove('compact', 'bare');
      if (way.length) el.classList.add(...way);
      return { w: el.offsetWidth, h: el.offsetHeight };
    });
    if (!sizes[0]!.w) return null;
    if (this.sizes.size > 500) this.sizes.clear();
    this.sizes.set(key, sizes);
    return sizes;
  }

  private place(): void {
    const { floor, vp } = this;
    if (!floor || !this.tags.length || vp.mode !== 'plan' || !this.overlay.tag(this.tags[0]!.name)) return;
    // in steps of 8 %, so that a zoom does not look again at every frame
    const zoom = Math.ceil(Math.log(vp.metresPerPixel()) / Math.log(1.08));
    if (zoom === this.placedAt) return;
    const start = performance.now(), mpp = 1.08 ** zoom, wants: TagWant[] = [], els = new Map<string, HTMLDivElement>();
    for (const { name, geometry } of this.tags) {
      const el = this.overlay.tag(name), px = el && this.measure(el);
      if (!el || !px) return;
      els.set(name, el);
      const sizes: TagSize[] = px.map((s) => ({ w: (s.w + 2 * MARGIN) * mpp, h: (s.h + 2 * MARGIN) * mpp }));
      wants.push({ id: name, prefer: geometry.label, bounds: geometry.bounds, contains: geometry.contains, sizes });
    }
    const obstacles = this.obstacles ??= this.find(floor);
    // a floor that reads otherwise is placed afresh, so that where a tag stands does not depend on how it came there
    const signature = JSON.stringify([floor.id, wants.map((w) => [w.id, w.prefer, w.bounds]), obstacles.map((o) => o.pts)]);
    const keep = this.frozen || signature === this.signature ? this.spots : undefined;
    this.spots = placeTags(wants, obstacles, keep, this.frozen);
    this.signature = this.frozen ? '' : signature;
    this.placedAt = zoom;
    for (const [name, spot] of this.spots) {
      const el = els.get(name)!;
      el.classList.remove('compact', 'bare');
      if (WAYS[spot.size]!.length) el.classList.add(...WAYS[spot.size]!);
      this.overlay.moveTag(name, [spot.x, spot.y, vp.floorZ()]);
    }
    this.took = performance.now() - start;
  }
}
