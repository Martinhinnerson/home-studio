// Underlay ▸ From map (#693): the plot from a street map, an aerial photo or Lantmäteriet's orthophoto as the ground
// floor's underlay, already scaled, turned and placed by site.geo, and locked. The maths is in underlay-map-logic.ts.
//
// - The tiles round the plot (and a margin) are fetched at about 0.1 to 0.3 m a pixel and stitched in a canvas.
// - Before the first tile, the same note per service as Render's map (render-map.ts mapNote).
// - OpenStreetMap and Lantmäteriet: the picture is stored like any underlay image (underlay-files.ts), beside the
//   house under references/. Esri's terms allow no saved copy of its imagery, so an Esri underlay is never stored:
//   its image is the address map:esri/<z>/<x0>/<y0>/<x1>/<y1>, fetched again when the house is shown.
// - The service's credit is kept with the underlay (`credit`) and drawn in the picture's corner.
// - Without site.geo it says to set the place first and goes to House ▸ Place on map. While a building design is
//   shown it is refused like any other change outside the design, before anything is fetched.
import { tileUrl, type SiteGeo } from '../core/geo.ts';
import type { Rect, Underlay } from '../core/spec.ts';
import { NO_CROP, isMapImage } from '../core/underlay.ts';
import { applyCommands } from './commands.ts';
import { askChoice, askConfirm } from './ask-dialog.ts';
import { groundFloor, type FloorRef } from './building-floors.ts';
import { lockedWords } from './design-session.ts';
import { ESRI_TILES, LM_TILES, MAP_CREDITS, OSM_TILES, lmStatus, mapNote, type MapSource } from './render-map.ts';
import { mayAddFiles } from './hosted.ts';
import { heldMessage, storeImage } from './underlay-files.ts';
import { TILE, cutMetresPerPixel, cutPlacement, cutSize, cutStretch, cutTiles, mapCut, mapImagePath, parseMapImage, type MapCut } from './underlay-map-logic.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

export type MapService = Exclude<MapSource, 'custom'>;
const TILES: Record<MapService, string> = { osm: OSM_TILES, esri: ESRI_TILES, lm: LM_TILES };
/** Whether the picture may be kept beside the house. */
export const SAVED: Record<MapService, boolean> = { osm: true, esri: false, lm: true };

/** Whether the floor is one the entry is offered on: a building's ground floor. */
export function offersMap(floors: readonly FloorRef[], index: number, grade = 0): boolean {
  const f = floors[index];
  return !!f && groundFloor(floors, f.building ?? null, grade) === index;
}

/** Go to House ▸ Place on map, as Render's Surroundings does. */
function goToPlace(ed: Editor): void {
  ed.select(null);
  if (ed.vp.site) document.querySelector<HTMLButtonElement>('#floors button:not([data-site])')?.click();
  document.querySelector<HTMLButtonElement>('#panel-tabs [data-tab=house]')?.click();
  const group = document.querySelector('[data-place-map]'), fold = group?.closest('details');
  if (fold && !fold.open) fold.querySelector('summary')!.click();
  group?.scrollIntoView({ block: 'start' });
  group?.querySelector('input')?.focus({ preventScroll: true });
}

/** Tiles that did not come; `missing`: only because the map has none at that zoom there. */
class TilesFailed extends Error {
  constructor(message: string, readonly missing: boolean) { super(message); }
}

/** Fetch the tiles of a cut and stitch them: one picture, `stretch`ed vertically (underlay-map-logic.ts). */
export async function stitch(service: MapService, cut: MapCut, type = service === 'osm' ? 'image/png' : 'image/jpeg'): Promise<Uint8Array> {
  const tiles = cutTiles(cut), { w, h } = cutSize(cut), k = cutStretch(cut);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  let failed = 0, missing = 0, next = 0;
  const one = async () => {
    for (let i = next++; i < tiles.length; i = next++) {
      const tile = tiles[i]!;
      try {
        // asked so, Esri answers "no photo this close" with an error, not with a grey picture
        const r = await fetch(tileUrl(TILES[service], tile) + (service === 'esri' ? '?blankTile=false' : ''), { mode: 'cors', credentials: 'omit' });
        if (r.status === 404) missing++;
        if (!r.ok) throw new Error(String(r.status));
        const bmp = await createImageBitmap(await r.blob());
        ctx.drawImage(bmp, tile.x * TILE - cut.x0, (tile.y * TILE - cut.y0) * k, TILE, TILE * k);
        bmp.close();
      } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, tiles.length) }, one));    // a few at a time, as a map page would
  if (failed) throw new TilesFailed(t('{n} of {total} map tiles could not be fetched. Nothing was changed.', { n: failed, total: tiles.length }), missing === failed);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.9));
  if (!blob) throw new Error(t('Could not make the picture.'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Pictures fetched in this page, by their map: address, so they are fetched once a page. */
const fetched = new Map<string, Promise<Uint8Array>>();

/** The picture behind a map: image (an Esri underlay), fetched again after the note was answered (underlay.ts). */
export function mapPicture(path: string, toast: (m: string) => void): Promise<Uint8Array> {
  const hit = fetched.get(path);
  if (hit) return hit;
  const m = parseMapImage(path);
  if (!m) return Promise.reject(new Error(path));
  const p = new Promise<boolean>((res) => mapNote(m.service, res)).then((ok) => {
    if (!ok) throw new Error(t('The aerial photo is fetched from Esri each time the house is shown, and was not this time.'));
    return stitch(m.service, m.cut);
  });
  fetched.set(path, p);
  p.catch((e) => { fetched.delete(path); toast((e as Error).message); });
  return p;
}

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
/** The map's credit in the picture's bottom right corner (inside its kept part), drawn with the picture. */
export function mapCreditSvg(u: Underlay, aspect: number): string {
  if (!u.credit) return '';
  const w = u.width, h = w * aspect, [, , r, b] = u.crop ?? NO_CROP, size = Math.min(1.2, Math.max(0.25, w / 90));
  return `<text class="underlay-credit" x="${w / 2 - r * w - size / 2}" y="${h / 2 - b * h - size / 2}" text-anchor="end" font-family="system-ui, sans-serif" font-size="${size}" fill="#222" stroke="#fff" stroke-width="${size / 6}" paint-order="stroke" opacity="0.85">${esc(u.credit)}</text>`;
}

/** While a building design is shown, the underlay is the house's and cannot change (#688): said as an edit would. */
function refuseShown(ed: Editor): boolean {
  const shown = ed.designs;
  if (!shown) return false;
  ed.toast(lockedWords(shown.buildings), { label: t('Back to present'), run: () => ed.leaveDesigns() });
  return true;
}

/** Underlay ▸ From map on floor `floor` of the house. `done` is told when the underlay was placed. */
export async function underlayFromMap(ed: Editor, floor: string, done: () => void = () => {}): Promise<void> {
  if (refuseShown(ed)) return;
  const doc = ed.fileDoc, source = ed.source;
  if (!doc || !source) return;
  const site = doc.house({ dir: '.' }).site, geo: SiteGeo | undefined = site.geo;
  if (!geo) {
    if (await askConfirm(t('Where is the house?'), t('A map underlay is placed by where the house is on the earth. Set that first in House ▸ Place on map.'), t('Place on map'))) goToPlace(ed);
    return;
  }
  const plot = site.plot as Rect, cut = mapCut(geo, plot), mpp = cutMetresPerPixel(geo, cut);
  const lm = await lmStatus();
  const choices = [
    { value: 'osm', label: t('Street map (OpenStreetMap)'), note: t('Kept beside the house.') },
    { value: 'esri', label: t('Aerial photo (Esri World Imagery)'), note: t('Not saved: Esri\'s terms allow no stored copy, so it is fetched again each time the house is shown.') },
    ...(lm?.configured ? [{ value: 'lm', label: t('Orthophoto (Lantmäteriet, Sweden)'), note: t('Kept beside the house, under your account\'s terms.') }] : []),
  ];
  const picked = await askChoice(t('Underlay from a map'), [
    t('The plot and {margin} m round it, at {mpp} m a pixel ({n} tiles), placed by where the house is on the map, turned to north and locked.', { margin: 10, mpp: mpp.toFixed(2), n: cutTiles(cut).length }),
  ], choices, t('Fetch|map')) as MapService | null;
  if (!picked || (SAVED[picked] && !await mayAddFiles())) return;
  if (!await new Promise<boolean>((res) => mapNote(picked, res))) return;
  const index = (doc.raw().floors as any[]).findIndex((f) => String(f?.id) === floor);
  if (doc.raw().floors?.[index]?.underlay && !await askConfirm(t('Replace the plan picture?'), t('The floor\'s underlay picture and its calibration are replaced by the map. The old image file stays.'), t('Replace'))) return;

  let bytes: Uint8Array, used = cut;
  ed.toast(t('Fetching {n} map tiles…', { n: cutTiles(cut).length }));
  for (;;) {
    try { bytes = await stitch(picked, used); break; } catch (e) {
      // the aerial photo does not reach the closest zooms everywhere: take a coarser one
      if (picked !== 'esri' || !(e instanceof TilesFailed && e.missing) || used.z <= 15) return ed.toast((e as Error).message);
      used = mapCut(geo, plot, undefined, used.z - 1);
    }
  }
  if (source !== ed.source || doc !== ed.fileDoc) return;                      // another house meanwhile
  if (refuseShown(ed)) return;

  let image: string, kept = '';
  if (SAVED[picked]) {
    const fileName = picked === 'osm' ? 'map openstreetmap.png' : 'map lantmateriet.jpg';
    const stored = await storeImage(source, fileName, bytes);
    image = stored.path;
    kept = stored.written ? t('Kept as {path}.', { path: image }) : heldMessage('picture', ed.drafts.keeps(image));
  } else {
    image = mapImagePath('esri', used);
    fetched.set(image, Promise.resolve(bytes));
    kept = t('Not saved: fetched again from Esri each time the house is shown.');
  }
  const at = cutPlacement(geo, used);
  const fresh = !doc.raw().floors?.[index]?.underlay;
  const set = { op: 'underlay.set' as const, floor, image, at: at.at, width: at.width, rot: at.rot, locked: true, credit: MAP_CREDITS[picked] };
  const ok = ed.edit((d) => { applyCommands(d, fresh ? [set] : [{ op: 'underlay.remove', floor }, set]); });
  if (!ok) return;
  ed.toast(t('Map underlay placed at {mpp} m a pixel and locked. {kept}', { mpp: cutMetresPerPixel(geo, used).toFixed(2), kept }));
  done();
}

export { isMapImage };
