// The camera keys' moves (#23, #851): one for the editor's 3D view and the 3D pane of Side by side.
import { expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { groundAxes, orbitRound, panGround } from '../src/app/camera-moves.ts';

const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

test('right and up on the ground follow the camera; from straight above, north is up', () => {
  const south = { position: new Vector3(2, 5, 10), target: new Vector3(2, 0, 0) };          // looks north
  near(groundAxes(south).up, [0, 1]);
  near(groundAxes(south).right, [1, 0]);
  const west = { position: new Vector3(-8, 5, 0), target: new Vector3(0, 0, 0) };           // looks east
  near(groundAxes(west).up, [1, 0]);
  near(groundAxes(west).right, [0, -1]);
  near(groundAxes({ position: new Vector3(1, 9, 1), target: new Vector3(1, 0, 1) }).up, [0, 1]);
});

test('a pan moves the camera and what it looks at alike, along the ground', () => {
  const eye = { position: new Vector3(2, 5, 10), target: new Vector3(2, 1, 0) };
  panGround(eye, groundAxes(eye), 3, 2);
  near(eye.target.toArray(), [5, 1, -2]);
  near(eye.position.toArray(), [5, 5, 8]);
});

test('an orbit keeps the target, the distance and the height', () => {
  const eye = { position: new Vector3(1, 5, 4), target: new Vector3(1, 1, 0) };
  orbitRound(eye, Math.PI / 2);
  near(eye.target.toArray(), [1, 1, 0]);
  near(eye.position.toArray(), [5, 5, 0]);
});
