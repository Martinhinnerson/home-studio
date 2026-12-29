// `preview --camera --target --fov` and a lens for `--shot camera:` (#931), without Chrome (test/browser/card-shots.ts draws them).
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { parseShot } from '../src/cli/card-shots.ts';
import { FOV, standAt, standOf } from '../src/cli/card-stand.ts';
import { runPreview } from '../src/cli/preview.ts';
import { loadHouse } from '../src/core/index.ts';
import type { Twin } from '../src/viewer/contract.ts';

const dir = 'examples/small-villa', { house } = loadHouse(await Bun.file(`${dir}/house.yaml`).text(), { dir, lenient: true }), twin = {} as Twin;

test('outside it is a photographer with the lens of photo; in a room it knows the floor, with a wide one', () => {
  expect(standAt(house, [-7, -9, 1.6], [5, 4, 2])).toEqual({ eye: [-7, -9, 1.6], target: [5, 4, 2], fov: FOV.outside });
  const up = standAt(house, [4.2, 4.2, 4.3], [0, 0, 3], 80);
  expect(up).toMatchObject({ room: 'upper', fov: 80 });
  // the living room is open to the roof: its plain ceiling leaves that free (x and -y)
  expect(up.voids).toEqual({ ground: [{ x0: 0.15, z0: -4.54, x1: 3.66, z1: -0.15 }] });
  expect(standAt(house, [4.2, 4.2, 1.5], [0, 0, 1]).fov).toBe(FOV.room);
});
test('the command’s own words', () => {
  expect(standOf(house, { camera: '-7,-9,1.6', target: '5,4,2', fov: '55' }).fov).toBe(55);
  expect(() => standOf(house, { camera: '1,2,3' })).toThrow('go together'); expect(() => standOf(house, { fov: '50' })).toThrow('go together');
  expect(() => standOf(house, { camera: '1,2', target: '5,4,2' })).toThrow('--camera is x,y,z');
  expect(() => standOf(house, { camera: '1,2,3', target: '1,2,0' })).toThrow('straight above');
  for (const fov of ['4', '101', 'wide', '']) expect(() => standOf(house, { camera: '-7,-9,1.6', target: '5,4,2', fov })).toThrow('5 to 100');
});
test('a shot with a lens stands exactly there; without one it is the card’s own camera, as before', () => {
  const shot = (s: string) => parseShot(s, house, twin, 4 / 3);
  expect(shot('road=camera:outdoor:-7,-9,1.6,5,4,2,55')).toEqual({ name: 'road', of: 'camera:outdoor:-7,-9,1.6,5,4,2,55', floor: 'outdoor', eye: [-7, -9, 1.6], stand: { eye: [-7, -9, 1.6], target: [5, 4, 2], fov: 55 } });
  expect(shot('camera:outdoor:4.2,4.2,1.5,0,0,1,70')).toMatchObject({ floor: 'ground', stand: { room: 'ground', fov: 70 } });
  expect(shot('camera:ground:4,-12,9,4,3,0,30')).toMatchObject({ floor: 'ground', stand: { fov: 30 } });
  expect(shot('camera:ground:4,-12,9,4,3,0').stand).toBeUndefined();
  expect(() => shot('camera:ground:4,-12,9,4,3,0,300')).toThrow('the lens is 5 to 100'); expect(() => shot('camera:ground:4,-12,9,4,3,0,30,1')).toThrow('tx,ty,tz[,FOV]');
});
test('what does not go together is refused before Chrome, also a camera in a hedge', async () => {
  const run = (...a: string[]) => runPreview([join(dir, 'house.yaml'), '--out', 'never-written.png', ...a], () => {}), at = ['--camera=-7,-9,1.6', '--target', '5,4,2'];
  await expect(run('--camera', '1,2,3')).rejects.toThrow('go together');
  await expect(run(...at, '--floor', 'ground')).rejects.toThrow('Use one of');
  await expect(run(...at, '--marks')).rejects.toThrow('--camera shows the card: it takes no --marks');
  await expect(run(...at, '--view', 'plan')).rejects.toThrow('--view');
  await expect(run('--anyway')).rejects.toThrow('--anyway needs');
  await expect(run('--camera=-14.4,11.6,1.2', '--target', '5,4,2')).rejects.toThrow("inside the plant 'Hedge west'");
});
