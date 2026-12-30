// The editor's Heat loss, Wi-Fi and Zigbee reach and Cut and fill studies (#756, #732) give the command line's numbers:
// both are run on the same made-up house and compared whole.
import { afterEach, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCoverage } from '../src/cli/coverage.ts';
import { cutFillReport } from '../src/cli/cutfill.ts';
import { runHeatloss } from '../src/cli/heatloss.ts';
import { rounded, runSolar } from '../src/cli/solar.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';
import { HouseDocument } from '../src/core/document.ts';
import { withoutPads } from '../src/app/study-estimates.ts';
import { studyAnswer } from '../src/app/study-work.ts';

const file = (path: string) => join(import.meta.dir, 'fixtures', path);
/** The house as the editor has it: from its document. */
const edited = (text: string) => HouseDocument.parse(text).house({ dir: '.' });
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
async function printed(run: () => unknown): Promise<any> {
  const out: string[] = [], log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  try { await run(); } finally { log.mockRestore(); }
  return JSON.parse(out.join('\n'));
}
afterEach(() => setDisplayUnits('m'));

test('heat loss: what `heatloss --json` prints', async () => {
  const path = file('heatloss/house.yaml'), a = studyAnswer({ kind: 'heat', units: 'm', house: edited(readFileSync(path, 'utf8')) });
  if (a.kind !== 'heat') throw new Error('heat');
  expect(a.heat.rooms.length).toBeGreaterThan(1);
  expect(plain(a.heat)).toEqual(await printed(() => runHeatloss([path, '--json'])));
});

test('Wi-Fi, Zigbee and Thread: what `coverage --tech radio --floor F --json` prints', async () => {
  const path = file('radio/house.yaml'), house = edited(readFileSync(path, 'utf8'));
  for (const floor of ['ground', 'upper']) {
    const a = studyAnswer({ kind: 'radio', units: 'm', house, floor });
    if (a.kind !== 'radio') throw new Error('radio');
    const cli = await printed(() => runCoverage([path, '--tech', 'radio', '--floor', floor, '--json']));
    const own = plain(a.radio);
    expect(own.techs.map((x: any) => x.tech).sort()).toEqual(['thread', 'wifi24', 'wifi5', 'zigbee']);
    for (const x of own.techs) for (const f of x.floors) { expect(f.grid.length).toBe(f.cellsTotal); delete f.grid; }   // the squares are for the picture
    expect({ techs: own.techs, assumptions: own.assumptions }).toEqual({ techs: cli.techs, assumptions: cli.assumptions });
  }
});

test('solar panels: what `solar --json` prints', async () => {
  const path = file('solar/house.yaml'), place = { latitude: 59, longitude: 18, north: 0, tz: 'Europe/Stockholm' }, dates = ['2026-03-20', '2026-12-21'];
  const a = studyAnswer({ kind: 'solar', units: 'm', house: edited(readFileSync(path, 'utf8')), place, dates, neighbours: [] });
  if (a.kind !== 'solar') throw new Error('solar');
  const cli = await printed(() => runSolar([path, '--date', dates.join(','), '--tz', place.tz, '--json']));
  expect(cli).toMatchObject({ modelled: true, place, can_shade: a.solar.counted });
  expect(cli.groups).toHaveLength(1);
  expect(plain(rounded(a.solar))).toEqual(cli.groups);
});

test('cut and fill: what `cutfill --zones` works out, and a picture that adds up to about the same', () => {
  const to = readFileSync(file('terrain/retain.yaml'), 'utf8'), from = to.replace('corners: [-0.3, -0.3, 2.6, 2.6]', 'corners: [0, 0, 0, 0]');
  expect(from).not.toBe(to);
  const dir = mkdtempSync(join(tmpdir(), 'studies-'));
  try {
    writeFileSync(join(dir, 'to.yaml'), to); writeFileSync(join(dir, 'from.yaml'), from);
    const a = studyAnswer({ kind: 'earth', units: 'm', from: edited(from).site, to: edited(to).site });
    if (a.kind !== 'earth') throw new Error('earth');
    const { boundary, ...cli } = cutFillReport([join(dir, 'from.yaml'), join(dir, 'to.yaml'), '--zones']);
    expect(boundary.length).toBe(4);
    expect(a.earth).toEqual(cli);
    expect(a.earth.fill).toBeGreaterThan(1);
    const { rise, step } = a.map, sum = rise.reduce((s, v) => s + Math.max(0, v), 0) * step * step;
    expect(Math.abs(sum - a.earth.fill) / a.earth.fill).toBeLessThan(0.05);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the ground without its flat areas: only the pads go', () => {
  const { site } = edited(readFileSync(file('terrain/house.yaml'), 'utf8')), t = site.terrain!;
  const pad = { uid: 'p', src: 's', name: 'Pad', points: [[0, 0], [4, 0], [4, 4], [0, 4]] as [number, number][], h: 1, closed: true, flat: true };
  const line = { ...pad, uid: 'l', flat: false }, base = t.lines.filter((l) => !l.flat);
  expect(withoutPads({ ...site, terrain: { ...t, lines: [...base, line, pad] } })!.terrain!.lines).toEqual([...base, line]);
  expect(withoutPads({ ...site, terrain: { ...t, lines: [...base, line] } })).toBeNull();
  expect(withoutPads({ ...site, terrain: undefined })).toBeNull();
});
