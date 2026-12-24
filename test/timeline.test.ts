import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptAlt, createAlt } from '../src/cli/alt.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { runTimeline, timelineAt, timelinePhases } from '../src/cli/timeline.ts';
import { houseAt, timelineEvents } from '../src/core/timeline.ts';
import { drawingSvg } from '../src/export/drawing.ts';

// a fictional cottage built in 1974: an extension wall built in 2019 (a done alternative), a kitchen refit known only
// as a note (2010), a ceiling lamp replaced in 2026, the middle wall to come out in 2030 (approved) and a porch proposed for 2031
const HOUSE = `house: Timeline cottage
timeline:
  built: 1974
  events:
    - {date: 2010-04, note: kitchen refitted}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {id: w-s, from: [0, 0], to: [8, 0], thickness: 0.3, outer: true}
      - {id: w-e, from: [8, 0], to: [8, 5], thickness: 0.3, outer: true}
      - {id: w-n, from: [8, 5], to: [0, 5], thickness: 0.3, outer: true}
      - {id: w-w, from: [0, 5], to: [0, 0], thickness: 0.3, outer: true}
      - {id: w-mid, from: [4, 0], to: [4, 5], thickness: 0.1}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 5]]}
      - {key: living, name: Living, rects: [[4, 0, 8, 5]]}
    lamps:
      - id: lamp1
        type: lamp
        kind: ceiling
        name: Ceiling
        at: [2, 2.5]
        entity: light.kitchen_new
        installs:
          - {entity: light.kitchen_old, device: Old pendant, from: 1999-01-01, to: 2026-03-02}
          - {entity: light.kitchen_new, device: Hue E27, from: 2026-03-02}
`;
const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const setAlt = (house: string, name: string, extra: string) => {
  const p = join(house.replace(/house\.yaml$/, ''), 'house.yaml.alts', `${name}.yaml`);
  writeFileSync(p, readFileSync(p, 'utf8') + extra);
};

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'timeline-')); tmp.push(dir);
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  await createAlt(house, 'extension', { ops: [{ op: 'wall.add', floor: 'main', from: [8, 5], to: [11, 5], thickness: 0.2 }] });
  expect((await adoptAlt(house, 'extension')).written).toBe(true);
  expect(await runTimeline([house, 'mark', 'extension', '--status', 'done', '--date', '2019-05'])).toBe(0);
  await createAlt(house, 'open-plan', { ops: [{ op: 'wall.delete', wall: 'w-mid' }] });
  expect(await runTimeline([house, 'mark', 'open-plan', '--status', 'approved', '--planned', '2030'])).toBe(0);
  await createAlt(house, 'porch', { ops: [{ op: 'wall.add', floor: 'main', from: [0, 0], to: [0, -2], thickness: 0.15 }] });
  expect(await runTimeline([house, 'mark', 'porch', '--status', 'proposed', '--planned', '2031-04'])).toBe(0);
  await createAlt(house, 'idea', { ops: [{ op: 'wall.delete', wall: 'w-n' }] });   // no status: not on the timeline
  return { dir, house };
}
const wallEnds = (h: any) => h.floors[0].walls.map((w: any) => JSON.stringify(w.line?.slice(0, 2)));
const lamp = (h: any) => h.floors[0].lamps[0];

describe('physical timeline (Q6, #328)', () => {
  test('events in date order, from built to the proposals', async () => {
    const { house } = await setup();
    const ev = timelineEvents(readFileSync(house, 'utf8'), await timelinePhases(house));
    expect(ev.map((e) => [e.date, e.kind, e.status])).toEqual([
      ['1974', 'built', 'done'], ['1999-01-01', 'install', 'done'], ['2010-04', 'note', 'done'], ['2019-05', 'change', 'done'],
      ['2026-03-02', 'install', 'done'], ['2030', 'phase', 'approved'], ['2031-04', 'phase', 'proposed'],
    ]);
    expect(ev.some((e) => e.alt === 'idea')).toBe(false);
  });

  test('a past date: the later wall is gone, the old lamp is in place, the unknowns are said', async () => {
    const { house } = await setup();
    const now = await timelineAt(house, '2026-12');
    expect(now.house.floors[0].walls.length).toBe(6);
    const t = await timelineAt(house, '2015');
    expect(t.undone).toEqual(['extension']);
    expect(t.house.floors[0].walls.length).toBe(5);
    expect(wallEnds(now.house)).toContain('[[8,5],[11,5]]');
    expect(wallEnds(t.house)).not.toContain('[[8,5],[11,5]]');
    expect(lamp(t.house).entity).toBe('light.kitchen_old');
    expect(lamp(now.house).entity).toBe('light.kitchen_new');
    expect(t.unknowns).toEqual([]);
    const early = await timelineAt(house, '2005');
    expect(early.unknowns.map((u) => u.what)).toEqual([expect.stringContaining('kitchen refitted (2010-04): no geometry recorded')]);
    const before = await timelineAt(house, '1990');
    expect(lamp(before.house).entity).toBeUndefined();
    expect(before.unknowns.map((u) => u.what)).toContain('main.lamps[0]: no device recorded before 1999-01-01');
    const none = await timelineAt(house, '1960');
    expect(none.exists).toBe(false);
  });

  test('a future date: the approved phase is taken on, the proposal tagged', async () => {
    const { house } = await setup();
    const mid = await timelineAt(house, '2030-06');
    expect(mid.applied).toEqual([{ alt: 'open-plan', status: 'approved', planned: '2030' }]);
    expect(wallEnds(mid.house)).not.toContain('[[4,0],[4,5]]');
    expect(mid.removed.walls).toEqual(['main.walls[4]']);
    const t = await timelineAt(house, '2031-06');
    expect(t.applied.map((a) => a.alt)).toEqual(['open-plan', 'porch']);
    const porch = t.house.floors[0].walls.find((w) => w.line?.[0][1] === 0 && w.line?.[1][1] === -2)!;
    expect(t.tags[porch.src]).toEqual({ alt: 'porch', status: 'proposed', planned: '2031-04' });
    expect(t.proposals.walls).toEqual([porch.src]);
    const svg = drawingSvg(t.house, { phase: { view: 'proposed', marks: t.added, proposals: t.proposals }, date: 'x' }).svg;
    expect(svg).toContain(`data-wall="${porch.src}" data-proposal="1"`);
    expect(svg).toContain('Proposal, not approved');
  });

  test('a later phase that takes out a wall does not give the earlier phase\'s things to the wrong phase', () => {
    const mid = "      - {id: w-mid, from: [4, 0], to: [4, 5], thickness: 0.1}\n";
    const study = HOUSE.replace(mid, mid + "      - {id: w-study, from: [4, 2], to: [8, 2], thickness: 0.1}\n");
    const moved = HOUSE.replace(mid, "      - {id: w-moved, from: [3, 0], to: [3, 5], thickness: 0.1}\n");
    for (const [first, second] of [['approved', 'proposed'], ['proposed', 'approved']] as const) {
      const t = houseAt(HOUSE, [{ name: 'study', status: first, planned: '2030', base: HOUSE, text: study }, { name: 'moved', status: second, planned: '2031', base: HOUSE, text: moved }], '2032');
      const at = (y: number) => t.house.floors[0]!.walls.find((w) => JSON.stringify(w.line?.slice(0, 2)) === (y === 2 ? '[[4,2],[8,2]]' : '[[3,0],[3,5]]'))!.src;
      expect([t.tags[at(2)]!.alt, t.tags[at(3)]!.alt]).toEqual(['study', 'moved']);
      expect(t.proposals.walls).toEqual([first === 'proposed' ? at(2) : at(3)]);
    }
  });

  test('a done change that was edited again later: the earlier state is unknown, not invented', async () => {
    const { house } = await setup();
    const text = readFileSync(house, 'utf8').replace('to: [11, 5], thickness: 0.2', 'to: [12, 5], thickness: 0.2');
    const t = houseAt(text, await timelinePhases(house), '2015');
    expect(t.undone).toEqual([]);
    expect(t.unknowns[0].what).toContain('extension: changed again after 2019-05');
  });

  test('previews leave the house file and the published build byte-identical', async () => {
    const { dir, house } = await setup();
    const text = readFileSync(house), before = await makeDraft(house);
    for (const at of ['1990', '2015', '2030-06', '2031-06']) await timelineAt(house, at);
    expect(await runTimeline([house, '--at', '2031-06', '-o', join(dir, 'plan.svg')])).toBe(0);
    expect(await runTimeline([house, '--at', '2015', '-o', join(dir, 'past.glb')])).toBe(0);
    expect(readFileSync(house).equals(text)).toBe(true);
    const after = await makeDraft(house);
    expect([...after.files.keys()]).toEqual([...before.files.keys()]);
    for (const [k, v] of before.files) expect(Buffer.from(after.files.get(k)!).equals(Buffer.from(v))).toBe(true);
    expect(after.manifest.version).toBe(before.manifest.version);
    expect(readFileSync(join(dir, 'plan.svg'), 'utf8')).toContain('data-proposal="1"');
    expect(readFileSync(join(dir, 'past.glb')).subarray(0, 4).toString()).toBe('glTF');
  });
});
