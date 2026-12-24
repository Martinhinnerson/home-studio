import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadHouse } from '../src/core/index.ts';
import { houseAudio, reportedStates, reportedLines } from '../src/core/audio.ts';
import { drawingSvg } from '../src/export/drawing.ts';

// a 6 x 6 m room; an equilateral stereo setup: speakers 2 m apart at y=1, listener at (3, 1+sqrt(3)) = 2 m from both
const H = Math.sqrt(3);
const house = (extraWalls = '', extraItems = '', listener = `[3, ${1 + H}]`) => `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [-0.05, -0.05], to: [6.05, -0.05], thickness: 0.1, extend: false}
      - {from: [6.05, -0.05], to: [6.05, 6.05], thickness: 0.1, extend: false}
      - {from: [6.05, 6.05], to: [-0.05, 6.05], thickness: 0.1, extend: false}
      - {from: [-0.05, 6.05], to: [-0.05, -0.05], thickness: 0.1, extend: false}
${extraWalls}
    rooms:
      - {key: room, name: Room, rects: [[0, 0, 6, 6]]}
    devices:
      - {id: spk-l, kind: speaker, type: speaker, name: Left, at: [2, 1], height: 1.1, facing: 60, pair: front, role: left, entity: media_player.left}
      - {id: spk-r, kind: speaker, type: speaker, name: Right, at: [4, 1], height: 1.1, facing: 120, pair: front, role: right, entity: media_player.right}
      - {id: sofa-spot, kind: listening, at: ${listener}, height: 1.1, facing: 270}
    furniture:
${extraItems}
`;
const audio = (y: string, opts = {}) => houseAudio(loadHouse(y, { lenient: true }).house, opts);
const first = (y: string) => audio(y).estimates.floors[0].listening[0];

test('symmetric pair, listener on the centre line: equal distances, 0 ms, 60 degrees', () => {
  const l = first(house());
  expect(l.speakers.map(s => s.distance)).toEqual([2, 2]);
  const p = l.pairs[0];
  expect(p.includedAngle).toBeCloseTo(60, 1);
  expect(p.distanceDiff).toBe(0);
  expect(p.timeOffsetMs).toBe(0);
  expect(p.levelDiffDb).toBe(0);
  expect(p.nearer).toBe('equal');
  expect(l.speakers.every(s => !s.blocked)).toBe(true);
  // facing 270 (south): the left speaker (west) is on the listener's right... seen from above facing -y, west is to the right
  expect(l.speakers[0].angle).toBeCloseTo(-30, 0);
  expect(l.speakers[1].angle).toBeCloseTo(30, 0);
  // both speakers point 0 degrees off the line to the listener
  expect(l.speakers.every(s => s.offAxis != null && s.offAxis < 0.5)).toBe(true);
});

test('off the centre line: time offset and level difference', () => {
  const p = first(house('', '', '[2.5, 3]')).pairs[0];
  expect(p.nearer).toBe('left');
  expect(p.distanceDiff).toBeGreaterThan(0.3);
  expect(p.timeOffsetMs).toBeCloseTo(p.distanceDiff / 343 * 1000, 1);
  expect(p.levelDiffDb).toBeGreaterThan(0);
});

test('a wall between blocks the path and is named; a doorway in it is clear', () => {
  const wall = (ops: string) => `      - {id: divider, from: [0, 2.2], to: [6, 2.2], thickness: 0.1, extend: false${ops}}\n`;
  const solid = first(house(wall('')));
  expect(solid.speakers.every(s => s.blocked)).toBe(true);
  expect(solid.speakers[0].blockedBy).toMatchObject({ kind: 'wall', id: 'main.walls[4]' });
  expect(solid.pairs[0].blocked).toBe(true);
  const doored = first(house(wall(', openings: [{type: door, offset: 1.5, width: 3}]')));
  expect(doored.speakers.every(s => !s.blocked)).toBe(true);
});

test('a tall bookcase blocks and is named; a low item does not', () => {
  const item = (h: number) => `      - {id: shelf, type: bookcase, name: Bookcase, at: [3, 2.2], size: [4, 0.4, ${h}]}\n`;
  const tall = first(house('', item(2)));
  expect(tall.speakers.every(s => s.blocked)).toBe(true);
  expect(tall.speakers[0].blockedBy).toMatchObject({ kind: 'item', name: 'Bookcase' });
  expect(first(house('', item(0.8))).speakers.every(s => !s.blocked)).toBe(true);
});

test('--room filters; a speaker in another room is not counted', () => {
  expect(audio(house(), { room: 'nowhere' }).estimates.floors[0].listening.length).toBe(0);
  expect(audio(house(), { room: 'room' }).estimates.floors[0].listening.length).toBe(1);
});

test('states file is reported separately and never mixed into the estimates', () => {
  const h = loadHouse(house(), { lenient: true }).house;
  const r = reportedStates(h, { 'media_player.left': { state: 'playing', attributes: { volume_level: 0.35, group_members: ['media_player.left', 'media_player.right'] } } });
  expect(r.players.find(p => p.entity === 'media_player.left')).toMatchObject({ found: true, state: 'playing', volume: 0.35 });
  expect(r.players.find(p => p.entity === 'media_player.right')!.found).toBe(false);
  expect(reportedLines(r)[0]).toMatch(/Reported by Home Assistant/);
  const list = reportedStates(h, [{ entity_id: 'media_player.right', state: 'paused', attributes: {} }]);
  expect(list.players.find(p => p.entity === 'media_player.right')!.state).toBe('paused');
  expect(JSON.stringify(audio(house()).estimates)).not.toMatch(/playing|volume_level/);
});

test('drawing: audio layer is off by default, on with the layer; blocked lines are dashed red', () => {
  const h = loadHouse(house(`      - {id: divider, from: [0, 2.2], to: [6, 2.2], thickness: 0.1, extend: false}\n`), { lenient: true }).house;
  expect(drawingSvg(h, { floor: 'main' }).svg).not.toContain('data-layer="audio"');
  const svg = drawingSvg(h, { floor: 'main', layers: ['rooms', 'walls', 'labels', 'audio'] }).svg;
  expect(svg).toContain('data-layer="audio"');
  expect(svg).toContain('data-blocked');
  expect(svg).toContain('data-pair-arc="front"');
  expect(svg).toContain('data-speaker-wedge');
});

test('cli: text, json and --states', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audio-'));
  writeFileSync(join(dir, 'h.yaml'), house());
  writeFileSync(join(dir, 's.json'), JSON.stringify({ 'media_player.left': { state: 'playing', attributes: { volume_level: 0.5 } } }));
  const cmd = join(import.meta.dir, '../src/cli/main.ts');
  const run = (...a: string[]) => Bun.spawnSync([process.execPath, cmd, 'audio', join(dir, 'h.yaml'), ...a]);
  const text = run('--states', join(dir, 's.json'));
  expect(text.exitCode).toBe(0);
  const out = text.stdout.toString();
  expect(out).toMatch(/ESTIMATES/);
  expect(out).toMatch(/Reported by Home Assistant/);
  expect(out.indexOf('ESTIMATES')).toBeLessThan(out.indexOf('Reported by'));
  const j = JSON.parse(run('--json', '--states', join(dir, 's.json')).stdout.toString());
  expect(j.estimates.floors[0].listening[0].pairs[0].includedAngle).toBeCloseTo(60, 1);
  expect(j.reported.players.length).toBe(2);
  expect(run('--states', join(dir, 'missing.json')).exitCode).toBe(2);
});

test('a listening position is never built in 3D', async () => {
  const { build } = await import('../src/build.ts');
  const run = async (y: string) => { const r: any = await build(loadHouse(y, { lenient: true }).house, { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true }); return { nodes: r.nodes, stats: r.stats }; };
  const withL = house(), without = withL.replace(/.*kind: listening.*\n/, '');
  expect(withL).not.toBe(without);
  expect(JSON.stringify(await run(withL))).toBe(JSON.stringify(await run(without)));
  // a speaker, in contrast, is built
  expect(JSON.stringify(await run(withL))).not.toBe(JSON.stringify(await run(without.replace(/.*kind: speaker.*\n/g, ''))));
});

test('a left-role speaker on the listener\'s right is flagged as swapped for that seat', () => {
  // facing 270 (south, +y is north): east is the listener's left; the left speaker (x=2) is west, so swapped
  expect(first(house()).pairs[0].swapped).toBe(true);
  // mirror the speakers (left at x=4): now the left speaker is on the listener's left
  const mirrored = house().replace('at: [2, 1]', 'at: [X, 1]').replace('at: [4, 1]', 'at: [2, 1]').replace('at: [X, 1]', 'at: [4, 1]');
  expect(first(mirrored).pairs[0].swapped).toBe(false);
  const text = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'audio', (() => { const d = mkdtempSync(join(tmpdir(), 'audio-')); writeFileSync(join(d, 'h.yaml'), house()); return join(d, 'h.yaml'); })()]).stdout.toString();
  expect(text).toMatch(/left\/right swapped for this seat/);
});

test('a speaker with rot and no facing looks where its front points: rot 0 is north, like everywhere else (#508)', () => {
  const y = house().replace(/facing: 60, /, 'rot: 0, ').replace(/facing: 120, /, 'rot: 90, ');
  const sp = audio(y).estimates.floors[0].speakers;
  expect(sp.find(s => s.id.includes('spk-l'))!.facing).toBe(90);      // rot 0: north (+y)
  expect(sp.find(s => s.id.includes('spk-r'))!.facing).toBe(-180);    // rot 90 ccw: west
  const e = house().replace(/facing: 60, /, 'rot: 0, facing: 0, ');
  expect(audio(e).estimates.floors[0].speakers.find(s => s.id.includes('spk-l'))!.facing).toBe(0);   // an explicit facing wins
});
