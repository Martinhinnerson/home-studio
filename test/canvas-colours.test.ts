// #582: the dark drawing area's colours. Text is at least 4.5:1 and lines 3:1 on its surfaces, every colour the
// plan's generators write has a dark one, and no export or CLI drawing knows about the dark area.
import { expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { planDrawing } from '../src/app/plan.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { roofPlanSvg } from '../src/app/plan-roof.ts';
import { loadHouse } from '../src/core/index.ts';
import { CANVAS_GRID, DARK_OUTSIDE, DARK_PAPER, DARK_ROOM, DARK_UI, PLAN_COLOURS, TOOL_LINES, canvasCss } from '../src/app/canvas-colours.ts';

function luminance(hex: string): number {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const SURFACES = [DARK_PAPER, DARK_ROOM, DARK_OUTSIDE];
const low = (colours: string[], ratio: number, surfaces = SURFACES) =>
  colours.flatMap((c) => surfaces.filter((s) => contrast(c, s) < ratio).map((s) => `${c} on ${s}: ${contrast(c, s).toFixed(2)}`));

test('text on the dark drawing area is at least 4.5:1', () => {
  const texts = PLAN_COLOURS.filter(([, , role]) => role === 'text').map(([, dark]) => dark);
  expect(low([...texts, DARK_UI.dimText, DARK_UI.changeText, DARK_UI.broken, DARK_UI.tag, DARK_UI.scale], 4.5)).toEqual([]);
});

test('lines on the dark drawing area are at least 3:1, on furniture too for the ink', () => {
  const lines = PLAN_COLOURS.filter(([, , role]) => role === 'line').map(([, dark]) => dark);
  const { added, removed, moved, changed, garden, dim, linked, change } = DARK_UI;
  expect(low([...lines, ...Object.values(TOOL_LINES), added, removed, moved, changed, garden, dim, linked, change, CANVAS_GRID.plan], 3)).toEqual([]);
  const symbols = PLAN_COLOURS.filter(([light, , role]) => role === 'fill' && !['#f1efe9', '#faf8f3', '#eceae3'].includes(light)).map(([, dark]) => dark);
  expect(low(['#d8dde2'], 3, symbols)).toEqual([]);
});

test('every colour the plan writes has a dark one', () => {
  const known = new Set(PLAN_COLOURS.map(([light]) => light.toLowerCase()));
  // a material's own colour, a white dot (its own rule), see-through black on a material, the roof's wash
  const kept = new Set(['#fff', '#000', 'white', '#b9a99a', '#8a6f63', '#8a6a4f', '#6e9e5f', '#86b46c', '#a7a49c', '#8d8a84', '#c9c7c2', '#d8d4cc', '#f2f2f2', '#8fb070', '#b9b8b3', '#5c8a54', '#a9bf8f']);   // the last four: default materials
  const missing = new Set<string>();
  for (const example of ['examples/hillside-house', 'test/fixtures/editor', 'test/fixtures/terrain']) {
    const house = loadHouse(readFileSync(join(import.meta.dir, '..', example, 'house.yaml'), 'utf8')).house!;
    const materials = new Set(JSON.stringify(house.materials ?? {}).toLowerCase().match(/#[0-9a-f]{3,8}/g) ?? []);
    const markup = house.floors.map((f) => planDrawing(f, true)).join('') + sitePlanSvg(house, { relief: true }) + roofPlanSvg(house, house.floors.at(-1)!);
    for (const tag of markup.match(/<[a-z][^>]*>/g) ?? []) {
      if (/data-(feature|item)=/.test(tag)) continue;                    // drawn in the thing's own colour
      for (const [, colour] of tag.matchAll(/\s(?:fill|stroke)="(#[0-9a-fA-F]{3,6}|white)"/g)) {
        const c = colour!.toLowerCase();
        if (!known.has(c) && !kept.has(c) && !materials.has(c)) missing.add(`${c} in ${tag.slice(0, 80)}`);
      }
    }
  }
  expect([...missing]).toEqual([]);
});

test('the stylesheet is scoped to the screen and drawings never import the dark area', () => {
  for (const rule of canvasCss().split('\n')) expect(rule.startsWith(':root[data-canvas=dark] ')).toBe(true);
  const src = join(import.meta.dir, '../src');
  for (const dir of ['export', 'cli', 'geom', 'core', 'io']) {
    for (const file of readdirSync(join(src, dir), { recursive: true }) as string[]) {
      if (file.endsWith('.ts')) expect([file, readFileSync(join(src, dir, file), 'utf8').includes('canvas-')]).toEqual([file, false]);
    }
  }
});
