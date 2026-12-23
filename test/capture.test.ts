import { describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCapture } from '../src/cli/capture.ts';
import { adoptAlt } from '../src/cli/alt.ts';
import { parseCapture, CaptureError } from '../src/io/capture-import.ts';
import { suggest, tidyWalls } from '../src/core/capture-suggest.ts';
import { appendEntries, makeMeasurement } from '../src/core/measure.ts';
import { parse } from 'yaml';

const HOUSE = `house: T
floors:
  - id: main
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], openings: [{id: door1, type: door, offset: 1.0, width: 0.9}]}
      - {id: w-e, from: [6, 0], to: [6, 4]}
      - {id: w-n, from: [6, 4], to: [0, 4], openings: [{id: win1, type: window, offset: 3.0, width: 1.2}]} # keep
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture: []
`;
const FIX = join(import.meta.dir, 'fixtures/capture');
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'capture-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  cpSync(FIX, join(dir, 'fx'), { recursive: true });
  return { dir, house, scan: join(dir, 'fx/room-scan.json'), csv: join(dir, 'fx/plan.csv') };
}
const run = async (...a: string[]) => {
  const lines: string[] = [], log = console.log, err = console.error;
  console.log = (...x) => { lines.push(x.join(' ')); }; console.error = (...x) => { lines.push(x.join(' ')); };
  try { const code = await runCapture(a); return { code, out: lines.join('\n') }; } finally { console.log = log; console.error = err; }
};
const altOf = (house: string) => { const d = house.replace(/\.yaml$/, '.alts'); const f = readdirSync(d).find((n) => n.startsWith('capture-'))!; return parse(readFileSync(join(d, f), 'utf8')); };

describe('assisted capture', () => {
  test('a rectangular scan of the house suggests updates only; small differences are confirmed by tolerance', async () => {
    const { house, scan } = setup();
    const r = await run(house, 'import', scan, '--json');
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    const walls = j.suggestions.filter((s: any) => s.kind === 'wall');
    expect(walls.length).toBe(4);                                     // the two south halves merged
    expect(walls.every((s: any) => s.action !== 'new')).toBe(true);
    const east = walls.find((s: any) => s.data.ref === 'w-e');
    expect(east.action).toBe('update');
    expect(east.dims[0].status).toBe('tolerance');
    expect(east.source[0].index).toBe(2);
    const south = walls.find((s: any) => s.data.ref === 'w-s');
    expect(south.source.map((x: any) => x.index)).toEqual([0, 1]);
    expect(j.suggestions.find((s: any) => s.kind === 'opening' && s.data.existing === 'door1').action).toBe('match');
  });

  test('a new wall is suggested from a measured plan CSV and adopted without confirmation when confident', async () => {
    const { house, csv } = setup();
    const r = await run(house, 'import', csv, '--json');
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    expect(j.suggestions.filter((s: any) => s.action === 'new').map((s: any) => s.label)).toEqual(['new wall scan-w1']);
    expect(j.pending).toEqual([]);
    const a = await run(house, 'adopt');
    expect(a.code).toBe(0);
    const text = readFileSync(house, 'utf8');
    expect(text).toContain('scan-w1'); expect(text).toContain('# keep');
    expect(readdirSync(house.replace(/\.yaml$/, '.alts')).some((f) => f.startsWith('original-'))).toBe(true);
  });

  test('a low-confidence opening blocks adoption until confirmed', async () => {
    const { house, scan } = setup();
    const j = JSON.parse((await run(house, 'import', scan, '--json')).out);
    expect(j.pending).toEqual([expect.stringMatching(/^c\d+\.width$/)]);
    const win = j.suggestions.find((s: any) => s.data.existing === 'win1');
    expect(win.dims.find((d: any) => d.what === 'opening.width').reason).toContain('confidence 0.5');
    const blocked = await run(house, 'adopt');
    expect(blocked.code).toBe(3);
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
    // the generic alt adopt refuses too
    await expect(adoptAlt(house, altOf(house).name)).rejects.toThrow(/unconfirmed capture/);
    const c = await run(house, 'confirm', win.id, '1.1m');
    expect(c.code).toBe(0);
    expect(altOf(house).ops.some((o: any) => o.op === 'opening.set' && o.width === 1.1)).toBe(true);
    const a = await run(house, 'adopt');
    expect(a.code).toBe(0);
    const after = readFileSync(house, 'utf8');
    expect(after).toContain('# keep');
    expect(parse(after).floors[0].walls[2].openings[0].width).toBe(1.1);
    expect(parse(after).floors[0].walls[1].from).toEqual([6.03, 0]);
    expect(parse(after).floors[0].furniture[0].type).toBe('sofa');
  });

  test('a measurement record confirms the opening, with the measured value; adopting keeps the original', async () => {
    const { house, scan } = setup();
    await run(house, 'import', scan);
    const t = { id: 'win1', what: 'opening.width' as const, floor: 'main', label: 'win1 width' };
    appendEntries(house, [{ k: 'target', ...t }, makeMeasurement(t, '104cm')]);
    const l = JSON.parse((await run(house, 'list', '--json')).out);
    expect(l.pending).toEqual([]);
    const win = l.suggestions.find((s: any) => s.data.existing === 'win1');
    expect(win.dims.find((d: any) => d.what === 'opening.width').confirmed).toMatchObject({ by: 'measurement', value: 1.04 });
    const a = await run(house, 'adopt');
    expect(a.code).toBe(0);
    expect(parse(readFileSync(house, 'utf8')).floors[0].walls[2].openings[0].width).toBe(1.04);
    const orig = readdirSync(house.replace(/\.yaml$/, '.alts')).find((f) => f.startsWith('original-'))!;
    expect(parse(readFileSync(join(house.replace(/\.yaml$/, '.alts'), orig), 'utf8')).text).toBe(HOUSE);
  });

  test('alignment, tidying and validation', () => {
    const cap = parseCapture(readFileSync(join(FIX, 'room-scan.json'), 'utf8'), { file: 'scan.json', align: { rotate: 90, dx: 10 } });
    expect(cap.walls[0].to).toEqual([10, 3]);
    const ctl = parseCapture(readFileSync(join(FIX, 'plan.csv'), 'utf8'), { align: { controls: [{ scan: [0, 0], project: [5, 5] }, { scan: [6, 0], project: [5, 11] }] } });
    expect(ctl.alignment.rotate).toBe(90); expect(ctl.walls[0].to).toEqual([5, 11]);
    const tidy = tidyWalls(parseCapture('0,0,3,0\n3.02,0.01,6,0\n', {}).walls);
    expect(tidy.length).toBe(1); expect(tidy[0].to).toEqual([6, 0]);
    expect(() => parseCapture('{"format":"room-scan","walls":[{"from":[0,0],"to":[1,0],"confidence":2}]}')).toThrow(CaptureError);
    expect(() => parseCapture('{"format":"room-scan","walls":[{"from":[0,0],"to":[1,0],"confidence":1}],"openings":[{"type":"door","wall":3,"offset":0,"width":1}]}')).toThrow(/wall index/);
    const s = suggest(parse(HOUSE), parseCapture('0,0,6,0\n', {}));
    expect(s.suggestions[0].action).toBe('match');
    expect(existsSync(join(FIX, 'plan.csv'))).toBe(true);
  });
});
