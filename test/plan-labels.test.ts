import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { labelObstacles, placePowerLabel, placeRoomLabels } from '../src/geom/plan-labels.ts';
import { planDrawing } from '../src/app/plan.ts';
import { roomGeometry } from '../src/geom/room-geometry.ts';

const villa = join(import.meta.dir, 'fixtures/viewer/small-villa/house.yaml');
const floors = () => loadHouse(readFileSync(villa, 'utf8'), { lenient: true }).house.floors;
const hit = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

test('no room label box meets a wall or a device/lamp symbol, and each stays in its room', () => {
  for (const f of floors()) {
    const o = labelObstacles(f), places = placeRoomLabels(f);
    expect(places.length).toBe(f.rooms.length);
    places.forEach((p, i) => {
      for (const w of o.hard) expect(hit(p.box, w)).toBe(false);
      const g = roomGeometry(f.rooms[i]);
      expect(g.contains([p.x, p.y])).toBe(true);
    });
  }
});

test('labels are placed by the drawing and power labels stay clear of walls', () => {
  const f = floors()[0];
  expect(planDrawing(f, true)).toContain('Living room');
  const o = labelObstacles(f);
  const labelled = f.power.filter(pw => pw.label);
  expect(labelled.length).toBeGreaterThan(0);
  for (const pw of labelled) {
    const [x, y] = pw.at, p = placePowerLabel(f, pw.label!, x, y, o);
    const tw = pw.label!.length * p.size * .62, x0 = p.anchor === 'start' ? x + p.dx : p.anchor === 'end' ? x + p.dx - tw : x - tw / 2;
    const box = [x0, y + p.baseline, x0 + tw, y + p.baseline + p.size * .7];
    for (const w of f.walls) expect(hit(box, w.rect)).toBe(false);
    for (const h of o.hard) expect(hit(box, h)).toBe(false);   // device symbols too, its own included
  }
});
