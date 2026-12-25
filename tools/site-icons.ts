// The app icons of the published site (#632): the project page's mark (site/index.html) drawn as PNG, so that no image
// program or binary file is needed. The mark fits the middle 80 % that a "maskable" icon must keep.
import { deflateSync } from 'node:zlib';

const GREEN = [0x1d, 0x5c, 0x4b], CREAM = [0xf6, 0xf3, 0xec];
// M8 15.5 16 9l8 6.5V24h-5.5v-5h-5v5H8z in a 32 × 32 box
const HOUSE: [number, number][] = [[8, 15.5], [16, 9], [24, 15.5], [24, 24], [18.5, 24], [18.5, 19], [13.5, 19], [13.5, 24], [8, 24]];

function inHouse(x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = HOUSE.length - 1; i < HOUSE.length; j = i++) {
    const [ax, ay] = HOUSE[i]!, [bx, by] = HOUSE[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
function inTile(x: number, y: number, r: number): boolean {
  const dx = Math.max(r - x, x - (32 - r), 0), dy = Math.max(r - y, y - (32 - r), 0);
  return dx * dx + dy * dy <= r * r;
}

/** `corner` is the tile's corner radius in the 32 box; 0 fills the square (the system cuts its own shape). */
export function iconPng(size: number, corner: number): Uint8Array<ArrayBuffer> {
  const S = 4, raw = new Uint8Array(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let tile = 0, house = 0;
    for (let i = 0; i < S * S; i++) {
      const u = ((x + ((i % S) + 0.5) / S) * 32) / size, v = ((y + (Math.floor(i / S) + 0.5) / S) * 32) / size;
      if (corner && !inTile(u, v, corner)) continue;
      tile++;
      if (inHouse(u, v)) house++;
    }
    const o = y * (size * 4 + 1) + 1 + x * 4;
    for (let c = 0; c < 3; c++) raw[o + c] = tile ? Math.round((GREEN[c]! * (tile - house) + CREAM[c]! * house) / tile) : 0;
    raw[o + 3] = Math.round((tile / (S * S)) * 255);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);      // 8 bits, RGBA
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    out.set(body, 4);
    out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4);
    return out;
  };
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]));
}
