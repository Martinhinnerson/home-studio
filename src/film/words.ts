// Title cards and captions (#936): plain words as SVG, drawn by the same resvg that draws the plans, and laid over a picture. Pure.
import { esc } from '../export/sheet.ts';
import { readPng } from '../io/png-read.ts';
import { writePng } from '../photo/image.ts';
import type { Words } from './plan.ts';

/** Words broken into lines of at most about `most` letters. */
export function lines(text: string, most: number): string[] {
  const out: string[] = [];
  for (const word of text.trim().split(/\s+/)) { const last = out.at(-1); if (last !== undefined && (last + ' ' + word).length <= most) out[out.length - 1] = last + ' ' + word; else out.push(word); }
  return out;
}

/** About how wide a letter is, as a share of its height. */
const LETTER = 0.5;
export function wordsSvg(words: Words, width: number, height: number, family: string): string {
  const r = (v: number) => Math.round(v * 100) / 100, side = Math.min(width, height), at = (x: number, y: number, size: number, color: string, text: string, more = '') => `<text x="${r(x)}" y="${r(y)}" font-family="${esc(family)}" font-size="${r(size)}" fill="${color}"${more}>${esc(text)}</text>`;
  let body = '';
  if (words.card) {
    const room = width * 0.8, left = width * 0.1;
    const fit = (text: string, size: number, rows: number) => { let s = size, l = lines(text, room / (s * LETTER)); while (s > size / 4 && (l.length > rows || l.some((x) => x.length * s * LETTER > room))) { s *= 0.92; l = lines(text, room / (s * LETTER)); } return { s, l }; };
    const title = fit(words.card.title, side * 0.11, 2), text = words.card.text ? fit(words.card.text, side * 0.048, 3) : { s: 0, l: [] };
    const gap = side * 0.055, tall = title.l.length * title.s * 1.15 + (text.l.length ? 2 * gap + text.l.length * text.s * 1.4 : 0);
    let y = (height - tall) / 2 + title.s * 0.85;
    body = `<rect width="${width}" height="${height}" fill="#23272b"/>`;
    for (const l of title.l) { body += at(left, y, title.s, '#f6f3ec', l); y += title.s * 1.15; }
    if (text.l.length) {
      y += gap - title.s * 0.85;
      body += `<rect x="${r(left)}" y="${r(y)}" width="${r(side * 0.12)}" height="${r(Math.max(1, side * 0.006))}" fill="#c9a36a"/>`;
      y += gap + text.s * 0.7;
      for (const l of text.l) { body += at(left, y, text.s, '#cfd2d0', l); y += text.s * 1.4; }
    }
  } else if (words.caption) {
    const text = words.caption, size = Math.min(side * 0.055, (width * 0.85) / (text.length * LETTER)), pad = size * 0.55, x = side * 0.06, y = height - side * 0.07;
    // a dark, see-through plate, so that it reads over sky and floor alike
    body = `<rect x="${r(x - pad)}" y="${r(y - size * 1.1)}" width="${r(Math.min(width - x, text.length * size * LETTER) + 2 * pad)}" height="${r(size * 1.6)}" rx="${r(size * 0.25)}" fill="#14171a" fill-opacity="0.55"/>` + at(x, y, size, '#ffffff', text);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
}

/** Drawn words over a picture of the same size (none: over black); both and the answer are PNG files. */
export function lay(picture: Uint8Array | null, drawn: Uint8Array, alpha: number): Uint8Array {
  const top = readPng(drawn), under = picture && readPng(picture), { width, height } = top, rgb = new Uint8Array(width * height * 3);
  if (under && (under.width !== width || under.height !== height)) throw new Error(`the words are ${width}x${height}, the picture ${under.width}x${under.height}`);
  for (let i = 0; i < width * height; i++) {
    const a = (top.rgba[i * 4 + 3]! / 255) * alpha;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(top.rgba[i * 4 + c]! * a + (under ? under.rgba[i * 4 + c]! : 0) * (1 - a));
  }
  return writePng(width, height, rgb, true);
}
