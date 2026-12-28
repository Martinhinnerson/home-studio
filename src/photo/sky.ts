// The sky of a photo (#823): a Radiance panorama split into a dome without its sun, and the sun by itself, so the sun can
// stand where it does at the chosen time. The picture is turned over left to right: Bloodshot reads panoramas mirrored.

export interface Panorama { width: number; height: number; /** red, green, blue in linear light, top row first */ rgb: Float32Array }

export function readHdr(b: Uint8Array): Panorama {
  let at = 0;
  const line = () => { const s = at; while (at < b.length && b[at] !== 10) at++; return new TextDecoder().decode(b.subarray(s, at++)); };
  if (!line().startsWith('#?')) throw new Error('not a Radiance picture');
  while (at < b.length && line() !== '');
  const m = /^-Y (\d+) \+X (\d+)$/.exec(line());
  if (!m) throw new Error('the Radiance picture has an unusual layout');
  const height = Number(m[1]), width = Number(m[2]), rgb = new Float32Array(width * height * 3), row = new Uint8Array(width * 4);
  if (width > 16384 || height > 8192) throw new Error('the Radiance picture is too large');
  for (let y = 0; y < height; y++) {
    if (b[at] === 2 && b[at + 1] === 2 && (b[at + 2]! << 8 | b[at + 3]!) === width) {
      at += 4;
      for (let c = 0; c < 4; c++) for (let x = 0; x < width;) {
        const n = b[at++]!;
        if (n === undefined || !n || x + (n > 128 ? n - 128 : n) > width) throw new Error('the Radiance picture is damaged');
        if (n > 128) { const v = b[at++]!; for (let k = 0; k < n - 128; k++) row[x++ * 4 + c] = v; }
        else for (let k = 0; k < n; k++) row[x++ * 4 + c] = b[at++]!;
      }
    } else { row.set(b.subarray(at, at + width * 4)); at += width * 4; }
    for (let x = 0; x < width; x++) {
      const e = row[x * 4 + 3]!, s = e ? 2 ** (e - 136) : 0;
      for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = row[x * 4 + c]! * s;
    }
  }
  return { width, height, rgb };
}

export function writeHdr({ width, height, rgb }: Panorama): Uint8Array {
  const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`), out = new Uint8Array(head.length + width * height * 4);
  out.set(head);
  for (let i = 0, o = head.length; i < rgb.length; i += 3, o += 4) {
    const m = Math.max(rgb[i]!, rgb[i + 1]!, rgb[i + 2]!);
    if (m < 1e-9) continue;
    const e = Math.floor(Math.log2(m)) + 1, s = 256 / 2 ** e;
    for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, rgb[i + c]! * s);
    out[o + 3] = e + 128;
  }
  return out;
}

export interface Sky { dome: Panorama; /** where the sun was in the dome: radians about up, 0 towards +z, growing towards +x */ sunTurn: number; /** its light on a surface facing it */ beam: [number, number, number]; /** degrees above the horizon when it was photographed */ sunHeight: number }

const SUN = 2.5, RING = 3.2;   // degrees round the brightest point: the sun, and the sky just outside it

export function splitSky(p: Panorama): Sky {
  const { width: w, height: h } = p, rgb = new Float32Array(p.rgb.length);
  let best = -1, peak = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const from = (y * w + (w - 1 - x)) * 3, to = (y * w + x) * 3;
    rgb[to] = p.rgb[from]!; rgb[to + 1] = p.rgb[from + 1]!; rgb[to + 2] = p.rgb[from + 2]!;
    const l = rgb[to]! * 0.2126 + rgb[to + 1]! * 0.7152 + rgb[to + 2]! * 0.0722;
    if (y < h / 2 && l > peak) { peak = l; best = y * w + x; }
  }
  if (best < 0) throw new Error('the sky picture is dark');
  const dir = (x: number, y: number) => { const t = (y + 0.5) * Math.PI / h, a = ((x + 0.5) / w - 0.5) * 2 * Math.PI; return [Math.sin(t) * Math.sin(a), Math.cos(t), Math.sin(t) * Math.cos(a)] as const; };
  const c = dir(best % w, Math.floor(best / w)), near: { i: number; area: number }[] = [], ring: number[][] = [[], [], []];
  const cosSun = Math.cos(SUN * Math.PI / 180), cosRing = Math.cos(RING * Math.PI / 180);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = dir(x, y), k = d[0] * c[0] + d[1] * c[1] + d[2] * c[2];
    if (k < cosRing) continue;
    const i = (y * w + x) * 3;
    if (k > cosSun) near.push({ i, area: Math.sin((y + 0.5) * Math.PI / h) * (Math.PI / h) * (2 * Math.PI / w) });
    else for (let q = 0; q < 3; q++) ring[q]!.push(rgb[i + q]!);
  }
  const around = ring.map((v) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0), beam: [number, number, number] = [0, 0, 0];
  for (const { i, area } of near) for (let q = 0; q < 3; q++) {
    const over = Math.max(0, rgb[i + q]! - around[q]!);
    beam[q] += over * area; rgb[i + q] -= over;
  }
  return { dome: { width: w, height: h, rgb }, sunTurn: Math.atan2(c[0], c[2]), beam, sunHeight: Math.asin(c[1]) * 180 / Math.PI };
}
