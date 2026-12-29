// A window of a cloud-optimized GeoTIFF read with byte ranges (#727, `geo fetch-heights`): the header first, then only
// the tiles (or strips) that the window touches. For Lantmäteriet's Markhöjdmodell (10 km tiles at 1 m: too large to
// read whole) and Copernicus GLO-30 (1° tiles), and for pictures with several bands (#929, Ortofoto Nedladdning). Pure: the bytes come from `range`, which the caller fetches.
import { HeightFileError, MAX_SAMPLES, type SurveyGrid } from './terrain-grid.ts';
import { inflate, readBlock } from './terrain-tiff.ts';
import { unpackLzw } from './tiff-lzw.ts';

/** Bytes [start, end) of the file; fewer at its end. */
export type Range = (start: number, end: number) => Promise<Uint8Array>;

export interface CogHeader {
  width: number; height: number; blockW: number; blockH: number; tiled: boolean;
  /** samples a pixel, side by side: 1 for heights, 3 or 4 for a colour picture */
  samples: number;
  offsets: number[]; counts: number[]; bits: number; format: number; compression: number; predictor: number; little: boolean; noData: number;
  /** the middle of the first pixel, and the pixel's size, in the file's system */
  west: number; north: number; dx: number; dy: number;
  /** 'EPSG:n' of the projected system; 'EPSG:4326' for latitude and longitude; undefined when the file does not say */
  crs?: string;
}

const fail = (why: string): never => { throw new HeightFileError('format', `GeoTIFF: ${why}`); };
class More { constructor(readonly need: number) {} }
const FIRST = 64 * 1024, MOST_HEADER = 16 * 1024 * 1024;

/** Reads the first image's header, asking for more of the file's start when its tags lie further in. `bands`: the most
 *  samples a pixel that are taken. */
export async function cogHeader(range: Range, bands = 1): Promise<CogHeader> {
  let want = FIRST;
  for (;;) {
    const bytes = await range(0, want);
    try { return parseHeader(bytes, bytes.length < want, bands); } catch (e) {
      if (!(e instanceof More)) throw e;
      if (e.need > MOST_HEADER) fail('the header is too large');
      want = Math.max(e.need + 4096, want * 4);
    }
  }
}

function parseHeader(b: Uint8Array, whole: boolean, bands: number): CogHeader {
  if (b.length < 8 || !((b[0] === 73 && b[1] === 73) || (b[0] === 77 && b[1] === 77))) fail('not a TIFF');
  const little = b[0] === 73, v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const need = (at: number, n: number) => { if (at + n > b.length) { if (whole) fail('truncated TIFF data'); throw new More(at + n); } };
  const u16 = (at: number) => (need(at, 2), v.getUint16(at, little)), u32 = (at: number) => (need(at, 4), v.getUint32(at, little));
  if (u16(2) !== 42) fail('expected classic TIFF (BigTIFF is not read)');
  const ifd = u32(4), n = u16(ifd);
  need(ifd + 2, n * 12);
  const tags = new Map<number, { type: number; count: number; at: number }>();
  const size: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8, 16: 8 };
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12, type = u16(e + 2), count = u32(e + 4), bytes = count * (size[type] ?? 1);
    tags.set(u16(e), { type, count, at: bytes <= 4 ? e + 8 : u32(e + 8) });
  }
  const nums = (id: number): number[] => {
    const t = tags.get(id);
    if (!t) return [];
    const s = size[t.type] ?? 1;
    need(t.at, t.count * s);
    return Array.from({ length: t.count }, (_, i) => t.type === 3 ? v.getUint16(t.at + i * 2, little) : t.type === 4 ? v.getUint32(t.at + i * 4, little)
      : t.type === 12 ? v.getFloat64(t.at + i * 8, little) : t.type === 16 ? Number(v.getBigUint64(t.at + i * 8, little)) : b[t.at + i]!);
  };
  const one = (id: number, d = 0) => nums(id)[0] ?? d;
  const width = one(256), height = one(257), bits = one(258, 1), format = one(339, 1), compression = one(259, 1), predictor = one(317, 1);
  if (!width || !height) fail('no image size');
  const samples = one(277, 1);
  if (samples > bands || samples < 1) fail(bands === 1 ? 'expected one sample per pixel' : `expected at most ${bands} samples per pixel, not ${samples}`);
  if (samples > 1 && one(284, 1) !== 1) fail('expected the bands of a pixel side by side, not in planes of their own');
  if (nums(258).some((v) => v !== bits)) fail('expected bands of one sample size');
  if (!(format === 3 ? [32, 64].includes(bits) : [1, 2].includes(format) && [8, 16, 32].includes(bits))) fail('unsupported sample size');
  if (![1, 5, 8, 32946].includes(compression)) throw new HeightFileError('compression', `GeoTIFF: expected uncompressed, LZW or Deflate data${compression === 7 ? ', not JPEG' : ''}`);
  const tiled = tags.has(324);
  const blockW = tiled ? one(322) : width, blockH = tiled ? one(323) : Math.min(height, one(278, height));
  const offsets = nums(tiled ? 324 : 273), counts = nums(tiled ? 325 : 279);
  const blocks = Math.ceil(width / blockW) * Math.ceil(height / blockH);
  if (!blockW || !blockH || offsets.length !== blocks || counts.length !== blocks) fail('missing tile or strip offsets');

  const geo = nums(34735), keys = new Map<number, number>();
  for (let i = 4; i + 3 < geo.length && i < 4 + 4 * (geo[3] ?? 0); i += 4) if (geo[i + 1] === 0) keys.set(geo[i]!, geo[i + 3]!);
  const model = keys.get(1024), projected = keys.get(3072), area = (keys.get(1025) ?? 1) === 1;
  const crs = model === 2 ? 'EPSG:4326' : projected && projected < 32767 ? `EPSG:${projected}` : undefined;
  let dx: number, dy: number, west: number, north: number;
  const matrix = nums(34264);
  if (matrix.length === 16) { dx = matrix[0]!; dy = -matrix[5]!; west = matrix[3]!; north = matrix[7]!; if (matrix[1] || matrix[4]) fail('expected a north-up image'); } else {
    const scale = nums(33550), tie = nums(33922);
    if (scale.length < 2 || tie.length < 6) fail('expected pixel scale and a model tiepoint');
    [dx, dy] = scale as [number, number];
    west = tie[3]! - tie[0]! * dx; north = tie[4]! + tie[1]! * dy;
  }
  if (area) { west += dx / 2; north -= dy / 2; }
  if (!(dx > 0 && dy > 0)) fail('expected a north-up image');
  let noData = NaN;
  const nd = tags.get(42113);
  if (nd) { need(nd.at, nd.count); const s = new TextDecoder().decode(b.subarray(nd.at, nd.at + nd.count)).replace(/\0+$/, '').trim(); if (s && !/^nan$/i.test(s)) noData = Number(s); }
  if (format === 3 && bits === 32) noData = Math.fround(noData);
  return { width, height, blockW, blockH, tiled, samples, offsets, counts, bits, format, compression, predictor, little, noData, west, north, dx, dy, ...(crs ? { crs } : {}) };
}

/** The pixels of the header's image within the box [x0, y0, x1, y1] in its system, with one pixel round it; null when
 *  the image does not reach the box. Blocks that lie close together in the file are asked in one range. */
export async function readWindow(range: Range, h: CogHeader, box: readonly [number, number, number, number]): Promise<SurveyGrid | null> {
  const c0 = Math.max(0, Math.floor((box[0] - h.west) / h.dx) - 1), c1 = Math.min(h.width - 1, Math.ceil((box[2] - h.west) / h.dx) + 1);
  const r0 = Math.max(0, Math.floor((h.north - box[3]) / h.dy) - 1), r1 = Math.min(h.height - 1, Math.ceil((h.north - box[1]) / h.dy) + 1);
  if (c0 > c1 || r0 > r1) return null;
  const width = c1 - c0 + 1, height = r1 - r0 + 1;
  if (width * height > MAX_SAMPLES) throw new HeightFileError('size', `GeoTIFF: the window is larger than ${MAX_SAMPLES} heights`);
  const values = new Float64Array(width * height).fill(NaN), sb = h.bits / 8;
  if (h.samples !== 1) fail('expected one sample per pixel');
  await eachBlock(range, h, [c0, r0, c1, r1], (block, bx, by, rows) => {
    const tile = new Float64Array(h.blockW * rows);
    readBlock(block, { columns: h.blockW, rows, x: 0, y: 0, width: h.blockW, sampleBytes: sb, format: h.format, predictor: h.predictor, little: h.little, noData: h.noData, values: tile });
    for (let r = Math.max(r0, by); r <= Math.min(r1, by + rows - 1); r++) for (let c = Math.max(c0, bx); c <= Math.min(c1, bx + h.blockW - 1); c++) {
      values[(r - r0) * width + (c - c0)] = tile[(r - by) * h.blockW + (c - bx)]!;
    }
  });
  return { width, height, west: h.west + c0 * h.dx, north: h.north - r0 * h.dy, dx: h.dx, dy: h.dy, values };
}

export interface PictureWindow { width: number; height: number; west: number; north: number; dx: number; dy: number; samples: number; data: Uint8Array }

/** The same of a picture with 8 bits a band: `data` has `samples` bytes a pixel. At most `most` pixels. */
export async function readPictureWindow(range: Range, h: CogHeader, box: readonly [number, number, number, number], most: number): Promise<PictureWindow | null> {
  if (h.bits !== 8 || h.format !== 1) fail(`expected a picture with 8 bits a band, not ${h.bits}`);
  if (h.predictor !== 1 && h.predictor !== 2) fail('unknown predictor');
  const c0 = Math.max(0, Math.floor((box[0] - h.west) / h.dx) - 1), c1 = Math.min(h.width - 1, Math.ceil((box[2] - h.west) / h.dx) + 1);
  const r0 = Math.max(0, Math.floor((h.north - box[3]) / h.dy) - 1), r1 = Math.min(h.height - 1, Math.ceil((h.north - box[1]) / h.dy) + 1);
  if (c0 > c1 || r0 > r1) return null;
  const width = c1 - c0 + 1, height = r1 - r0 + 1, n = h.samples, stride = h.blockW * n;
  if (width * height > most) throw new HeightFileError('size', `GeoTIFF: the window is ${width} x ${height} pixels: more than the ${Math.round(most / 1e6)} million that are read`);
  const data = new Uint8Array(width * height * n);
  await eachBlock(range, h, [c0, r0, c1, r1], (block, bx, by, rows) => {
    const from = Math.max(c0, bx), to = Math.min(c1, bx + h.blockW - 1);
    for (let r = Math.max(r0, by); r <= Math.min(r1, by + rows - 1); r++) {
      const row = block.subarray((r - by) * stride, (r - by + 1) * stride);
      const line = h.predictor === 2 ? Uint8Array.from(row) : row;
      if (h.predictor === 2) for (let i = n; i < stride; i++) line[i] = line[i]! + line[i - n]!;
      data.set(line.subarray((from - bx) * n, (to - bx + 1) * n), ((r - r0) * width + from - c0) * n);
    }
  });
  return { width, height, west: h.west + c0 * h.dx, north: h.north - r0 * h.dy, dx: h.dx, dy: h.dy, samples: n, data };
}

/** Every block that pixels [c0, r0, c1, r1] touch, unpacked, with its first column and row and how many rows it has. */
async function eachBlock(range: Range, h: CogHeader, [c0, r0, c1, r1]: [number, number, number, number], use: (block: Uint8Array, bx: number, by: number, rows: number) => void): Promise<void> {
  const across = Math.ceil(h.width / h.blockW), sb = (h.bits / 8) * h.samples;
  const wanted: number[] = [];
  for (let by = Math.floor(r0 / h.blockH); by <= Math.floor(r1 / h.blockH); by++) for (let bx = Math.floor(c0 / h.blockW); bx <= Math.floor(c1 / h.blockW); bx++) {
    const i = by * across + bx;
    if (h.counts[i]) wanted.push(i);            // a sparse block has no bytes: no heights
  }
  wanted.sort((a, b) => h.offsets[a]! - h.offsets[b]!);
  const runs: { start: number; end: number; blocks: number[] }[] = [];
  for (const i of wanted) {
    const s = h.offsets[i]!, e = s + h.counts[i]!, last = runs[runs.length - 1];
    if (last && s - last.end < 16 * 1024 && e - last.start < 32 * 1024 * 1024) { last.end = Math.max(last.end, e); last.blocks.push(i); } else runs.push({ start: s, end: e, blocks: [i] });
  }
  for (const run of runs) {
    const bytes = await range(run.start, run.end);
    if (bytes.length < run.end - run.start) throw new HeightFileError('truncated', 'GeoTIFF: truncated tile data');
    for (const i of run.blocks) {
      const bx = (i % across) * h.blockW, by = Math.floor(i / across) * h.blockH, rows = h.tiled ? h.blockH : Math.min(h.blockH, h.height - by);
      const expected = h.blockW * rows * sb;
      let block = bytes.subarray(h.offsets[i]! - run.start, h.offsets[i]! - run.start + h.counts[i]!);
      if (h.compression === 5) block = unpackLzw(block, expected) ?? fail('invalid LZW tile');
      else if (h.compression !== 1) { try { block = await inflate(block, expected); } catch { fail('invalid Deflate tile'); } }
      if (block.length !== expected) fail('unexpected tile size');
      use(block, bx, by, rows);
    }
  }
}
