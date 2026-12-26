// Heights in a GeoTIFF (docs/terrain-plan.md, Import of elevation data): the same reader in the browser and on the
// command line, so no node imports.
import { HeightFileError, MAX_SAMPLES, type HeightFileProblem, type SurveyGrid } from './terrain-grid.ts';
import { unpackLzw } from './tiff-lzw.ts';

const maxSamples = MAX_SAMPLES;
const typeSize: Record<number, number> = { 2: 1, 3: 2, 4: 4, 12: 8 };

function fail(reason: string, kind: HeightFileProblem = 'format'): never {
  throw new HeightFileError(kind, `GeoTIFF: ${reason}`);
}

/** Inflates a zlib block, stopping as soon as more than `max` bytes come out. */
export async function inflate(data: Uint8Array, max: number): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const out = new Uint8Array(max);
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out.subarray(0, n);
    if (n + value.length > max) { await reader.cancel(); throw new Error('too long'); }
    out.set(value, n);
    n += value.length;
  }
}

// With no explicit unit key, recognize common projected CRSs whose axes are in metres.
function knownMetricProjection(code: number): boolean {
  return [2154, 27700, 3006, 3035, 3067, 3413, 3857, 5514, 2193].includes(code)
    || (code >= 32601 && code <= 32660) || (code >= 32701 && code <= 32760)
    || (code >= 26901 && code <= 26923) || (code >= 25828 && code <= 25838)
    || (code >= 7850 && code <= 7859) || (code >= 3007 && code <= 3018);
}

export const readGeoTiff = async (bytes: Uint8Array): Promise<SurveyGrid> => (await parseGeoTiff(bytes)).grid;

/** The grid, the EPSG number of its coordinate system when the file gives one, and whether its samples are whole
 *  numbers (a canopy height model in decimetres, #726) rather than floating point. */
export async function parseGeoTiff(bytes: Uint8Array): Promise<{ grid: SurveyGrid; epsg?: number; integer: boolean }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const marker = bytes[0];
  const little = marker === 73;
  if (bytes.length < 8 || ![73, 77].includes(marker) || bytes[1] !== marker) fail('invalid TIFF header');
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  if (u16(2) !== 42) fail('expected classic TIFF');
  function bounded(offset: number, length: number) {
    if (!Number.isSafeInteger(length) || offset > bytes.length - length) fail('truncated TIFF data', 'truncated');
  }
  /** The tags of one image, and where the next image is described. */
  function directory(at: number): { tags: Map<number, number>; next: number } {
    if (at < 8) fail('invalid image directory offset');
    bounded(at, 2);
    const entries = u16(at), tags = new Map<number, number>();
    bounded(at + 2, entries * 12 + 4);
    for (let i = 0; i < entries; i++) {
      const entry = at + 2 + i * 12, id = u16(entry);
      if (tags.has(id)) fail(`duplicate tag ${id}`);
      tags.set(id, entry);
    }
    return { tags, next: u32(at + 2 + entries * 12) };
  }
  const tags = fullImage();

  /** A file may also hold smaller copies of the image (overviews) and masks: the largest image that is neither. */
  function fullImage(): Map<number, number> {
    const seen = new Set<number>();
    let best: { tags: Map<number, number>; rank: number; area: number } | undefined, cut = false;
    for (let at = u32(4); (at || !seen.size) && !seen.has(at) && seen.size < 64;) {
      seen.add(at);
      let image: ReturnType<typeof directory>;
      try { image = directory(at); } catch (e) { if (seen.size === 1) throw e; cut = true; break; }
      const whole = (id: number) => {
        const entry = image.tags.get(id), type = entry === undefined ? 0 : u16(entry + 2);
        return type === 3 ? u16(entry! + 8) : type === 4 ? u32(entry! + 8) : 0;
      };
      const kind = whole(254), mask = !!(kind & 4), copy = !!(kind & 1) || whole(255) === 2;
      const rank = mask ? 0 : (copy ? 1 : 3) + (image.tags.has(34735) ? 1 : 0), area = whole(256) * whole(257);
      if (!best || rank > best.rank || (rank === best.rank && area > best.area)) best = { tags: image.tags, rank, area };
      at = image.next;
    }
    if (cut && best!.rank < 3) fail('truncated TIFF data', 'truncated');
    return best!.tags;
  }

  function field(id: number, types: number[], limit: number) {
    const at = tags.get(id);
    if (at === undefined) return;
    const type = u16(at + 2), count = u32(at + 4);
    if (!types.includes(type) || !count || count > limit) fail(`invalid tag ${id}`);
    const size = typeSize[type];
    const start = count * size <= 4 ? at + 8 : u32(at + 8);
    bounded(start, count * size);
    return { type, count, start };
  }
  function numbers(id: number, types: number[], limit: number): number[] {
    const data = field(id, types, limit);
    if (!data) return [];
    const { type, count, start } = data;
    const get = type === 3 ? u16 : type === 4 ? u32 : (at: number) => view.getFloat64(at, little);
    return Array.from({ length: count }, (_, i) => get(start + i * typeSize[type]));
  }
  const scalar = (id: number, fallback = 0) => numbers(id, [3, 4], 1)[0] ?? fallback;

  const width = scalar(256), height = scalar(257);
  if (width * height > maxSamples) fail(`grid exceeds ${maxSamples} samples`, 'size');
  if (!width || !height) fail(`grid exceeds ${maxSamples} samples or has invalid dimensions`);
  if (scalar(277, 1) !== 1 || scalar(284, 1) !== 1) fail('expected one sample per pixel');
  if (scalar(274, 1) !== 1 || scalar(266, 1) !== 1) fail('unsupported TIFF orientation or fill order');
  const bits = scalar(258, 1), format = scalar(339, 1), sampleBytes = bits / 8;
  if (!(format === 3 ? [32, 64].includes(bits) : [1, 2].includes(format) && [8, 16, 32].includes(bits))) {
    fail('unsupported integer or floating-point sample size');
  }
  const compression = scalar(259, 1), predictor = scalar(317, 1);
  if (![1, 5, 8, 32946].includes(compression)) fail('expected uncompressed, LZW or Deflate data', 'compression');
  if (!(predictor === 1 || predictor === 2 && format !== 3 || predictor === 3 && format === 3)) {
    fail('unsupported predictor for sample format');
  }

  const geo = numbers(34735, [3], 65_535);
  if (geo[0] !== 1 || geo[1] !== 1 || geo.length < 4 + 4 * geo[3]) fail('invalid GeoKey directory');
  const geoKeys = new Map<number, number>();
  const seenKeys = new Set<number>();
  for (let i = 4; i < 4 + 4 * geo[3]; i += 4) {
    const [key, location, count, value] = geo.slice(i, i + 4);
    if (seenKeys.has(key)) fail(`duplicate GeoKey ${key}`);
    seenKeys.add(key);
    if (location === 0 && count === 1) geoKeys.set(key, value);
  }
  function key(id: number) {
    const value = geoKeys.get(id);
    if (value === undefined && seenKeys.has(id)) fail(`invalid GeoKey ${id}`);
    return value;
  }
  const unit = key(3076), projection = key(3072), verticalUnit = key(4099);
  if (key(1024) !== 1 || (unit === undefined ? !knownMetricProjection(projection ?? 0) : unit !== 9001)) {
    fail('expected a projected CRS with metre units', key(1024) === 2 ? 'degrees' : 'units');
  }
  if (verticalUnit !== undefined && verticalUnit !== 9001) fail('expected elevations in metres', 'units');
  const raster = key(1025) ?? 1;
  if (raster !== 1 && raster !== 2) fail('unsupported raster pixel interpretation');

  let dx: number, dy: number, west: number, north: number;
  if (tags.has(34264)) {
    const matrix = numbers(34264, [12], 16);
    if (matrix.length !== 16 || [1, 2, 4, 6, 12, 13, 14].some(i => matrix[i] !== 0) || matrix[15] !== 1) {
      fail('expected an axis-aligned north-up model transform');
    }
    dx = matrix[0];
    dy = -matrix[5];
    west = matrix[3];
    north = matrix[7];
  } else {
    const scale = numbers(33550, [12], 3);
    const tiepoints = numbers(33922, [12], 6);
    if (scale.length !== 3 || tiepoints.length !== 6) fail('expected pixel scale and a model tiepoint');
    [dx, dy] = scale;
    west = tiepoints[3] - tiepoints[0] * dx;
    north = tiepoints[4] + tiepoints[1] * dy;
  }
  if (raster === 1) {
    west += dx / 2;
    north -= dy / 2;
  }
  if (!(dx > 0 && dy > 0) || ![west, north, west + dx * width, north - dy * height].every(Number.isFinite)) {
    fail('invalid north-up raster coordinates');
  }

  let noData = NaN;
  const noDataField = field(42113, [2], 128);
  if (noDataField) {
    const raw = new TextDecoder().decode(bytes.subarray(noDataField.start, noDataField.start + noDataField.count));
    const value = raw.replace(/\0+$/, '').trim();
    if (!value || (!/^nan$/i.test(value) && !Number.isFinite(Number(value)))) fail('invalid NODATA value');
    noData = format === 3 && bits === 32 ? Math.fround(Number(value)) : Number(value);
  }

  const tiled = tags.has(324) || tags.has(325);
  const columns = tiled ? scalar(322) : width;
  const rows = tiled ? scalar(323) : Math.min(height, scalar(278, height));
  if (!columns || !rows || columns * rows > maxSamples) fail('invalid strip or tile dimensions');
  const across = Math.ceil(width / columns), down = Math.ceil(height / rows);
  if (across * down * columns * rows > maxSamples * 4) fail('strip or tile padding exceeds import limit');
  const count = across * down;
  const offsets = numbers(tiled ? 324 : 273, [3, 4], count);
  const lengths = numbers(tiled ? 325 : 279, [3, 4], count);
  if (offsets.length !== count || lengths.length !== count) fail('missing strip or tile offsets or byte counts');

  const blockOf = (i: number) => {
    const y = Math.floor(i / across) * rows, blockRows = tiled ? rows : Math.min(rows, height - y);
    return { x: (i % across) * columns, y, blockRows, expected: columns * blockRows * sampleBytes };
  };
  // every block is looked at before room is made for the heights: a small file must not claim much memory or time
  for (let i = 0; i < count; i++) {
    const { expected } = blockOf(i), length = lengths[i];
    bounded(offsets[i], length);
    if (compression === 1 ? length !== expected : length > expected * 2 + 1024) fail('unexpected strip or tile byte count');
    if (compression !== 1 && expected > length * 4096) fail('invalid compressed block or decoded size', 'truncated');
  }

  const values = new Float64Array(width * height);
  for (let i = 0; i < count; i++) {
    const { x, y, blockRows, expected } = blockOf(i);
    let block = bytes.subarray(offsets[i], offsets[i] + lengths[i]);
    if (compression === 5) {
      // an older LZW, with the lowest bit first, begins like this
      if (block[0] === 0 && block[1] & 1) fail('expected uncompressed, LZW or Deflate data', 'compression');
      block = unpackLzw(block, expected) ?? fail('invalid LZW block or decoded size', 'truncated');
    } else if (compression !== 1) {
      try {
        block = await inflate(block, expected);
      } catch {
        fail('invalid Deflate block or decoded size', 'truncated');
      }
    }
    if (block.length !== expected) fail('unexpected strip or tile byte count');
    readBlock(block, { columns, rows: Math.min(blockRows, height - y), x, y, width, sampleBytes, format, predictor, little, noData, values });
  }
  return { grid: { width, height, west, north, dx, dy, values }, ...(projection && projection < 32767 ? { epsg: projection } : {}), integer: format !== 3 };
}

export type Block = {
  columns: number; rows: number; x: number; y: number; width: number;
  sampleBytes: number; format: number; predictor: number; little: boolean; noData: number; values: Float64Array;
};

export function readBlock(data: Uint8Array, block: Block) {
  const { columns, rows, x, y, width, sampleBytes, format, predictor, little, noData, values } = block;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const rowBytes = columns * sampleBytes;
  const floatBytes = new Uint8Array(sampleBytes);
  const floating = new DataView(floatBytes.buffer);
  const getInt = sampleBytes === 1 ? (i: number) => view.getUint8(i)
    : sampleBytes === 2 ? (i: number) => view.getUint16(i, little)
      : (i: number) => view.getUint32(i, little);
  const modulus = 2 ** (sampleBytes * 8);
  for (let row = 0; row < rows; row++) {
    const start = row * rowBytes;
    let previous = 0;
    const planeBytes = predictor === 3 ? Uint8Array.from(data.subarray(start, start + rowBytes)) : undefined;
    if (planeBytes) {
      for (let i = 1; i < rowBytes; i++) planeBytes[i] += planeBytes[i - 1];
    }
    for (let column = 0; column < Math.min(columns, width - x); column++) {
      const offset = start + column * sampleBytes;
      let value: number;
      if (planeBytes) {
        for (let b = 0; b < sampleBytes; b++) floatBytes[b] = planeBytes[b * columns + column];
        value = sampleBytes === 4 ? floating.getFloat32(0) : floating.getFloat64(0);
      } else if (format === 3) {
        value = sampleBytes === 4 ? view.getFloat32(offset, little) : view.getFloat64(offset, little);
      } else {
        const raw = getInt(offset);
        previous = predictor === 2 ? (raw + previous) % modulus : raw;
        value = format === 2 && previous >= modulus / 2 ? previous - modulus : previous;
      }
      values[(y + row) * width + x + column] = Number.isFinite(value) && value !== noData ? value : NaN;
    }
  }
}
