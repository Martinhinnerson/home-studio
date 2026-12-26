// The map and the neighbours while the plot is lined up with them (#763, align-map.ts): made once for a position, then
// only slid and turned under the plot, so nothing of the house is built again while the hand moves.
//
// - 3D: the viewer's own ground (ground-map.ts), which stays where it is round the plot; its picture is moved by the
//   texture's matrix. So the plot's hole, the terrain under it and the fade at its edge are always right. The
//   neighbours' blocks are one group, moved whole.
// - The drawn plan: one <g> under the site plan, the stitched tiles and the buildings' outlines, moved by its transform.
// - Moved far from where the tiles were fetched, they are fetched again round the new place, and swapped when there.
import * as THREE from 'three';
import { contextBuildings, zoomFor, type SiteGeo } from '../core/geo.ts';
import { slide } from '../core/map-align.ts';
import type { MapBuilding } from '../core/map-buildings.ts';
import { latLonToModel } from '../core/geo.ts';
import { toOwn } from '../core/frame.ts';
import type { P2 } from '../core/spec.ts';
import { twinTerrain } from '../export/twin.ts';
import { groundMap, neighbourBlocks } from '../viewer/ground-map.ts';
import { siteFrom } from '../viewer/site.ts';
import type { Editor } from './editor.ts';
import { noPhoto } from './place-map.ts';
import { mapTiles, type MapSource } from './render-map.ts';
import { stitch, type MapService } from './underlay-map.ts';
import { cutPlacement, cutSize, mapCut } from './underlay-map-logic.ts';
import { imageTransform } from './underlay.ts';

/** How far round the plot the 3D map reaches (m), and how far the plan's goes past the plot. */
const RADIUS = 190, MARGIN = 60;
/** Moved this far from where the tiles were fetched, they are fetched again. */
const AGAIN = 25;
/** Esri has no photo closer than some zoom in places; not coarser than this. */
const COARSEST = 15;

type Tiles = { base: SiteGeo; map: { mesh: THREE.Mesh; tiles: HTMLImageElement[] }; uv: THREE.Matrix3; gone: boolean };
type Picture = { base: SiteGeo; markup: string; url: string };
const m3 = (a: P2, b: P2, by: P2) => new THREE.Matrix3().set(a[0], b[0], by[0], a[1], b[1], by[1], 0, 0, 1);

/** The model's metres to the texture's u and v, read off the ground's own corners (its picture is laid evenly). */
function uvOf(mesh: THREE.Mesh): THREE.Matrix3 {
  const p = mesh.geometry.attributes.position!, uv = mesh.geometry.attributes.uv!, last = p.count - 1;
  let row = 1;
  while (row < last && p.getX(row) > p.getX(row - 1)) row++;              // the vertices run along x, row by row
  const at = (i: number) => ({ x: p.getX(i), y: -p.getZ(i), u: uv.getX(i), v: uv.getY(i) });
  const o = at(0), e = at(row - 1), n = at(last - row + 1), dx = e.x - o.x, dy = n.y - o.y;
  const a: P2 = [(e.u - o.u) / dx, (e.v - o.v) / dx], b: P2 = [(n.u - o.u) / dy, (n.v - o.v) / dy];
  return m3(a, b, [o.u - a[0] * o.x - b[0] * o.y, o.v - a[1] * o.x - b[1] * o.y]);
}
/** What was drawn for `from`, on the plan for `to`. */
function matrixOf(from: SiteGeo, to: SiteGeo): THREE.Matrix3 {
  const s = slide(from, to), c = Math.cos(s.turn * Math.PI / 180), k = Math.sin(s.turn * Math.PI / 180);
  return m3([c, k], [-k, c], s.by);
}
const round = (v: number) => Math.round(v * 1e4) / 1e4;

export class AlignGround {
  private readonly frame = new THREE.Group();
  private readonly world = new THREE.Group();
  private site: any;
  private tiles: Tiles | null = null;
  private next: Tiles | null = null;
  private blocks: { base: SiteGeo; group: THREE.Group } | null = null;
  private outlines: { base: SiteGeo; markup: string } | null = null;
  private picture: Picture | null = null;
  private pictureFor = 0;
  private wanted: { source: MapSource; base: SiteGeo } | null = null;
  private zoom = 0;
  private over = false;

  /** `flat`: under the drawn plan, else in the scene. `redraw`: the site plan again; `failed`: a tile did not come. */
  constructor(private ed: Editor, private flat: boolean, private geo: SiteGeo, private plot: readonly P2[], private on: { redraw(): void; failed(): void }) {
    const house = ed.house!, s = house.site;
    this.site = siteFrom({ site: { footprint: s.footprint, plot: s.plot, grade: s.grade, geo: s.geo, terrain: twinTerrain(house) ?? undefined } });
    this.world.rotation.x = Math.PI / 2;            // vp.root is house coordinates (z up); inside, the viewer's (y up)
    this.world.name = 'Line up';
    this.frame.add(this.world);
    if (!flat) ed.vp.root.add(this.frame);
    this.seat();
  }

  /** The site's own coordinates in the ones on screen (a turned building's floor may be open). */
  private seat(): void {
    const at = this.ed.vp.placedAs, [x, y] = toOwn(at, [0, 0]), [ex, ey] = toOwn(at, [1, 0]);
    this.frame.position.set(x, y, 0);
    this.frame.rotation.z = Math.atan2(ey - y, ex - x);
  }

  /** The map from a service, round where the plot is now. */
  load(source: MapSource): void {
    this.zoom = 0;
    this.fetch(source, this.geo);
  }
  private fetch(source: MapSource, base: SiteGeo): void {
    if (this.over) return;
    this.wanted = { source, base };
    if (this.flat) void this.fetchPicture(source as MapService, base); else this.fetchTiles(source, base);
  }

  private fetchTiles(source: MapSource, base: SiteGeo): void {
    const esri = source === 'esri', zoom = Math.min(this.zoom || 19, zoomFor(base.lat, RADIUS, 36));
    this.drop(this.next);
    const made: Tiles = { base, gone: false } as Tiles;
    // asked so, Esri answers "no tile here" with an error, not with its grey picture
    const map = groundMap(base, { tiles: mapTiles(source) + (esri ? '?blankTile=false' : ''), attribution: '', radius: RADIUS, zoom },
      { site: this.site, low: false, renderer: this.ed.vp.renderer, labels: null, add: () => {}, gone: () => made.gone, redraw: () => this.ed.vp.requestRender() }) as Tiles['map'] | null;
    if (!map) return;
    Object.assign(made, { map, uv: uvOf(map.mesh) });
    (map.mesh.material as THREE.MeshLambertMaterial).map!.matrixAutoUpdate = false;
    this.next = made;
    let left = map.tiles.length, bad = false;
    const coarser = () => {
      if (made.gone || !esri || zoom <= COARSEST) return false;
      this.zoom = zoom - 1;
      this.fetch(source, this.geo);
      return true;
    };
    const came = () => { if (--left === 0) this.swap(made); };
    for (const img of map.tiles) {
      img.addEventListener('load', () => { if (!made.gone && !(esri && noPhoto(img) && coarser())) came(); });
      img.addEventListener('error', () => {
        if (made.gone || coarser()) return;
        if (!bad) { bad = true; this.on.failed(); }
        came();
      });
    }
    if (!this.tiles) this.swap(made);              // the first one shows as it comes
  }
  private swap(made: Tiles): void {
    if (made.gone || this.tiles === made) return;
    this.drop(this.tiles);
    this.tiles = made;
    if (this.next === made) this.next = null;
    this.world.add(made.map.mesh);
    this.show(this.geo);
  }
  private drop(t: Tiles | null): void {
    if (!t || t.gone) return;
    t.gone = true;
    t.map.mesh.removeFromParent();
    t.map.mesh.geometry.dispose();
    const m = t.map.mesh.material as THREE.MeshLambertMaterial;
    m.map?.dispose();
    m.dispose();
    if (this.next === t) this.next = null;
    if (this.tiles === t) this.tiles = null;
  }

  private async fetchPicture(service: MapService, base: SiteGeo): Promise<void> {
    const mine = ++this.pictureFor, plot = this.ed.house!.site.plot;
    for (let z = this.zoom || 19; ; z--) {
      const cut = mapCut(base, plot, MARGIN, z);
      try {
        const bytes = await stitch(service, cut);
        if (mine !== this.pictureFor || this.over) return;
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: service === 'osm' ? 'image/png' : 'image/jpeg' }));
        const at = cutPlacement(base, cut), size = cutSize(cut), w = at.width, high = w * size.h / size.w;
        if (this.picture) URL.revokeObjectURL(this.picture.url);
        this.picture = { base, url, markup: `<g transform="${imageTransform(at)}"><image href="${url}" x="${-w / 2}" y="${-high / 2}" width="${w}" height="${high}" preserveAspectRatio="none" opacity="0.85"/></g>` };
        this.zoom = cut.z;
        return this.on.redraw();
      } catch {
        if (mine !== this.pictureFor || this.over) return;
        if (service !== 'esri' || cut.z <= COARSEST) return this.on.failed();
        z = Math.min(z, cut.z);
      }
    }
  }

  /** The buildings round the plot: `file` as GeoJSON for their blocks in 3D, and all outlines for the plan. */
  setBuildings(file: unknown, all: readonly MapBuilding[]): void {
    if (this.over) return;
    const base = this.geo;
    if (this.flat) {
      const path = all.map((b) => 'M' + b.ring.map(([la, lo]) => latLonToModel(base, la, lo).map(round).join(' ')).join('L') + 'Z').join('');
      this.outlines = { base, markup: `<path class="plan-neighbours" d="${path}" fill="#8a8f8a" fill-opacity=".18" stroke="#4d534e" stroke-opacity=".8" stroke-width=".1"/>` };
      return this.on.redraw();
    }
    this.dropBlocks();
    const plot = this.ed.house!.site.plot;
    let meshes: THREE.Mesh[] | null = null;
    try { meshes = neighbourBlocks(contextBuildings(file, base, { plot }), this.site, { ring: this.plot as any }) as THREE.Mesh[] | null; } catch { /* not a file of buildings */ }
    if (!meshes) return;
    const group = new THREE.Group();
    group.name = 'Neighbours';
    group.add(...meshes);
    this.world.add(group);
    this.blocks = { base, group };
    this.show(this.geo);
  }
  private dropBlocks(): void {
    if (!this.blocks) return;
    for (const m of this.blocks.group.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.blocks.group.removeFromParent();
    this.blocks = null;
  }

  /** The plot stands at `geo` now: slide what is drawn. */
  show(geo: SiteGeo): void {
    this.geo = geo;
    if (this.flat) this.place();
    if (this.tiles) {
      // a point of the plan shows what the map had, for the first position, where that place was drawn
      const { base, map, uv } = this.tiles, texture = (map.mesh.material as THREE.MeshLambertMaterial).map!;
      texture.matrix.copy(uv).multiply(matrixOf(base, geo).invert()).multiply(uv.clone().invert());
    }
    if (this.blocks) {
      const s = slide(this.blocks.base, geo), g = this.blocks.group;
      g.rotation.y = s.turn * Math.PI / 180;
      g.position.set(s.by[0], 0, -s.by[1]);
    }
    this.ed.vp.requestRender();
  }
  /** The hand is still: fetch the map again round a place far from the last. */
  rest(): void {
    if (!this.wanted) return;
    const [x, y] = this.middle(), at = slide(this.wanted.base, this.geo), r = at.turn * Math.PI / 180;
    const moved = Math.hypot(x * Math.cos(r) - y * Math.sin(r) + at.by[0] - x, x * Math.sin(r) + y * Math.cos(r) + at.by[1] - y);
    if (moved > AGAIN) this.fetch(this.wanted.source, this.geo);
  }
  private middle(): P2 { const [a, b, c, d] = this.ed.house!.site.plot; return [(a + c) / 2, (b + d) / 2]; }

  // --- the drawn plan ---------------------------------------------------------------------------------------------
  /** What goes under the site plan. It is slid afterwards without drawing the plan again. */
  under(): string {
    const part = (p: { base: SiteGeo; markup: string } | null, id: string) => (p ? `<g data-align="${id}" transform="${this.transform(p.base)}">${p.markup}</g>` : '');
    return `<g class="align-ground" pointer-events="none">${part(this.picture, 'map')}${part(this.outlines, 'buildings')}</g>`;
  }
  private transform(base: SiteGeo): string {
    const s = slide(base, this.geo);
    return `translate(${round(s.by[0])} ${round(s.by[1])}) rotate(${s.turn.toFixed(5)})`;
  }
  private place(): void {
    for (const [id, p] of [['map', this.picture], ['buildings', this.outlines]] as const) {
      if (p) this.ed.vp.drawn.querySelector(`.align-ground > [data-align=${id}]`)?.setAttribute('transform', this.transform(p.base));
    }
  }

  /** Before each frame: the frame may have changed with the open building. */
  sync(): void { this.seat(); }

  /** What is held now (for tests). */
  held(): { map: boolean; loading: boolean; blocks: number; outlines: boolean } {
    return { map: !!(this.tiles || this.picture), loading: !!this.next || !!this.tiles?.map.tiles.some((i) => !i.complete), blocks: this.blocks?.group.children.length ?? 0, outlines: !!this.outlines };
  }

  dispose(): void {
    this.over = true;
    this.drop(this.next);
    this.drop(this.tiles);
    this.dropBlocks();
    if (this.picture) URL.revokeObjectURL(this.picture.url);
    this.picture = this.outlines = null;
    this.frame.removeFromParent();
    this.ed.vp.requestRender();
  }
}
