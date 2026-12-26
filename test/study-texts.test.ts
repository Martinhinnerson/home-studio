// #737: what the studies say in words: sun in two spells, the lamp height light levels assume, sensor coverage and
// runoff in the units shown.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { studyDay } from '../src/core/sun-study.ts';
import { lightingReport, lightingText } from '../src/core/lighting.ts';
import { floorCoverage } from '../src/core/coverage.ts';
import { houseRunoff } from '../src/geom/runoff-barriers.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';
import { runSun } from '../src/cli/sun.ts';

const HOUSE = `house: T
site: {latitude: 59.3, longitude: 18.1}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true, openings: [{type: window, offset: 2, width: 1.2, sill: 0.9, head: 2.1}]}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: hall, name: Hall, rects: [[0, 0, 6, 4]]}]
    lamps: [{id: l, kind: ceiling, at: [3, 2], lumens: 800}]
`;
const said = async (args: string[]) => { const lines: string[] = [], l = console.log; console.log = (s: string) => { lines.push(s); }; try { await runSun(args); } finally { console.log = l; } return lines.join('\n'); };

describe('#737 study texts', () => {
  test('a north window at midsummer is lit in two spells, and says so', async () => {
    const { house } = loadHouse(HOUSE);
    const w = studyDay(house, '2026-06-21', { latitude: 59.3, longitude: 18.1, north: 0, tz: 2 }).windows[0]!;
    expect(w.spells.length).toBe(2);
    expect([w.spells[0]![0], w.spells[1]![1]]).toEqual([w.first!, w.last!]);
    const dir = mkdtempSync(join(tmpdir(), 'study-')), f = join(dir, 'h.yaml'); writeFileSync(f, HOUSE);
    const out = await said([f, '--date', '2026-06-21', '--tz', '2']);
    expect(out).toContain(`${w.hours.toFixed(1)} h in 2 spells: ${w.spells.map((s) => s.join('-')).join(', ')}`);
    expect(out).toContain('judged at the middle of each window; dormer windows and roof windows are not listed');
  });

  test('light levels say the lamp height and that lamps shine down', () => {
    const report = lightingReport(loadHouse(HOUSE).house);
    expect(lightingText(report)).toMatch(/shine down only.*other lamps all round.*0\.3 m under the ceiling.*1\.5 m above the floor/);
    setDisplayUnits('ft-in');
    try { expect(lightingText(lightingReport(loadHouse(HOUSE).house))).not.toMatch(/\d m\b/); } finally { setDisplayUnits('m'); }
  });

  test('sensor coverage and runoff follow the display units', () => {
    const { house } = loadHouse(HOUSE);
    const all = () => [...floorCoverage(house.floors[0]!).assumptions, ...houseRunoff(house).assumptions].join('\n');
    expect(all()).toContain('PIR 90°/7 m, mmWave presence 120°/6 m, camera 100°/10 m');
    expect(all()).toContain('0.15 m inside the room');
    expect(all()).toContain('Basins shallower than 2 cm');
    setDisplayUnits('ft-in');
    try { expect(all()).not.toMatch(/\d (m|cm)\b/); } finally { setDisplayUnits('m'); }
  });
});
