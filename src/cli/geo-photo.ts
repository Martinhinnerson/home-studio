// `geo <house> fetch-photo` (#929): the aerial photo of the plot from Lantmäteriet's "Ortofoto Nedladdning", cut to the
// box round the plot, turned and scaled into the model's frame, saved in the project and placed as the ground floor's
// reference picture (underlay). Without --write or --list nothing is sent. The catalogue is open and gets the box; the
// files want the owner's Geotorget account, whose name and password go only into the Authorization header (lm-files.ts).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { refuseShownText } from '../app/shown-mark.ts';
import { baseFloor } from '../app/plan-site.ts';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import { underlayCommand, type UnderlayCommand } from '../core/ops/underlay.ts';
import type { P2, Rect } from '../core/spec.ts';
import { underlayPathProblem } from '../core/underlay.ts';
import { cogHeader, readPictureWindow, type PictureWindow } from '../io/cog-window.ts';
import { converter, systemOf } from '../io/crs.ts';
import { boxIn } from '../io/elevation-sources.ts';
import { encodeJpeg } from '../io/jpeg-encode.ts';
import { LM_ATTRIBUTION, LM_LICENCE, LM_PHOTO_STAC, LM_PHOTOS } from '../io/lantmateriet.ts';
import { choosePhoto, inModelFrame, MOST_READ, photosIn, pixelFor, type AerialPhoto } from '../io/photo-sources.ts';
import { isProjectFolder } from '../io/project.ts';
import { HeightFileError } from '../io/terrain-grid.ts';
import { commitHouse } from './commit.ts';
import { boxesOf, inSweden, placeOnMap, SWEREF } from './geo-place.ts';
import { lmAuthorization, lmOwn, Missing, ranged, stacSearch, trimmed, type AskDeps } from './lm-files.ts';

export interface PhotoOptions { leaves?: string; year?: number; margin?: number; floor?: string; out?: string; endpoint?: string; list?: boolean; replace?: boolean; write?: boolean }
/** The product's own words on how far a point may be off, by pixel size (metres, mean error). */
const ACCURACY: [pixel: number, error: number][] = [[0.17, 0.2], [0.26, 0.3], [0.41, 0.8], [Infinity, 1]];
const MOST_MARGIN = 200;

const describe = (p: AerialPhoto) => ({ photo: p.collection, date: p.date ?? String(p.year), leaves: p.leaves, colour: p.colour, metresPerPixel: p.pixel, covers: Math.round(p.covers * 100) / 100 });

export async function fetchPhoto(housePath: string, o: PhotoOptions, deps: AskDeps = {}): Promise<Record<string, unknown>> {
  if (o.leaves !== undefined && o.leaves !== 'on' && o.leaves !== 'off') throw new Error(`--leaves: on or off, not "${o.leaves}"`);
  if (o.year !== undefined && !(Number.isInteger(o.year) && o.year >= 1940 && o.year <= 2100)) throw new Error('--year: a year, like 2023');
  const margin = o.margin ?? 10;
  if (!(margin >= 0 && margin <= MOST_MARGIN)) throw new Error(`--margin: 0 to ${MOST_MARGIN} metres`);
  const source = await readFile(housePath), text = source.toString('utf8');
  refuseShownText(text);                                              // never the house with building designs shown on it (#688)
  const doc = HouseDocument.parse(text), house = normalize(doc.raw()), { site } = house;
  if (!house.floors.length) throw new Error('the house has no floor yet: the photo is a floor\'s reference picture');
  const floor = o.floor === undefined ? baseFloor(house) : house.floors.find((f) => f.id === o.floor);
  if (!floor) throw new Error(`--floor: one of ${house.floors.map((f) => f.id).join(', ')}`);

  const place = placeOnMap(site, 'the photo is'), { warnings } = place;
  const [x0, y0, x1, y1] = site.plot, area: Rect = [x0 - margin, y0 - margin, x1 + margin, y1 + margin];
  const { box, lonLat } = boxesOf(place, area), centre: P2 = [(x0 + x1) / 2, (y0 + y1) / 2];
  if (!inSweden(lonLat)) throw new Error('Lantmäteriet\'s aerial photos cover Sweden only');

  // where the picture goes, and what is there already
  const dir = dirname(resolve(housePath)), name = `aerial-photo${o.year ? `-${o.year}` : ''}${o.leaves ? `-leaves-${o.leaves}` : ''}.jpg`;
  const file = resolve(o.out ?? join(dir, isProjectFolder(dir) ? 'assets' : '', 'references', name)), image = relative(dir, file).split('\\').join('/');
  const problem = underlayPathProblem(image) ?? (/^\.jpe?g$/i.test(extname(file)) ? null : 'the photo is a .jpg');
  if (problem) throw new Error(`--out: ${problem}`);
  const old = floor.underlay, there = await readFile(file).then(() => true, () => false);
  const inTheWay = [...(old ? [`floor ${floor.id} already has a reference picture (${old.image})`] : []), ...(there ? [`${image} is there already`] : [])];

  const base = trimmed(o.endpoint ?? LM_PHOTO_STAC), host = new URL(base).host;
  const what = 'the box round the plot, in longitude and latitude: nothing else of the house';
  const sent = { to: host, box: lonLat, what };
  const result = {
    version: 1, command: 'geo fetch-photo', dryRun: !o.write, source: 'Lantmäteriet, Ortofoto Nedladdning', attribution: LM_ATTRIBUTION, licence: LM_LICENCE,
  };
  if (!o.write && !o.list) {
    return { ...result, sent: null, wouldSend: { ...sent, then: 'the account, only to Lantmäteriet, to read the parts of the photo that the box needs' },
      wouldWrite: { file: image, house: `floors.${floor.id}.underlay (locked, with the credit)` }, areaMetres: [area[2] - area[0], area[3] - area[1]].map((v) => Math.round(v * 100) / 100),
      ...(inTheWay.length ? { needsReplace: inTheWay } : {}), warnings, note: 'nothing was sent or written: --list asks which photos there are (sends the box, without the account), --write fetches one' };
  }
  if (o.write && inTheWay.length && !o.replace) throw new Error(`${inTheWay.join(', and ')}: --replace puts the photo there instead`);
  // the account is looked for before anything is sent
  const auth = o.write ? lmAuthorization(LM_PHOTOS) : {};
  console.error(`Sends the box round the plot (longitude ${lonLat[0]} to ${lonLat[2]}, latitude ${lonLat[1]} to ${lonLat[3]}) to ${host}; nothing else of the house is sent.`);
  const inGrid = boxIn(box, place.target, SWEREF);
  const photos = photosIn(await stacSearch(base, lonLat, undefined, deps), inGrid, (lonLat[1] + lonLat[3]) / 2, base);
  if (!photos.length) throw new Error('Lantmäteriet has no aerial photo of the plot');
  const pick = choosePhoto(photos, { leaves: o.leaves as 'on' | 'off' | undefined, year: o.year });
  const listed = photos.map(describe);
  if (o.list && !o.write) return { ...result, sent, photos: listed, ...(pick ? { wouldTake: describe(pick.photo) } : {}), leavesFrom: 'guessed from the date and the latitude', warnings: [...warnings, ...(pick?.warnings ?? [])], note: 'nothing was written: --write fetches the photo (--leaves on|off, --year N)' };
  if (!pick) throw new Error(`no photo${o.year ? ` from ${o.year}` : ''}${o.leaves ? ` with leaves ${o.leaves}` : ''}: there are ${photos.map((p) => `${p.date ?? p.year} (leaves ${p.leaves})`).join(', ')}`);
  const { photo } = pick;
  warnings.push(...pick.warnings);
  const w = area[2] - area[0], h = area[3] - area[1];
  if (((inGrid[2] - inGrid[0]) * (inGrid[3] - inGrid[1])) / photo.pixel ** 2 > MOST_READ) {
    throw new Error(`the box is ${Math.round(w)} x ${Math.round(h)} m: too large for a photo with ${photo.pixel} m a pixel (at most ${MOST_READ / 1e6} million pixels are read). Take a smaller --margin, or an older photo with larger pixels (--list, --year)`);
  }

  const windows: PictureWindow[] = [], tiles: string[] = [];
  let left = MOST_READ + 1e6;
  for (const t of photo.tiles) {
    if (t.box && (t.box[0] > inGrid[2] || t.box[2] < inGrid[0] || t.box[1] > inGrid[3] || t.box[3] < inGrid[1])) continue;
    if (!lmOwn(t.href, base)) { warnings.push(`the file ${t.id} lies at ${new URL(t.href).host}, which is not Lantmäteriet's: left out`); continue; }
    try {
      const range = ranged(t.href, auth, deps, 'Lantmäteriet', (s) => warnings.push(s), LM_PHOTOS), head = await cogHeader(range, 4);
      const system = systemOf(head.crs === 'EPSG:5845' ? 'EPSG:3006' : head.crs ?? 'EPSG:3006');
      if (system?.id !== SWEREF.id) throw new HeightFileError('format', `GeoTIFF: expected SWEREF 99 TM, not ${head.crs}`);
      if (head.samples === 2) throw new HeightFileError('format', 'GeoTIFF: expected 1, 3 or 4 bands, not 2');
      const win = await readPictureWindow(range, head, inGrid, left);
      if (win) { windows.push(win); tiles.push(t.id); left -= win.width * win.height; }
    } catch (e) {
      if (e instanceof Missing) warnings.push(`the file ${t.id} is not there (${e.message})`);
      else if (e instanceof HeightFileError) throw new Error(`the photo ${t.id} could not be read: ${e.message}. Another photo may do: --list, --year`);
      else throw e;
    }
  }
  if (!windows.length) throw new Error('none of the photo\'s files could be used' + (warnings.length ? `: ${warnings.join('; ')}` : ''));
  const step = pixelFor(w, h, windows[0]!.dx), width = Math.max(1, Math.round(w / step)), height = Math.max(1, Math.round(h / step));
  const toGrid = converter(place.target, SWEREF);
  const { rgba, filled } = inModelFrame(windows, centre, width, height, step, (p) => toGrid(place.toTarget(p)));
  if (!filled) throw new Error('the photo has no picture of the plot (only empty pixels): try another, --list and --year');
  if (filled < 0.98) warnings.push(`only ${Math.round(filled * 100)} % of the box has a picture: the rest is white`);
  const jpeg = encodeJpeg(rgba, width, height, 90);

  const credit = `${LM_ATTRIBUTION}, ortofoto ${photo.date ?? photo.year} (CC BY 4.0), cut and turned`;
  const operation: UnderlayCommand = { op: 'underlay.set', floor: floor.id, image, at: centre.map((v) => Math.round(v * 1000) / 1000), width: Math.round(width * step * 1000) / 1000, rot: 0, locked: true, credit,
    ...(old?.crop ? { crop: [0, 0, 0, 0] } : {}) };
  underlayCommand(doc, operation);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, jpeg, { flag: o.replace ? 'w' : 'wx' });
  await commitHouse(housePath, source, doc.toString());
  return { ...result, sent, took: describe(photo), leavesFrom: 'guessed from the date and the latitude', tiles,
    file: image, bytes: jpeg.length, pixels: [width, height], metresPerPixel: Math.round(step * 1000) / 1000, floor: floor.id, operation,
    accuracy: `about ${ACCURACY.find(([p]) => photo.pixel <= p)![1]} m on the ground (mean error, Lantmäteriet); a roof or a tree top may lean further from where it stands`,
    placedBy: place.survey ? 'site.registration' : 'site.geo', others: listed.filter((p) => p.photo !== photo.collection), warnings,
    check: `preview ${basename(housePath)} --view plan --floor site --underlay --out site.png` };
}
