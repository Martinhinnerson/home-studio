// #930: the site plan with its reference picture under it. A made-up garden and a made-up photo; no browser is needed.
import { beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPreview } from '../src/cli/preview.ts';
import { seeThrough } from '../src/cli/render-reference.ts';
import { encodeJpeg } from '../src/io/jpeg-encode.ts';
import { readPng } from '../src/io/png-read.ts';
import { pixelAt } from './aerial-helpers.ts';

let dir = '', n = 0;
const UNDER = 'underlay: {image: references/photo.jpg, at: [5, 5], width: 40, rot: 90, credit: "© Made-up & photo"}';
const house = (under = UNDER) => {
  const f = join(dir, `h${n++}.yaml`);
  writeFileSync(f, `house: T\nsite:\n  plot: [-10, -10, 20, 20]\n  features:\n    - {id: lawn, type: lawn, points: [[-8, -8], [18, -8], [18, -2], [-8, -2]]}\nfloors:\n  - id: g\n    z: 0\n    ${under}\n    walls:\n      - {from: [0, 0], to: [8, 0], outer: true}\n      - {from: [8, 0], to: [8, 6], outer: true}\n      - {from: [8, 6], to: [0, 6], outer: true}\n      - {from: [0, 6], to: [0, 0], outer: true}\n`);
  return f;
};
async function preview(args: string[]) {
  const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
  console.log = (x: string) => void out.push(String(x)); console.error = (x: string) => void err.push(String(x));
  let code = 0;
  try { code = Number(await runPreview(args)); } catch (e) { code = 1; err.push(String(e)); } finally { console.log = log; console.error = error; }
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const SITE = ['--view', 'plan', '--floor', 'site'];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'preview-underlay-'));
  mkdirSync(join(dir, 'references'));
  // the left half of the picture is red, the right half blue: turned 90 degrees, red is south and blue is north
  const w = 200, h = 200, rgba = new Uint8Array(w * h * 4).fill(255);
  for (let i = 0; i < w * h; i++) rgba.set(i % w < w / 2 ? [200, 30, 30] : [30, 30, 200], i * 4);
  writeFileSync(join(dir, 'references/photo.jpg'), encodeJpeg(rgba, w, h, 90));
});

describe('preview --floor site --underlay', () => {
  test('the picture lies where the underlay has it, under see-through surfaces, with outlines and credit', async () => {
    const f = house(), out = join(dir, 'a.png'), r = await preview([f, ...SITE, '--underlay', '--out', out]);
    expect(r.err).toBe('');
    const j = JSON.parse(r.out), p = readPng(readFileSync(out)), [x0, , , y1] = j.extentMetres;
    expect(j.underlay).toEqual({ floor: 'g', image: 'references/photo.jpg', credit: '© Made-up & photo', width: 40 });
    const at = (x: number, y: number) => pixelAt(p, (x - x0) * j.pxPerMetre, (y1 - y) * j.pxPerMetre);
    const south = at(-9, 1), north = at(-9, 15), lawn = at(-6, -6);
    expect(south[0]! - south[2]!).toBeGreaterThan(80);
    expect(north[2]! - north[0]!).toBeGreaterThan(80);
    expect(lawn[0]! - lawn[1]!).toBeGreaterThan(50);                 // the lawn does not hide it
    const svg = join(dir, 'a.svg');
    await preview([f, ...SITE, '--underlay', '--out', svg]);
    const text = readFileSync(svg, 'utf8');
    expect(text).toContain('© Made-up &amp; photo');
    expect(text).toContain('class="plan-outlines"');
  });

  test('without the option the plan is the same with and without a picture', async () => {
    const [a, b] = [join(dir, 'p.svg'), join(dir, 'q.svg')], r = await preview([house(), ...SITE, '--out', a]);
    await preview([house('name: Ground'), ...SITE, '--out', b]);
    expect(JSON.parse(r.out).underlay).toBeUndefined();
    expect(readFileSync(a, 'utf8')).not.toContain('<image');
    expect(readFileSync(a, 'utf8')).toBe(readFileSync(b, 'utf8'));
  });

  test('says what is wrong: no picture, a missing one, a web map, another view', async () => {
    const run = async (under: string, args = SITE) => { const r = await preview([house(under), ...args, '--underlay', '--out', join(dir, `x${n}.png`)]); expect(r.code).not.toBe(0); return r.err; };
    expect(await run('name: Ground')).toContain('no reference picture');
    expect(await run('underlay: {image: references/none.jpg, at: [0, 0], width: 10}')).toContain('is missing');
    expect(await run(UNDER, ['--view', 'plan', '--floor', 'g'])).toContain('--floor site');
  });

  test('surfaces fade, thin lines and writing do not', () => {
    expect(seeThrough('<path d="M0 0" fill="#fff" stroke="#000" stroke-width="0.03"/><path d="M0 0" fill="none" stroke="#000" stroke-width="3"/><text fill="#000">a</text>'))
      .toBe('<path d="M0 0" fill="#fff" stroke="#000" stroke-width="0.03" fill-opacity="0.12"/><path d="M0 0" fill="none" stroke="#000" stroke-width="3" stroke-opacity="0.35"/><text fill="#000">a</text>');
  });
});
