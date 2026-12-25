// A picture as the handbook's PDF takes it (#329), without a browser: decoded by resvg (already used for PNG previews),
// scaled so that its longer side is at most PICTURE_SIDE, turned as the camera said, on white, and written as a JPEG.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { imageSize } from '../io/asset-inventory.ts';
import { jpegOrientation, pictureType } from '../io/picture-clean.ts';
import { encodeJpeg } from '../io/jpeg-encode.ts';
import { PICTURE_SIDE, type Picture } from '../export/handbook-files.ts';

let ready: Promise<unknown> | null = null;

export async function recodePicture(bytes: Uint8Array): Promise<Picture> {
  const type = pictureType(bytes);
  if (type === 'image/webp') throw new Error('webp');
  const size = type === 'image/gif' ? { width: bytes[6]! | (bytes[7]! << 8), height: bytes[8]! | (bytes[9]! << 8) } : imageSize(bytes);
  if (!type || !size?.width || !size.height || size.width * size.height > 60e6) throw new Error('unreadable');
  const k = Math.min(1, PICTURE_SIDE / Math.max(size.width, size.height));
  const w = Math.max(1, Math.round(size.width * k)), h = Math.max(1, Math.round(size.height * k));
  const { initWasm, Resvg } = await import('@resvg/resvg-wasm');
  // render-plan.ts starts the same module; a second start is refused, and the module is then already there
  ready ??= readFile(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')).then((b) => initWasm(b)).catch((e) => { if (!/initialized/i.test(String(e))) throw e; });
  await ready;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image width="${w}" height="${h}" preserveAspectRatio="none" href="data:${type};base64,${Buffer.from(bytes).toString('base64')}"/></svg>`;
  const rendered = new Resvg(svg).render(), px = rendered.pixels;
  let seen = false;
  for (let i = 3; i < px.length; i += 4) if (px[i]) { seen = true; break; }
  if (!seen) throw new Error('unreadable');   // resvg leaves out what it cannot decode
  const turn = type === 'image/jpeg' ? jpegOrientation(bytes) : 1, side = turn >= 5;
  const W = side ? h : w, H = side ? w : h, rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // where this pixel of the upright picture lies in the stored one (Exif orientation 1..8)
    const [sx, sy] = turn === 2 ? [w - 1 - x, y] : turn === 3 ? [w - 1 - x, h - 1 - y] : turn === 4 ? [x, h - 1 - y]
      : turn === 5 ? [y, x] : turn === 6 ? [y, h - 1 - x] : turn === 7 ? [w - 1 - y, h - 1 - x] : turn === 8 ? [w - 1 - y, x] : [x, y];
    const s = (sy * w + sx) * 4, d = (y * W + x) * 4, a = px[s + 3]!;
    // resvg's pixels are premultiplied: what is not covered becomes white paper
    rgba[d] = px[s]! + 255 - a; rgba[d + 1] = px[s + 1]! + 255 - a; rgba[d + 2] = px[s + 2]! + 255 - a; rgba[d + 3] = 255;
  }
  return { jpeg: encodeJpeg(rgba, W, H), width: W, height: H };
}
