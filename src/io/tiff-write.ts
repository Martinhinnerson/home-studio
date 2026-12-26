// A minimal GeoTIFF writer for `geo fetch-heights` (#727): one band of 32-bit floating point heights, uncompressed, in
// one strip, north up, in a projected system in metres. What terrain-tiff.ts (and GDAL, QGIS) read. Pure.
import type { SurveyGrid } from './terrain-grid.ts';

/** `grid.west`/`grid.north` are the middle of the first cell. `epsg`: the projected system; `vertical`: the height
 *  system's EPSG number when it is known (5613 RH 2000, 3855 EGM2008). Cells without a height are NaN. */
export function writeGeoTiff(grid: SurveyGrid, epsg: number, vertical?: number): Uint8Array {
  const { width, height, west, north, dx, dy, values } = grid;
  const geoKeys = [[1024, 1], [1025, 1], [3072, epsg], [3076, 9001], ...(vertical ? [[4096, vertical]] : []), [4099, 9001]];
  const keys = [1, 1, 0, geoKeys.length, ...geoKeys.flatMap(([k, v]) => [k!, 0, 1, v!])];
  const noData = new TextEncoder().encode('nan\0');
  // [tag, type, values]: type 3 SHORT, 4 LONG, 12 DOUBLE, 2 ASCII
  const data = width * height * 4;
  const tags: [number, number, number[] | Uint8Array][] = [
    [256, 4, [width]], [257, 4, [height]], [258, 3, [32]], [259, 3, [1]], [262, 3, [1]], [273, 4, [0]], [277, 3, [1]],
    [278, 4, [height]], [279, 4, [data]], [284, 3, [1]], [339, 3, [3]],
    [33550, 12, [dx, dy, 0]], [33922, 12, [0, 0, 0, west - dx / 2, north + dy / 2, 0]], [34735, 3, keys], [42113, 2, noData],
  ];
  const size = (t: number) => (t === 3 ? 2 : t === 4 ? 4 : t === 12 ? 8 : 1);
  const ifdAt = 8, ifdLength = 2 + tags.length * 12 + 4;
  let extra = ifdAt + ifdLength;
  const placed = tags.map(([tag, type, v]) => {
    const bytes = v.length * size(type);
    const at = bytes > 4 ? extra : -1;
    if (bytes > 4) extra += bytes + (bytes % 2);
    return { tag, type, v, at };
  });
  const dataAt = extra + (extra % 4 ? 4 - (extra % 4) : 0);
  const out = new Uint8Array(dataAt + data), view = new DataView(out.buffer);
  out[0] = out[1] = 73;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdAt, true);
  view.setUint16(ifdAt, tags.length, true);
  const put = (at: number, type: number, x: number) => {
    if (type === 3) view.setUint16(at, x, true); else if (type === 4) view.setUint32(at, x, true); else if (type === 12) view.setFloat64(at, x, true); else out[at] = x;
  };
  placed.forEach(({ tag, type, v, at }, i) => {
    const e = ifdAt + 2 + i * 12;
    view.setUint16(e, tag, true);
    view.setUint16(e + 2, type, true);
    view.setUint32(e + 4, v.length, true);
    const vals = tag === 273 ? [dataAt] : Array.from(v);
    if (at < 0) vals.forEach((x, k) => put(e + 8 + k * size(type), type, x));
    else { view.setUint32(e + 8, at, true); vals.forEach((x, k) => put(at + k * size(type), type, x)); }
  });
  view.setUint32(ifdAt + 2 + tags.length * 12, 0, true);
  for (let i = 0; i < width * height; i++) view.setFloat32(dataAt + i * 4, values[i]!, true);
  return out;
}
